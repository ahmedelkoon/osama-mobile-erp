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
  const { apiKey } = ag.registerAgent({ name: 'price-bot', role: 'propose_only', scopes: ['inventory'] });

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

  const reg = await agA.registerAgentAsync({ name: 'pricing', role: 'propose_only', scopes: ['inventory'] });
  const prop = await agA.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    targetType: 'product',
    targetId: 'prod-55',
    beforeValues: { retailPrice: 500 },
    afterValues: { retailPrice: 550 },
    idempotencyKey: 'idem-price-55',
    contentToApprove: 'prod-55:500->550',
    payload: { productId: 'prod-55', oldPrice: 500, newPrice: 550 },
  });
  assert.equal(prop.ok, true);
  assert.match(prop.approval.impactSummary, /50/);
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
  const { apiKey } = ag.registerAgent({ name: 'buyer', role: 'propose_only', scopes: ['purchases', 'inventory'] });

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
  assert.equal(exec.result.storageTarget, 'agent_state_staging');
  assert.equal(exec.result.syncedToErp, false);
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
  const reg = await ag.registerAgentAsync({ name: 'wa-bot', role: 'propose_only', scopes: ['whatsapp'] });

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
  const reg = await ag.registerAgentAsync({ name: 'fail-test', role: 'propose_only', scopes: ['sales'] });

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
  const reg = await agA.registerAgentAsync({ name: 'revoke-me', role: 'propose_only', scopes: ['sales'] });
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

test('11. read_only agent cannot propose writes; propose_only sales-only cannot propose update_price', () => {
  const store = createPersistentStore(makeTempStorePath('role-scope'));
  const ag = createAgentService({ store });

  const ro = ag.registerAgent({ name: 'reader', scopes: ['sales', 'inventory', 'whatsapp'] }); // default role = read_only
  assert.equal(ro.agent.role, 'read_only');
  const roPrice = ag.requestApproval(ro.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'p1:10->20',
    payload: { productId: 'p1', oldPrice: 10, newPrice: 20 },
  });
  assert.equal(roPrice.ok, false);
  assert.equal(roPrice.status, 403);
  assert.equal(roPrice.code, 'ROLE_CANNOT_PROPOSE');

  const roTask = ag.requestApproval(ro.apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة',
    payload: { title: 'مهمة' },
  });
  assert.equal(roTask.ok, false);
  assert.equal(roTask.status, 403);
  assert.equal(roTask.code, 'ROLE_CANNOT_PROPOSE');

  const salesProposer = ag.registerAgent({ name: 'sales-proposer', role: 'propose_only', scopes: ['sales'] });
  const deniedPrice = ag.requestApproval(salesProposer.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'p1:10->20',
    payload: { productId: 'p1', oldPrice: 10, newPrice: 20 },
  });
  assert.equal(deniedPrice.ok, false);
  assert.equal(deniedPrice.status, 403);
  assert.equal(deniedPrice.code, 'SCOPE_DENIED');

  const deniedPo = ag.requestApproval(salesProposer.apiKey, {
    actionType: 'create_draft_purchase',
    contentToApprove: 'PO',
    payload: { items: [{ name: 'Item', qty: 2, unitPrice: 10 }] },
  });
  assert.equal(deniedPo.ok, false);
  assert.equal(deniedPo.status, 403);
  assert.equal(deniedPo.code, 'SCOPE_DENIED');

  const deniedWa = ag.requestApproval(salesProposer.apiKey, {
    actionType: 'send_text',
    targetPhone: '201055556666',
    contentToApprove: 'hi',
    payload: { to: '201055556666', text: 'hi' },
  });
  assert.equal(deniedWa.ok, false);
  assert.equal(deniedWa.status, 403);
  assert.equal(deniedWa.code, 'SCOPE_DENIED');
});

test('12. Missing proposalFingerprint AND tampered previewText/impactSummary are strictly blocked', async () => {
  const store = createPersistentStore(makeTempStorePath('fp-strict'));
  const ag = createAgentService({ store });
  const { apiKey } = ag.registerAgent({ name: 'proposer', role: 'propose_only', scopes: ['inventory'] });

  // Case A: legacy record with missing fingerprint
  const pLegacy = ag.requestApproval(apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة أصلية',
    payload: { title: 'مهمة أصلية' },
  });
  assert.equal(pLegacy.ok, true);
  delete store.getState().agent.approvals[pLegacy.approval.id].proposalFingerprint;
  store.save();
  ag.reload();

  const decMissing = ag.decideApproval(pLegacy.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  assert.equal(decMissing.ok, false);
  assert.equal(decMissing.code, 'FINGERPRINT_MISMATCH');

  // Force approved status directly to verify execute path ALSO rejects missing fingerprint
  store.getState().agent.approvals[pLegacy.approval.id].status = 'approved';
  store.getState().agent.approvals[pLegacy.approval.id].decidedBy = 'ahmed';
  store.save();
  ag.reload();
  const execMissing = await ag.executeApprovedByOwnerAsync(pLegacy.approval.id, {
    executor: async () => ({ ok: true }),
  });
  assert.equal(execMissing.ok, false);
  assert.equal(execMissing.code, 'FINGERPRINT_MISMATCH');

  // Case B: tampered previewText after approval
  const pPrev = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    contentToApprove: 'p1:100->110',
    payload: { productId: 'p1', oldPrice: 100, newPrice: 110 },
  });
  assert.equal(pPrev.ok, true);
  ag.decideApproval(pPrev.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  store.getState().agent.approvals[pPrev.approval.id].previewText = 'خصم 90%!!';
  store.save();
  ag.reload();
  const execPrev = await ag.executeApprovedByOwnerAsync(pPrev.approval.id, {
    executor: async () => ({ ok: true }),
  });
  assert.equal(execPrev.ok, false);
  assert.equal(execPrev.code, 'FINGERPRINT_MISMATCH');

  // Case C: tampered impactSummary after approval
  const pImp = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    contentToApprove: 'p2:100->110',
    payload: { productId: 'p2', oldPrice: 100, newPrice: 110 },
  });
  assert.equal(pImp.ok, true);
  ag.decideApproval(pImp.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  store.getState().agent.approvals[pImp.approval.id].impactSummary = 'أثر صفري';
  store.save();
  ag.reload();
  const execImp = await ag.executeApprovedByOwnerAsync(pImp.approval.id, {
    executor: async () => ({ ok: true }),
  });
  assert.equal(execImp.ok, false);
  assert.equal(execImp.code, 'FINGERPRINT_MISMATCH');
});

test('13. Revoking agent key AFTER approval blocks pending execution and verifyApprovalRecord', async () => {
  const shared = makeMockAsyncStore();
  const ag = createAgentService({ store: shared });
  const reg = await ag.registerAgentAsync({ name: 'temp-bot', role: 'propose_only', scopes: ['inventory'] });
  const prop = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'p9:100->150',
    payload: { productId: 'p9', oldPrice: 100, newPrice: 150 },
  });
  assert.equal(prop.ok, true);
  await ag.decideApprovalAsync(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  // Before revocation, verifier returns true (for non-send call without ctx)
  assert.equal(ag.verifyApprovalRecord(prop.approval.id), true);

  // Revoke AFTER approval
  const rev = await ag.revokeAgentKeyAsync(reg.agent.id, 'ahmed');
  assert.equal(rev.ok, true);

  // Verifier AND executor must BOTH block execution
  assert.equal(ag.verifyApprovalRecord(prop.approval.id), false);
  let executed = false;
  const execRes = await ag.executeApprovedByOwnerAsync(prop.approval.id, {
    actor: 'ahmed',
    executor: async () => {
      executed = true;
      return { ok: true };
    },
  });
  assert.equal(execRes.ok, false);
  assert.equal(execRes.status, 403);
  assert.equal(execRes.code, 'AGENT_KEY_REVOKED');
  assert.equal(executed, false);
});

test('14. update_price without real erpPriceWriter returns 503 ERP_PRICE_WRITER_NOT_CONFIGURED (never executed/ok)', async () => {
  const store = createPersistentStore(makeTempStorePath('no-writer'));
  const ag = createAgentService({ store });
  const executorNoWriter = createPhase1Executor({ store }); // no erpPriceWriter!
  const { apiKey } = ag.registerAgent({ name: 'price-bot', role: 'propose_only', scopes: ['inventory'] });

  const prop = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    beforeValues: { retailPrice: 200 },
    afterValues: { retailPrice: 250 },
    contentToApprove: 'p1:200->250',
    payload: { productId: 'p1', oldPrice: 200, newPrice: 250 },
  });
  assert.equal(prop.ok, true);
  ag.decideApproval(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  const res = await ag.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor: executorNoWriter });
  assert.equal(res.ok, false);
  assert.equal(res.result.code, 'ERP_PRICE_WRITER_NOT_CONFIGURED');
  assert.equal(res.result.appliedLive, false);
  assert.equal(store.getState().agent.approvals[prop.approval.id].status, 'failed');
  assert.equal(ag.getPriceChangeLog().length, 0);
});

test('15. Sync file store save failure rolls back memory cleanly (no stuck reservation) and succeeds after recovery', async () => {
  const store = createPersistentStore(makeTempStorePath('sync-fail'));
  const origSave = store.save.bind(store);
  let shouldFail = false;
  store.save = () => {
    if (shouldFail) return { ok: false, error: 'Simulated disk error' };
    return origSave();
  };

  const ag = createAgentService({ store });

  // registerAgent rollback
  shouldFail = true;
  const regFail = ag.registerAgent({ name: 'ghost', role: 'propose_only', scopes: ['inventory'] });
  assert.equal(regFail.ok, false);
  assert.equal(regFail.code, 'SAVE_FAILED');
  assert.equal(ag.getAgents().length, 0);
  assert.equal(ag.getAuditLog().length, 0);

  // Recover & register
  shouldFail = false;
  const reg = ag.registerAgent({ name: 'real', role: 'propose_only', scopes: ['inventory'] });
  assert.equal(reg.ok, true);

  // requestApproval rollback (clears approval, audit, notifications)
  shouldFail = true;
  const propFail = ag.requestApproval(reg.apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة فاشلة',
    payload: { title: 'مهمة فاشلة' },
  });
  assert.equal(propFail.ok, false);
  assert.equal(propFail.code, 'SAVE_FAILED');
  assert.equal(ag.getApprovals().length, 0);
  assert.equal(ag.getNotifications().length, 0);

  // Recover & propose
  shouldFail = false;
  const prop = ag.requestApproval(reg.apiKey, {
    actionType: 'create_internal_task',
    contentToApprove: 'مهمة حقيقية',
    payload: { title: 'مهمة حقيقية' },
  });
  assert.equal(prop.ok, true);

  // decideApproval rollback (leaves status pending & decidedBy empty)
  shouldFail = true;
  const decFail = ag.decideApproval(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  assert.equal(decFail.ok, false);
  assert.equal(decFail.code, 'SAVE_FAILED');
  const recAfterDecFail = store.getState().agent.approvals[prop.approval.id];
  assert.equal(recAfterDecFail.status, 'pending');
  assert.equal(recAfterDecFail.decidedBy, '');

  // Recover & approve
  shouldFail = false;
  assert.equal(ag.decideApproval(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' }).ok, true);

  // revokeAgentKey rollback
  shouldFail = true;
  const revFail = ag.revokeAgentKey(reg.agent.id, 'ahmed');
  assert.equal(revFail.ok, false);
  assert.equal(revFail.code, 'SAVE_FAILED');
  assert.equal(ag.authenticate(reg.apiKey).ok, true);

  // Pre-execution reservation save failure MUST roll back memory so retry succeeds!
  const exec = createPhase1Executor({ store });
  const execFail = await ag.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor: exec });
  assert.equal(execFail.ok, false);
  assert.equal(execFail.code, 'SAVE_FAILED');
  const recAfterResFail = store.getState().agent.approvals[prop.approval.id];
  assert.equal(recAfterResFail.status, 'approved');
  assert.equal(recAfterResFail.consumedAt, '');

  // Recover & retry -> succeeds cleanly and marks staging target explicitly!
  shouldFail = false;
  const execOk = await ag.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor: exec });
  assert.equal(execOk.ok, true);
  assert.equal(execOk.result.storageTarget, 'agent_state_staging');
  assert.equal(execOk.result.syncedToErp, false);
});

test('16. Executor exception converts to explicit 500 EXECUTOR_EXCEPTION with structured audit and notification', async () => {
  const store = createPersistentStore(makeTempStorePath('exec-throw'));
  const ag = createAgentService({ store });
  const { apiKey } = ag.registerAgent({ name: 'bot', role: 'propose_only', scopes: ['inventory'] });
  const prop = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    beforeValues: { retailPrice: 100 },
    afterValues: { retailPrice: 120 },
    contentToApprove: 'p1:100->120',
    payload: { productId: 'p1', oldPrice: 100, newPrice: 120 },
  });
  ag.decideApproval(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  const res = await ag.executeApprovedByOwnerAsync(prop.approval.id, {
    actor: 'ahmed',
    executor: async () => {
      throw new Error(`boom secret=${apiKey}`);
    },
  });
  assert.equal(res.ok, false);
  assert.equal(res.result.code, 'EXECUTOR_EXCEPTION');
  assert.equal(res.result.status, 500);
  assert.equal(store.getState().agent.approvals[prop.approval.id].status, 'failed');

  const execAudit = ag.getAuditLog().find((e) => e.action === 'phase1_executed_failed');
  assert.ok(execAudit);
  assert.equal(execAudit.detail.includes(apiKey), false); // secret redacted!
  const parsed = JSON.parse(execAudit.detail);
  assert.equal(parsed.approvalId, prop.approval.id);
  assert.equal(parsed.actionType, 'update_price');
  assert.equal(parsed.decidedBy, 'ahmed');
  assert.ok(parsed.decidedAt);
  assert.equal(parsed.fp.length, 16);
  assert.deepEqual(parsed.before, { retailPrice: 100 });
  assert.deepEqual(parsed.after, { retailPrice: 120 });

  const failNotif = ag.getNotifications().find((n) => n.type === 'execution_failed');
  assert.ok(failNotif);
});

test('17. Deep nested validation rejects extra item keys, nested costPrice, display mismatch, and bad conv status', () => {
  const store = createPersistentStore(makeTempStorePath('deep-val'));
  const ag = createAgentService({ store });
  const { apiKey } = ag.registerAgent({ name: 'deep', role: 'propose_only', scopes: ['inventory', 'purchases', 'whatsapp'] });

  // Nested costPrice inside update_price.items[]
  const nestedCost = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    contentToApprove: 'batch',
    payload: { items: [{ productId: 'p1', oldPrice: 10, newPrice: 20, costPrice: 5 }] },
  });
  assert.equal(nestedCost.ok, false);
  assert.equal(nestedCost.status, 403);
  assert.equal(nestedCost.code, 'BANNED_ACTION_TYPE');

  // Nested extra key inside update_price.items[]
  const nestedExtra = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    contentToApprove: 'batch',
    payload: { items: [{ productId: 'p1', oldPrice: 10, newPrice: 20, rogueKey: 'x' }] },
  });
  assert.equal(nestedExtra.ok, false);
  assert.equal(nestedExtra.code, 'EXTRA_FIELDS_NOT_ALLOWED');

  // Display vs payload mismatch (afterValues !== newPrice)
  const dispMismatch = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    beforeValues: { retailPrice: 100 },
    afterValues: { retailPrice: 105 },
    contentToApprove: 'p1:100->999',
    payload: { productId: 'p1', oldPrice: 100, newPrice: 999 },
  });
  assert.equal(dispMismatch.ok, false);
  assert.equal(dispMismatch.code, 'DISPLAY_PAYLOAD_MISMATCH');

  // Draft PO expectedTotal mismatch & nested extra key & non-positive qty
  const poExtra = ag.requestApproval(apiKey, {
    actionType: 'create_draft_purchase',
    contentToApprove: 'PO',
    payload: { items: [{ name: 'A', qty: 2, unitPrice: 50, extra: 1 }] },
  });
  assert.equal(poExtra.ok, false);
  assert.equal(poExtra.code, 'EXTRA_FIELDS_NOT_ALLOWED');

  const poBadQty = ag.requestApproval(apiKey, {
    actionType: 'create_draft_purchase',
    contentToApprove: 'PO',
    payload: { items: [{ name: 'A', qty: 0, unitPrice: 50 }] },
  });
  assert.equal(poBadQty.ok, false);
  assert.equal(poBadQty.code, 'INVALID_PURCHASE_ITEMS');

  const poTotalMismatch = ag.requestApproval(apiKey, {
    actionType: 'create_draft_purchase',
    contentToApprove: 'PO',
    payload: { items: [{ name: 'A', qty: 2, unitPrice: 50 }], expectedTotal: 999 },
  });
  assert.equal(poTotalMismatch.ok, false);
  assert.equal(poTotalMismatch.code, 'DISPLAY_PAYLOAD_MISMATCH');

  // Invalid update_conversation_meta status & non-boolean needsReply
  const badStatus = ag.requestApproval(apiKey, {
    actionType: 'update_conversation_meta',
    contentToApprove: 'meta',
    payload: { phone: '201055556666', status: 'opted_in_override' },
  });
  assert.equal(badStatus.ok, false);
  assert.equal(badStatus.code, 'INVALID_CONV_STATUS');

  const badNeeds = ag.requestApproval(apiKey, {
    actionType: 'update_conversation_meta',
    contentToApprove: 'meta',
    payload: { phone: '201055556666', status: 'open', needsReply: 'yes' },
  });
  assert.equal(badNeeds.ok, false);
  assert.equal(badNeeds.code, 'INVALID_PAYLOAD');
});

test('18. Free display objects, misleading previewText/impactSummary, and mismatched batch display are rejected', () => {
  const store = createPersistentStore(makeTempStorePath('display-lock'));
  const ag = createAgentService({ store });
  const { apiKey } = ag.registerAgent({ name: 'disp', role: 'propose_only', scopes: ['inventory', 'purchases'] });

  // Free impact object rejected on ANY action
  const freeImpact = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    impact: { note: 'fake harmless change' },
    contentToApprove: 'p1:100->500',
    payload: { productId: 'p1', oldPrice: 100, newPrice: 500 },
  });
  assert.equal(freeImpact.ok, false);
  assert.equal(freeImpact.code, 'FREE_DISPLAY_OBJECT_NOT_ALLOWED');

  // beforeValues / afterValues rejected on non-price actions
  const freePoBefore = ag.requestApproval(apiKey, {
    actionType: 'create_draft_purchase',
    beforeValues: { balance: 0 },
    contentToApprove: 'PO',
    payload: { items: [{ name: 'A', qty: 2, unitPrice: 50 }] },
  });
  assert.equal(freePoBefore.ok, false);
  assert.equal(freePoBefore.code, 'FREE_DISPLAY_OBJECT_NOT_ALLOWED');

  // Extra key inside beforeValues on update_price
  const extraBefore = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    beforeValues: { retailPrice: 100, fakeLabel: 'cheap' },
    contentToApprove: 'p1:100->150',
    payload: { productId: 'p1', oldPrice: 100, newPrice: 150 },
  });
  assert.equal(extraBefore.ok, false);
  assert.equal(extraBefore.code, 'FREE_DISPLAY_OBJECT_NOT_ALLOWED');

  // Misleading previewText rejected
  const misleadingPreview = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    previewText: 'رفع بسيط 1 ج.م فقط',
    contentToApprove: 'p1:100->999',
    payload: { productId: 'p1', oldPrice: 100, newPrice: 999 },
  });
  assert.equal(misleadingPreview.ok, false);
  assert.equal(misleadingPreview.code, 'DISPLAY_PAYLOAD_MISMATCH');

  // Misleading impactSummary rejected on draft PO
  const misleadingImpact = ag.requestApproval(apiKey, {
    actionType: 'create_draft_purchase',
    impactSummary: 'إجمالي 10 ج.م فقط',
    contentToApprove: 'PO',
    payload: { items: [{ name: 'A', qty: 10, unitPrice: 100 }] },
  });
  assert.equal(misleadingImpact.ok, false);
  assert.equal(misleadingImpact.code, 'DISPLAY_PAYLOAD_MISMATCH');

  // Batch update_price with mismatched afterValues rejected
  const batchMismatch = ag.requestApproval(apiKey, {
    actionType: 'update_price',
    afterValues: { p1: 105 },
    contentToApprove: 'batch',
    payload: { items: [{ productId: 'p1', oldPrice: 100, newPrice: 200 }] },
  });
  assert.equal(batchMismatch.ok, false);
  assert.equal(batchMismatch.code, 'DISPLAY_PAYLOAD_MISMATCH');
});

test('19 & 20. Referential validation rejects missing/inactive/wrong-workspace entities and stops stale post-approval execution', async () => {
  const shared = makeMockAsyncStore();
  const db = {
    products: {
      p1: { ownerId: 'owner-1', retailPrice: 100, active: true },
      p_inactive: { ownerId: 'owner-1', retailPrice: 50, active: false },
      p_other: { ownerId: 'owner-2', retailPrice: 70, active: true },
    },
    customers: {
      sup1: { ownerId: 'owner-1', kind: 'supplier', active: true },
      cust1: { ownerId: 'owner-1', kind: 'customer', active: true },
    },
    appUsers: {
      u1: { ownerId: 'owner-1', active: true },
    },
    repairs: {
      r1: { ownerId: 'owner-1', active: true },
    },
  };
  const referenceResolver = async (col, id) => db[col]?.[id] || null;
  const ag = createAgentService({ store: shared, workspaceOwnerId: 'owner-1', referenceResolver });
  const reg = await ag.registerAgentAsync({ name: 'ref-bot', role: 'propose_only', scopes: ['inventory', 'purchases'] });

  // Nonexistent product
  const missProd = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'missing',
    payload: { productId: 'does_not_exist', oldPrice: 10, newPrice: 20 },
  });
  assert.equal(missProd.ok, false);
  assert.equal(missProd.code, 'REFERENCE_NOT_FOUND');

  // Inactive product
  const inactProd = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'inactive',
    payload: { productId: 'p_inactive', oldPrice: 50, newPrice: 60 },
  });
  assert.equal(inactProd.ok, false);
  assert.equal(inactProd.code, 'REFERENCE_INACTIVE');

  // Wrong workspace product
  const otherWs = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'other-ws',
    payload: { productId: 'p_other', oldPrice: 70, newPrice: 80 },
  });
  assert.equal(otherWs.ok, false);
  assert.equal(otherWs.code, 'WORKSPACE_MISMATCH');

  // Non-supplier account used as supplierId
  const badSup = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'create_draft_purchase',
    contentToApprove: 'PO',
    payload: { supplierId: 'cust1', items: [{ productId: 'p1', name: 'Item', qty: 1, unitPrice: 10 }] },
  });
  assert.equal(badSup.ok, false);
  assert.equal(badSup.code, 'INVALID_REFERENCE_KIND');

  // Valid proposal -> approve -> mutate live price BEFORE execution -> blocked with STALE_REFERENCE_DATA!
  const valid = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'p1:100->120',
    payload: { productId: 'p1', oldPrice: 100, newPrice: 120 },
  });
  assert.equal(valid.ok, true);
  await ag.decideApprovalAsync(valid.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  db.products.p1.retailPrice = 115; // price drifted after owner approval!
  let ran = false;
  const staleExec = await ag.executeApprovedByOwnerAsync(valid.approval.id, {
    actor: 'ahmed',
    executor: async () => {
      ran = true;
      return { ok: true };
    },
  });
  assert.equal(staleExec.ok, false);
  assert.equal(staleExec.code, 'STALE_REFERENCE_DATA');
  assert.equal(ran, false);
  assert.equal(shared.getState().agent.approvals[valid.approval.id].status, 'failed');
});

test('21. Legacy consumeApprovalRecord & releaseApprovalReservation fail closed on save failure and async stores', async () => {
  // Async store refusal
  const shared = makeMockAsyncStore();
  const agAsync = createAgentService({ store: shared });
  const regA = await agAsync.registerAgentAsync({ name: 'a', role: 'propose_only', scopes: ['whatsapp'] });
  const aprA = await agAsync.requestApprovalAsync(regA.apiKey, {
    actionType: 'send_text',
    targetPhone: '201055556666',
    contentToApprove: 'hi',
    payload: { to: '201055556666', text: 'hi' },
  });
  await agAsync.decideApprovalAsync(aprA.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  assert.equal(agAsync.consumeApprovalRecord(aprA.approval.id, 'm1'), false);
  assert.equal(agAsync.releaseApprovalReservation(aprA.approval.id, 'retry'), false);

  // Sync file store failure rollback
  const store = createPersistentStore(makeTempStorePath('legacy-save-fail'));
  const origSave = store.save.bind(store);
  let failSave = false;
  store.save = () => (failSave ? { ok: false, error: 'Disk full' } : origSave());

  const agSync = createAgentService({ store });
  const regS = agSync.registerAgent({ name: 's', role: 'propose_only', scopes: ['whatsapp'] });
  const aprS = agSync.requestApproval(regS.apiKey, {
    actionType: 'send_text',
    targetPhone: '201055556666',
    contentToApprove: 'hello',
    payload: { to: '201055556666', text: 'hello' },
  });
  agSync.decideApproval(aprS.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  failSave = true;
  assert.equal(agSync.consumeApprovalRecord(aprS.approval.id, 'msg-1'), false);
  const recAfterFail = store.getState().agent.approvals[aprS.approval.id];
  assert.equal(recAfterFail.status, 'approved');
  assert.equal(recAfterFail.consumedAt, '');

  // After recovery, consume succeeds
  failSave = false;
  assert.equal(agSync.consumeApprovalRecord(aprS.approval.id, 'msg-1'), true);
  assert.equal(store.getState().agent.approvals[aprS.approval.id].status, 'executed');

  // Also test releaseApprovalReservation rollback when consumedMessageId is empty
  const aprR = agSync.requestApproval(regS.apiKey, {
    actionType: 'send_text',
    targetPhone: '201055556666',
    contentToApprove: 'hello2',
    payload: { to: '201055556666', text: 'hello2' },
  });
  agSync.decideApproval(aprR.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  assert.equal(agSync.consumeApprovalRecord(aprR.approval.id, ''), true);
  failSave = true;
  assert.equal(agSync.releaseApprovalReservation(aprR.approval.id, '429'), false);
  assert.equal(store.getState().agent.approvals[aprR.approval.id].status, 'executed');
  failSave = false;
  assert.equal(agSync.releaseApprovalReservation(aprR.approval.id, '429'), true);
  assert.equal(store.getState().agent.approvals[aprR.approval.id].status, 'approved');
});

test('22. Transient approvalConsumer save failure aborts WhatsApp send immediately; retry after recovery sends ONCE only', async () => {
  const store = createPersistentStore(makeTempStorePath('wa-consume-fail'));
  const ag = createAgentService({ store });
  let consumerFailOnce = true;
  let metaCalls = 0;
  const wa = createWhatsAppService({
    store,
    dryRun: false,
    phoneNumberId: '123456',
    accessToken: 'EAA_TEST_TOKEN_CONSUME_FAIL_12345',
    approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
    approvalConsumer: (id, msgId) => {
      if (consumerFailOnce) return false;
      return ag.consumeApprovalRecord(id, msgId);
    },
    approvalReleaser: (id, reason) => ag.releaseApprovalReservation(id, reason),
    fetchImpl: async () => {
      metaCalls += 1;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.ONCE.22' }] }) };
    },
  });

  const reg = ag.registerAgent({ name: 'wa-bot', role: 'propose_only', scopes: ['whatsapp'] });
  wa.recordConsent('201055556666', true, 'ahmed');
  const prop = ag.requestApproval(reg.apiKey, {
    actionType: 'send_template',
    targetPhone: '201055556666',
    templateKey: 'repair_ready',
    templateParams: ['R-22', 'iPhone 15'],
  });
  assert.equal(prop.ok, true);
  ag.decideApproval(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });

  // First attempt: approvalConsumer returns false -> MUST abort BEFORE Meta dispatch!
  const first = await wa.sendMessage({
    to: '201055556666',
    templateKey: 'repair_ready',
    templateParams: ['R-22', 'iPhone 15'],
    approvalId: prop.approval.id,
  });
  assert.equal(first.ok, false);
  assert.equal(first.status, 503);
  assert.equal(first.code, 'APPROVAL_CONSUME_FAILED');
  assert.equal(metaCalls, 0);

  // Recover -> retry sends ONCE only
  consumerFailOnce = false;
  const second = await wa.sendMessage({
    to: '201055556666',
    templateKey: 'repair_ready',
    templateParams: ['R-22', 'iPhone 15'],
    approvalId: prop.approval.id,
  });
  assert.equal(second.ok, true);
  assert.equal(metaCalls, 1);

  // Replay MUST be rejected (still 1 Meta call total)
  const third = await wa.sendMessage({
    to: '201055556666',
    templateKey: 'repair_ready',
    templateParams: ['R-22', 'iPhone 15'],
    approvalId: prop.approval.id,
  });
  assert.equal(third.ok, false);
  assert.equal(metaCalls, 1);
});

test('23. requireReferences fails closed without resolver, rejects sku/name-only IDs, and rejects mismatched product/supplier names', async () => {
  // Missing resolver with requireReferences:true -> 503 REFERENCE_RESOLVER_REQUIRED
  const storeNoRef = createPersistentStore(makeTempStorePath('no-ref-res'));
  const agNoRef = createAgentService({ store: storeNoRef, requireReferences: true });
  const reg0 = agNoRef.registerAgent({ name: 'strict', role: 'propose_only', scopes: ['inventory', 'purchases'] });
  const blockedNoRef = await agNoRef.requestApprovalAsync(reg0.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'p1:10->20',
    payload: { productId: 'p1', oldPrice: 10, newPrice: 20 },
  });
  assert.equal(blockedNoRef.ok, false);
  assert.equal(blockedNoRef.status, 503);
  assert.equal(blockedNoRef.code, 'REFERENCE_RESOLVER_REQUIRED');

  // With resolver: reject sku-only, supplierName-only, and mismatched names/skus
  const storeRef = createPersistentStore(makeTempStorePath('strict-ref'));
  const db = {
    products: { p1: { ownerId: 'o1', sku: 'SKU-1', name: 'كابل تايب سي', retailPrice: 100, active: true } },
    customers: { sup1: { ownerId: 'o1', kind: 'supplier', name: 'مورد النور', active: true } },
  };
  const agRef = createAgentService({
    store: storeRef,
    workspaceOwnerId: 'o1',
    requireReferences: true,
    referenceResolver: async (col, id) => db[col]?.[id] || null,
  });
  const reg = agRef.registerAgent({ name: 'strict-ref', role: 'propose_only', scopes: ['inventory', 'purchases'] });

  const skuOnly = await agRef.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'sku only',
    payload: { sku: 'SKU-1', oldPrice: 100, newPrice: 120 },
  });
  assert.equal(skuOnly.ok, false);
  assert.equal(skuOnly.code, 'MISSING_REFERENCE_ID');

  const nameOnlyPo = await agRef.requestApprovalAsync(reg.apiKey, {
    actionType: 'create_draft_purchase',
    contentToApprove: 'po',
    payload: { supplierName: 'مورد النور', items: [{ productId: 'p1', name: 'كابل تايب سي', qty: 2, unitPrice: 50 }] },
  });
  assert.equal(nameOnlyPo.ok, false);
  assert.equal(nameOnlyPo.code, 'MISSING_REFERENCE_ID');

  const badProdName = await agRef.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'bad name',
    payload: { productId: 'p1', productName: 'صنف مختلف', oldPrice: 100, newPrice: 120 },
  });
  assert.equal(badProdName.ok, false);
  assert.equal(badProdName.code, 'REFERENCE_MISMATCH');

  const badSupName = await agRef.requestApprovalAsync(reg.apiKey, {
    actionType: 'create_draft_purchase',
    contentToApprove: 'po',
    payload: { supplierId: 'sup1', supplierName: 'مورد وهمي', items: [{ productId: 'p1', name: 'كابل تايب سي', qty: 2, unitPrice: 50 }] },
  });
  assert.equal(badSupName.ok, false);
  assert.equal(badSupName.code, 'REFERENCE_MISMATCH');

  const badSku = await agRef.requestApprovalAsync(reg.apiKey, {
    actionType: 'update_price',
    contentToApprove: 'bad sku',
    payload: { productId: 'p1', sku: 'SKU-999', oldPrice: 100, newPrice: 120 },
  });
  assert.equal(badSku.ok, false);
  assert.equal(badSku.code, 'REFERENCE_MISMATCH');
});

test('24. Top-level send_template templateParams are fingerprinted, mismatched dual params rejected, and exact approved params sent to Meta', async () => {
  const shared = makeMockAsyncStore();
  let capturedBody = null;
  const ag = createAgentService({ store: shared });
  const wa = createWhatsAppService({
    store: shared,
    dryRun: false,
    phoneNumberId: '123456',
    accessToken: 'EAA_TEST_TOKEN_TEMPLATE_PARAMS_12345',
    approvalVerifier: (id, ctx) => ag.verifyApprovalRecord(id, ctx),
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.TPL.24' }] }) };
    },
  });
  const executor = createPhase1Executor({ store: shared, whatsappService: wa });
  const reg = await ag.registerAgentAsync({ name: 'wa-tpl', role: 'propose_only', scopes: ['whatsapp'] });
  await wa.updateConversationMetaAsync('201055556666', { optedIn: true }, 'ahmed');

  // Dual mismatched params MUST be rejected
  const mismatch = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'send_template',
    targetPhone: '201055556666',
    templateKey: 'repair_ready',
    templateParams: ['R-1', 'iPhone'],
    payload: { to: '201055556666', templateKey: 'repair_ready', templateParams: ['R-2', 'Samsung'] },
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'DISPLAY_PAYLOAD_MISMATCH');

  // Top-level-only templateParams MUST persist into fingerprinted payload and reach Meta body verbatim!
  const prop = await ag.requestApprovalAsync(reg.apiKey, {
    actionType: 'send_template',
    targetPhone: '201055556666',
    templateKey: 'repair_ready',
    templateParams: ['R-24', 'Galaxy S25'],
  });
  assert.equal(prop.ok, true);
  assert.deepEqual(prop.approval.payload.templateParams, ['R-24', 'Galaxy S25']);

  await ag.decideApprovalAsync(prop.approval.id, { decision: 'approve', decidedBy: 'ahmed' });
  const exec = await ag.executeApprovedByOwnerAsync(prop.approval.id, { actor: 'ahmed', executor });
  assert.equal(exec.ok, true);
  assert.equal(capturedBody.type, 'template');
  assert.equal(capturedBody.template.name, 'repair_ready_ar');
  const sentParams = capturedBody.template.components[0].parameters.map((p) => p.text);
  assert.deepEqual(sentParams, ['R-24', 'Galaxy S25']);
});



