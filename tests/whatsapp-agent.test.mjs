import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPersistentStore, validateBackupSchema } from '../server/persistentStore.js';
import {
  createWhatsAppService,
  verifyWebhookSignature,
  handleWebhookVerify,
  redactSecrets,
} from '../server/whatsappService.js';
import {
  createAgentService,
  buildDailyReport,
  evaluateInstantAlerts,
  getDueScheduledReport,
} from '../server/agentService.js';

function makeInboundWebhook({ id, from, name = 'عميل تجريبي', text, timestampSec }) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ wa_id: from, profile: { name } }],
              messages: [
                {
                  id,
                  from,
                  timestamp: String(timestampSec),
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

test('1. Meta live-mode mock: explicit owner template approval required; real wamid on ok; 401/429 never mark sent', async () => {
  const appSecret = 'test_secret_123';
  const raw = JSON.stringify({ hello: 'world' });
  const validSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(raw, 'utf8').digest('hex');
  assert.equal(verifyWebhookSignature(raw, validSig, appSecret), true);
  assert.equal(handleWebhookVerify({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '999' }, 'vt').body, '999');

  const waOk = createWhatsAppService({
    dryRun: false,
    phoneNumberId: '123456',
    accessToken: 'EAA_MOCK_TOKEN_SECRET_1234',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: 'wamid.REAL_META_001' }] }),
    }),
  });

  // Without explicit owner template approval, even owner_evening_report is BLOCKED!
  const unapprovedTpl = await waOk.sendMessage({
    to: '201080130059',
    templateKey: 'owner_evening_report',
    templateParams: ['2026-12-30', '1000'],
    isOwnerReport: true,
  });
  assert.equal(unapprovedTpl.ok, false);
  assert.equal(unapprovedTpl.code, 'APPROVAL_REQUIRED');

  // After explicit recorded owner approval, it dispatches with real Meta wamid
  waOk.approveTemplate('owner_evening_report', 'ahmed');
  const okRes = await waOk.sendMessage({
    to: '201080130059',
    templateKey: 'owner_evening_report',
    templateParams: ['2026-12-30', '1000'],
    isOwnerReport: true,
    reportDedupKey: 'evening:2026-12-30',
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.id, 'wamid.REAL_META_001');
  assert.equal(okRes.status, 'sent');

  // Re-sending same reportDedupKey is blocked
  const dupReport = await waOk.sendMessage({
    to: '201080130059',
    templateKey: 'owner_evening_report',
    templateParams: ['2026-12-30', '1000'],
    isOwnerReport: true,
    reportDedupKey: 'evening:2026-12-30',
  });
  assert.equal(dupReport.ok, false);
  assert.equal(dupReport.code, 'ALREADY_SENT');

  // 401 expired token
  const wa401 = createWhatsAppService({
    dryRun: false,
    phoneNumberId: '123456',
    accessToken: 'EAA_EXPIRED_SECRET_9999',
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: { message: 'Session has expired' } }),
    }),
  });
  wa401.approveTemplate('owner_morning_report', 'ahmed');
  const r401 = await wa401.sendMessage({
    to: '201080130059',
    templateKey: 'owner_morning_report',
    templateParams: ['2026-12-29'],
    isOwnerReport: true,
  });
  assert.equal(r401.ok, false);
  assert.equal(r401.code, 'TOKEN_EXPIRED');
  assert.equal(r401.fallbackSaved, true);
  assert.equal(wa401.getConversations()[0].messages.length, 0);

  // 429 rate limit (even utility template requires customer consent!)
  const wa429 = createWhatsAppService({
    dryRun: false,
    phoneNumberId: '123456',
    accessToken: 'EAA_VALID_SECRET_9999',
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'Too many requests' } }),
    }),
  });
  wa429.approveTemplate('repair_ready', 'ahmed');
  const blockedNoConsent = await wa429.sendMessage({
    to: '201080130059',
    templateKey: 'repair_ready',
    templateParams: ['R-1', 'iPhone'],
  });
  assert.equal(blockedNoConsent.ok, false);
  assert.equal(blockedNoConsent.code, 'CONSENT_REQUIRED');

  wa429.recordConsent('201080130059', true, 'ahmed');
  const r429 = await wa429.sendMessage({
    to: '201080130059',
    templateKey: 'repair_ready',
    templateParams: ['R-1', 'iPhone'],
  });
  assert.equal(r429.ok, false);
  assert.equal(r429.code, 'META_RATE_LIMIT');
});

test('2. Persistent restart preserves state, revocation, STOP, approvals, and report dedup; reload() syncs live memory', async () => {
  const tmpFile = path.join(os.tmpdir(), `wa-agent-persist-${Date.now()}.json`);
  try {
    const store1 = createPersistentStore(tmpFile, { throwOnCorrupt: false });
    const ag1 = createAgentService({ store: store1 });
    const wa1 = createWhatsAppService({
      store: store1,
      dryRun: true,
      approvalVerifier: (id, ctx) => ag1.verifyApprovalRecord(id, ctx),
      approvalConsumer: (id, msgId) => ag1.consumeApprovalRecord(id, msgId),
    });

    const { agent, apiKey } = ag1.registerAgent({ name: 'وكيل 1', scopes: ['sales'] });
    const apr = ag1.requestApproval(apiKey, {
      actionType: 'draft_whatsapp_reply',
      targetPhone: '201001234567',
      contentToApprove: 'رد تجريبي',
    });
    assert.equal(apr.ok, true);
    ag1.revokeAgentKey(agent.id, 'ahmed');

    wa1.ingestWebhook(
      makeInboundWebhook({
        id: 'wamid.PERSIST.1',
        from: '201001234567',
        text: 'إيقاف',
        timestampSec: Math.floor(Date.now() / 1000),
      })
    );
    wa1.approveTemplate('owner_morning_report', 'ahmed');
    await wa1.sendMessage({
      to: '201080130059',
      templateKey: 'owner_morning_report',
      templateParams: ['2026-12-29'],
      isOwnerReport: true,
      reportDedupKey: 'morning:2026-12-29',
    });

    const backup = store1.exportBackup();
    assert.equal(JSON.stringify(backup).includes(apiKey), false);

    // Simulate full restart from disk
    const store2 = createPersistentStore(tmpFile, { throwOnCorrupt: false });
    const ag2 = createAgentService({ store: store2 });
    const wa2 = createWhatsAppService({
      store: store2,
      dryRun: true,
      approvalVerifier: (id, ctx) => ag2.verifyApprovalRecord(id, ctx),
      approvalConsumer: (id, msgId) => ag2.consumeApprovalRecord(id, msgId),
    });

    assert.equal(wa2.getConversations().length, 2);
    assert.equal(wa2.getConversations().find((c) => c.phone === '201001234567')?.optedOut, true);
    assert.equal(wa2.hasSentReport('morning:2026-12-29'), true);
    assert.equal(ag2.authenticate(apiKey, 'sales').ok, false);
    assert.equal(ag2.getApprovals().some((a) => a.id === apr.approval.id && a.status === 'pending'), true);

    // Live restore + reload updates in-memory state cleanly
    const restoreRes = store2.restoreBackup(backup);
    assert.equal(restoreRes.ok, true);
    ag2.reload();
    wa2.reload();
    assert.equal(wa2.hasSentReport('morning:2026-12-29'), true);
    assert.equal(ag2.authenticate(apiKey, 'sales').ok, false);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('3. Strict scope filtering: sales-only agent does NOT see treasury, debts, inventory, costs_profit, or customer_pii', () => {
  const ag = createAgentService();
  const { apiKey } = ag.registerAgent({ name: 'وكيل مبيعات فقط', scopes: ['sales'] });

  const dataset = {
    sales: [
      {
        invoiceNo: 'INV-1',
        createdAt: '2026-12-30T09:00:00Z',
        status: 'completed',
        subtotal: 1000,
        discount: 200,
        total: 800,
        costTotal: 500,
        profit: 300,
        paidAmount: 500,
        customerName: 'أحمد علي',
        walletName: 'خزينة المحل',
      },
    ],
    transactions: [
      { refNo: 'PUR-1', type: 'purchase', direction: 'out', amount: 150, invoiceTotal: 400, walletName: 'خزينة المحل', createdAt: '2026-12-30T11:00:00Z' },
    ],
    customers: [{ id: 'c1', balance: 300 }],
    products: [{ sku: 'P1', name: 'شاشة', qty: 1, minQty: 2, retailPrice: 500 }],
    unansweredWhatsApp: [{ id: 'u1', phone: '2010999', contactName: 'عميل سري', waitMinutes: 40, urgent: true }],
  };

  const res = ag.readDailyReport(apiKey, dataset, { dateKey: '2026-12-30' });
  assert.equal(res.ok, true);
  assert.equal(res.report.sales.total, 800);
  assert.equal('costTotal' in res.report.sales, false);
  assert.equal('profit' in res.report.sales, false);
  assert.equal('treasury' in res.report, false);
  assert.equal('debts' in res.report, false);
  assert.equal('inventory' in res.report, false);
  assert.equal('purchases' in res.report, false);
  assert.equal('whatsapp' in res.report, false);
  assert.equal('customerName' in res.report.anomalies.largeDiscounts[0], false);
});

test('4. Strict approval binding rejects missing phone/template/content at creation, verification, and replay', async () => {
  const ag = createAgentService();
  const wa = createWhatsAppService({
    dryRun: true,
    approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
    approvalConsumer: (id, msgId) => ag.consumeApprovalRecord(id, msgId),
  });
  const { apiKey } = ag.registerAgent({ name: 'وكيل', scopes: ['whatsapp'] });

  // Missing phone/template/content MUST be rejected at creation
  assert.equal(ag.requestApproval(apiKey, { actionType: 'send_template', templateKey: 'invoice_followup', contentToApprove: 'INV-1' }).ok, false);
  assert.equal(ag.requestApproval(apiKey, { actionType: 'send_template', targetPhone: '201055512345', contentToApprove: 'INV-1' }).ok, false);
  assert.equal(ag.requestApproval(apiKey, { actionType: 'send_template', targetPhone: '201055512345', templateKey: 'invoice_followup', contentToApprove: '   ' }).ok, false);

  wa.recordConsent('201055512345', true, 'owner');
  wa.recordConsent('201099900000', true, 'owner');

  const req = ag.requestApproval(apiKey, {
    actionType: 'send_template',
    targetPhone: '201055512345',
    templateKey: 'invoice_followup',
    contentToApprove: 'INV-1',
    previewText: 'متابعة فاتورة INV-1',
  });
  assert.equal(req.ok, true);
  ag.decideApproval(req.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  // Wrong phone / template / content all rejected
  assert.equal((await wa.sendMessage({ to: '201099900000', templateKey: 'invoice_followup', templateParams: ['INV-1'], approvalId: req.approval.id })).ok, false);
  assert.equal((await wa.sendMessage({ to: '201055512345', templateKey: 'invoice_followup', templateParams: ['INV-999'], approvalId: req.approval.id })).ok, false);

  // Exact match succeeds and consumes approval
  const sent = await wa.sendMessage({ to: '201055512345', templateKey: 'invoice_followup', templateParams: ['INV-1'], approvalId: req.approval.id });
  assert.equal(sent.ok, true);

  // Replay rejected
  const replay = await wa.sendMessage({ to: '201055512345', templateKey: 'invoice_followup', templateParams: ['INV-1'], approvalId: req.approval.id });
  assert.equal(replay.ok, false);
  assert.equal(replay.code, 'APPROVAL_REQUIRED');
});

test('5. Daily report accuracy & Cairo scheduler catch-up window without duplicate send', () => {
  const dataset = {
    sales: [
      { invoiceNo: 'INV-1', createdAt: '2026-12-30T09:00:00Z', status: 'completed', subtotal: 1000, discount: 200, total: 800, costTotal: 500, profit: 300, paidAmount: 500, walletName: 'خزينة المحل' },
      { invoiceNo: 'INV-2', createdAt: '2026-12-30T10:00:00Z', status: 'completed', subtotal: 200, discount: 0, total: 200, costTotal: 120, profit: 80, paidAmount: 200, walletName: 'فودافون كاش' },
    ],
    transactions: [
      { refNo: 'PUR-1', type: 'purchase', direction: 'out', amount: 150, invoiceTotal: 400, walletName: 'خزينة المحل', createdAt: '2026-12-30T11:00:00Z' },
      { refNo: 'PAY-1', type: 'debt_payment', direction: 'in', amount: 250, walletName: 'فودافون كاش', createdAt: '2026-12-30T12:30:00Z' },
    ],
    customers: [{ id: 'c1', balance: 450 }],
  };
  const report = buildDailyReport(dataset, { dateKey: '2026-12-30', includeCostsProfit: true });
  assert.equal(report.sales.total, 1000);
  assert.equal(report.sales.profit, 380);
  assert.equal(report.purchases.total, 400);
  assert.equal(report.debts.totalOutstandingCustomerDebt, 450);

  const due = getDueScheduledReport(new Date('2026-12-30T21:37:00Z'), { morningTime: '09:00', eveningTime: '23:30' });
  assert.equal(due?.reportType, 'evening');
  assert.equal(due?.dedupKey, 'evening:2026-12-30');

  const skipped = getDueScheduledReport(
    new Date('2026-12-30T21:37:00Z'),
    { morningTime: '09:00', eveningTime: '23:30' },
    (k) => k === 'evening:2026-12-30' || k === 'morning:2026-12-29'
  );
  assert.equal(skipped, null);
});

test('6. Degraded mode on corrupt state file (no crash), strict backup validation, and error cleared after valid restore', () => {
  const fakeMetaToken = 'EAAxxxxxxxxxxxxxxxx1234567890';
  assert.equal(redactSecrets(`Bearer ${fakeMetaToken}`).includes(fakeMetaToken), false);

  const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-degraded-'));
  const corruptFile = path.join(corruptDir, 'state.json');
  try {
    fs.writeFileSync(corruptFile, '{not valid json', 'utf8');
    // Does NOT crash — enters reachable degraded mode & quarantines corrupt file
    const store = createPersistentStore(corruptFile, { throwOnCorrupt: false });
    assert.equal(store.isDegraded(), true);
    assert.match(store.getLoadError() || '', /State file corrupted/);
    assert.equal(fs.readdirSync(corruptDir).some((f) => f.includes('.corrupt-')), true);

    // Rejects foreign/malformed backup
    assert.equal(validateBackupSchema({ random: true }).ok, false);
    assert.equal(store.restoreBackup({ version: 1, extra: 'bad', whatsapp: { seenMessageIds: [], conversations: {} }, agent: { agents: {}, approvals: {} } }).ok, false);
    assert.equal(store.isDegraded(), true);

    // Accepts valid backup & clears degraded state
    const validBackup = {
      version: 1,
      whatsapp: { seenMessageIds: [], conversations: {}, auditLog: [], ownerFallbackReports: [], sentReports: {}, sentAlerts: {}, ownerApprovedTemplates: {} },
      agent: { agents: {}, approvals: {}, auditLog: [] },
    };
    assert.equal(store.restoreBackup(validBackup).ok, true);
    assert.equal(store.isDegraded(), false);
    assert.equal(store.getLoadError(), null);
  } finally {
    fs.rmSync(corruptDir, { recursive: true, force: true });
  }
});
