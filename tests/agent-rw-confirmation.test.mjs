import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createPersistentStore, DEFAULT_STATE } from '../server/persistentStore.js';
import {
  createAgentService,
  computeProposalFingerprint,
  BANNED_APPROVAL_ACTION_TYPES,
} from '../server/agentService.js';
import { createWhatsAppService } from '../server/whatsappService.js';
import { createPhase1Executor } from '../server/phase1Executors.js';

function makeTempStorePath(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `oma-rw-${name}-`));
  return path.join(dir, 'state.json');
}

function makeMockAsyncStore(initial = DEFAULT_STATE()) {
  let remote = structuredClone(initial);
  let failSave = false;
  let failCount = 0;
  let failAfter = Infinity;
  let saveCalls = 0;
  let local = structuredClone(remote);
  let lastSaveError = null;
  let txChain = Promise.resolve();

  return {
    setFailSave(v) {
      failSave = v;
    },
    setFailAfter(n) {
      failAfter = n;
      failCount = 0;
    },
    getRemote: () => remote,
    getState: () => local,
    isDegraded: () => Boolean(lastSaveError),
    getLastSaveError: () => lastSaveError,
    async load() {
      local = structuredClone(remote);
      return { ok: true };
    },
    save() {
      throw new Error('Use runAtomic on async store');
    },
    runAtomic(mutator) {
      const run = async () => {
        saveCalls += 1;
        const working = structuredClone(remote);
        const res = await mutator(working);
        if (res?.abort) return res;
        if (failSave || failCount >= failAfter) {
          failCount += 1;
          lastSaveError = 'Simulated Firestore 503';
          return { ok: false, status: 503, code: 'SAVE_FAILED', error: 'فشل الحفظ السحابي' };
        }
        failCount += 1;
        lastSaveError = null;
        remote = structuredClone(working);
        local = structuredClone(remote);
        return { ok: true, ...res };
      };
      const p = txChain.then(run, run);
      txChain = p.catch(() => {});
      return p;
    },
    getSaveCalls: () => saveCalls,
  };
}

test('1. Sales-only agent cannot see treasury, debts, costs/profit, or sensitive customer PII', () => {
  const file = makeTempStorePath('scope');
  const store = createPersistentStore(file);
  const ag = createAgentService({ store });
  const { apiKey } = ag.registerAgent({ name: 'sales-only', scopes: ['sales'] });

  const nowIso = '2026-12-30T12:00:00.000Z';
  const res = ag.readDailyReport(
    apiKey,
    {
      sales: [
        {
          id: 's1',
          invoiceNo: 'INV-101',
          createdAt: nowIso,
          total: 1000,
          subtotal: 1500,
          discount: 500,
          paidAmount: 1000,
          costTotal: 650,
          profit: 350,
          customerName: 'عميل سري للغاية',
          status: 'completed',
        },
      ],
      transactions: [{ id: 't1', walletName: 'خزينة المحل', amount: 5000, direction: 'in', type: 'deposit', createdAt: nowIso }],
      customers: [{ id: 'c1', name: 'أحمد علي', balance: 9999 }],
    },
    { dateKey: '2026-12-30', now: Date.parse(nowIso) }
  );

  assert.equal(res.ok, true);
  assert.equal(res.report.timeZone, 'Africa/Cairo');
  assert.equal(res.report.sales.total, 1000);
  assert.equal('costTotal' in res.report.sales, false);
  assert.equal('profit' in res.report.sales, false);
  assert.equal(res.report.treasury, undefined);
  assert.equal(res.report.debts, undefined);
  assert.equal(res.report.anomalies.largeDiscounts[0].customerName, undefined);
});

test('2. Banned Phase 1 ops, extra unknown fields, unapproved, rejected, and expired proposals are ALL blocked', async () => {
  const file = makeTempStorePath('bans');
  const store = createPersistentStore(file);
  let clockMs = Date.parse('2026-12-30T12:00:00.000Z');
  const ag = createAgentService({ store, now: () => clockMs });
  const executor = createPhase1Executor({ store, now: () => clockMs });
  const { apiKey } = ag.registerAgent({ name: 'proposer', scopes: ['sales', 'inventory'], role: 'propose_only' });

  // All explicitly banned Phase 1 action types must fail with 403 BANNED_ACTION_TYPE
  for (const banned of BANNED_APPROVAL_ACTION_TYPES) {
    const r = ag.requestApproval(apiKey, { actionType: banned, contentToApprove: 'bad' });
    assert.equal(r.ok, false, `Expected ${banned} to be blocked`);
    assert.equal(r.status, 403);
    assert.equal(r.code, 'BANNED_ACTION_TYPE');
  }

  // Extra top-level field rejected
  const extraTop = ag.requestApproval(apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة',
    payload: { title: 'متابعة' },
    evilField: true,
  });
  assert.equal(extraTop.ok, false);
  assert.equal(extraTop.code, 'EXTRA_FIELDS_NOT_ALLOWED');

  // Extra payload field rejected
  const extraInner = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    contentToApprove: 'P1',
    payload: { productId: 'p1', newPrice: 200, costPrice: 10 },
  });
  assert.equal(extraInner.ok, false);
  assert.equal(extraInner.code, 'EXTRA_FIELDS_NOT_ALLOWED');

  // Unapproved proposal cannot execute
  const pPending = ag.requestApproval(apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'متابعة عميل',
    payload: { title: 'متابعة عميل', customerId: 'c1' },
  });
  assert.equal(pPending.ok, true);
  const execUnapproved = await ag.executeApprovedByOwnerAsync(pPending.approval.id, { executor });
  assert.equal(execUnapproved.ok, false);
  assert.equal(execUnapproved.code, 'APPROVAL_REQUIRED');

  // Rejected proposal cannot execute
  const decRej = ag.decideApproval(pPending.approval.id, { decision: 'reject', decidedBy: 'ahmed' });
  assert.equal(decRej.ok, true);
  const execRejected = await ag.executeApprovedByOwnerAsync(pPending.approval.id, { executor });
  assert.equal(execRejected.ok, false);
  assert.equal(execRejected.code, 'APPROVAL_REJECTED');

  // Expired proposal cannot be decided OR executed
  const pShort = ag.requestApproval(apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة قصيرة',
    expiresInMinutes: 2,
    payload: { title: 'مهمة قصيرة' },
  });
  assert.equal(pShort.ok, true);
  clockMs += 5 * 60_000; // advance 5 minutes
  const decExp = ag.decideApproval(pShort.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  assert.equal(decExp.ok, false);
  assert.equal(decExp.code, 'APPROVAL_EXPIRED');
  const execExp = await ag.executeApprovedByOwnerAsync(pShort.approval.id, { executor });
  assert.equal(execExp.ok, false);
  assert.equal(execExp.code, 'APPROVAL_EXPIRED');
});

test('3. Tampering with ANY field after owner approval breaks proposalFingerprint and blocks execution', async () => {
  const file = makeTempStorePath('tamper');
  const store = createPersistentStore(file);
  const ag = createAgentService({ store });
  const executor = createPhase1Executor({ store });
  const { apiKey } = ag.registerAgent({ name: 'price-bot', scopes: ['inventory'] });

  const req = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    targetType: 'product',
    targetId: 'prod-123',
    beforeValues: { retailPrice: 100 },
    afterValues: { retailPrice: 120 },
    reason: 'تعديل سعر سوقي',
    contentToApprove: 'prod-123: 100 -> 120',
    payload: { productId: 'prod-123', oldPrice: 100, newPrice: 120 },
  });
  assert.equal(req.ok, true);
  assert.equal(req.approval.proposalFingerprint, computeProposalFingerprint(req.approval));

  ag.decideApproval(req.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  // Simulate post-approval tamper directly in store
  store.getState().agent.approvals[req.approval.id].payload.newPrice = 9999;
  store.save();
  ag.reload();

  let ran = false;
  const blocked = await ag.executeApprovedByOwnerAsync(req.approval.id, {
    executor: async (rec) => {
      ran = true;
      return executor(rec);
    },
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'FINGERPRINT_MISMATCH');
  assert.equal(ran, false);
});

test('4 & 5. Approved update_price runs ONCE across retries, restarts, and concurrent instances and logs before/after', async () => {
  const shared = makeMockAsyncStore();
  const agA = createAgentService({ store: shared });
  const agB = createAgentService({ store: shared });
  let liveWrites = 0;
  const erpPriceWriter = async () => {
    liveWrites += 1;
    return { ok: true };
  };
  const execA = createPhase1Executor({ store: shared, erpPriceWriter });
  const execB = createPhase1Executor({ store: shared, erpPriceWriter });

  const reg = await agA.registerAgentAsync({ name: 'pricing', scopes: ['inventory'] });
  const prop = await agA.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    targetType: 'product',
    targetId: 'prod-55',
    beforeValues: { retailPrice: 500 },
    afterValues: { retailPrice: 550 },
    impactSummary: 'زيادة 50 ج.م على صنف واحد',
    idempotencyKey: 'idem-price-55',
    contentToApprove: 'prod-55:500->550',
    payload: { productId: 'prod-55', oldPrice: 500, newPrice: 550 },
  });
  assert.equal(prop.ok, true);
  await agA.decideApprovalAsync(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  // Concurrent execution from two instances -> ONLY ONE succeeds!
  const [r1, r2] = await Promise.all([
    agA.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor: execA }),
    agB.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor: execB }),
  ]);
  const oks = [r1, r2].filter((r) => r.ok);
  assert.equal(oks.length, 1);
  assert.equal(liveWrites, 1);

  // Replay after "restart" (fresh service instance) -> blocked!
  const agRestart = createAgentService({ store: shared });
  await shared.load();
  agRestart.reload();
  const replay = await agRestart.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor: execA });
  assert.equal(replay.ok, false);
  assert.equal(liveWrites, 1);

  const logs = agRestart.getPriceChangeLog();
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0].beforeValues, { retailPrice: 500 });
  assert.deepEqual(logs[0].afterValues, { retailPrice: 550 });
  assert.ok(logs[0].docRef.startsWith('PRC-'));
});

test('6. Approved create_draft_purchase NEVER alters inventory, supplier balance, or treasury', async () => {
  const file = makeTempStorePath('draft-po');
  const store = createPersistentStore(file);
  const ag = createAgentService({ store });
  const executor = createPhase1Executor({ store });
  const { apiKey } = ag.registerAgent({ name: 'buyer', scopes: ['purchases', 'inventory'] });

  const prop = ag.requestApproval(apiKey, {
    actionType: 'create_draft_purchase',
    targetType: 'supplier',
    targetId: 'sup-9',
    contentToApprove: 'مسودة شراء 10 كابلات',
    payload: {
      supplierId: 'sup-9',
      supplierName: 'مورد الإكسسوار',
      items: [{ productId: 'p1', sku: 'SKU-1', name: 'كابل تايب سي', qty: 10, unitPrice: 40 }],
    },
  });
  ag.decideApproval(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  const exec = await ag.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor });
  assert.equal(exec.ok, true);
  assert.equal(exec.result.affectsInventory, false);
  assert.equal(exec.result.affectsAccounts, false);
  const drafts = ag.getDraftPurchases();
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].status, 'draft_pending_erp_approval');
  assert.equal(drafts[0].expectedTotal, 400);
  assert.equal(drafts[0].affectsInventory, false);
  assert.equal(drafts[0].affectsSupplierBalance, false);
  assert.equal(drafts[0].affectsTreasury, false);
});

test('7. Approved WhatsApp send blocks opted-out (STOP) customers AND free text outside 24h window', async () => {
  const shared = makeMockAsyncStore();
  let nowMs = Date.parse('2026-12-30T12:00:00.000Z');
  const ag = createAgentService({ store: shared, now: () => nowMs });
  const wa = createWhatsAppService({
    store: shared,
    dryRun: true,
    now: () => nowMs,
    approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
  });
  const executor = createPhase1Executor({ store: shared, whatsappService: wa, now: () => nowMs });
  const reg = await ag.registerAgentAsync({ name: 'wa-bot', scopes: ['whatsapp'] });

  // Customer A opted in then sent STOP (opted out)
  await wa.updateConversationMetaAsync('201011112222', { optedIn: true }, 'owner');
  await wa.ingestWebhookAsync({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: 'wamid.STOP.1',
                  from: '201011112222',
                  timestamp: String(Math.floor(nowMs / 1000)),
                  type: 'text',
                  text: { body: 'STOP' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const stopProp = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'send_text',
    targetPhone: '201011112222',
    contentToApprove: 'رسالة بعد الإيقاف',
    payload: { to: '201011112222', text: 'رسالة بعد الإيقاف' },
  });
  await ag.decideApprovalAsync(stopProp.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  const stopExec = await ag.executeApprovedByOwnerAsync(stopProp.approval.id, { actor: 'ahmed', executor });
  assert.equal(stopExec.ok, false);
  assert.equal(stopExec.code, 'OPTED_OUT');

  // Customer B opted in, inbound older than 24h -> free text blocked!
  await wa.updateConversationMetaAsync('201033334444', { optedIn: true }, 'owner');
  await wa.ingestWebhookAsync({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: 'wamid.OLD.1',
                  from: '201033334444',
                  timestamp: String(Math.floor((nowMs - 30 * 3600_000) / 1000)),
                  type: 'text',
                  text: { body: 'مرحبا' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const lateProp = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'send_text',
    targetPhone: '201033334444',
    contentToApprove: 'رد خارج 24 ساعة',
    payload: { to: '201033334444', text: 'رد خارج 24 ساعة' },
  });
  await ag.decideApprovalAsync(lateProp.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  const lateExec = await ag.executeApprovedByOwnerAsync(lateProp.approval.id, { actor: 'ahmed', executor });
  assert.equal(lateExec.ok, false);
  assert.equal(lateExec.code, 'OUTSIDE_24H_WINDOW');

  // Customer C opted in & within 24h window -> dry-run send SUCCEEDS once!
  await wa.updateConversationMetaAsync('201055556666', { optedIn: true }, 'owner');
  await wa.ingestWebhookAsync({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: 'wamid.FRESH.1',
                  from: '201055556666',
                  timestamp: String(Math.floor((nowMs - 2 * 3600_000) / 1000)),
                  type: 'text',
                  text: { body: 'موجود ايفون؟' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const validProp = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'send_text',
    targetPhone: '201055556666',
    contentToApprove: 'أهلاً، متاح لدينا الآن.',
    payload: { to: '201055556666', text: 'أهلاً، متاح لدينا الآن.' },
  });
  await ag.decideApprovalAsync(validProp.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  const okSend = await ag.executeApprovedByOwnerAsync(validProp.approval.id, { actor: 'ahmed', executor });
  assert.equal(okSend.ok, true);
  assert.equal(okSend.result.dryRun, true);
});

test('8. Store save failure blocks reads, proposals, and executions (fail-closed, zero false success)', async () => {
  const shared = makeMockAsyncStore();
  const ag = createAgentService({ store: shared });
  const reg = await ag.registerAgentAsync({ name: 'fail-test', scopes: ['sales'] });

  // Fail-closed read audit failure
  shared.setFailSave(true);
  const badRead = await ag.readDailyReportAsync(reg.apiKey, { sales: [] }, { dateKey: '2026-12-30' });
  assert.equal(badRead.ok, false);
  assert.equal(badRead.code, 'SAVE_FAILED');

  // Fail-closed proposal creation failure
  const badProp = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة',
    payload: { title: 'مهمة' },
  });
  assert.equal(badProp.ok, false);
  assert.equal(badProp.code, 'SAVE_FAILED');

  // Recover to create & approve, then fail final save after execution -> EXECUTED_SAVE_FAILED, retryable:false!
  shared.setFailSave(false);
  const prop = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة نهائية',
    payload: { title: 'مهمة نهائية' },
  });
  await ag.decideApprovalAsync(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  shared.setFailAfter(1); // reservation succeeds (call 1), executor + final commit fail
  let ranCount = 0;
  const degraded = await ag.executeApprovedByOwnerAsync(prop.approval.id, {
    actor: 'ahmed',
    executor: async () => {
      ranCount += 1;
      return { ok: true, docRef: 'TSK-1' };
    },
  });
  assert.equal(degraded.ok, false);
  assert.equal(degraded.code, 'EXECUTED_SAVE_FAILED');
  assert.equal(degraded.retryable, false);
  assert.equal(ranCount, 1);
});

test('9 & 10. Revoking key blocks reads & writes immediately across instances; zero secrets leak', async () => {
  const shared = makeMockAsyncStore();
  const agA = createAgentService({ store: shared });
  const agB = createAgentService({ store: shared });
  const reg = await agA.registerAgentAsync({ name: 'revoke-me', scopes: ['sales'] });
  const rawKey = reg.apiKey;

  // Instance B can authenticate before revocation
  assert.equal((await agB.authenticateAsync(rawKey)).ok, true);

  // Revoke on instance A -> instance B is IMMEDIATELY blocked on read & proposal!
  const rev = await agA.revokeAgentKeyAsync(reg.agent.id, 'ahmed');
  assert.equal(rev.ok, true);

  assert.equal((await agB.authenticateAsync(rawKey)).ok, false);
  assert.equal((await agB.readDailyReportAsync(rawKey, { sales: [] })).ok, false);
  assert.equal(
    (
      await agB.requestApprovalAsync(rawKey, {
        actionType: 'create_internal_task',
        contentToApprove: 'مهمة',
        payload: { title: 'مهمة' },
      })
    ).ok,
    false
  );

  // Verify raw API key NEVER leaks in agents list, approvals, notifications, or audit log
  const dump = JSON.stringify({
    agents: agB.getAgents(),
    approvals: agB.getApprovals(),
    notifications: agB.getNotifications(),
    audit: agB.getAuditLog(),
  });
  assert.equal(dump.includes(rawKey), false);
});
