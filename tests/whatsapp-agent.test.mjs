import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createPersistentStore, validateBackupSchema } from '../server/persistentStore.js';
import { createFirestoreStore } from '../server/firestoreStore.js';
import { createFirestoreErpDataProvider } from '../server/erpDataProvider.js';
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
  getDueScheduledReports,
  buildScheduledReportSummary,
  ALLOWED_APPROVAL_ACTION_TYPES,
  canonicalizeApprovalContent,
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

    const { agent, apiKey } = ag1.registerAgent({ name: 'وكيل 1', role: 'propose_only', scopes: ['sales', 'whatsapp'] });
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
  const { apiKey } = ag.registerAgent({ name: 'وكيل', role: 'propose_only', scopes: ['whatsapp'] });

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
    (k) => k === 'evening:2026-12-30' || k === 'morning:2026-12-29',
    { maxDays: 1 }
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

test('7. Deep backup validation rejects nested bad types, prototype pollution, bad hashes, invalid actionType, and never overwrites disk on bad save', () => {
  const baseValid = () => ({
    version: 1,
    whatsapp: {
      seenMessageIds: [],
      conversations: {},
      auditLog: [],
      ownerFallbackReports: [],
      sentReports: {},
      sentAlerts: {},
      ownerApprovedTemplates: {},
    },
    agent: {
      agents: {},
      approvals: {},
      auditLog: [],
    },
  });

  // Prototype pollution key anywhere inside nested objects
  const protoPayload = JSON.parse(
    '{"version":1,"whatsapp":{"seenMessageIds":[],"conversations":{},"auditLog":[{"id":"a1","at":"2026-12-30T00:00:00Z","action":"x","__proto__":{"polluted":true}}]},"agent":{"agents":{},"approvals":{},"auditLog":[]}}'
  );
  assert.equal(validateBackupSchema(protoPayload).ok, false);

  // Bad keyHash (not 64-char hex)
  const badKeyHash = baseValid();
  badKeyHash.agent.agents.a1 = {
    id: 'a1',
    name: 'وكيل',
    role: 'read_only',
    scopes: ['sales'],
    keyHash: 'not-a-sha256-hash',
    active: true,
    createdAt: '2026-12-30T00:00:00Z',
  };
  assert.equal(validateBackupSchema(badKeyHash).ok, false);

  // Bad approval actionType (wrong case / unknown)
  const badAction = baseValid();
  badAction.agent.approvals.p1 = {
    id: 'p1',
    requestedByAgentId: 'a1',
    requestedByName: 'وكيل',
    actionType: 'SEND_TEMPLATE',
    targetPhone: '201055512345',
    templateKey: 'invoice_followup',
    contentHash: 'a'.repeat(64),
    status: 'pending',
    requestedAt: '2026-12-30T00:00:00Z',
  };
  assert.equal(validateBackupSchema(badAction).ok, false);

  // Non-primitive param inside ownerFallbackReports
  const badFallback = baseValid();
  badFallback.whatsapp.ownerFallbackReports.push({
    id: 'f1',
    at: '2026-12-30T00:00:00Z',
    templateKey: 'owner_evening_report',
    params: [{ nested: true }],
  });
  assert.equal(validateBackupSchema(badFallback).ok, false);

  // Bad nested conversation message direction
  const badConv = baseValid();
  badConv.whatsapp.conversations['201055512345'] = {
    id: 'conv_201055512345',
    phone: '201055512345',
    contactName: 'عميل',
    status: 'open',
    messages: [
      {
        id: 'm1',
        direction: 'sideways',
        type: 'text',
        text: 'hi',
        status: 'received',
        at: '2026-12-30T00:00:00Z',
      },
    ],
  };
  assert.equal(validateBackupSchema(badConv).ok, false);

  // Corrupt in-memory mutation MUST NOT overwrite valid file on disk when save() is called
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-save-guard-'));
  const stateFile = path.join(tmpDir, 'state.json');
  try {
    const store = createPersistentStore(stateFile, { throwOnCorrupt: false });
    assert.equal(store.save().ok, true);
    const originalDisk = fs.readFileSync(stateFile, 'utf8');

    store.getState().agent.agents.corrupt = {
      id: 'corrupt',
      name: 'bad',
      role: 'superadmin',
      scopes: ['sales'],
      keyHash: 'short',
      active: true,
      createdAt: '2026-12-30T00:00:00Z',
    };
    const saveRes = store.save();
    assert.equal(saveRes.ok, false);
    assert.ok(store.getLastSaveError());
    assert.equal(store.isDegraded(), true);
    assert.equal(store.getPublicHealthReason(), 'save_failed');
    assert.equal(fs.readFileSync(stateFile, 'utf8'), originalDisk);

    // Clearing the bad mutation and saving recovers health cleanly
    delete store.getState().agent.agents.corrupt;
    assert.equal(store.save().ok, true);
    assert.equal(store.isDegraded(), false);
    assert.equal(store.getPublicHealthReason(), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('8. Strict case-sensitive actionType allowlist & executeWithApproval binding enforcement', () => {
  assert.deepEqual([...ALLOWED_APPROVAL_ACTION_TYPES].sort(), [
    'create_draft_purchase',
    'create_internal_task',
    'draft_whatsapp_reply',
    'send_template',
    'send_text',
    'update_conversation_meta',
    'update_price',
  ]);

  const ag = createAgentService();
  const { apiKey } = ag.registerAgent({ name: 'وكيل', role: 'propose_only', scopes: ['sales', 'whatsapp', 'inventory'] });

  // Unknown, empty, wrong-case, and whitespace-padded types MUST be rejected at creation
  for (const badType of ['', 'delete_all', 'SEND_TEMPLATE', ' send_template ', 'send_Template', null, 123]) {
    const res = ag.requestApproval(apiKey, {
      actionType: badType,
      targetPhone: '201055512345',
      templateKey: 'invoice_followup',
      templateParams: ['INV-1'],
      contentToApprove: 'test',
    });
    assert.equal(res.ok, false, `Expected actionType=${String(badType)} to be rejected`);
    assert.equal(res.code, 'INVALID_ACTION_TYPE');
  }

  // Valid update_price approval: executeWithApproval MUST enforce exact binding (ctx required!)
  const priceApr = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    contentToApprove: 'SKU-1:100->120',
    payload: { sku: 'SKU-1', newPrice: 120 },
  });
  assert.equal(priceApr.ok, true);
  ag.decideApproval(priceApr.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  let executions = 0;
  // Missing ctx -> blocked!
  assert.equal(
    ag.executeWithApproval(apiKey, priceApr.approval.id, () => {
      executions += 1;
      return { ok: true };
    }).code,
    'APPROVAL_BINDING_MISMATCH'
  );
  // Wrong actionType -> blocked!
  assert.equal(
    ag.executeWithApproval(
      apiKey,
      priceApr.approval.id,
      () => {
        executions += 1;
        return { ok: true };
      },
      { actionType: 'create_draft_purchase', content: 'SKU-1:100->120' }
    ).code,
    'APPROVAL_BINDING_MISMATCH'
  );
  // Tampered content -> blocked!
  assert.equal(
    ag.executeWithApproval(
      apiKey,
      priceApr.approval.id,
      () => {
        executions += 1;
        return { ok: true };
      },
      { actionType: 'update_price', content: 'SKU-1:100->1' }
    ).code,
    'APPROVAL_BINDING_MISMATCH'
  );
  assert.equal(executions, 0);

  // Exact match -> executes once
  const okExec = ag.executeWithApproval(
    apiKey,
    priceApr.approval.id,
    () => {
      executions += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'SKU-1:100->120' }
  );
  assert.equal(okExec.ok, true);
  assert.equal(executions, 1);

  // Replay -> blocked!
  const replay = ag.executeWithApproval(
    apiKey,
    priceApr.approval.id,
    () => {
      executions += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'SKU-1:100->120' }
  );
  assert.equal(replay.ok, false);
  assert.equal(replay.code, 'APPROVAL_REQUIRED');
  assert.equal(executions, 1);
});

test('9. Unambiguous canonical template param encoding prevents collision (["a|b"] !== ["a","b"] & text !== template)', async () => {
  assert.notEqual(
    canonicalizeApprovalContent({ isTemplate: true, templateParams: ['a|b'] }),
    canonicalizeApprovalContent({ isTemplate: true, templateParams: ['a', 'b'] })
  );
  assert.notEqual(
    canonicalizeApprovalContent({ isTemplate: false, text: 'hello' }),
    canonicalizeApprovalContent({ isTemplate: true, templateParams: ['hello'] })
  );

  const ag = createAgentService();
  const wa = createWhatsAppService({
    dryRun: true,
    approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
    approvalConsumer: (id, msgId) => ag.consumeApprovalRecord(id, msgId),
  });
  wa.recordConsent('201055512345', true, 'owner');
  const { apiKey } = ag.registerAgent({ name: 'وكيل', role: 'propose_only', scopes: ['whatsapp'] });

  // Approval for 1 param ['a|b'] MUST reject 2 params ['a', 'b']
  const apr1 = ag.requestApproval(apiKey, {
    actionType: 'send_template',
    targetPhone: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['a|b'],
  });
  assert.equal(apr1.ok, true);
  ag.decideApproval(apr1.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  const mismatch2 = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['a', 'b'],
    approvalId: apr1.approval.id,
  });
  assert.equal(mismatch2.ok, false);
  assert.equal(mismatch2.code, 'APPROVAL_REQUIRED');

  // Approval for 2 params ['a', 'b'] MUST reject 1 param ['a|b']
  const apr2 = ag.requestApproval(apiKey, {
    actionType: 'send_template',
    targetPhone: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['a', 'b'],
  });
  assert.equal(apr2.ok, true);
  ag.decideApproval(apr2.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  const mismatch1 = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['a|b'],
    approvalId: apr2.approval.id,
  });
  assert.equal(mismatch1.ok, false);
  assert.equal(mismatch1.code, 'APPROVAL_REQUIRED');

  // Exact 1-param match succeeds
  const exact1 = await wa.sendMessage({
    to: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['a|b'],
    approvalId: apr1.approval.id,
  });
  assert.equal(exact1.ok, true);
});

test('10. After-midnight catch-up sends missed yesterday evening report ONCE, and concurrent duplicate sends execute exactly once', async () => {
  // In Africa/Cairo (UTC+2 in Dec): 2026-12-29T22:15:00Z === 2026-12-30 00:15 Cairo time!
  const afterMidnight = new Date('2026-12-29T22:15:00Z');
  const schedule = { morningTime: '09:00', eveningTime: '23:30' };
  const sent = new Set();

  const due1 = getDueScheduledReport(afterMidnight, schedule, (k) => sent.has(k));
  assert.deepEqual(due1, { reportType: 'evening', dateKey: '2026-12-29', dedupKey: 'evening:2026-12-29' });

  // Concurrent duplicate send stress test with delayed mock fetch
  let metaCalls = 0;
  const wa = createWhatsAppService({
    dryRun: false,
    phoneNumberId: '123456',
    accessToken: 'EAA_CONCURRENT_TEST_TOKEN_987654',
    fetchImpl: async () => {
      metaCalls += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.CONC.${metaCalls}` }] }) };
    },
  });
  assert.equal(wa.approveTemplate('owner_morning_report', 'ahmed').ok, true);
  assert.equal(wa.approveTemplate('owner_evening_report', 'ahmed').ok, true);

  const results = await Promise.all(
    Array.from({ length: 6 }, () =>
      wa.sendMessage({
        to: '201080130059',
        templateKey: 'owner_evening_report',
        templateParams: [due1.dateKey, due1.reportType],
        isOwnerReport: true,
        reportDedupKey: due1.dedupKey,
      })
    )
  );
  assert.equal(metaCalls, 1);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results.filter((r) => r.code === 'ALREADY_SENT').length, 5);

  sent.add(due1.dedupKey);
  const due2 = getDueScheduledReport(afterMidnight, schedule, (k) => sent.has(k), { maxDays: 1 });
  assert.equal(due2, null);

  // Also test concurrent duplicate approval replay sends only once
  const ag = createAgentService();
  const waApr = createWhatsAppService({
    dryRun: false,
    phoneNumberId: '123456',
    accessToken: 'EAA_CONCURRENT_APR_TOKEN_987654',
    approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
    approvalConsumer: (id, msgId) => ag.consumeApprovalRecord(id, msgId),
    fetchImpl: async () => {
      await new Promise((r) => setTimeout(r, 30));
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.APR.ONCE' }] }) };
    },
  });
  waApr.recordConsent('201055512345', true, 'owner');
  const { apiKey } = ag.registerAgent({ name: 'وكيل', role: 'propose_only', scopes: ['whatsapp'] });
  const apr = ag.requestApproval(apiKey, {
    actionType: 'send_template',
    targetPhone: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['R-10', 'Pixel'],
  });
  ag.decideApproval(apr.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  const aprResults = await Promise.all(
    Array.from({ length: 5 }, () =>
      waApr.sendMessage({
        to: '201055512345',
        templateKey: 'repair_ready',
        templateParams: ['R-10', 'Pixel'],
        approvalId: apr.approval.id,
      })
    )
  );
  assert.equal(aprResults.filter((r) => r.ok).length, 1);
  assert.equal(aprResults.filter((r) => r.code === 'APPROVAL_IN_FLIGHT').length, 4);
});

async function waitForServer(baseUrl, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await fetch(`${baseUrl}/api/health`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 80));
    }
  }
  throw new Error('Server did not start in time');
}

test('11. Live HTTP server hardening: templates auth, no path leak in degraded health, caller clock rejected, malformed JSON safe, restore clears degraded', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-http-hardening-'));
  const stateFile = path.join(tmpDir, 'secret-internal-state.json');
  const ownerKey = 'owner_test_secret_key_for_http_123';
  const port = 38100 + Math.floor(Math.random() * 500);
  const baseUrl = `http://127.0.0.1:${port}`;

  // Seed corrupt file on disk BEFORE starting server
  fs.writeFileSync(stateFile, '{corrupt json!!!', 'utf8');

  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STATE_FILE: stateFile,
      OWNER_ADMIN_KEY: ownerKey,
      WHATSAPP_DRY_RUN: 'true',
      WHATSAPP_RECIPIENT_PHONE: '201080130059',
      ALLOW_TEST_CLOCK: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForServer(baseUrl);

    // 1. Degraded health returns 500 WITHOUT leaking filesystem paths or owner key
    const health1 = await fetch(`${baseUrl}/api/health`);
    assert.equal(health1.status, 500);
    const health1Text = await health1.text();
    const health1Json = JSON.parse(health1Text);
    assert.equal(health1Json.status, 'degraded');
    assert.equal(health1Json.storeStatus, 'state_corrupted');
    assert.equal(health1Text.includes(tmpDir), false);
    assert.equal(health1Text.includes('secret-internal-state.json'), false);
    assert.equal(health1Text.includes('.corrupt-'), false);
    assert.equal(health1Text.includes(ownerKey), false);

    // 2. Templates endpoint requires owner auth
    const tplUnauth = await fetch(`${baseUrl}/api/whatsapp/templates`);
    assert.equal(tplUnauth.status, 401);
    const tplAuth = await fetch(`${baseUrl}/api/whatsapp/templates`, {
      headers: { 'X-Owner-Admin-Key': ownerKey },
    });
    assert.equal(tplAuth.status, 200);
    const tplJson = await tplAuth.json();
    assert.equal(tplJson.ok, true);
    assert.ok(tplJson.templates.owner_morning_report);
    assert.ok(tplJson.templates.owner_evening_report);

    // 3. Invalid JSON body returns 400 cleanly without crashing server
    const badJsonResp = await fetch(`${baseUrl}/api/whatsapp-agent/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: '{not-valid-json',
    });
    assert.equal(badJsonResp.status, 400);
    assert.equal((await badJsonResp.json()).code, 'INVALID_JSON');

    // 4. Invalid backup restore is rejected and keeps server degraded
    const badRestore = await fetch(`${baseUrl}/api/whatsapp-agent/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ backup: { version: 1, bad: true } }),
    });
    assert.equal(badRestore.status, 400);
    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 500);

    // 5. requireHealthyStore returns 503 WITHOUT leaking file paths
    const inboxDeg = await fetch(`${baseUrl}/api/whatsapp/inbox`, {
      headers: { 'X-Owner-Admin-Key': ownerKey },
    });
    assert.equal(inboxDeg.status, 503);
    const inboxDegText = await inboxDeg.text();
    assert.equal(inboxDegText.includes(tmpDir), false);
    assert.equal(inboxDegText.includes('.corrupt-'), false);

    // 6. Valid backup restore clears degraded state live
    const validBackup = {
      version: 1,
      whatsapp: {
        seenMessageIds: [],
        conversations: {},
        auditLog: [],
        ownerFallbackReports: [],
        sentReports: {},
        sentAlerts: {},
        ownerApprovedTemplates: {},
      },
      agent: { agents: {}, approvals: {}, auditLog: [] },
    };
    const goodRestore = await fetch(`${baseUrl}/api/whatsapp-agent/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ backup: validBackup }),
    });
    assert.equal(goodRestore.status, 200);
    const health2 = await fetch(`${baseUrl}/api/health`);
    assert.equal(health2.status, 200);
    assert.equal((await health2.json()).status, 'ok');

    // 7. Forged caller clock nowIso MUST be rejected outside test clock mode
    const forgedClock = await fetch(`${baseUrl}/api/reports/scheduled-tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ nowIso: '2026-12-29T22:15:00Z' }),
    });
    assert.equal(forgedClock.status, 400);
    assert.equal((await forgedClock.json()).code, 'CALLER_CLOCK_FORBIDDEN');

    // 8. Verify no owner key leaked in audit log
    const auditResp = await fetch(`${baseUrl}/api/agent/audit`, {
      headers: { 'X-Owner-Admin-Key': ownerKey },
    });
    assert.equal(auditResp.status, 200);
    assert.equal((await auditResp.text()).includes(ownerKey), false);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('12. Concurrent rate limit is enforced atomically (limit 2/min allows ONLY 2 of 6 concurrent sends)', async () => {
  let metaCalls = 0;
  const wa = createWhatsAppService({
    dryRun: false,
    rateLimitPerMinute: 2,
    phoneNumberId: '123456',
    accessToken: 'EAA_RATE_LIMIT_TEST_TOKEN_987654',
    fetchImpl: async () => {
      metaCalls += 1;
      await new Promise((r) => setTimeout(r, 40));
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.RL.${metaCalls}` }] }) };
    },
  });
  wa.approveTemplate('owner_evening_report', 'ahmed');

  const results = await Promise.all(
    Array.from({ length: 6 }, (_, idx) =>
      wa.sendMessage({
        to: `20108013005${idx}`,
        templateKey: 'owner_evening_report',
        templateParams: ['2026-12-30', `report-${idx}`],
        isOwnerReport: true,
      })
    )
  );
  assert.equal(metaCalls, 2);
  assert.equal(results.filter((r) => r.ok).length, 2);
  assert.equal(results.filter((r) => r.code === 'RATE_LIMITED').length, 4);
});

test('13. Oversized 6000-char inbound message is truncated cleanly and NEVER poisons persistent store saves', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-long-msg-'));
  const stateFile = path.join(tmpDir, 'state.json');
  try {
    const store = createPersistentStore(stateFile, { throwOnCorrupt: false });
    const wa = createWhatsAppService({ store, dryRun: true });
    const longBody = 'أ'.repeat(6000);
    const longName = 'ن'.repeat(350);

    const summary = wa.ingestWebhook(
      makeInboundWebhook({
        id: 'wamid.LONG.1',
        from: '201055512345',
        name: longName,
        text: longBody,
        timestampSec: Math.floor(Date.now() / 1000),
      })
    );
    assert.equal(summary.ingestedMessages, 1);
    assert.equal(store.getLastSaveError(), null);
    assert.equal(fs.existsSync(stateFile), true);

    const conv = wa.getConversations()[0];
    assert.ok(conv.contactName.length <= 200);
    assert.ok(conv.messages[0].text.length <= 5000);
    assert.match(conv.messages[0].text, /مقتطع/);

    // Subsequent writes still persist cleanly across restarts
    wa.recordConsent('201055512345', true, 'ahmed');
    assert.equal(store.getLastSaveError(), null);
    const restarted = createPersistentStore(stateFile, { throwOnCorrupt: false });
    assert.equal(restarted.isDegraded(), false);
    assert.equal(restarted.getState().whatsapp.conversations['201055512345'].optedIn, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('14. Evening first tick captures BOTH missed morning report and evening report; scheduled-tick rejects placeholder sends without ERP provider and sends real numbers in test dataset mode', async () => {
  // 2026-12-30T21:45:00Z === 2026-12-30 23:45 Cairo time (past both morning 09:00 and evening 23:30)
  const lateEvening = new Date('2026-12-30T21:45:00Z');
  const schedule = { morningTime: '09:00', eveningTime: '23:30' };

  const dueList = getDueScheduledReports(lateEvening, schedule, () => false, { maxDays: 1 });
  assert.deepEqual(dueList, [
    { reportType: 'morning', dateKey: '2026-12-29', dedupKey: 'morning:2026-12-29' },
    { reportType: 'evening', dateKey: '2026-12-30', dedupKey: 'evening:2026-12-30' },
  ]);

  // Summary contains real computed metrics (not placeholders)
  const sampleReport = buildDailyReport(
    {
      sales: [{ invoiceNo: 'INV-9', createdAt: '2026-12-30T10:00:00Z', status: 'completed', total: 1250, profit: 350 }],
      purchases: [],
      transactions: [{ refNo: 'P-1', type: 'purchase', direction: 'out', amount: 100, invoiceTotal: 400, createdAt: '2026-12-30T11:00:00Z' }],
      customers: [{ id: 'c1', balance: 600 }],
    },
    { dateKey: '2026-12-30', reportType: 'evening', includeCostsProfit: true }
  );
  const summary = buildScheduledReportSummary(sampleReport);
  assert.match(summary, /1250/);
  assert.match(summary, /350/);
  assert.match(summary, /400/);
  assert.match(summary, /600/);

  // Real HTTP test with ALLOW_TEST_CLOCK=true & ALLOW_TEST_DATASET=false -> refuses placeholder send (503)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sched-no-erp-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const ownerKey = 'owner_sched_test_key_12345';
  const port = 38700 + Math.floor(Math.random() * 200);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STATE_FILE: stateFile,
      OWNER_ADMIN_KEY: ownerKey,
      WHATSAPP_DRY_RUN: 'true',
      WHATSAPP_RECIPIENT_PHONE: '201080130059',
      ALLOW_TEST_CLOCK: 'true',
      ALLOW_TEST_DATASET: 'false',
      WA_REPORT_CATCHUP_DAYS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForServer(baseUrl);
    const res = await fetch(`${baseUrl}/api/reports/scheduled-tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ nowIso: '2026-12-30T21:45:00Z' }),
    });
    assert.equal(res.status, 503);
    const json = await res.json();
    assert.equal(json.code, 'ERP_DATA_PROVIDER_NOT_CONFIGURED');
    assert.equal(json.pendingReports.length, 2);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Real HTTP test with ALLOW_TEST_CLOCK=true & ALLOW_TEST_DATASET=true -> sends BOTH with real numbers
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-sched-real-'));
  const stateFile2 = path.join(tmpDir2, 'state.json');
  const port2 = 38900 + Math.floor(Math.random() * 200);
  const baseUrl2 = `http://127.0.0.1:${port2}`;
  const child2 = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port2),
      WA_AGENT_STATE_FILE: stateFile2,
      OWNER_ADMIN_KEY: ownerKey,
      WHATSAPP_DRY_RUN: 'true',
      WHATSAPP_RECIPIENT_PHONE: '201080130059',
      ALLOW_TEST_CLOCK: 'true',
      ALLOW_TEST_DATASET: 'true',
      WA_REPORT_CATCHUP_DAYS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForServer(baseUrl2);
    await fetch(`${baseUrl2}/api/whatsapp/templates/owner_morning_report/approve`, {
      method: 'POST',
      headers: { 'X-Owner-Admin-Key': ownerKey },
    });
    await fetch(`${baseUrl2}/api/whatsapp/templates/owner_evening_report/approve`, {
      method: 'POST',
      headers: { 'X-Owner-Admin-Key': ownerKey },
    });
    const res = await fetch(`${baseUrl2}/api/reports/scheduled-tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({
        nowIso: '2026-12-30T21:45:00Z',
        dataset: {
          sales: [
            { invoiceNo: 'INV-Y1', createdAt: '2026-12-29T10:00:00Z', status: 'completed', total: 500, profit: 150 },
            { invoiceNo: 'INV-T1', createdAt: '2026-12-30T10:00:00Z', status: 'completed', total: 1250, profit: 350 },
          ],
          customers: [{ id: 'c1', balance: 700 }],
        },
      }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.count, 2);
    assert.equal(json.results[0].due.dedupKey, 'morning:2026-12-29');
    assert.match(json.results[0].summary, /500/);
    assert.equal(json.results[1].due.dedupKey, 'evening:2026-12-30');
    assert.match(json.results[1].summary, /1250/);

    // Repeat tick skips both
    const repeat = await fetch(`${baseUrl2}/api/reports/scheduled-tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ nowIso: '2026-12-30T21:45:00Z' }),
    });
    assert.equal((await repeat.json()).skipped, true);
  } finally {
    child2.kill('SIGTERM');
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  }
});

test('15. Invalid decideApproval does NOT pollute pending approval metadata', () => {
  const ag = createAgentService();
  const { apiKey } = ag.registerAgent({ name: 'وكيل', role: 'propose_only', scopes: ['sales', 'inventory'] });
  const req = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    contentToApprove: 'SKU-5:10->20',
  });
  assert.equal(req.ok, true);

  const bad = ag.decideApproval(req.approval.id, {
    decision: 'maybe',
    decidedBy: 'spoofed_owner',
    note: 'bad note',
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'INVALID_DECISION');

  const stored = ag.getApprovals().find((a) => a.id === req.approval.id);
  assert.equal(stored.status, 'pending');
  assert.equal(stored.decidedBy, '');
  assert.equal(stored.decidedAt, '');
  assert.equal(stored.decisionNote, '');
});

test('16. Backup validator rejects unknown agent scopes outside ALL_AGENT_SCOPES allowlist', () => {
  const badScopeBackup = {
    version: 1,
    whatsapp: {
      seenMessageIds: [],
      conversations: {},
      auditLog: [],
      ownerFallbackReports: [],
      sentReports: {},
      sentAlerts: {},
      ownerApprovedTemplates: {},
    },
    agent: {
      agents: {
        a1: {
          id: 'a1',
          name: 'وكيل',
          role: 'read_only',
          scopes: ['sales', 'root_admin'],
          keyHash: 'b'.repeat(64),
          active: true,
          createdAt: '2026-12-30T00:00:00Z',
        },
      },
      approvals: {},
      auditLog: [],
    },
  };
  assert.equal(validateBackupSchema(badScopeBackup).ok, false);
});

test('17. During save_failed, NO send and NO approval execution occur; after recovery, executes ONCE only', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-savefailed-block-'));
  const stateFile = path.join(tmpDir, 'state.json');
  try {
    const store = createPersistentStore(stateFile, { throwOnCorrupt: false });
    const ag = createAgentService({ store });
    let metaCalls = 0;
    const wa = createWhatsAppService({
      store,
      dryRun: false,
      phoneNumberId: '123456',
      accessToken: 'EAA_SAVE_FAIL_TEST_TOKEN_987654',
      approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
      approvalConsumer: (id, msgId) => ag.consumeApprovalRecord(id, msgId),
      approvalReleaser: (id, reason) => ag.releaseApprovalReservation(id, reason),
      fetchImpl: async () => {
        metaCalls += 1;
        return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.SF.${metaCalls}` }] }) };
      },
    });
    wa.approveTemplate('owner_evening_report', 'ahmed');
    const { apiKey } = ag.registerAgent({ name: 'وكيل', role: 'propose_only', scopes: ['sales', 'inventory'] });
    const apr = ag.requestApproval(apiKey, { actionType: 'update_price', contentToApprove: 'SKU-9:10->15' });
    ag.decideApproval(apr.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

    // Force save_failed state
    store.getState().agent.agents.corrupt = {
      id: 'corrupt',
      name: 'bad',
      role: 'superadmin',
      scopes: ['sales'],
      keyHash: 'invalid',
      active: true,
      createdAt: '2026-12-30T00:00:00Z',
    };
    assert.equal(store.save().ok, false);
    assert.equal(store.isDegraded(), true);
    assert.equal(store.getPublicHealthReason(), 'save_failed');

    // Both sendMessage and executeWithApproval MUST refuse while save_failed!
    const blockedSend = await wa.sendMessage({
      to: '201080130059',
      templateKey: 'owner_evening_report',
      templateParams: ['2026-12-30', 'summary'],
      isOwnerReport: true,
      reportDedupKey: 'evening:2026-12-30',
    });
    assert.equal(blockedSend.ok, false);
    assert.equal(blockedSend.code, 'STORE_DEGRADED');
    assert.equal(blockedSend.retryable, true);

    let executed = 0;
    const blockedExec = ag.executeWithApproval(
      apiKey,
      apr.approval.id,
      () => {
        executed += 1;
        return { ok: true };
      },
      { actionType: 'update_price', content: 'SKU-9:10->15' }
    );
    assert.equal(blockedExec.ok, false);
    assert.equal(blockedExec.code, 'STORE_DEGRADED');
    assert.equal(metaCalls, 0);
    assert.equal(executed, 0);

    // Recover store -> now succeeds ONCE only, replay blocked!
    delete store.getState().agent.agents.corrupt;
    assert.equal(store.save().ok, true);
    assert.equal(store.isDegraded(), false);

    const okSend = await wa.sendMessage({
      to: '201080130059',
      templateKey: 'owner_evening_report',
      templateParams: ['2026-12-30', 'summary'],
      isOwnerReport: true,
      reportDedupKey: 'evening:2026-12-30',
    });
    assert.equal(okSend.ok, true);
    assert.equal(metaCalls, 1);

    const replaySend = await wa.sendMessage({
      to: '201080130059',
      templateKey: 'owner_evening_report',
      templateParams: ['2026-12-30', 'summary'],
      isOwnerReport: true,
      reportDedupKey: 'evening:2026-12-30',
    });
    assert.equal(replaySend.ok, false);
    assert.equal(replaySend.code, 'ALREADY_SENT');
    assert.equal(metaCalls, 1);

    const okExec = ag.executeWithApproval(
      apiKey,
      apr.approval.id,
      () => {
        executed += 1;
        return { ok: true };
      },
      { actionType: 'update_price', content: 'SKU-9:10->15' }
    );
    assert.equal(okExec.ok, true);
    assert.equal(executed, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('18. Restart after send preserves report dedup, consumed approval, AND persistent rate limit', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-restart-ratelimit-'));
  const stateFile = path.join(tmpDir, 'state.json');
  try {
    const fixedNow = new Date('2026-12-30T12:00:00Z').getTime();
    const s1 = createPersistentStore(stateFile, { throwOnCorrupt: false });
    const ag1 = createAgentService({ store: s1, now: () => fixedNow });
    const wa1 = createWhatsAppService({
      store: s1,
      dryRun: true,
      rateLimitPerMinute: 2,
      now: () => fixedNow,
      approvalVerifier: (id, ctx) => ag1.verifyApprovalRecord(id, ctx),
      approvalConsumer: (id, msgId) => ag1.consumeApprovalRecord(id, msgId),
      approvalReleaser: (id, reason) => ag1.releaseApprovalReservation(id, reason),
    });
    wa1.approveTemplate('owner_evening_report', 'ahmed');
    wa1.recordConsent('201055512345', true, 'ahmed');
    const { apiKey } = ag1.registerAgent({ name: 'وكيل', role: 'propose_only', scopes: ['whatsapp'] });
    const apr = ag1.requestApproval(apiKey, {
      actionType: 'send_template',
      targetPhone: '201055512345',
      templateKey: 'repair_ready',
      templateParams: ['R-1', 'iPhone'],
    });
    ag1.decideApproval(apr.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

    assert.equal(
      (await wa1.sendMessage({
        to: '201080130059',
        templateKey: 'owner_evening_report',
        templateParams: ['2026-12-30', 'real-summary'],
        isOwnerReport: true,
        reportDedupKey: 'evening:2026-12-30',
      })).ok,
      true
    );
    assert.equal(
      (await wa1.sendMessage({
        to: '201055512345',
        templateKey: 'repair_ready',
        templateParams: ['R-1', 'iPhone'],
        approvalId: apr.approval.id,
      })).ok,
      true
    );

    // Full restart at same minute (fixedNow + 10s)
    const s2 = createPersistentStore(stateFile, { throwOnCorrupt: false });
    const ag2 = createAgentService({ store: s2, now: () => fixedNow + 10_000 });
    const wa2 = createWhatsAppService({
      store: s2,
      dryRun: true,
      rateLimitPerMinute: 2,
      now: () => fixedNow + 10_000,
      approvalVerifier: (id, ctx) => ag2.verifyApprovalRecord(id, ctx),
      approvalConsumer: (id, msgId) => ag2.consumeApprovalRecord(id, msgId),
    });

    // Report dedup survives restart
    assert.equal(
      (await wa2.sendMessage({
        to: '201080130059',
        templateKey: 'owner_evening_report',
        templateParams: ['2026-12-30', 'real-summary'],
        isOwnerReport: true,
        reportDedupKey: 'evening:2026-12-30',
      })).code,
      'ALREADY_SENT'
    );
    // Rate limit (2/min) STILL exhausted immediately after restart!
    assert.equal(
      (await wa2.sendMessage({
        to: '201080130059',
        templateKey: 'owner_evening_report',
        templateParams: ['2026-12-31', 'another'],
        isOwnerReport: true,
        reportDedupKey: 'evening:2026-12-31',
      })).code,
      'RATE_LIMITED'
    );

    // After 60s rate-limit window expires, consumed approval MUST still reject replay!
    const wa3 = createWhatsAppService({
      store: s2,
      dryRun: true,
      rateLimitPerMinute: 2,
      now: () => fixedNow + 65_000,
      approvalVerifier: (id, ctx) => ag2.verifyApprovalRecord(id, ctx),
      approvalConsumer: (id, msgId) => ag2.consumeApprovalRecord(id, msgId),
    });
    assert.equal(
      (await wa3.sendMessage({
        to: '201055512345',
        templateKey: 'repair_ready',
        templateParams: ['R-1', 'iPhone'],
        approvalId: apr.approval.id,
      })).code,
      'APPROVAL_REQUIRED'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('19. Three-day scheduler outage catches up strictly chronologically up to maxDays=3 with zero duplicates', () => {
  // 2026-12-30 23:45 Cairo time
  const now = new Date('2026-12-30T21:45:00Z');
  const schedule = { morningTime: '09:00', eveningTime: '23:30' };
  const sent = new Set();

  const due = getDueScheduledReports(now, schedule, (k) => sent.has(k), { maxDays: 3 });
  assert.deepEqual(
    due.map((d) => d.dedupKey),
    [
      'morning:2026-12-27',
      'evening:2026-12-28',
      'morning:2026-12-28',
      'evening:2026-12-29',
      'morning:2026-12-29',
      'evening:2026-12-30',
    ]
  );

  for (const d of due) sent.add(d.dedupKey);
  assert.deepEqual(getDueScheduledReports(now, schedule, (k) => sent.has(k), { maxDays: 3 }), []);
});

test('20. Server-side read-only Firestore ERP data provider matches exact daily report metrics with zero writes', async () => {
  const methodsCalled = [];
  const fakeFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    methodsCalled.push(`${method} ${url}`);
    // Ensure provider NEVER calls :commit, PATCH, PUT, or DELETE
    assert.equal(url.includes(':commit'), false);
    assert.notEqual(method, 'PATCH');
    assert.notEqual(method, 'DELETE');

    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body);
      const col = body.structuredQuery.from[0].collectionId;
      if (col === 'sales') {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              document: {
                name: 'projects/p/databases/d/documents/sales/s1',
                fields: {
                  invoiceNo: { stringValue: 'INV-101' },
                  createdAt: { stringValue: '2026-12-30T10:00:00Z' },
                  status: { stringValue: 'completed' },
                  subtotal: { integerValue: '1000' },
                  discount: { integerValue: '100' },
                  total: { integerValue: '900' },
                  costTotal: { integerValue: '600' },
                  profit: { integerValue: '300' },
                  paidAmount: { integerValue: '700' },
                  walletName: { stringValue: 'خزينة المحل' },
                  customerName: { stringValue: 'عميل سري' },
                },
              },
            },
          ],
        };
      }
      if (col === 'transactions') {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              document: {
                name: 'projects/p/databases/d/documents/transactions/t1',
                fields: {
                  refNo: { stringValue: 'PUR-10' },
                  type: { stringValue: 'purchase' },
                  direction: { stringValue: 'out' },
                  amount: { integerValue: '200' },
                  invoiceTotal: { integerValue: '500' },
                  walletName: { stringValue: 'خزينة المحل' },
                  createdAt: { stringValue: '2026-12-30T12:00:00Z' },
                },
              },
            },
          ],
        };
      }
      if (col === 'customers') {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              document: {
                name: 'projects/p/databases/d/documents/customers/c1',
                fields: { balance: { doubleValue: 450.5 } },
              },
            },
          ],
        };
      }
      return { ok: true, status: 200, json: async () => [] };
    }
    return { ok: true, status: 404, json: async () => ({}) };
  };

  const provider = createFirestoreErpDataProvider({
    projectId: 'test-proj',
    databaseId: 'test-db',
    ownerId: 'owner_uid_1',
    tokenProvider: async () => 'fake_readonly_token',
    fetchImpl: fakeFetch,
  });
  assert.equal(provider.isConfigured(), true);
  const ds = await provider.fetchDataset();
  const report = buildDailyReport(ds, { dateKey: '2026-12-30', includeCostsProfit: true });
  assert.equal(report.sales.total, 900);
  assert.equal(report.sales.profit, 300);
  assert.equal(report.purchases.total, 500);
  assert.equal(report.debts.totalOutstandingCustomerDebt, 450.5);

  // Sales-only agent still does NOT see profit or customer PII
  const ag = createAgentService();
  const { apiKey } = ag.registerAgent({ name: 'وكيل مبيعات', scopes: ['sales'] });
  const scoped = ag.readDailyReport(apiKey, ds, { dateKey: '2026-12-30' });
  assert.equal('profit' in scoped.report.sales, false);
  assert.equal('debts' in scoped.report, false);
  assert.ok(methodsCalled.length >= 6);
});

test('21. Two concurrent cloud Firestore store instances NEVER duplicate-send or corrupt shared state', async () => {
  // Faithful in-memory transactional Firestore REST mock enforcing updateTime preconditions
  let remoteDoc = null;
  let versionCounter = 0;

  const mockFirestoreFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET' && !url.includes(':commit')) {
      if (!remoteDoc) return { ok: false, status: 404, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          name: remoteDoc.name,
          updateTime: remoteDoc.updateTime,
          fields: remoteDoc.fields,
        }),
      };
    }
    if (method === 'POST' && url.includes(':commit')) {
      const { writes } = JSON.parse(init.body);
      const w = writes[0];
      // Artificial latency forces genuine contention between instance A and instance B
      await new Promise((r) => setTimeout(r, 15));
      if (w.currentDocument?.exists === false && remoteDoc) {
        return { ok: false, status: 409, json: async () => ({ error: { status: 'ABORTED' } }) };
      }
      if (w.currentDocument?.updateTime && (!remoteDoc || remoteDoc.updateTime !== w.currentDocument.updateTime)) {
        return { ok: false, status: 409, json: async () => ({ error: { status: 'ABORTED' } }) };
      }
      versionCounter += 1;
      const newUpdateTime = `2026-12-30T15:00:${String(versionCounter).padStart(2, '0')}.000Z`;
      remoteDoc = {
        name: w.update.name,
        updateTime: newUpdateTime,
        fields: w.update.fields,
      };
      return { ok: true, status: 200, json: async () => ({ writeResults: [{ updateTime: newUpdateTime }] }) };
    }
    return { ok: false, status: 400, json: async () => ({}) };
  };

  const storeA = createFirestoreStore({
    projectId: 'p',
    databaseId: 'd',
    tokenProvider: async () => 'tok',
    fetchImpl: mockFirestoreFetch,
  });
  const storeB = createFirestoreStore({
    projectId: 'p',
    databaseId: 'd',
    tokenProvider: async () => 'tok',
    fetchImpl: mockFirestoreFetch,
  });

  // Seed shared approved template on cloud doc
  await storeA.load();
  await storeB.load();
  let metaCalls = 0;
  const mockMetaFetch = async () => {
    metaCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.CLOUD.${metaCalls}` }] }) };
  };

  const waA = createWhatsAppService({
    store: storeA,
    dryRun: false,
    phoneNumberId: '123',
    accessToken: 'EAA_CLOUD_CONC_SECRET_1',
    fetchImpl: mockMetaFetch,
  });
  waA.approveTemplate('owner_evening_report', 'owner');
  await storeA.save();
  await storeB.load();

  const waB = createWhatsAppService({
    store: storeB,
    dryRun: false,
    phoneNumberId: '123',
    accessToken: 'EAA_CLOUD_CONC_SECRET_2',
    fetchImpl: mockMetaFetch,
  });
  waB.reload();

  // Race BOTH instances simultaneously on the exact same evening report!
  const [resA, resB] = await Promise.all([
    waA.sendMessage({
      to: '201080130059',
      templateKey: 'owner_evening_report',
      templateParams: ['2026-12-30', 'summary'],
      isOwnerReport: true,
      reportDedupKey: 'evening:2026-12-30',
    }),
    waB.sendMessage({
      to: '201080130059',
      templateKey: 'owner_evening_report',
      templateParams: ['2026-12-30', 'summary'],
      isOwnerReport: true,
      reportDedupKey: 'evening:2026-12-30',
    }),
  ]);

  assert.equal(metaCalls, 1);
  assert.equal([resA, resB].filter((r) => r.ok).length, 1);
  assert.equal([resA, resB].filter((r) => r.code === 'ALREADY_SENT').length, 1);
  assert.equal(storeA.isDegraded(), false);
  assert.equal(storeB.isDegraded(), false);
});

test('22. Live HTTP inbox RBAC allows Owner & Manager, blocks Cashier (403) and Unauth (401), records actor, leaks zero secrets', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-inbox-rbac-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const ownerKey = 'owner_rbac_key_secret_999';
  const port = 39100 + Math.floor(Math.random() * 200);
  const baseUrl = `http://127.0.0.1:${port}`;
  const testUsers = {
    tok_owner: { uid: 'u_owner', role: 'owner', active: true, displayName: 'أسامة المالك' },
    tok_mgr: { uid: 'u_mgr', role: 'manager', active: true, displayName: 'أحمد المشرف' },
    tok_cashier: { uid: 'u_cash', role: 'cashier', active: true, displayName: 'كاشير 1' },
  };

  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STATE_FILE: stateFile,
      OWNER_ADMIN_KEY: ownerKey,
      WHATSAPP_DRY_RUN: 'true',
      ALLOW_TEST_AUTH: 'true',
      TEST_AUTH_USERS_JSON: JSON.stringify(testUsers),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForServer(baseUrl);

    // Unauthenticated -> 401
    assert.equal((await fetch(`${baseUrl}/api/whatsapp/inbox`)).status, 401);

    // Cashier -> 403 on both GET and PATCH
    assert.equal(
      (await fetch(`${baseUrl}/api/whatsapp/inbox`, { headers: { Authorization: 'Bearer tok_cashier' } })).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/whatsapp/conversations/201055512345`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_cashier' },
          body: JSON.stringify({ optedIn: true }),
        })
      ).status,
      403
    );

    // Owner -> 200
    assert.equal(
      (await fetch(`${baseUrl}/api/whatsapp/inbox`, { headers: { Authorization: 'Bearer tok_owner' } })).status,
      200
    );

    // Manager -> 200 on GET and metadata PATCH (status/assignedTo), records actor in audit log
    assert.equal(
      (await fetch(`${baseUrl}/api/whatsapp/inbox`, { headers: { Authorization: 'Bearer tok_mgr' } })).status,
      200
    );
    const mgrConsentBlocked = await fetch(`${baseUrl}/api/whatsapp/conversations/201055512345`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_mgr' },
      body: JSON.stringify({ optedIn: true, consentProof: 'محاولة مشرف' }),
    });
    assert.equal(mgrConsentBlocked.status, 403);
    assert.equal((await mgrConsentBlocked.json()).code, 'OWNER_ONLY_CONSENT');

    const patchResp = await fetch(`${baseUrl}/api/whatsapp/conversations/201055512345`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_mgr' },
      body: JSON.stringify({ status: 'handoff', assignedTo: 'سارة' }),
    });
    assert.equal(patchResp.status, 200);
    const patched = await patchResp.json();
    assert.equal(patched.conversation.status, 'handoff');

    // Owner cannot enable consent without proof (400), succeeds WITH consentProof (200)
    const ownerNoProof = await fetch(`${baseUrl}/api/whatsapp/conversations/201055512345`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_owner' },
      body: JSON.stringify({ optedIn: true }),
    });
    assert.equal(ownerNoProof.status, 400);
    assert.equal((await ownerNoProof.json()).code, 'CONSENT_PROOF_REQUIRED');

    const ownerWithProof = await fetch(`${baseUrl}/api/whatsapp/conversations/201055512345`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_owner' },
      body: JSON.stringify({ optedIn: true, consentProof: 'طلب كتابي بالمحل' }),
    });
    assert.equal(ownerWithProof.status, 200);
    assert.equal((await ownerWithProof.json()).conversation.optedIn, true);

    const auditResp = await fetch(`${baseUrl}/api/agent/audit`, {
      headers: { 'X-Owner-Admin-Key': ownerKey },
    });
    const auditText = await auditResp.text();
    assert.match(auditText, /أحمد المشرف/);
    assert.match(auditText, /طلب كتابي بالمحل/);
    assert.equal(auditText.includes(ownerKey), false);
    assert.equal(auditText.includes('tok_mgr'), false);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('23. Async cloud store commit failure blocks executeWithApproval AND executeWithApprovalAsync (0 executions)', async () => {
  let remoteDoc = null;
  let ver = 0;
  let failCommits = false;

  const mockFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET' && !url.includes(':commit')) {
      if (!remoteDoc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => remoteDoc };
    }
    if (method === 'POST' && url.includes(':commit')) {
      if (failCommits) return { ok: false, status: 503, json: async () => ({ error: { message: 'unavailable' } }) };
      const { writes } = JSON.parse(init.body);
      const w = writes[0];
      ver += 1;
      const ut = `2026-12-30T16:00:${String(ver).padStart(2, '0')}.000Z`;
      remoteDoc = { name: w.update.name, updateTime: ut, fields: w.update.fields };
      return { ok: true, status: 200, json: async () => ({ writeResults: [{ updateTime: ut }] }) };
    }
    return { ok: false, status: 400, json: async () => ({}) };
  };

  const cloudStore = createFirestoreStore({
    projectId: 'p',
    databaseId: 'd',
    tokenProvider: async () => 'tok',
    fetchImpl: mockFetch,
  });
  await cloudStore.load();
  const ag = createAgentService({ store: cloudStore });

  const reg = await ag.registerAgentAsync({ name: 'وكيل سحابي', role: 'propose_only', scopes: ['sales', 'inventory'] });
  assert.equal(reg.ok, true);
  const req = await ag.requestApprovalAsync(reg.apiKey, { actionType: 'update_price', contentToApprove: 'SKU-1:10->20' });
  assert.equal(req.ok, true);
  const dec = await ag.decideApprovalAsync(req.approval.id, { decision: 'approve', decidedBy: 'owner' });
  assert.equal(dec.ok, true);

  let runs = 0;
  // Sync executeWithApproval MUST refuse async cloud store loudly
  const syncAttempt = ag.executeWithApproval(
    reg.apiKey,
    req.approval.id,
    () => {
      runs += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'SKU-1:10->20' }
  );
  assert.equal(syncAttempt.ok, false);
  assert.equal(syncAttempt.code, 'ASYNC_STORE_REQUIRES_AWAIT');
  assert.equal(runs, 0);

  // Failing cloud commit MUST block executeWithApprovalAsync (executor NEVER runs!)
  failCommits = true;
  const failAttempt = await ag.executeWithApprovalAsync(
    reg.apiKey,
    req.approval.id,
    () => {
      runs += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'SKU-1:10->20' }
  );
  assert.equal(failAttempt.ok, false);
  assert.equal(runs, 0);

  // Once cloud commits succeed again, save() clears lastSaveError and executeWithApprovalAsync runs ONCE
  failCommits = false;
  assert.equal((await cloudStore.save()).ok, true);
  assert.equal(cloudStore.isDegraded(), false);
  const okExec = await ag.executeWithApprovalAsync(
    reg.apiKey,
    req.approval.id,
    () => {
      runs += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'SKU-1:10->20' }
  );
  assert.equal(okExec.ok, true);
  assert.equal(runs, 1);

  const replay = await ag.executeWithApprovalAsync(
    reg.apiKey,
    req.approval.id,
    () => {
      runs += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'SKU-1:10->20' }
  );
  assert.equal(replay.ok, false);
  assert.equal(replay.code, 'APPROVAL_REQUIRED');
  assert.equal(runs, 1);
});

test('24. Async cloud mutations await commit and surface SAVE_FAILED; cloud store enforces 900KB size cap', async () => {
  let failCommits = true;
  let remoteDoc = null;
  const mockFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET' && !url.includes(':commit')) {
      if (!remoteDoc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => remoteDoc };
    }
    if (method === 'POST' && url.includes(':commit')) {
      if (failCommits) return { ok: false, status: 503, json: async () => ({}) };
      const { writes } = JSON.parse(init.body);
      const w = writes[0];
      const ut = '2026-12-30T16:10:00.000Z';
      remoteDoc = { name: w.update.name, updateTime: ut, fields: w.update.fields };
      return { ok: true, status: 200, json: async () => ({ writeResults: [{ updateTime: ut }] }) };
    }
    return { ok: false, status: 400, json: async () => ({}) };
  };

  const cloudStore = createFirestoreStore({
    projectId: 'p',
    databaseId: 'd',
    tokenProvider: async () => 'tok',
    fetchImpl: mockFetch,
  });
  await cloudStore.load();
  const wa = createWhatsAppService({ store: cloudStore, dryRun: true });

  // While cloud fails, approveTemplateAsync & updateConversationMetaAsync & ingestWebhookAsync MUST return ok:false!
  assert.equal((await wa.approveTemplateAsync('owner_morning_report', 'owner')).ok, false);
  assert.equal((await wa.updateConversationMetaAsync('201055512345', { assignedTo: 'علي' }, 'owner')).ok, false);
  assert.equal(
    (await wa.ingestWebhookAsync(makeInboundWebhook({ id: 'w1', from: '201055512345', text: 'مرحبا', timestampSec: 1735560000 }))).ok,
    false
  );

  // Crossing 700KB warning threshold succeeds WITH warning: true in getSizeInfo()
  failCommits = false;
  await cloudStore.load();
  for (let i = 0; i < 150; i += 1) {
    cloudStore.getState().whatsapp.conversations[`20100000${String(i).padStart(4, '0')}`] = {
      id: `c_${i}`,
      phone: `20100000${String(i).padStart(4, '0')}`,
      contactName: 'عميل',
      status: 'open',
      assignedTo: '',
      linkedCustomerId: '',
      optedIn: false,
      optedOut: false,
      needsReply: false,
      urgent: false,
      matchedUrgentKeywords: [],
      messages: [
        {
          id: `m_${i}`,
          direction: 'in',
          type: 'text',
          text: 'س'.repeat(2500),
          status: 'received',
          at: '2026-12-30T10:00:00Z',
        },
      ],
    };
  }
  assert.equal((await cloudStore.save()).ok, true);
  assert.equal(cloudStore.getSizeInfo().warning, true);
  assert.equal(cloudStore.getSizeInfo().warnBytes, 700_000);

  // Oversized cloud state (> 900KB) is explicitly refused with CLOUD_STATE_TOO_LARGE
  for (let i = 150; i < 200; i += 1) {
    cloudStore.getState().whatsapp.conversations[`20100000${String(i).padStart(4, '0')}`] = {
      id: `c_${i}`,
      phone: `20100000${String(i).padStart(4, '0')}`,
      contactName: 'عميل',
      status: 'open',
      assignedTo: '',
      linkedCustomerId: '',
      optedIn: false,
      optedOut: false,
      needsReply: false,
      urgent: false,
      matchedUrgentKeywords: [],
      messages: [
        {
          id: `m_${i}`,
          direction: 'in',
          type: 'text',
          text: 'س'.repeat(2500),
          status: 'received',
          at: '2026-12-30T10:00:00Z',
        },
      ],
    };
  }
  const bigSave = await cloudStore.save();
  assert.equal(bigSave.ok, false);
  assert.equal(bigSave.code, 'CLOUD_STATE_TOO_LARGE', `Got error: ${bigSave.error}`);
  assert.equal(cloudStore.isDegraded(), true);
});

test('25. First scheduled-tick skips historical burst (SCHEDULER_NEEDS_SEED) until POST /api/reports/seed runs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-seed-gate-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const ownerKey = 'owner_seed_gate_key_123';
  const port = 39300 + Math.floor(Math.random() * 200);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STATE_FILE: stateFile,
      OWNER_ADMIN_KEY: ownerKey,
      WHATSAPP_DRY_RUN: 'true',
      WHATSAPP_RECIPIENT_PHONE: '201080130059',
      ALLOW_TEST_CLOCK: 'true',
      ALLOW_TEST_DATASET: 'true',
      WA_REPORT_CATCHUP_DAYS: '3',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await waitForServer(baseUrl);
    const first = await fetch(`${baseUrl}/api/reports/scheduled-tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ nowIso: '2026-12-30T21:45:00Z' }),
    });
    assert.equal(first.status, 200);
    const firstJson = await first.json();
    assert.equal(firstJson.skipped, true);
    assert.equal(firstJson.code, 'SCHEDULER_NEEDS_SEED');
    assert.ok(firstJson.pendingCount >= 5);

    const seed = await fetch(`${baseUrl}/api/reports/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ nowIso: '2026-12-30T21:45:00Z' }),
    });
    assert.equal(seed.status, 200);
    assert.ok((await seed.json()).seededCount >= 5);

    const afterSeed = await fetch(`${baseUrl}/api/reports/scheduled-tick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Owner-Admin-Key': ownerKey },
      body: JSON.stringify({ nowIso: '2026-12-30T21:45:00Z' }),
    });
    assert.equal((await afterSeed.json()).skipped, true);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('26. Read-only ERP provider paginates past pageSize (2000) without silently truncating at 5000', async () => {
  const queries = [];
  const totalSales = 5200;
  const fakeFetch = async (url, init = {}) => {
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(init.body);
      const col = body.structuredQuery.from[0].collectionId;
      queries.push({ col, startAt: body.structuredQuery.startAt || null });
      if (col !== 'sales') return { ok: true, status: 200, json: async () => [] };
      const limit = body.structuredQuery.limit;
      const startIdx = body.structuredQuery.startAt
        ? Number(body.structuredQuery.startAt.values[0].referenceValue.split('/').pop().slice(1)) + 1
        : 0;
      const endIdx = Math.min(totalSales, startIdx + limit);
      const rows = [];
      for (let i = startIdx; i < endIdx; i += 1) {
        rows.push({
          document: {
            name: `projects/p/databases/d/documents/sales/s${i}`,
            fields: {
              invoiceNo: { stringValue: `INV-${i}` },
              createdAt: { stringValue: '2026-12-30T10:00:00Z' },
              status: { stringValue: 'completed' },
              total: { integerValue: '1' },
            },
          },
        });
      }
      return { ok: true, status: 200, json: async () => rows };
    }
    return { ok: true, status: 404, json: async () => ({}) };
  };

  const provider = createFirestoreErpDataProvider({
    projectId: 'p',
    databaseId: 'd',
    ownerId: 'owner_1',
    tokenProvider: async () => 'tok',
    fetchImpl: fakeFetch,
  });
  const ds = await provider.fetchDataset();
  assert.equal(ds.sales.length, 5200);
  assert.equal(ds._meta.truncated, false);
  assert.deepEqual(ds._meta.truncatedCollections, []);
  assert.equal(queries.filter((q) => q.col === 'sales').length, 3);

  // Verify truncation warning appears directly inside generated daily report too
  const warnedReport = buildDailyReport(
    { ...ds, _meta: { truncated: true, truncatedCollections: ['sales'] } },
    { dateKey: '2026-12-30' }
  );
  assert.equal(warnedReport.dataWarnings.length, 1);
  assert.match(warnedReport.dataWarnings[0], /sales/);
});

test('27. Multi-instance revocation: instance A revokes consent/template -> stale instance B is BLOCKED inside runAtomic (0 Meta sends)', async () => {
  let remoteDoc = null;
  let ver = 0;
  const mockFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET' && !url.includes(':commit')) {
      if (!remoteDoc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => remoteDoc };
    }
    if (method === 'POST' && url.includes(':commit')) {
      const { writes } = JSON.parse(init.body);
      const w = writes[0];
      if (w.currentDocument?.updateTime && (!remoteDoc || remoteDoc.updateTime !== w.currentDocument.updateTime)) {
        return { ok: false, status: 409, json: async () => ({}) };
      }
      ver += 1;
      const ut = `2026-12-30T17:00:${String(ver).padStart(2, '0')}.000Z`;
      remoteDoc = { name: w.update.name, updateTime: ut, fields: w.update.fields };
      return { ok: true, status: 200, json: async () => ({ writeResults: [{ updateTime: ut }] }) };
    }
    return { ok: false, status: 400, json: async () => ({}) };
  };

  const storeA = createFirestoreStore({ projectId: 'p', databaseId: 'd', tokenProvider: async () => 't', fetchImpl: mockFetch });
  const storeB = createFirestoreStore({ projectId: 'p', databaseId: 'd', tokenProvider: async () => 't', fetchImpl: mockFetch });
  await storeA.load();
  const waA = createWhatsAppService({ store: storeA, dryRun: false, phoneNumberId: '1', accessToken: 'EAA_REV_TEST_1', fetchImpl: async () => { throw new Error('Should NEVER call Meta!'); } });

  // Seed consent + template approval, load into stale instance B
  assert.equal((await waA.approveTemplateAsync('repair_ready', 'owner')).ok, true);
  assert.equal((await waA.updateConversationMetaAsync('201055512345', { optedIn: true, consentProof: 'test' }, 'owner')).ok, true);
  await storeB.load();
  const waB = createWhatsAppService({ store: storeB, dryRun: false, phoneNumberId: '1', accessToken: 'EAA_REV_TEST_2', fetchImpl: async () => { throw new Error('Should NEVER call Meta!'); } });
  waB.reload();

  // Case 1: Instance A revokes customer consent -> stale instance B MUST be blocked!
  assert.equal((await waA.updateConversationMetaAsync('201055512345', { optedIn: false }, 'owner')).ok, true);
  const blockedConsent = await waB.sendMessage({
    to: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['R-1', 'iPhone'],
  });
  assert.equal(blockedConsent.ok, false);
  assert.equal(blockedConsent.code, 'OPTED_OUT');

  // Restore consent, revoke template approval on instance A -> stale instance B MUST be blocked!
  assert.equal((await waA.updateConversationMetaAsync('201055512345', { optedIn: true, consentProof: 're-opted' }, 'owner')).ok, true);
  assert.equal((await waA.revokeTemplateApprovalAsync('repair_ready', 'owner')).ok, true);
  const blockedTpl = await waB.sendMessage({
    to: '201055512345',
    templateKey: 'repair_ready',
    templateParams: ['R-1', 'iPhone'],
  });
  assert.equal(blockedTpl.ok, false);
  assert.equal(blockedTpl.code, 'APPROVAL_REQUIRED');
});

test('28. Final commit failure AFTER dispatch/execution returns explicit degraded failure (never ok:true) and prevents replay', async () => {
  let remoteDoc = null;
  let ver = 0;
  let commitCount = 0;
  let failOnCommitNum = -1;

  const mockFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET' && !url.includes(':commit')) {
      if (!remoteDoc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => remoteDoc };
    }
    if (method === 'POST' && url.includes(':commit')) {
      commitCount += 1;
      if (commitCount === failOnCommitNum) {
        return { ok: false, status: 503, json: async () => ({ error: { message: 'final commit failed' } }) };
      }
      const { writes } = JSON.parse(init.body);
      const w = writes[0];
      ver += 1;
      const ut = `2026-12-30T17:10:${String(ver).padStart(2, '0')}.000Z`;
      remoteDoc = { name: w.update.name, updateTime: ut, fields: w.update.fields };
      return { ok: true, status: 200, json: async () => ({ writeResults: [{ updateTime: ut }] }) };
    }
    return { ok: false, status: 400, json: async () => ({}) };
  };

  // Part A: WhatsApp send final commit fails
  const storeWA = createFirestoreStore({ projectId: 'p', databaseId: 'd', tokenProvider: async () => 't', fetchImpl: mockFetch });
  await storeWA.load();
  let metaCalls = 0;
  const wa = createWhatsAppService({
    store: storeWA,
    dryRun: false,
    phoneNumberId: '1',
    accessToken: 'EAA_FINAL_FAIL_TEST',
    fetchImpl: async () => {
      metaCalls += 1;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.FINALFAIL.1' }] }) };
    },
  });
  await wa.approveTemplateAsync('owner_evening_report', 'owner'); // commit #1
  failOnCommitNum = commitCount + 2; // let reservation (#2) succeed, fail final commit (#3)

  const sendRes = await wa.sendMessage({
    to: '201080130059',
    templateKey: 'owner_evening_report',
    templateParams: ['2026-12-30', 'summary'],
    isOwnerReport: true,
    reportDedupKey: 'evening:2026-12-30',
  });
  assert.equal(sendRes.ok, false);
  assert.equal(sendRes.code, 'DISPATCHED_SAVE_FAILED');
  assert.equal(sendRes.dispatched, true);
  assert.equal(sendRes.persisted, false);
  assert.equal(sendRes.retryable, false);
  assert.equal(metaCalls, 1);

  // Even after recovery, reservation prevents duplicate send!
  failOnCommitNum = -1;
  await storeWA.save();
  const retry = await wa.sendMessage({
    to: '201080130059',
    templateKey: 'owner_evening_report',
    templateParams: ['2026-12-30', 'summary'],
    isOwnerReport: true,
    reportDedupKey: 'evening:2026-12-30',
  });
  assert.equal(retry.ok, false);
  assert.equal(retry.code, 'ALREADY_SENT');
  assert.equal(metaCalls, 1);

  // Part B: executeWithApprovalAsync final commit fails
  const ag = createAgentService({ store: storeWA });
  const reg = await ag.registerAgentAsync({ name: 'وكيل', role: 'propose_only', scopes: ['sales', 'inventory'] });
  const apr = await ag.requestApprovalAsync(reg.apiKey, { actionType: 'update_price', contentToApprove: 'P1:10->12' });
  await ag.decideApprovalAsync(apr.approval.id, { decision: 'approve', decidedBy: 'owner' });

  let execCount = 0;
  failOnCommitNum = commitCount + 2; // let pre-exec reservation succeed, fail final audit commit
  const execRes = await ag.executeWithApprovalAsync(
    reg.apiKey,
    apr.approval.id,
    () => {
      execCount += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'P1:10->12' }
  );
  assert.equal(execRes.ok, false);
  assert.equal(execRes.code, 'EXECUTED_SAVE_FAILED');
  assert.equal(execRes.executed, true);
  assert.equal(execRes.persisted, false);
  assert.equal(execRes.retryable, false);
  assert.equal(execCount, 1);

  // Replay stays blocked after recovery!
  failOnCommitNum = -1;
  await storeWA.save();
  const execRetry = await ag.executeWithApprovalAsync(
    reg.apiKey,
    apr.approval.id,
    () => {
      execCount += 1;
      return { ok: true };
    },
    { actionType: 'update_price', content: 'P1:10->12' }
  );
  assert.equal(execRetry.ok, false);
  assert.equal(execRetry.code, 'APPROVAL_REQUIRED');
  assert.equal(execCount, 1);
});

test('29. buildScheduledReportSummary includes explicit truncation warning directly in WhatsApp message text', () => {
  const report = buildDailyReport(
    {
      sales: [{ invoiceNo: 'INV-1', createdAt: '2026-12-30T10:00:00Z', status: 'completed', total: 500 }],
      _meta: { truncated: true, truncatedCollections: ['sales', 'customers'] },
    },
    { dateKey: '2026-12-30', reportType: 'evening' }
  );
  const summary = buildScheduledReportSummary(report);
  assert.match(summary, /تحذير نقص بيانات/);
  assert.match(summary, /sales/);
  assert.ok(summary.length <= 950);
});

test('30. Fresh cloud store instance computes state byte size on load() and shows warning:true above 700KB before any write', async () => {
  let remoteDoc = null;
  const mockFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET' && !url.includes(':commit')) {
      if (!remoteDoc) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => remoteDoc };
    }
    if (method === 'POST' && url.includes(':commit')) {
      const { writes } = JSON.parse(init.body);
      const w = writes[0];
      remoteDoc = { name: w.update.name, updateTime: '2026-12-30T17:20:00.000Z', fields: w.update.fields };
      return { ok: true, status: 200, json: async () => ({ writeResults: [{ updateTime: remoteDoc.updateTime }] }) };
    }
    return { ok: false, status: 400, json: async () => ({}) };
  };

  const writer = createFirestoreStore({ projectId: 'p', databaseId: 'd', tokenProvider: async () => 't', fetchImpl: mockFetch });
  await writer.load();
  for (let i = 0; i < 150; i += 1) {
    writer.getState().whatsapp.conversations[`20100000${String(i).padStart(4, '0')}`] = {
      id: `c_${i}`,
      phone: `20100000${String(i).padStart(4, '0')}`,
      contactName: 'عميل',
      status: 'open',
      assignedTo: '',
      linkedCustomerId: '',
      optedIn: false,
      optedOut: false,
      needsReply: false,
      urgent: false,
      matchedUrgentKeywords: [],
      messages: [
        { id: `m_${i}`, direction: 'in', type: 'text', text: 'س'.repeat(2500), status: 'received', at: '2026-12-30T10:00:00Z' },
      ],
    };
  }
  assert.equal((await writer.save()).ok, true);
  assert.equal(writer.getSizeInfo().warning, true);

  // Brand-new reader instance (zero writes!) MUST immediately show bytes >= 700KB & warning:true
  const reader = createFirestoreStore({ projectId: 'p', databaseId: 'd', tokenProvider: async () => 't', fetchImpl: mockFetch });
  await reader.load();
  const info = reader.getSizeInfo();
  assert.ok(info.bytes >= 700_000, `Expected >= 700000 bytes on load, got ${info.bytes}`);
  assert.equal(info.warning, true);
});





