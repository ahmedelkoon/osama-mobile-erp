import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPersistentStore } from '../server/persistentStore.js';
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

test('1. Meta live-mode mock: success records real wamid; failure, expired token & rate limit NEVER mark sent', async () => {
  const appSecret = 'test_secret_123';
  const raw = JSON.stringify({ hello: 'world' });
  const validSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(raw, 'utf8').digest('hex');
  assert.equal(verifyWebhookSignature(raw, validSig, appSecret), true);
  assert.equal(handleWebhookVerify({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': '999' }, 'vt').body, '999');

  // 1a. Mock Meta SUCCESS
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

  // 1b. Mock Meta EXPIRED TOKEN (401)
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

  // 1c. Mock Meta RATE LIMIT (429)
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
  const r429 = await wa429.sendMessage({
    to: '201080130059',
    templateKey: 'repair_ready',
    templateParams: ['R-1', 'iPhone'],
  });
  assert.equal(r429.ok, false);
  assert.equal(r429.code, 'META_RATE_LIMIT');
});

test('2. Persistent restart preserves conversations, key revocation, customer STOP, pending approval, and report dedup', async () => {
  const tmpFile = path.join(os.tmpdir(), `wa-agent-persist-${Date.now()}.json`);
  try {
    const store1 = createPersistentStore(tmpFile);
    const ag1 = createAgentService({ store: store1 });
    const wa1 = createWhatsAppService({
      store: store1,
      dryRun: true,
      approvalVerifier: (id) => ag1.verifyApprovalRecord(id),
    });

    const { agent, apiKey } = ag1.registerAgent({ name: 'وكيل 1', scopes: ['sales'] });
    const apr = ag1.requestApproval(apiKey, { actionType: 'reply', previewText: 'رد تجريبي' });
    ag1.revokeAgentKey(agent.id, 'ahmed');

    wa1.ingestWebhook(
      makeInboundWebhook({
        id: 'wamid.PERSIST.1',
        from: '201001234567',
        text: 'إيقاف',
        timestampSec: Math.floor(Date.now() / 1000),
      })
    );
    await wa1.sendMessage({
      to: '201080130059',
      templateKey: 'owner_morning_report',
      templateParams: ['2026-12-29'],
      isOwnerReport: true,
      reportDedupKey: 'morning:2026-12-29',
    });

    // Simulate full process restart from disk
    const store2 = createPersistentStore(tmpFile);
    const ag2 = createAgentService({ store: store2 });
    const wa2 = createWhatsAppService({
      store: store2,
      dryRun: true,
      approvalVerifier: (id) => ag2.verifyApprovalRecord(id),
    });

    assert.equal(wa2.getConversations().length, 2);
    assert.equal(wa2.getConversations().find((c) => c.phone === '201001234567')?.optedOut, true);
    assert.equal(wa2.hasSentReport('morning:2026-12-29'), true);
    assert.equal(ag2.authenticate(apiKey, 'sales').ok, false);
    assert.equal(ag2.getApprovals().some((a) => a.id === apr.approval.id && a.status === 'pending'), true);

    // Re-ingesting same webhook ID after restart does NOT duplicate
    const retry = wa2.ingestWebhook(
      makeInboundWebhook({
        id: 'wamid.PERSIST.1',
        from: '201001234567',
        text: 'إيقاف',
        timestampSec: Math.floor(Date.now() / 1000),
      })
    );
    assert.equal(retry.duplicateMessages, 1);
    assert.equal(retry.ingestedMessages, 0);

    // Backup contains zero raw secrets
    const backupJson = JSON.stringify(store2.exportBackup());
    assert.equal(backupJson.includes(apiKey), false);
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

test('4. Strict consent default (false), opt-out blocks ALL messages, and single-use content-bound approval required', async () => {
  const ag = createAgentService();
  const wa = createWhatsAppService({
    dryRun: true,
    approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
    approvalConsumer: (id, msgId) => ag.consumeApprovalRecord(id, msgId),
  });

  // Marketing/non-essential template blocked when consent is unconfirmed (default false)
  const noConsent = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'invoice_followup',
    templateParams: ['INV-1'],
  });
  assert.equal(noConsent.ok, false);
  assert.equal(noConsent.code, 'CONSENT_REQUIRED');

  // Grant explicit consent
  wa.recordConsent('201055512345', true, 'owner');
  wa.recordConsent('201099900000', true, 'owner');

  // Still blocked without a VERIFIABLE owner approval record
  const noApproval = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'invoice_followup',
    templateParams: ['INV-1'],
    approvalId: 'fake_approval_id',
  });
  assert.equal(noApproval.ok, false);
  assert.equal(noApproval.code, 'APPROVAL_REQUIRED');

  // Create real approval record BOUND to phone + templateKey + content
  const { apiKey } = ag.registerAgent({ name: 'وكيل', scopes: ['whatsapp'] });
  const req = ag.requestApproval(apiKey, {
    actionType: 'send_template',
    targetPhone: '201055512345',
    templateKey: 'invoice_followup',
    contentToApprove: 'INV-1',
    previewText: 'متابعة فاتورة INV-1',
  });
  ag.decideApproval(req.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  // Wrong phone rejected!
  const wrongPhone = await wa.sendMessage({
    to: '201099900000',
    templateKey: 'invoice_followup',
    templateParams: ['INV-1'],
    approvalId: req.approval.id,
  });
  assert.equal(wrongPhone.ok, false);
  assert.equal(wrongPhone.code, 'APPROVAL_REQUIRED');

  // Wrong content rejected!
  const wrongContent = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'invoice_followup',
    templateParams: ['INV-999'],
    approvalId: req.approval.id,
  });
  assert.equal(wrongContent.ok, false);
  assert.equal(wrongContent.code, 'APPROVAL_REQUIRED');

  // Exact bound send succeeds AND consumes the approval
  const sent = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'invoice_followup',
    templateParams: ['INV-1'],
    approvalId: req.approval.id,
  });
  assert.equal(sent.ok, true);

  // Replaying the SAME approval ID is rejected!
  const replay = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'invoice_followup',
    templateParams: ['INV-1'],
    approvalId: req.approval.id,
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.code, 'APPROVAL_REQUIRED');

  // Customer sends STOP => blocks ALL messages immediately (even inside 24h)
  wa.ingestWebhook(
    makeInboundWebhook({
      id: 'wamid.STOP.1',
      from: '201055512345',
      text: 'STOP',
      timestampSec: Math.floor(Date.now() / 1000),
    })
  );
  const blockedAfterStop = await wa.sendMessage({
    to: '201055512345',
    text: 'رد',
    approvalId: req.approval.id,
  });
  assert.equal(blockedAfterStop.ok, false);
  assert.equal(blockedAfterStop.code, 'OPTED_OUT');
});

test('5. Daily report matches ERP numbers digit-for-digit and Cairo scheduler catches up missed minutes', () => {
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
  assert.equal(report.sales.cash, 700);
  assert.equal(report.sales.credit, 300);
  assert.equal(report.sales.costTotal, 620);
  assert.equal(report.sales.profit, 380);
  assert.equal(report.purchases.total, 400);
  assert.equal(report.debts.paidToday, 250);
  assert.equal(report.debts.totalOutstandingCustomerDebt, 450);

  // 2026-12-30 21:37 UTC === 2026-12-30 23:37 Africa/Cairo (7 min after 23:30) => still catches up!
  const due = getDueScheduledReport(new Date('2026-12-30T21:37:00Z'), { morningTime: '09:00', eveningTime: '23:30' });
  assert.equal(due?.reportType, 'evening');
  assert.equal(due?.dedupKey, 'evening:2026-12-30');

  // If already sent, returns null (no duplicate)
  const sentSet = new Set(['evening:2026-12-30', 'morning:2026-12-29']);
  const skipped = getDueScheduledReport(
    new Date('2026-12-30T21:37:00Z'),
    { morningTime: '09:00', eveningTime: '23:30' },
    (k) => sentSet.has(k)
  );
  assert.equal(skipped, null);
});

test('6. Secret redaction, alert deduplication, PII redaction, and loud corrupt state quarantine', () => {
  const fakeMetaToken = 'EAAxxxxxxxxxxxxxxxx1234567890';
  assert.equal(redactSecrets(`Bearer ${fakeMetaToken}`).includes(fakeMetaToken), false);

  const wa = createWhatsAppService({ dryRun: true });
  assert.equal(wa.shouldEmitAlert('urgent_whatsapp:u1'), true);
  assert.equal(wa.shouldEmitAlert('urgent_whatsapp:u1'), false);

  const report = {
    dateKey: '2026-12-30',
    anomalies: { cashVariances: [{ refNo: 'CC-1', walletName: 'خزينة المحل', variance: -100 }], largeDiscounts: [] },
    whatsapp: { unanswered: [{ id: 'u1', contactName: 'أحمد', phone: '2010999', urgent: true, matchedUrgentKeywords: ['عاجل'] }] },
  };
  const redactedAlerts = evaluateInstantAlerts(report, { maxCashVariance: 50 }, { includeCustomerPii: false });
  assert.equal(redactedAlerts.some((a) => a.message.includes('2010999')), false);
  assert.equal(redactedAlerts.some((a) => a.message.includes('عميل (محمي)')), true);

  // Corrupt state file MUST throw loudly and create a .corrupt-* backup copy
  const corruptDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-corrupt-'));
  const corruptFile = path.join(corruptDir, 'state.json');
  try {
    fs.writeFileSync(corruptFile, '{not valid json', 'utf8');
    assert.throws(() => createPersistentStore(corruptFile), /State file corrupted/);
    const files = fs.readdirSync(corruptDir);
    assert.equal(files.some((f) => f.includes('.corrupt-')), true);
  } finally {
    fs.rmSync(corruptDir, { recursive: true, force: true });
  }
});
