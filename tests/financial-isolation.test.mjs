import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildFinancialMigrationPlan,
  runFinancialMigration,
} from '../scripts/migrate-financials.mjs';
import { createFirestoreFinancialSyncAdapter, syncFinancialRecord } from '../server/financialSync.js';
import { createFirestoreErpDataProvider, mergeIsolatedErpFinancials } from '../server/erpDataProvider.js';
import { buildDailyReport } from '../server/agentService.js';

function makeMockAdapter(seed) {
  const store = {
    products: structuredClone(seed.products || {}),
    sales: structuredClone(seed.sales || {}),
    repairs: structuredClone(seed.repairs || {}),
    transactions: structuredClone(seed.transactions || {}),
    productFinancials: structuredClone(seed.productFinancials || {}),
    saleFinancials: structuredClone(seed.saleFinancials || {}),
    repairFinancials: structuredClone(seed.repairFinancials || {}),
    transactionFinancials: structuredClone(seed.transactionFinancials || {}),
    salePrivateNotes: structuredClone(seed.salePrivateNotes || {}),
    auditLogs: structuredClone(seed.auditLogs || {}),
  };
  let corruptField = null;
  let backups = new Map();
  let resumeStates = new Map();
  let backupSaves = 0;

  return {
    store,
    getBackupSaves: () => backupSaves,
    setCorruptField(fn) {
      corruptField = fn;
    },
    async listDocs(col) {
      return Object.entries(store[col] || {}).map(([id, data]) => ({ id, ...structuredClone(data) }));
    },
    async setDoc(col, id, data) {
      const next = structuredClone(data);
      if (corruptField) corruptField(col, id, next);
      if (!store[col]) store[col] = {};
      store[col][id] = next;
    },
    async createDocIfAbsent(col, id, data) {
      if (store[col]?.[id]) return false;
      if (!store[col]) store[col] = {};
      store[col][id] = structuredClone(data);
      return true;
    },
    async getDoc(col, id) {
      return store[col]?.[id] ? structuredClone(store[col][id]) : null;
    },
    async stripDoc(col, id, deleteFields = [], setFields = null) {
      const target = store[col]?.[id];
      if (!target) return;
      for (const f of deleteFields) delete target[f];
      if (setFields) Object.assign(target, structuredClone(setFields));
    },
    async patchDoc(col, id, patch) {
      store[col][id] = { ...(store[col][id] || {}), ...structuredClone(patch) };
    },
    async deleteDoc(col, id) {
      if (store[col]) delete store[col][id];
    },
    async backupExists(p) {
      return backups.has(p);
    },
    async saveBackup(p, bk) {
      backupSaves += 1;
      backups.set(p, structuredClone(bk));
    },
    async loadBackup(p) {
      return structuredClone(backups.get(p));
    },
    async saveResumeState(p, st) {
      resumeStates.set(p, structuredClone(st));
    },
    async loadResumeState(p) {
      return resumeStates.has(p) ? structuredClone(resumeStates.get(p)) : null;
    },
  };
}

const NOW_ISO = () => new Date().toISOString();
const OLD_ISO = () => new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
const CASHIER = { uid: 'u_cashier', role: 'cashier', active: true, displayName: 'Cashier A', staffId: 'staff_cashier' };
const TECHNICIAN = { uid: 'u_tech', role: 'technician', active: true, displayName: 'Tech A' };
const VIEWER = { uid: 'u_viewer', role: 'viewer', active: true, displayName: 'Viewer A' };
const MANAGER_NO_EDIT = { uid: 'u_mgr', role: 'manager', active: true, displayName: 'Manager A', canViewCosts: true, canEditCosts: false };
const MANAGER_EDIT = { uid: 'u_mgr_edit', role: 'manager', active: true, displayName: 'Manager B', canViewCosts: true, canEditCosts: true };
const OWNER = { uid: 'o1', role: 'owner', active: true, displayName: 'owner', canViewCosts: true, canEditCosts: true };

test('1. Migration dry-run counts products, sales, repairs, AND transactions with ZERO writes', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', sku: '1', name: 'Cable', costPrice: 40, retailPrice: 100 } },
    sales: {
      s1: {
        ownerId: 'o1',
        costTotal: 40,
        profit: 60,
        internalNote: 'خصم خاص',
        items: [{ productId: 'p1', name: 'Cable', qty: 1, unitPrice: 100, costPrice: 40 }],
      },
    },
    repairs: {
      r1: { ownerId: 'o1', partsCost: 120, partsLog: [{ productId: 'p1', name: 'Screen', cost: 120, at: 't' }] },
    },
    transactions: {
      t1: {
        ownerId: 'o1',
        type: 'purchase',
        costTotal: 400,
        items: [{ productId: 'p1', name: 'Cable', qty: 10, unitPrice: 40, priorCostPrice: 35 }],
      },
    },
  });

  const res = await runFinancialMigration(adapter, { mode: 'dry-run' });
  assert.equal(res.ok, true);
  assert.equal(res.applied, false);
  assert.equal(res.counts.productsToMigrate, 1);
  assert.equal(res.counts.salesToMigrate, 1);
  assert.equal(res.counts.repairsToMigrate, 1);
  assert.equal(res.counts.transactionsToMigrate, 1);
  assert.equal(res.counts.isolatedWrites, 5);
  assert.equal(Object.keys(adapter.store.transactionFinancials).length, 0);
  assert.equal(adapter.store.transactions.t1.costTotal, 400);
});

test('2. Migration engine enforces confirmOwner internally AND aborts on lineCosts mismatch before stripping', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', costPrice: 40, retailPrice: 100 } },
    sales: {
      s1: {
        ownerId: 'o1',
        costTotal: 40,
        profit: 60,
        items: [{ productId: 'p1', qty: 1, unitPrice: 100, costPrice: 40 }],
      },
    },
  });

  // Missing confirmOwner rejected INSIDE runFinancialMigration()
  const noConfirm = await runFinancialMigration(adapter, { mode: 'apply', backupPath: '/bk/1.json' });
  assert.equal(noConfirm.ok, false);
  assert.equal(noConfirm.code, 'CONFIRM_OWNER_REQUIRED');

  // Wrong confirmOwner rejected
  const badConfirm = await runFinancialMigration(adapter, { mode: 'apply', confirmOwner: 'wrong-owner', backupPath: '/bk/1.json' });
  assert.equal(badConfirm.ok, false);
  assert.equal(badConfirm.code, 'CONFIRM_OWNER_MISMATCH');

  // Corrupt lineCosts -> MUST abort before stripping inline fields!
  adapter.setCorruptField((col, _id, next) => {
    if (col === 'saleFinancials') next.lineCosts = [999];
  });
  const mismatch = await runFinancialMigration(adapter, { mode: 'apply', confirmOwner: 'o1', backupPath: '/bk/mismatch.json' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'VERIFICATION_MISMATCH_ABORTED_BEFORE_STRIP');
  assert.equal(mismatch.mismatches[0].reason, 'sale_financial_or_lineCosts_mismatch');
  assert.equal(adapter.store.sales.s1.costTotal, 40);
  assert.equal(adapter.store.sales.s1.items[0].costPrice, 40);
});

test('3. Full apply isolates all 4 collections + transactions, refuses backup overwrite, supports safe resume & rollback', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', name: 'Phone', costPrice: 5000, retailPrice: 6500 } },
    sales: {
      s1: {
        ownerId: 'o1',
        total: 6500,
        costTotal: 5000,
        profit: 1500,
        internalNote: 'سري للمالك',
        items: [{ productId: 'p1', name: 'Phone', qty: 1, unitPrice: 6500, costPrice: 5000 }],
      },
    },
    repairs: {
      r1: { ownerId: 'o1', partsCost: 300, partsLog: [{ productId: 'p1', name: 'Battery', cost: 300, at: 't' }] },
    },
    transactions: {
      t1: {
        ownerId: 'o1',
        type: 'purchase',
        amount: 5000,
        costTotal: 5000,
        items: [{ productId: 'p1', name: 'Phone', qty: 1, unitPrice: 5000, priorCostPrice: 4800 }],
      },
    },
  });

  const applyRes = await runFinancialMigration(adapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/prod.json',
    resumeStatePath: '/bk/state.json',
  });
  assert.equal(applyRes.ok, true);
  assert.equal(applyRes.applied, true);
  assert.equal(adapter.getBackupSaves(), 1);

  // Public docs MUST contain ZERO sensitive fields (including transactions!)
  assert.equal('costPrice' in adapter.store.products.p1, false);
  assert.equal('costTotal' in adapter.store.sales.s1, false);
  assert.equal('profit' in adapter.store.sales.s1, false);
  assert.equal('internalNote' in adapter.store.sales.s1, false);
  assert.equal('costPrice' in adapter.store.sales.s1.items[0], false);
  assert.equal('partsCost' in adapter.store.repairs.r1, false);
  assert.equal(adapter.store.repairs.r1.partsLog[0].cost, 0);
  assert.equal('costTotal' in adapter.store.transactions.t1, false);
  assert.equal('priorCostPrice' in adapter.store.transactions.t1.items[0], false);
  assert.equal(adapter.store.transactions.t1.items[0].unitPrice, 0);

  // Refusing to overwrite existing backup without resume:true!
  const overwriteBlocked = await runFinancialMigration(adapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/prod.json',
  });
  assert.equal(overwriteBlocked.ok, false);
  assert.equal(overwriteBlocked.code, 'BACKUP_ALREADY_EXISTS_REFUSING_OVERWRITE');
  assert.equal(adapter.getBackupSaves(), 1);

  // Safe resume does NOT overwrite backup
  const resumed = await runFinancialMigration(adapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/prod.json',
    resume: true,
    resumeStatePath: '/bk/state.json',
  });
  assert.equal(resumed.ok, true);
  assert.equal(adapter.getBackupSaves(), 1);

  // Rollback strictly enforces confirmOwner matching backup records!
  const rbNoOwner = await runFinancialMigration(adapter, { mode: 'rollback', backupPath: '/bk/prod.json' });
  assert.equal(rbNoOwner.ok, false);
  assert.equal(rbNoOwner.code, 'CONFIRM_OWNER_REQUIRED');

  const rbBadOwner = await runFinancialMigration(adapter, { mode: 'rollback', confirmOwner: 'wrong', backupPath: '/bk/prod.json' });
  assert.equal(rbBadOwner.ok, false);
  assert.equal(rbBadOwner.code, 'CONFIRM_OWNER_MISMATCH');

  // Rollback restores EVERY legacy inline field cleanly (including transactions!)
  const rbRes = await runFinancialMigration(adapter, { mode: 'rollback', confirmOwner: 'o1', backupPath: '/bk/prod.json' });
  assert.equal(rbRes.ok, true);
  assert.equal(rbRes.restored, 4);
  assert.equal(adapter.store.transactions.t1.costTotal, 5000);
  assert.equal(adapter.store.transactions.t1.items[0].unitPrice, 5000);
  assert.equal(adapter.store.transactions.t1.items[0].priorCostPrice, 4800);
  // Rollback must remove isolated copies too, otherwise the new client keeps
  // preferring them over restored legacy fields.
  assert.equal(adapter.store.productFinancials.p1, undefined);
  assert.equal(adapter.store.saleFinancials.s1, undefined);
  assert.equal(adapter.store.salePrivateNotes.s1, undefined);
  assert.equal(adapter.store.repairFinancials.r1, undefined);
  assert.equal(adapter.store.transactionFinancials.t1, undefined);
});

test('3b. Rollback preflights isolated-record ownership before restoring public documents', async () => {
  const adapter = makeMockAdapter({
    products: { p_owner: { ownerId: 'o1', name: 'Phone', costPrice: 250 } },
  });
  const applied = await runFinancialMigration(adapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/rollback-owner.json',
    resumeStatePath: '/bk/rollback-owner-state.json',
  });
  assert.equal(applied.ok, true);
  assert.equal('costPrice' in adapter.store.products.p_owner, false);

  // Simulate an isolated document being reassigned/changed after migration.
  adapter.store.productFinancials.p_owner.ownerId = 'o2';
  const rollback = await runFinancialMigration(adapter, {
    mode: 'rollback',
    confirmOwner: 'o1',
    backupPath: '/bk/rollback-owner.json',
  });
  assert.equal(rollback.ok, false);
  assert.equal(rollback.code, 'ROLLBACK_ISOLATED_OWNER_MISMATCH');
  assert.equal('costPrice' in adapter.store.products.p_owner, false);
  assert.equal(adapter.store.productFinancials.p_owner.ownerId, 'o2');
});

test('4. Authoritative server syncFinancialRecord preserves exact cost/profit on unauthorized cashier writes without leaking values', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', name: 'Cable', retailPrice: 100 } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 40 } },
    sales: {
      s_cashier: {
        ownerId: 'o1',
        createdAt: NOW_ISO(),
        createdByName: 'Cashier A',
        subtotal: 200,
        discount: 20,
        deliveryFee: 10,
        extraChargesTotal: 0,
        tradeInCredit: 50,
        items: [{ productId: 'p1', qty: 2, unitPrice: 100, isService: false }],
      },
    },
    repairs: {
      r_tech: {
        ownerId: 'o1',
        createdAt: OLD_ISO(),
        updatedAt: NOW_ISO(),
        partsLog: [{ productId: 'p1', name: 'Cable', cost: 0, at: NOW_ISO() }],
      },
    },
    transactions: {
      t_ret: {
        ownerId: 'o1',
        createdAt: NOW_ISO(),
        createdByName: 'Cashier A',
        type: 'sale',
        direction: 'out',
        invoiceTotal: 100,
        items: [{ productId: 'p1', qty: 1, unitPrice: 100 }],
      },
    },
  });

  // Sale sync: 2*40=80 cost; profit = 200 - 20 + 10 - 80 = 110
  const sRes = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_cashier', ownerId: 'o1', actor: CASHIER });
  assert.equal(sRes.ok, true);
  assert.equal('costTotal' in sRes, false); // NEVER leaked in response!
  assert.equal('profit' in sRes, false);
  assert.equal(adapter.store.saleFinancials.s_cashier.costTotal, 80);
  assert.equal(adapter.store.saleFinancials.s_cashier.profit, 110);
  assert.deepEqual(adapter.store.saleFinancials.s_cashier.lineCosts, [40]);

  // Repair part sync
  const rRes = await syncFinancialRecord(adapter, { kind: 'repair', entityId: 'r_tech', ownerId: 'o1', actor: TECHNICIAN });
  assert.equal(rRes.ok, true);
  assert.equal('partsCost' in rRes, false);
  assert.equal(adapter.store.repairFinancials.r_tech.partsCost, 40);

  // Return transaction sync
  const tRes = await syncFinancialRecord(adapter, { kind: 'transaction_return', entityId: 't_ret', ownerId: 'o1', actor: CASHIER });
  assert.equal(tRes.ok, true);
  assert.equal(adapter.store.transactionFinancials.t_ret.costTotal, -40);
  assert.equal(adapter.store.transactionFinancials.t_ret.profit, -60);

  // Trade-in product sync reads authoritative sale.tradeInCredit
  adapter.store.products.trd1 = { ownerId: 'o1', name: 'Used Phone', sourceSaleId: 's_cashier', updatedAt: NOW_ISO() };
  const trdRes = await syncFinancialRecord(adapter, { kind: 'trade_in_product', entityId: 'trd1', ownerId: 'o1', actor: CASHIER });
  assert.equal(trdRes.ok, true);
  assert.equal(adapter.store.productFinancials.trd1.costPrice, 50);
});

test('4a. Firestore financial sync uses an atomic create-only precondition', async () => {
  const requests = [];
  const adapter = createFirestoreFinancialSyncAdapter({
    projectId: 'test-project',
    getAccessToken: async () => 'test-token',
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      return {
        ok: false,
        status: 400,
        async json() { return { error: { status: 'FAILED_PRECONDITION' } }; },
      };
    },
  });

  const created = await adapter.createDocIfAbsent('saleFinancials', 'sale-1', { ownerId: 'o1', costTotal: 10 });
  assert.equal(created, false);
  assert.match(requests[0].url, /currentDocument\.exists=false/);
  assert.equal(requests[0].options.method, 'PATCH');
});
test('4b. Concurrent normal-member first syncs cannot overwrite the first financial record', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', name: 'Cable', retailPrice: 100 } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 40 } },
    sales: {
      s_race: {
        ownerId: 'o1',
        createdAt: NOW_ISO(),
        createdByName: 'Cashier A',
        subtotal: 100,
        discount: 0,
        deliveryFee: 0,
        extraChargesTotal: 0,
        items: [{ productId: 'p1', qty: 1, unitPrice: 100 }],
      },
    },
  });

  const results = await Promise.all([
    syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_race', ownerId: 'o1', actor: CASHIER }),
    syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_race', ownerId: 'o1', actor: CASHIER }),
  ]);

  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(results.filter((result) => result.code === 'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN').length, 1);
  assert.equal(adapter.store.saleFinancials.s_race.costTotal, 40);
  assert.equal(adapter.store.saleFinancials.s_race.profit, 60);
});
test('5. Agent daily report profit is IDENTICAL before and after financial isolation via mergeIsolatedErpFinancials', () => {
  const createdAt = '2026-12-30T10:00:00.000Z';
  const preIsolation = buildDailyReport(
    {
      sales: [
        {
          id: 's1',
          invoiceNo: 'INV-1',
          createdAt,
          status: 'completed',
          subtotal: 1000,
          discount: 100,
          total: 900,
          paidAmount: 900,
          costTotal: 600,
          profit: 300,
        },
      ],
      transactions: [],
      products: [{ id: 'p1', costPrice: 600 }],
      repairs: [],
      customers: [],
    },
    { dateKey: '2026-12-30', includeCostsProfit: true }
  );

  // Post-isolation public docs have ZERO inline cost/profit fields!
  const merged = mergeIsolatedErpFinancials({
    sales: [
      {
        id: 's1',
        invoiceNo: 'INV-1',
        createdAt,
        status: 'completed',
        subtotal: 1000,
        discount: 100,
        total: 900,
        paidAmount: 900,
      },
    ],
    products: [{ id: 'p1' }],
    repairs: [],
    transactions: [],
    saleFinancials: [{ id: 's1', ownerId: 'o1', costTotal: 600, profit: 300 }],
    productFinancials: [{ id: 'p1', ownerId: 'o1', costPrice: 600 }],
  });

  const postIsolation = buildDailyReport(
    { ...merged, customers: [] },
    { dateKey: '2026-12-30', includeCostsProfit: true }
  );

  assert.equal(postIsolation.sales.total, preIsolation.sales.total);
  assert.equal(postIsolation.sales.costTotal, preIsolation.sales.costTotal);
  assert.equal(postIsolation.sales.profit, preIsolation.sales.profit);
  assert.equal(postIsolation.sales.profit, 300);
});

test('6. financialPrivacy & StoreContext strictly isolate products, sales, repairs, AND transactions', () => {
  const storeCtx = fs.readFileSync(path.join(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  const helper = fs.readFileSync(path.join(process.cwd(), 'src/utils/financialPrivacy.ts'), 'utf8');

  assert.match(helper, /export function stripTransactionFinancials/);
  assert.match(helper, /export function mergeTransactionWithFinancials/);
  assert.match(storeCtx, /if \(canViewCostsSession\) \{\s*subscribeMap<TransactionFinancialDoc/);
  assert.match(storeCtx, /doc\(db, 'transactionFinancials', txRef\.id\)/);

  const plan = buildFinancialMigrationPlan({
    transactions: [{ id: 't1', ownerId: 'o1', type: 'purchase', costTotal: 100, items: [{ qty: 1, unitPrice: 100, priorCostPrice: 90 }] }],
  });
  assert.equal(plan.writes[0].collection, 'transactionFinancials');
  assert.deepEqual(plan.writes[0].data.priorCostPrices, [90]);
});

test('7. Migration detects conflicting isolated doc, sanitizes legacy purchase notes, and restores them on rollback', async () => {
  const conflictAdapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', costPrice: 40 } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 99 } }, // newer/conflicting value!
  });
  const conflictRes = await runFinancialMigration(conflictAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/conflict.json',
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.code, 'ISOLATED_DOC_CONFLICT_ABORTED');
  assert.equal(conflictAdapter.store.productFinancials.p1.costPrice, 99); // NOT overwritten!

  // Matching totals must not hide a conflict in historical per-line costs.
  const saleLineConflictAdapter = makeMockAdapter({
    sales: {
      s_line: {
        ownerId: 'o1',
        costTotal: 40,
        profit: 60,
        items: [{ productId: 'p1', qty: 1, unitPrice: 100, costPrice: 40 }],
      },
    },
    saleFinancials: {
      s_line: { ownerId: 'o1', costTotal: 40, profit: 60, lineCosts: [99] },
    },
  });
  const saleLineConflict = await runFinancialMigration(saleLineConflictAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/sale-line-conflict.json',
  });
  assert.equal(saleLineConflict.ok, false);
  assert.equal(saleLineConflict.code, 'ISOLATED_DOC_CONFLICT_ABORTED');
  assert.deepEqual(saleLineConflictAdapter.store.saleFinancials.s_line.lineCosts, [99]);
  assert.equal(saleLineConflictAdapter.store.sales.s_line.items[0].costPrice, 40);

  // Transaction cost arrays are historical data too, even when totals are absent.
  const transactionLineConflictAdapter = makeMockAdapter({
    transactions: {
      t_line: {
        ownerId: 'o1',
        type: 'purchase',
        items: [{ productId: 'p1', qty: 1, unitPrice: 100, priorCostPrice: 35 }],
      },
    },
    transactionFinancials: {
      t_line: { ownerId: 'o1', priorCostPrices: [34], purchaseUnitCosts: [100] },
    },
  });
  const transactionLineConflict = await runFinancialMigration(transactionLineConflictAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/transaction-line-conflict.json',
  });
  assert.equal(transactionLineConflict.ok, false);
  assert.equal(transactionLineConflict.code, 'ISOLATED_DOC_CONFLICT_ABORTED');
  assert.deepEqual(transactionLineConflictAdapter.store.transactionFinancials.t_line.priorCostPrices, [34]);
  assert.equal(transactionLineConflictAdapter.store.transactions.t_line.items[0].priorCostPrice, 35);

  const noteAdapter = makeMockAdapter({
    transactions: {
      t_note: {
        ownerId: 'o1',
        type: 'purchase',
        note: 'شراء شاشة (×2 @ 150) بسعر 150 ج.م',
        items: [{ productId: 'p1', qty: 2, unitPrice: 150 }],
      },
    },
  });
  const applyRes = await runFinancialMigration(noteAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/note.json',
    resumeStatePath: '/bk/note-state.json',
  });
  assert.equal(applyRes.ok, true);
  assert.equal(typeof applyRes.backupChecksum, 'string');
  assert.equal(applyRes.backupChecksum.length, 64);
  assert.doesNotMatch(noteAdapter.store.transactions.t_note.note, /@\s*150/);
  assert.doesNotMatch(noteAdapter.store.transactions.t_note.note, /بسعر\s+150/);
  assert.equal(noteAdapter.store.transactions.t_note.items[0].unitPrice, 0);

  const rbRes = await runFinancialMigration(noteAdapter, {
    mode: 'rollback',
    confirmOwner: 'o1',
    backupPath: '/bk/note.json',
  });
  assert.equal(rbRes.ok, true);
  assert.equal(noteAdapter.store.transactions.t_note.note, 'شراء شاشة (×2 @ 150) بسعر 150 ج.م');
});

test('8. Migration resumes safely after a simulated mid-run crash without re-copying or overwriting backup', async () => {
  const adapter = makeMockAdapter({
    products: {
      p1: { ownerId: 'o1', costPrice: 10 },
      p2: { ownerId: 'o1', costPrice: 20 },
    },
  });
  const origSetDoc = adapter.setDoc.bind(adapter);
  let calls = 0;
  adapter.setDoc = async (col, id, data) => {
    calls += 1;
    if (calls === 2) throw new Error('SIMULATED_CRASH_MID_COPY');
    return origSetDoc(col, id, data);
  };

  await assert.rejects(
    () =>
      runFinancialMigration(adapter, {
        mode: 'apply',
        confirmOwner: 'o1',
        backupPath: '/bk/crash.json',
        resumeStatePath: '/bk/crash-state.json',
      }),
    /SIMULATED_CRASH_MID_COPY/
  );
  assert.equal(adapter.getBackupSaves(), 1);
  assert.equal(adapter.store.products.p1.costPrice, 10); // not stripped yet!
  assert.equal(adapter.store.products.p2.costPrice, 20);

  // Restore healthy setDoc and resume
  adapter.setDoc = origSetDoc;
  const resumed = await runFinancialMigration(adapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/crash.json',
    resume: true,
    resumeStatePath: '/bk/crash-state.json',
  });
  assert.equal(resumed.ok, true);
  assert.equal(adapter.getBackupSaves(), 1); // backup NEVER overwritten!
  assert.equal(adapter.store.productFinancials.p1.costPrice, 10);
  assert.equal(adapter.store.productFinancials.p2.costPrice, 20);
  assert.equal('costPrice' in adapter.store.products.p1, false);
  assert.equal('costPrice' in adapter.store.products.p2, false);
});

test('9. erpDataProvider warns on missing saleFinancials, merges repair lineCosts, and rejects mismatched ownerId', () => {
  const merged = mergeIsolatedErpFinancials({
    sales: [
      { id: 's_ok', ownerId: 'o1', status: 'completed', total: 100 },
      { id: 's_missing', ownerId: 'o1', status: 'completed', total: 200 },
      { id: 's_wrong_owner', ownerId: 'o1', status: 'completed', total: 300 },
    ],
    saleFinancials: [
      { id: 's_ok', ownerId: 'o1', costTotal: 60, profit: 40 },
      { id: 's_wrong_owner', ownerId: 'o_other', costTotal: 999, profit: -699 },
    ],
    repairs: [
      { id: 'r1', ownerId: 'o1', partsLog: [{ productId: 'p1', name: 'Screen', cost: 0 }] },
    ],
    repairFinancials: [
      { id: 'r1', ownerId: 'o1', partsCost: 150, lineCosts: [150] },
    ],
  });

  assert.equal(merged.sales[0].profit, 40);
  assert.equal(merged.sales[2].profit, undefined); // rejected wrong ownerId!
  assert.equal(merged._financialWarnings.missingSaleFinancialCount, 2);
  assert.deepEqual(merged._financialWarnings.missingSaleFinancialIds, ['s_missing', 's_wrong_owner']);
  assert.equal(merged.repairs[0].partsCost, 150);
  assert.equal(merged.repairs[0].partsLog[0].cost, 150);
});

test('10. syncFinancialRecord multiplies repair qty, prefers original saleFinancials.lineCosts on return, and supports strictCosts', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', name: 'Battery' } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 999 } }, // newer cost differs from original sale!
    sales: {
      s1: {
        ownerId: 'o1',
        createdAt: OLD_ISO(),
        createdByName: 'Cashier A',
        subtotal: 200,
        items: [{ productId: 'p1', qty: 1, unitPrice: 200 }],
      },
    },
    saleFinancials: {
      s1: { ownerId: 'o1', costTotal: 80, profit: 120, lineCosts: [80] },
    },
    repairs: {
      r1: { ownerId: 'o1', createdAt: OLD_ISO(), updatedAt: NOW_ISO(), partsLog: [{ productId: 'p1', qty: 2, name: 'Battery', at: NOW_ISO() }] },
    },
    transactions: {
      t_ret: {
        ownerId: 'o1',
        createdAt: NOW_ISO(),
        createdByName: 'Cashier A',
        type: 'sale',
        direction: 'out',
        originalSaleId: 's1',
        invoiceTotal: 200,
        items: [{ productId: 'p1', qty: 1, unitPrice: 200 }],
      },
    },
  });

  const retRes = await syncFinancialRecord(adapter, { kind: 'transaction_return', entityId: 't_ret', ownerId: 'o1', actor: CASHIER });
  assert.equal(retRes.ok, true);
  // MUST use original sale cost (80), NOT current product cost (999)!
  assert.equal(adapter.store.transactionFinancials.t_ret.costTotal, -80);
  assert.equal(adapter.store.transactionFinancials.t_ret.profit, -120);

  const repRes = await syncFinancialRecord(adapter, { kind: 'repair', entityId: 'r1', ownerId: 'o1', actor: TECHNICIAN });
  assert.equal(repRes.ok, true);
  assert.equal(adapter.store.repairFinancials.r1.partsCost, 1998); // 2 * 999

  // Strict mode fails cleanly when a product cost is missing
  adapter.store.sales.s_bad = { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 50, items: [{ productId: 'p_missing', qty: 1 }] };
  const strictRes = await syncFinancialRecord(adapter, {
    kind: 'sale',
    entityId: 's_bad',
    ownerId: 'o1',
    actor: CASHIER,
    strictCosts: true,
  });
  assert.equal(strictRes.ok, false);
  assert.equal(strictRes.code, 'MISSING_PRODUCT_COST');
  assert.equal(adapter.store.saleFinancials.s_bad, undefined); // no final profit written
});

test('11. Server wires POST /api/financial-sync and StoreContext closes transaction note/item/restore leaks', () => {
  const serverJs = fs.readFileSync(path.join(process.cwd(), 'server.js'), 'utf8');
  const storeCtx = fs.readFileSync(path.join(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  const privacyTs = fs.readFileSync(path.join(process.cwd(), 'src/utils/financialPrivacy.ts'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));

  assert.match(serverJs, /app\.post\('\/api\/financial-sync'/);
  assert.match(serverJs, /syncFinancialRecord\(financialSyncAdapter/);
  assert.match(storeCtx, /notifyServerFinancialSync\('sale', saleRef\.id\)/);
  assert.match(storeCtx, /sanitizeTransactionNote/);
  assert.match(storeCtx, /stripTransactionFinancials\(rest/);
  assert.match(privacyTs, /export function sanitizeTransactionNote/);
  assert.ok(pkg.devDependencies['firebase-tools'], 'firebase-tools must be pinned in devDependencies');
  assert.ok(pkg.devDependencies['@firebase/rules-unit-testing'], '@firebase/rules-unit-testing must be in devDependencies');
});

test('12. transfer_product sync, resolveAuthenticatedWorkspace, live HTTP /api/financial-sync auth, and StoreContext canWriteCosts guards', async () => {
  // 1) transfer_product sync copies authoritative source cost without leaking costPrice
  const adapter = makeMockAdapter({
    products: {
      p_src: { ownerId: 'o1', name: 'Cable', updatedAt: NOW_ISO() },
      p_dst: { ownerId: 'o1', name: 'Cable', sourceProductId: 'p_src', updatedAt: NOW_ISO() },
    },
    productFinancials: { p_src: { ownerId: 'o1', costPrice: 42.5 } },
  });
  const trRes = await syncFinancialRecord(adapter, { kind: 'transfer_product', entityId: 'p_dst', ownerId: 'o1', actor: CASHIER });
  assert.equal(trRes.ok, true);
  assert.equal('costPrice' in trRes, false);
  assert.equal(adapter.store.productFinancials.p_dst.costPrice, 42.5);

  // strictCosts is the DEFAULT: a missing cost rejects and writes NO final profit,
  // even when the caller tries to relax it with strictCosts: false.
  adapter.store.sales.s_clean = { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p_missing', qty: 1 }] };
  const sCleanRes = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_clean', ownerId: 'o1', actor: CASHIER });
  assert.equal(sCleanRes.ok, false);
  assert.equal(sCleanRes.code, 'MISSING_PRODUCT_COST');
  assert.equal(sCleanRes.missingCostCount, 1);
  assert.equal(adapter.store.saleFinancials.s_clean, undefined);
  const sRelaxedRes = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_clean', ownerId: 'o1', actor: CASHIER, strictCosts: false });
  assert.equal(sRelaxedRes.ok, false);
  assert.equal(sRelaxedRes.code, 'MISSING_PRODUCT_COST');
  assert.equal(adapter.store.saleFinancials.s_clean, undefined);

  // 2) resolveAuthenticatedWorkspace works WITHOUT ERP_WORKSPACE_OWNER_ID
  const mockDocs = {
    // cashier with canEditCosts=true in the doc must be normalized to false (manager-only)
    'appUsers/u_active': { ownerId: { stringValue: 'owner_ws' }, role: { stringValue: 'cashier' }, active: { booleanValue: true }, displayName: { stringValue: 'Cashier' }, staffId: { stringValue: 'staff_1' }, canViewCosts: { booleanValue: true }, canEditCosts: { booleanValue: true } },
    'appUsers/u_manager': { ownerId: { stringValue: 'owner_ws' }, role: { stringValue: 'manager' }, active: { booleanValue: true }, displayName: { stringValue: 'Manager' }, canEditCosts: { booleanValue: true } },
    'appUsers/u_inactive': { ownerId: { stringValue: 'owner_ws' }, role: { stringValue: 'cashier' }, active: { booleanValue: false } },
    'settings/u_owner': { ownerId: { stringValue: 'u_owner' } },
  };
  const provider = createFirestoreErpDataProvider({
    projectId: 'test-proj',
    databaseId: 'test-db',
    ownerId: '',
    tokenProvider: async () => 'fake-token',
    fetchImpl: async (url) => {
      const m = String(url).match(/documents\/([^/]+)\/([^/?]+)$/);
      const key = m ? `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}` : '';
      if (!mockDocs[key]) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ name: `projects/test-proj/databases/test-db/documents/${key}`, fields: mockDocs[key] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const activeWs = await provider.resolveAuthenticatedWorkspace('u_active');
  assert.deepEqual(activeWs, { uid: 'u_active', ownerId: 'owner_ws', role: 'cashier', active: true, displayName: 'Cashier', username: '', staffId: 'staff_1', staffName: '', canViewCosts: true, canEditCosts: false });
  const managerWs = await provider.resolveAuthenticatedWorkspace('u_manager');
  assert.equal(managerWs.role, 'manager');
  assert.equal(managerWs.canEditCosts, true);
  assert.equal(managerWs.canViewCosts, true);
  const inactiveWs = await provider.resolveAuthenticatedWorkspace('u_inactive');
  assert.equal(inactiveWs.active, false);
  const ownerWs = await provider.resolveAuthenticatedWorkspace('u_owner');
  assert.deepEqual(ownerWs, { uid: 'u_owner', ownerId: 'u_owner', role: 'owner', active: true, displayName: 'owner', username: '', staffId: '', staffName: '', canViewCosts: true, canEditCosts: true });
  const unknownWs = await provider.resolveAuthenticatedWorkspace('u_unknown');
  assert.equal(unknownWs, null);

  // 3) Live HTTP test of server.js POST /api/financial-sync
  const port = 18500 + Math.floor(Math.random() * 1000);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-fin-sync-test-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STORE_BACKEND: 'file',
      WA_AGENT_STATE_FILE: path.join(tmpDir, 'state.json'),
      ALLOW_TEST_AUTH: 'true',
      ERP_WORKSPACE_OWNER_ID: 'owner_test',
      TEST_AUTH_USERS_JSON: JSON.stringify({
        'tok-inactive': { uid: 'u1', ownerId: 'owner_test', role: 'cashier', active: false },
        'tok-active': { uid: 'u2', ownerId: 'owner_test', role: 'cashier', active: true, displayName: 'Cashier A' },
        'tok-viewer': { uid: 'u3', ownerId: 'owner_test', role: 'viewer', active: true },
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server.js startup timeout')), 10_000);
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('Server listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server.js exited early with code ${code}`));
      });
    });

    const base = `http://127.0.0.1:${port}`;
    const rUnauth = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'sale', entityId: 's1' }),
    });
    assert.equal(rUnauth.status, 401);
    assert.equal((await rUnauth.json()).code, 'UNAUTHORIZED');

    const rInactive = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-inactive', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'sale', entityId: 's1' }),
    });
    assert.equal(rInactive.status, 403);
    assert.equal((await rInactive.json()).code, 'FORBIDDEN');

    const rBadKind = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-active', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'evil_kind', entityId: 's1' }),
    });
    assert.equal(rBadKind.status, 400);
    assert.equal((await rBadKind.json()).code, 'INVALID_PARAMS');

    // Viewer can never trigger a financial write, even for a well-formed request
    const rViewer = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-viewer', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'sale', entityId: 's1' }),
    });
    assert.equal(rViewer.status, 403);
    assert.equal((await rViewer.json()).code, 'FINANCIAL_SYNC_FORBIDDEN_ROLE');
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) StoreContext static checks: read-only canViewCosts vs write canWriteCostsSessionFlag + owner-only restore
  const storeCtx = fs.readFileSync(path.join(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  assert.match(storeCtx, /const canWriteCostsSessionFlag =/);
  assert.match(storeCtx, /sourceSaleId: saleRef\.id/);
  assert.match(storeCtx, /originalSaleId: sale\.id/);
  assert.match(storeCtx, /sourceProductId: prod\.id/);
  assert.match(storeCtx, /notifyServerFinancialSync\('trade_in_product'/);
  assert.match(storeCtx, /notifyServerFinancialSync\('transaction_return'/);
  assert.match(storeCtx, /notifyServerFinancialSync\('repair'/);
  assert.match(storeCtx, /notifyServerFinancialSync\('transfer_product'/);
  assert.match(storeCtx, /if \(!isOwner\) \{\s*pushToast\('استعادة النسخة الاحتياطية مقتصرة على المالك فقط\.'/);
  assert.doesNotMatch(storeCtx, /if \(canViewCostsSessionFlag\)\s*\{\s*(?:batch|transaction|trx)\.set/);
});

test('13. financial-sync gate: viewer/no-actor/old/creator-mismatch/overwrite rejected; privileged overwrite preserves historical lineCosts', async () => {
  const adapter = makeMockAdapter({
    products: {
      p1: { ownerId: 'o1', name: 'Phone', updatedAt: NOW_ISO() },
      p_src: { ownerId: 'o1', name: 'Cable', updatedAt: NOW_ISO() },
      p_dst2: { ownerId: 'o1', name: 'Cable', sourceProductId: 'p_src', updatedAt: OLD_ISO() },
    },
    // Today's product cost (999) differs sharply from every historical cost below.
    productFinancials: {
      p1: { ownerId: 'o1', costPrice: 999 },
      p_src: { ownerId: 'o1', costPrice: 999 },
      p_dst2: { ownerId: 'o1', costPrice: 42 },
    },
    sales: {
      s_recent_missing: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p_missing', qty: 1 }] },
      s_recent_ok: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
      s_old: { ownerId: 'o1', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
      s_other: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Sara', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
      s_hist: { ownerId: 'o1', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
      s_salesperson: { ownerId: 'o1', createdAt: NOW_ISO(), salespersonId: 'staff_cashier', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
    },
    saleFinancials: {
      s_hist: { ownerId: 'o1', costTotal: 80, profit: 120, lineCosts: [80], lineProductIds: ['p1'], updatedAt: OLD_ISO() },
    },
    repairs: {
      r_old_parts: { ownerId: 'o1', createdAt: OLD_ISO(), updatedAt: NOW_ISO(), partsLog: [{ productId: 'p1', qty: 1, at: OLD_ISO() }] },
    },
    transactions: {
      t_ret_old: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', type: 'sale', direction: 'out', originalSaleId: 's_old', invoiceTotal: 200, items: [{ productId: 'p1', qty: 1 }] },
    },
  });
  const auditCodes = () => Object.values(adapter.store.auditLogs).map((a) => a.afterSummary);

  // Default strictCosts: missing cost -> rejection, NO final profit document.
  const missing = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_recent_missing', ownerId: 'o1', actor: CASHIER });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 422);
  assert.equal(missing.code, 'MISSING_PRODUCT_COST');
  assert.equal(adapter.store.saleFinancials.s_recent_missing, undefined);

  // Viewer and missing actor can never write, even a recent first-write.
  const viewer = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_recent_ok', ownerId: 'o1', actor: VIEWER });
  assert.equal(viewer.status, 403);
  assert.equal(viewer.code, 'FINANCIAL_SYNC_FORBIDDEN_ROLE');
  const noActor = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_recent_ok', ownerId: 'o1' });
  assert.equal(noActor.status, 403);
  assert.equal(noActor.code, 'FINANCIAL_SYNC_ACTOR_REQUIRED');
  assert.equal(adapter.store.saleFinancials.s_recent_ok, undefined);

  // Old entity: normal member rejected; even the owner cannot fabricate its
  // historical profit from today's cost when no line costs were recorded.
  const stale = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_old', ownerId: 'o1', actor: CASHIER });
  assert.equal(stale.status, 403);
  assert.equal(stale.code, 'FINANCIAL_SYNC_STALE_ENTITY');
  const ownerOld = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_old', ownerId: 'o1', actor: OWNER });
  assert.equal(ownerOld.ok, false);
  assert.equal(ownerOld.code, 'HISTORICAL_COST_UNAVAILABLE');
  assert.equal(adapter.store.saleFinancials.s_old, undefined);

  // Recent entity created by someone else: normal sync is creator-only.
  const other = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_other', ownerId: 'o1', actor: CASHIER });
  assert.equal(other.status, 403);
  assert.equal(other.code, 'FINANCIAL_SYNC_CREATOR_MISMATCH');
  assert.equal(adapter.store.saleFinancials.s_other, undefined);
  // ...while a recorded salespersonId matching the actor's staffId is accepted.
  const salesperson = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_salesperson', ownerId: 'o1', actor: CASHIER });
  assert.equal(salesperson.ok, true);

  // Existing historical financial doc: cashier AND manager-without-canEditCosts
  // are rejected and history is byte-identical afterwards.
  const histBefore = structuredClone(adapter.store.saleFinancials.s_hist);
  for (const actor of [CASHIER, MANAGER_NO_EDIT, VIEWER]) {
    const res = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_hist', ownerId: 'o1', actor });
    assert.equal(res.ok, false, actor.role);
    assert.equal(res.status, 403, actor.role);
    assert.deepEqual(adapter.store.saleFinancials.s_hist, histBefore);
  }
  // Manager WITH canEditCosts may overwrite, but recorded lineCosts (80) are
  // preserved — today's product cost (999) never rewrites historical profit.
  const mgrEdit = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_hist', ownerId: 'o1', actor: MANAGER_EDIT });
  assert.equal(mgrEdit.ok, true);
  assert.equal(mgrEdit.overwritten, true);
  assert.equal(mgrEdit.historicalCostPreserved, true);
  assert.equal(adapter.store.saleFinancials.s_hist.costTotal, 80);
  assert.equal(adapter.store.saleFinancials.s_hist.profit, 120);
  assert.deepEqual(adapter.store.saleFinancials.s_hist.lineCosts, [80]);

  // Return today of an old sale with no recorded original line costs: rejected
  // rather than costed at today's price.
  const retOld = await syncFinancialRecord(adapter, { kind: 'transaction_return', entityId: 't_ret_old', ownerId: 'o1', actor: CASHIER });
  assert.equal(retOld.ok, false);
  assert.equal(retOld.code, 'HISTORICAL_COST_UNAVAILABLE');
  assert.equal(adapter.store.transactionFinancials.t_ret_old, undefined);

  // Legacy repair whose parts were consumed long ago with no recorded costs.
  const repairOld = await syncFinancialRecord(adapter, { kind: 'repair', entityId: 'r_old_parts', ownerId: 'o1', actor: TECHNICIAN });
  assert.equal(repairOld.ok, false);
  assert.equal(repairOld.code, 'HISTORICAL_COST_UNAVAILABLE');
  assert.equal(adapter.store.repairFinancials.r_old_parts, undefined);

  // Transfer product with an existing historical cost: member rejected; owner
  // overwrite preserves 42 instead of copying today's source cost (999).
  const transferMember = await syncFinancialRecord(adapter, { kind: 'transfer_product', entityId: 'p_dst2', ownerId: 'o1', actor: CASHIER });
  assert.equal(transferMember.status, 403);
  assert.equal(adapter.store.productFinancials.p_dst2.costPrice, 42);
  const transferOwner = await syncFinancialRecord(adapter, { kind: 'transfer_product', entityId: 'p_dst2', ownerId: 'o1', actor: OWNER });
  assert.equal(transferOwner.ok, true);
  assert.equal(transferOwner.historicalCostPreserved, true);
  assert.equal(adapter.store.productFinancials.p_dst2.costPrice, 42);

  // Clear audit trail for rejections + privileged overwrite, with no cost numbers.
  const codes = auditCodes().join('\n');
  for (const expected of [
    'MISSING_PRODUCT_COST',
    'FINANCIAL_SYNC_FORBIDDEN_ROLE',
    'FINANCIAL_SYNC_ACTOR_REQUIRED',
    'FINANCIAL_SYNC_STALE_ENTITY',
    'HISTORICAL_COST_UNAVAILABLE',
    'FINANCIAL_SYNC_CREATOR_MISMATCH',
    'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN',
    'PRIVILEGED_OVERWRITE',
  ]) {
    assert.match(codes, new RegExp(expected), expected);
  }
  const auditSummaries = Object.values(adapter.store.auditLogs)
    .map(({ beforeSummary = '', afterSummary = '' }) => `${beforeSummary}\n${afterSummary}`)
    .join('\n');
  assert.doesNotMatch(auditSummaries, /999/);
});

test('14. Live HTTP /api/financial-sync: rejection, strictCosts cannot be relaxed, history not overwritten', async () => {
  const port = 19500 + Math.floor(Math.random() * 1000);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-fin-sync-http-'));
  const stateFile = path.join(tmpDir, 'financial-store.json');
  const seed = {
    products: { p1: { ownerId: 'owner_test', name: 'Phone', updatedAt: NOW_ISO() } },
    productFinancials: { p1: { ownerId: 'owner_test', costPrice: 999 } },
    sales: {
      s_recent: { ownerId: 'owner_test', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
      s_missing: { ownerId: 'owner_test', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p_missing', qty: 1 }] },
      s_old: { ownerId: 'owner_test', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
      s_hist: { ownerId: 'owner_test', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
    },
    saleFinancials: {
      s_hist: { ownerId: 'owner_test', costTotal: 80, profit: 120, lineCosts: [80], lineProductIds: ['p1'], updatedAt: OLD_ISO() },
    },
  };
  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STORE_BACKEND: 'file',
      WA_AGENT_STATE_FILE: path.join(tmpDir, 'state.json'),
      ALLOW_TEST_AUTH: 'true',
      ALLOW_TEST_FINANCIAL_SYNC: 'true',
      TEST_FINANCIAL_SYNC_STORE_JSON: JSON.stringify(seed),
      TEST_FINANCIAL_SYNC_STATE_FILE: stateFile,
      ERP_WORKSPACE_OWNER_ID: 'owner_test',
      TEST_AUTH_USERS_JSON: JSON.stringify({
        'tok-cashier': { uid: 'u_cashier', ownerId: 'owner_test', role: 'cashier', active: true, displayName: 'Cashier A' },
        'tok-viewer': { uid: 'u_viewer', ownerId: 'owner_test', role: 'viewer', active: true },
        'tok-mgr': { uid: 'u_mgr', ownerId: 'owner_test', role: 'manager', active: true, displayName: 'Manager A', canViewCosts: true, canEditCosts: false },
        'tok-mgr-edit': { uid: 'u_mgr_edit', ownerId: 'owner_test', role: 'manager', active: true, displayName: 'Manager B', canViewCosts: true, canEditCosts: true },
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server.js startup timeout')), 10_000);
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('Server listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server.js exited early with code ${code}`));
      });
    });
    const base = `http://127.0.0.1:${port}`;
    const sync = async (token, body) => {
      const resp = await fetch(`${base}/api/financial-sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: resp.status, json: await resp.json() };
    };

    const viewer = await sync('tok-viewer', { kind: 'sale', entityId: 's_recent' });
    assert.equal(viewer.status, 403);
    assert.equal(viewer.json.code, 'FINANCIAL_SYNC_FORBIDDEN_ROLE');
    assert.equal(readState().saleFinancials.s_recent, undefined);

    const stale = await sync('tok-cashier', { kind: 'sale', entityId: 's_old' });
    assert.equal(stale.status, 403);
    assert.equal(stale.json.code, 'FINANCIAL_SYNC_STALE_ENTITY');
    assert.equal(readState().saleFinancials.s_old, undefined);

    for (const token of ['tok-cashier', 'tok-mgr']) {
      const overwrite = await sync(token, { kind: 'sale', entityId: 's_hist' });
      assert.equal(overwrite.status, 403, token);
      assert.equal(overwrite.json.code, 'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN', token);
      assert.equal(readState().saleFinancials.s_hist.costTotal, 80);
      assert.equal(readState().saleFinancials.s_hist.profit, 120);
    }

    // Caller-supplied strictCosts:false (and a spoofed role) must be ignored.
    const missing = await sync('tok-cashier', { kind: 'sale', entityId: 's_missing', strictCosts: false, role: 'owner', canEditCosts: true });
    assert.equal(missing.status, 422);
    assert.equal(missing.json.code, 'MISSING_PRODUCT_COST');
    assert.equal(readState().saleFinancials.s_missing, undefined);

    // Legitimate recent first-write by its creator still works, leaking no numbers.
    const recent = await sync('tok-cashier', { kind: 'sale', entityId: 's_recent' });
    assert.equal(recent.status, 200);
    assert.equal(recent.json.ok, true);
    assert.equal('profit' in recent.json, false);
    assert.equal('costTotal' in recent.json, false);
    assert.ok(readState().saleFinancials.s_recent);

    // Manager + canEditCosts overwrite preserves historical 80/120, not today's 999.
    const privileged = await sync('tok-mgr-edit', { kind: 'sale', entityId: 's_hist' });
    assert.equal(privileged.status, 200);
    assert.equal(privileged.json.overwritten, true);
    assert.equal(privileged.json.historicalCostPreserved, true);
    const state = readState();
    assert.equal(state.saleFinancials.s_hist.costTotal, 80);
    assert.equal(state.saleFinancials.s_hist.profit, 120);
    const auditRecords = Object.values(state.auditLogs || {});
    const auditSummaries = auditRecords
      .map(({ beforeSummary = '', afterSummary = '' }) => `${beforeSummary}\n${afterSummary}`)
      .join('\n');
    assert.match(auditSummaries, /FINANCIAL_SYNC_STALE_ENTITY/);
    assert.match(auditSummaries, /FINANCIAL_SYNC_OVERWRITE_FORBIDDEN/);
    assert.match(auditSummaries, /MISSING_PRODUCT_COST/);
    assert.match(auditSummaries, /PRIVILEGED_OVERWRITE/);
    assert.equal(
      auditRecords.some((record) => ['cost', 'costTotal', 'costPrice', 'profit'].some((key) => key in record)),
      false,
      'audit records must not expose financial value fields'
    );
    assert.doesNotMatch(auditSummaries, /\b(?:cost|profit|costTotal|costPrice)\s*[:=]\s*999\b/i);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', name: 'Cable', retailPrice: 100 } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 40 } },
    sales: {
      s_race: {
        ownerId: 'o1',
        createdAt: NOW_ISO(),
        createdByName: 'Cashier A',
        subtotal: 100,
        discount: 0,
        deliveryFee: 0,
        extraChargesTotal: 0,
        items: [{ productId: 'p1', qty: 1, unitPrice: 100 }],
      },
    },
  });

  const results = await Promise.all([
    syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_race', ownerId: 'o1', actor: CASHIER }),
    syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_race', ownerId: 'o1', actor: CASHIER }),
  ]);

  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(results.filter((result) => result.code === 'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN').length, 1);
  assert.equal(adapter.store.saleFinancials.s_race.costTotal, 40);
  assert.equal(adapter.store.saleFinancials.s_race.profit, 60);
});
test('5. Agent daily report profit is IDENTICAL before and after financial isolation via mergeIsolatedErpFinancials', () => {
  const createdAt = '2026-12-30T10:00:00.000Z';
  const preIsolation = buildDailyReport(
    {
      sales: [
        {
          id: 's1',
          invoiceNo: 'INV-1',
          createdAt,
          status: 'completed',
          subtotal: 1000,
          discount: 100,
          total: 900,
          paidAmount: 900,
          costTotal: 600,
          profit: 300,
        },
      ],
      transactions: [],
      products: [{ id: 'p1', costPrice: 600 }],
      repairs: [],
      customers: [],
    },
    { dateKey: '2026-12-30', includeCostsProfit: true }
  );

  // Post-isolation public docs have ZERO inline cost/profit fields!
  const merged = mergeIsolatedErpFinancials({
    sales: [
      {
        id: 's1',
        invoiceNo: 'INV-1',
        createdAt,
        status: 'completed',
        subtotal: 1000,
        discount: 100,
        total: 900,
        paidAmount: 900,
      },
    ],
    products: [{ id: 'p1' }],
    repairs: [],
    transactions: [],
    saleFinancials: [{ id: 's1', ownerId: 'o1', costTotal: 600, profit: 300 }],
    productFinancials: [{ id: 'p1', ownerId: 'o1', costPrice: 600 }],
  });

  const postIsolation = buildDailyReport(
    { ...merged, customers: [] },
    { dateKey: '2026-12-30', includeCostsProfit: true }
  );

  assert.equal(postIsolation.sales.total, preIsolation.sales.total);
  assert.equal(postIsolation.sales.costTotal, preIsolation.sales.costTotal);
  assert.equal(postIsolation.sales.profit, preIsolation.sales.profit);
  assert.equal(postIsolation.sales.profit, 300);
});

test('6. financialPrivacy & StoreContext strictly isolate products, sales, repairs, AND transactions', () => {
  const storeCtx = fs.readFileSync(path.join(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  const helper = fs.readFileSync(path.join(process.cwd(), 'src/utils/financialPrivacy.ts'), 'utf8');

  assert.match(helper, /export function stripTransactionFinancials/);
  assert.match(helper, /export function mergeTransactionWithFinancials/);
  assert.match(storeCtx, /if \(canViewCostsSession\) \{\s*subscribeMap<TransactionFinancialDoc/);
  assert.match(storeCtx, /doc\(db, 'transactionFinancials', txRef\.id\)/);

  const plan = buildFinancialMigrationPlan({
    transactions: [{ id: 't1', ownerId: 'o1', type: 'purchase', costTotal: 100, items: [{ qty: 1, unitPrice: 100, priorCostPrice: 90 }] }],
  });
  assert.equal(plan.writes[0].collection, 'transactionFinancials');
  assert.deepEqual(plan.writes[0].data.priorCostPrices, [90]);
});

test('7. Migration detects conflicting isolated doc, sanitizes legacy purchase notes, and restores them on rollback', async () => {
  const conflictAdapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', costPrice: 40 } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 99 } }, // newer/conflicting value!
  });
  const conflictRes = await runFinancialMigration(conflictAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/conflict.json',
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.code, 'ISOLATED_DOC_CONFLICT_ABORTED');
  assert.equal(conflictAdapter.store.productFinancials.p1.costPrice, 99); // NOT overwritten!

  // Matching totals must not hide a conflict in historical per-line costs.
  const saleLineConflictAdapter = makeMockAdapter({
    sales: {
      s_line: {
        ownerId: 'o1',
        costTotal: 40,
        profit: 60,
        items: [{ productId: 'p1', qty: 1, unitPrice: 100, costPrice: 40 }],
      },
    },
    saleFinancials: {
      s_line: { ownerId: 'o1', costTotal: 40, profit: 60, lineCosts: [99] },
    },
  });
  const saleLineConflict = await runFinancialMigration(saleLineConflictAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/sale-line-conflict.json',
  });
  assert.equal(saleLineConflict.ok, false);
  assert.equal(saleLineConflict.code, 'ISOLATED_DOC_CONFLICT_ABORTED');
  assert.deepEqual(saleLineConflictAdapter.store.saleFinancials.s_line.lineCosts, [99]);
  assert.equal(saleLineConflictAdapter.store.sales.s_line.items[0].costPrice, 40);

  // Transaction cost arrays are historical data too, even when totals are absent.
  const transactionLineConflictAdapter = makeMockAdapter({
    transactions: {
      t_line: {
        ownerId: 'o1',
        type: 'purchase',
        items: [{ productId: 'p1', qty: 1, unitPrice: 100, priorCostPrice: 35 }],
      },
    },
    transactionFinancials: {
      t_line: { ownerId: 'o1', priorCostPrices: [34], purchaseUnitCosts: [100] },
    },
  });
  const transactionLineConflict = await runFinancialMigration(transactionLineConflictAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/transaction-line-conflict.json',
  });
  assert.equal(transactionLineConflict.ok, false);
  assert.equal(transactionLineConflict.code, 'ISOLATED_DOC_CONFLICT_ABORTED');
  assert.deepEqual(transactionLineConflictAdapter.store.transactionFinancials.t_line.priorCostPrices, [34]);
  assert.equal(transactionLineConflictAdapter.store.transactions.t_line.items[0].priorCostPrice, 35);

  const noteAdapter = makeMockAdapter({
    transactions: {
      t_note: {
        ownerId: 'o1',
        type: 'purchase',
        note: 'شراء شاشة (×2 @ 150) بسعر 150 ج.م',
        items: [{ productId: 'p1', qty: 2, unitPrice: 150 }],
      },
    },
  });
  const applyRes = await runFinancialMigration(noteAdapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/note.json',
    resumeStatePath: '/bk/note-state.json',
  });
  assert.equal(applyRes.ok, true);
  assert.equal(typeof applyRes.backupChecksum, 'string');
  assert.equal(applyRes.backupChecksum.length, 64);
  assert.doesNotMatch(noteAdapter.store.transactions.t_note.note, /@\s*150/);
  assert.doesNotMatch(noteAdapter.store.transactions.t_note.note, /بسعر\s+150/);
  assert.equal(noteAdapter.store.transactions.t_note.items[0].unitPrice, 0);

  const rbRes = await runFinancialMigration(noteAdapter, {
    mode: 'rollback',
    confirmOwner: 'o1',
    backupPath: '/bk/note.json',
  });
  assert.equal(rbRes.ok, true);
  assert.equal(noteAdapter.store.transactions.t_note.note, 'شراء شاشة (×2 @ 150) بسعر 150 ج.م');
});

test('8. Migration resumes safely after a simulated mid-run crash without re-copying or overwriting backup', async () => {
  const adapter = makeMockAdapter({
    products: {
      p1: { ownerId: 'o1', costPrice: 10 },
      p2: { ownerId: 'o1', costPrice: 20 },
    },
  });
  const origSetDoc = adapter.setDoc.bind(adapter);
  let calls = 0;
  adapter.setDoc = async (col, id, data) => {
    calls += 1;
    if (calls === 2) throw new Error('SIMULATED_CRASH_MID_COPY');
    return origSetDoc(col, id, data);
  };

  await assert.rejects(
    () =>
      runFinancialMigration(adapter, {
        mode: 'apply',
        confirmOwner: 'o1',
        backupPath: '/bk/crash.json',
        resumeStatePath: '/bk/crash-state.json',
      }),
    /SIMULATED_CRASH_MID_COPY/
  );
  assert.equal(adapter.getBackupSaves(), 1);
  assert.equal(adapter.store.products.p1.costPrice, 10); // not stripped yet!
  assert.equal(adapter.store.products.p2.costPrice, 20);

  // Restore healthy setDoc and resume
  adapter.setDoc = origSetDoc;
  const resumed = await runFinancialMigration(adapter, {
    mode: 'apply',
    confirmOwner: 'o1',
    backupPath: '/bk/crash.json',
    resume: true,
    resumeStatePath: '/bk/crash-state.json',
  });
  assert.equal(resumed.ok, true);
  assert.equal(adapter.getBackupSaves(), 1); // backup NEVER overwritten!
  assert.equal(adapter.store.productFinancials.p1.costPrice, 10);
  assert.equal(adapter.store.productFinancials.p2.costPrice, 20);
  assert.equal('costPrice' in adapter.store.products.p1, false);
  assert.equal('costPrice' in adapter.store.products.p2, false);
});

test('9. erpDataProvider warns on missing saleFinancials, merges repair lineCosts, and rejects mismatched ownerId', () => {
  const merged = mergeIsolatedErpFinancials({
    sales: [
      { id: 's_ok', ownerId: 'o1', status: 'completed', total: 100 },
      { id: 's_missing', ownerId: 'o1', status: 'completed', total: 200 },
      { id: 's_wrong_owner', ownerId: 'o1', status: 'completed', total: 300 },
    ],
    saleFinancials: [
      { id: 's_ok', ownerId: 'o1', costTotal: 60, profit: 40 },
      { id: 's_wrong_owner', ownerId: 'o_other', costTotal: 999, profit: -699 },
    ],
    repairs: [
      { id: 'r1', ownerId: 'o1', partsLog: [{ productId: 'p1', name: 'Screen', cost: 0 }] },
    ],
    repairFinancials: [
      { id: 'r1', ownerId: 'o1', partsCost: 150, lineCosts: [150] },
    ],
  });

  assert.equal(merged.sales[0].profit, 40);
  assert.equal(merged.sales[2].profit, undefined); // rejected wrong ownerId!
  assert.equal(merged._financialWarnings.missingSaleFinancialCount, 2);
  assert.deepEqual(merged._financialWarnings.missingSaleFinancialIds, ['s_missing', 's_wrong_owner']);
  assert.equal(merged.repairs[0].partsCost, 150);
  assert.equal(merged.repairs[0].partsLog[0].cost, 150);
});

test('10. syncFinancialRecord multiplies repair qty, prefers original saleFinancials.lineCosts on return, and supports strictCosts', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', name: 'Battery' } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 999 } }, // newer cost differs from original sale!
    sales: {
      s1: {
        ownerId: 'o1',
        createdAt: OLD_ISO(),
        createdByName: 'Cashier A',
        subtotal: 200,
        items: [{ productId: 'p1', qty: 1, unitPrice: 200 }],
      },
    },
    saleFinancials: {
      s1: { ownerId: 'o1', costTotal: 80, profit: 120, lineCosts: [80] },
    },
    repairs: {
      r1: { ownerId: 'o1', createdAt: OLD_ISO(), updatedAt: NOW_ISO(), partsLog: [{ productId: 'p1', qty: 2, name: 'Battery', at: NOW_ISO() }] },
    },
    transactions: {
      t_ret: {
        ownerId: 'o1',
        createdAt: NOW_ISO(),
        createdByName: 'Cashier A',
        type: 'sale',
        direction: 'out',
        originalSaleId: 's1',
        invoiceTotal: 200,
        items: [{ productId: 'p1', qty: 1, unitPrice: 200 }],
      },
    },
  });

  const retRes = await syncFinancialRecord(adapter, { kind: 'transaction_return', entityId: 't_ret', ownerId: 'o1', actor: CASHIER });
  assert.equal(retRes.ok, true);
  // MUST use original sale cost (80), NOT current product cost (999)!
  assert.equal(adapter.store.transactionFinancials.t_ret.costTotal, -80);
  assert.equal(adapter.store.transactionFinancials.t_ret.profit, -120);

  const repRes = await syncFinancialRecord(adapter, { kind: 'repair', entityId: 'r1', ownerId: 'o1', actor: TECHNICIAN });
  assert.equal(repRes.ok, true);
  assert.equal(adapter.store.repairFinancials.r1.partsCost, 1998); // 2 * 999

  // Strict mode fails cleanly when a product cost is missing
  adapter.store.sales.s_bad = { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 50, items: [{ productId: 'p_missing', qty: 1 }] };
  const strictRes = await syncFinancialRecord(adapter, {
    kind: 'sale',
    entityId: 's_bad',
    ownerId: 'o1',
    actor: CASHIER,
    strictCosts: true,
  });
  assert.equal(strictRes.ok, false);
  assert.equal(strictRes.code, 'MISSING_PRODUCT_COST');
  assert.equal(adapter.store.saleFinancials.s_bad, undefined); // no final profit written
});

test('11. Server wires POST /api/financial-sync and StoreContext closes transaction note/item/restore leaks', () => {
  const serverJs = fs.readFileSync(path.join(process.cwd(), 'server.js'), 'utf8');
  const storeCtx = fs.readFileSync(path.join(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  const privacyTs = fs.readFileSync(path.join(process.cwd(), 'src/utils/financialPrivacy.ts'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));

  assert.match(serverJs, /app\.post\('\/api\/financial-sync'/);
  assert.match(serverJs, /syncFinancialRecord\(financialSyncAdapter/);
  assert.match(storeCtx, /notifyServerFinancialSync\('sale', saleRef\.id\)/);
  assert.match(storeCtx, /sanitizeTransactionNote/);
  assert.match(storeCtx, /stripTransactionFinancials\(rest/);
  assert.match(privacyTs, /export function sanitizeTransactionNote/);
  assert.ok(pkg.devDependencies['firebase-tools'], 'firebase-tools must be pinned in devDependencies');
  assert.ok(pkg.devDependencies['@firebase/rules-unit-testing'], '@firebase/rules-unit-testing must be in devDependencies');
});

test('12. transfer_product sync, resolveAuthenticatedWorkspace, live HTTP /api/financial-sync auth, and StoreContext canWriteCosts guards', async () => {
  // 1) transfer_product sync copies authoritative source cost without leaking costPrice
  const adapter = makeMockAdapter({
    products: {
      p_src: { ownerId: 'o1', name: 'Cable', updatedAt: NOW_ISO() },
      p_dst: { ownerId: 'o1', name: 'Cable', sourceProductId: 'p_src', updatedAt: NOW_ISO() },
    },
    productFinancials: { p_src: { ownerId: 'o1', costPrice: 42.5 } },
  });
  const trRes = await syncFinancialRecord(adapter, { kind: 'transfer_product', entityId: 'p_dst', ownerId: 'o1', actor: CASHIER });
  assert.equal(trRes.ok, true);
  assert.equal('costPrice' in trRes, false);
  assert.equal(adapter.store.productFinancials.p_dst.costPrice, 42.5);

  // strictCosts is the DEFAULT: a missing cost rejects and writes NO final profit,
  // even when the caller tries to relax it with strictCosts: false.
  adapter.store.sales.s_clean = { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p_missing', qty: 1 }] };
  const sCleanRes = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_clean', ownerId: 'o1', actor: CASHIER });
  assert.equal(sCleanRes.ok, false);
  assert.equal(sCleanRes.code, 'MISSING_PRODUCT_COST');
  assert.equal(sCleanRes.missingCostCount, 1);
  assert.equal(adapter.store.saleFinancials.s_clean, undefined);
  const sRelaxedRes = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_clean', ownerId: 'o1', actor: CASHIER, strictCosts: false });
  assert.equal(sRelaxedRes.ok, false);
  assert.equal(sRelaxedRes.code, 'MISSING_PRODUCT_COST');
  assert.equal(adapter.store.saleFinancials.s_clean, undefined);

  // 2) resolveAuthenticatedWorkspace works WITHOUT ERP_WORKSPACE_OWNER_ID
  const mockDocs = {
    // cashier with canEditCosts=true in the doc must be normalized to false (manager-only)
    'appUsers/u_active': { ownerId: { stringValue: 'owner_ws' }, role: { stringValue: 'cashier' }, active: { booleanValue: true }, displayName: { stringValue: 'Cashier' }, staffId: { stringValue: 'staff_1' }, canViewCosts: { booleanValue: true }, canEditCosts: { booleanValue: true } },
    'appUsers/u_manager': { ownerId: { stringValue: 'owner_ws' }, role: { stringValue: 'manager' }, active: { booleanValue: true }, displayName: { stringValue: 'Manager' }, canEditCosts: { booleanValue: true } },
    'appUsers/u_inactive': { ownerId: { stringValue: 'owner_ws' }, role: { stringValue: 'cashier' }, active: { booleanValue: false } },
    'settings/u_owner': { ownerId: { stringValue: 'u_owner' } },
  };
  const provider = createFirestoreErpDataProvider({
    projectId: 'test-proj',
    databaseId: 'test-db',
    ownerId: '',
    tokenProvider: async () => 'fake-token',
    fetchImpl: async (url) => {
      const m = String(url).match(/documents\/([^/]+)\/([^/?]+)$/);
      const key = m ? `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}` : '';
      if (!mockDocs[key]) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ name: `projects/test-proj/databases/test-db/documents/${key}`, fields: mockDocs[key] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const activeWs = await provider.resolveAuthenticatedWorkspace('u_active');
  assert.deepEqual(activeWs, { uid: 'u_active', ownerId: 'owner_ws', role: 'cashier', active: true, displayName: 'Cashier', username: '', staffId: 'staff_1', staffName: '', canViewCosts: true, canEditCosts: false });
  const managerWs = await provider.resolveAuthenticatedWorkspace('u_manager');
  assert.equal(managerWs.role, 'manager');
  assert.equal(managerWs.canEditCosts, true);
  assert.equal(managerWs.canViewCosts, true);
  const inactiveWs = await provider.resolveAuthenticatedWorkspace('u_inactive');
  assert.equal(inactiveWs.active, false);
  const ownerWs = await provider.resolveAuthenticatedWorkspace('u_owner');
  assert.deepEqual(ownerWs, { uid: 'u_owner', ownerId: 'u_owner', role: 'owner', active: true, displayName: 'owner', username: '', staffId: '', staffName: '', canViewCosts: true, canEditCosts: true });
  const unknownWs = await provider.resolveAuthenticatedWorkspace('u_unknown');
  assert.equal(unknownWs, null);

  // 3) Live HTTP test of server.js POST /api/financial-sync
  const port = 18500 + Math.floor(Math.random() * 1000);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-fin-sync-test-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STORE_BACKEND: 'file',
      WA_AGENT_STATE_FILE: path.join(tmpDir, 'state.json'),
      ALLOW_TEST_AUTH: 'true',
      ERP_WORKSPACE_OWNER_ID: 'owner_test',
      TEST_AUTH_USERS_JSON: JSON.stringify({
        'tok-inactive': { uid: 'u1', ownerId: 'owner_test', role: 'cashier', active: false },
        'tok-active': { uid: 'u2', ownerId: 'owner_test', role: 'cashier', active: true, displayName: 'Cashier A' },
        'tok-viewer': { uid: 'u3', ownerId: 'owner_test', role: 'viewer', active: true },
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server.js startup timeout')), 10_000);
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('Server listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server.js exited early with code ${code}`));
      });
    });

    const base = `http://127.0.0.1:${port}`;
    const rUnauth = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'sale', entityId: 's1' }),
    });
    assert.equal(rUnauth.status, 401);
    assert.equal((await rUnauth.json()).code, 'UNAUTHORIZED');

    const rInactive = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-inactive', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'sale', entityId: 's1' }),
    });
    assert.equal(rInactive.status, 403);
    assert.equal((await rInactive.json()).code, 'FORBIDDEN');

    const rBadKind = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-active', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'evil_kind', entityId: 's1' }),
    });
    assert.equal(rBadKind.status, 400);
    assert.equal((await rBadKind.json()).code, 'INVALID_PARAMS');

    // Viewer can never trigger a financial write, even for a well-formed request
    const rViewer = await fetch(`${base}/api/financial-sync`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-viewer', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'sale', entityId: 's1' }),
    });
    assert.equal(rViewer.status, 403);
    assert.equal((await rViewer.json()).code, 'FINANCIAL_SYNC_FORBIDDEN_ROLE');
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) StoreContext static checks: read-only canViewCosts vs write canWriteCostsSessionFlag + owner-only restore
  const storeCtx = fs.readFileSync(path.join(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  assert.match(storeCtx, /const canWriteCostsSessionFlag =/);
  assert.match(storeCtx, /sourceSaleId: saleRef\.id/);
  assert.match(storeCtx, /originalSaleId: sale\.id/);
  assert.match(storeCtx, /sourceProductId: prod\.id/);
  assert.match(storeCtx, /notifyServerFinancialSync\('trade_in_product'/);
  assert.match(storeCtx, /notifyServerFinancialSync\('transaction_return'/);
  assert.match(storeCtx, /notifyServerFinancialSync\('repair'/);
  assert.match(storeCtx, /notifyServerFinancialSync\('transfer_product'/);
  assert.match(storeCtx, /if \(!isOwner\) \{\s*pushToast\('استعادة النسخة الاحتياطية مقتصرة على المالك فقط\.'/);
  assert.doesNotMatch(storeCtx, /if \(canViewCostsSessionFlag\)\s*\{\s*(?:batch|transaction|trx)\.set/);
});

test('13. financial-sync gate: viewer/no-actor/old/creator-mismatch/overwrite rejected; privileged overwrite preserves historical lineCosts', async () => {
  const adapter = makeMockAdapter({
    products: {
      p1: { ownerId: 'o1', name: 'Phone', updatedAt: NOW_ISO() },
      p_src: { ownerId: 'o1', name: 'Cable', updatedAt: NOW_ISO() },
      p_dst2: { ownerId: 'o1', name: 'Cable', sourceProductId: 'p_src', updatedAt: OLD_ISO() },
    },
    // Today's product cost (999) differs sharply from every historical cost below.
    productFinancials: {
      p1: { ownerId: 'o1', costPrice: 999 },
      p_src: { ownerId: 'o1', costPrice: 999 },
      p_dst2: { ownerId: 'o1', costPrice: 42 },
    },
    sales: {
      s_recent_missing: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p_missing', qty: 1 }] },
      s_recent_ok: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
      s_old: { ownerId: 'o1', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
      s_other: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Sara', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
      s_hist: { ownerId: 'o1', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
      s_salesperson: { ownerId: 'o1', createdAt: NOW_ISO(), salespersonId: 'staff_cashier', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
    },
    saleFinancials: {
      s_hist: { ownerId: 'o1', costTotal: 80, profit: 120, lineCosts: [80], lineProductIds: ['p1'], updatedAt: OLD_ISO() },
    },
    repairs: {
      r_old_parts: { ownerId: 'o1', createdAt: OLD_ISO(), updatedAt: NOW_ISO(), partsLog: [{ productId: 'p1', qty: 1, at: OLD_ISO() }] },
    },
    transactions: {
      t_ret_old: { ownerId: 'o1', createdAt: NOW_ISO(), createdByName: 'Cashier A', type: 'sale', direction: 'out', originalSaleId: 's_old', invoiceTotal: 200, items: [{ productId: 'p1', qty: 1 }] },
    },
  });
  const auditCodes = () => Object.values(adapter.store.auditLogs).map((a) => a.afterSummary);

  // Default strictCosts: missing cost -> rejection, NO final profit document.
  const missing = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_recent_missing', ownerId: 'o1', actor: CASHIER });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 422);
  assert.equal(missing.code, 'MISSING_PRODUCT_COST');
  assert.equal(adapter.store.saleFinancials.s_recent_missing, undefined);

  // Viewer and missing actor can never write, even a recent first-write.
  const viewer = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_recent_ok', ownerId: 'o1', actor: VIEWER });
  assert.equal(viewer.status, 403);
  assert.equal(viewer.code, 'FINANCIAL_SYNC_FORBIDDEN_ROLE');
  const noActor = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_recent_ok', ownerId: 'o1' });
  assert.equal(noActor.status, 403);
  assert.equal(noActor.code, 'FINANCIAL_SYNC_ACTOR_REQUIRED');
  assert.equal(adapter.store.saleFinancials.s_recent_ok, undefined);

  // Old entity: normal member rejected; even the owner cannot fabricate its
  // historical profit from today's cost when no line costs were recorded.
  const stale = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_old', ownerId: 'o1', actor: CASHIER });
  assert.equal(stale.status, 403);
  assert.equal(stale.code, 'FINANCIAL_SYNC_STALE_ENTITY');
  const ownerOld = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_old', ownerId: 'o1', actor: OWNER });
  assert.equal(ownerOld.ok, false);
  assert.equal(ownerOld.code, 'HISTORICAL_COST_UNAVAILABLE');
  assert.equal(adapter.store.saleFinancials.s_old, undefined);

  // Recent entity created by someone else: normal sync is creator-only.
  const other = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_other', ownerId: 'o1', actor: CASHIER });
  assert.equal(other.status, 403);
  assert.equal(other.code, 'FINANCIAL_SYNC_CREATOR_MISMATCH');
  assert.equal(adapter.store.saleFinancials.s_other, undefined);
  // ...while a recorded salespersonId matching the actor's staffId is accepted.
  const salesperson = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_salesperson', ownerId: 'o1', actor: CASHIER });
  assert.equal(salesperson.ok, true);

  // Existing historical financial doc: cashier AND manager-without-canEditCosts
  // are rejected and history is byte-identical afterwards.
  const histBefore = structuredClone(adapter.store.saleFinancials.s_hist);
  for (const actor of [CASHIER, MANAGER_NO_EDIT, VIEWER]) {
    const res = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_hist', ownerId: 'o1', actor });
    assert.equal(res.ok, false, actor.role);
    assert.equal(res.status, 403, actor.role);
    assert.deepEqual(adapter.store.saleFinancials.s_hist, histBefore);
  }
  // Manager WITH canEditCosts may overwrite, but recorded lineCosts (80) are
  // preserved — today's product cost (999) never rewrites historical profit.
  const mgrEdit = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_hist', ownerId: 'o1', actor: MANAGER_EDIT });
  assert.equal(mgrEdit.ok, true);
  assert.equal(mgrEdit.overwritten, true);
  assert.equal(mgrEdit.historicalCostPreserved, true);
  assert.equal(adapter.store.saleFinancials.s_hist.costTotal, 80);
  assert.equal(adapter.store.saleFinancials.s_hist.profit, 120);
  assert.deepEqual(adapter.store.saleFinancials.s_hist.lineCosts, [80]);

  // Return today of an old sale with no recorded original line costs: rejected
  // rather than costed at today's price.
  const retOld = await syncFinancialRecord(adapter, { kind: 'transaction_return', entityId: 't_ret_old', ownerId: 'o1', actor: CASHIER });
  assert.equal(retOld.ok, false);
  assert.equal(retOld.code, 'HISTORICAL_COST_UNAVAILABLE');
  assert.equal(adapter.store.transactionFinancials.t_ret_old, undefined);

  // Legacy repair whose parts were consumed long ago with no recorded costs.
  const repairOld = await syncFinancialRecord(adapter, { kind: 'repair', entityId: 'r_old_parts', ownerId: 'o1', actor: TECHNICIAN });
  assert.equal(repairOld.ok, false);
  assert.equal(repairOld.code, 'HISTORICAL_COST_UNAVAILABLE');
  assert.equal(adapter.store.repairFinancials.r_old_parts, undefined);

  // Transfer product with an existing historical cost: member rejected; owner
  // overwrite preserves 42 instead of copying today's source cost (999).
  const transferMember = await syncFinancialRecord(adapter, { kind: 'transfer_product', entityId: 'p_dst2', ownerId: 'o1', actor: CASHIER });
  assert.equal(transferMember.status, 403);
  assert.equal(adapter.store.productFinancials.p_dst2.costPrice, 42);
  const transferOwner = await syncFinancialRecord(adapter, { kind: 'transfer_product', entityId: 'p_dst2', ownerId: 'o1', actor: OWNER });
  assert.equal(transferOwner.ok, true);
  assert.equal(transferOwner.historicalCostPreserved, true);
  assert.equal(adapter.store.productFinancials.p_dst2.costPrice, 42);

  // Clear audit trail for rejections + privileged overwrite, with no cost numbers.
  const codes = auditCodes().join('\n');
  for (const expected of [
    'MISSING_PRODUCT_COST',
    'FINANCIAL_SYNC_FORBIDDEN_ROLE',
    'FINANCIAL_SYNC_ACTOR_REQUIRED',
    'FINANCIAL_SYNC_STALE_ENTITY',
    'HISTORICAL_COST_UNAVAILABLE',
    'FINANCIAL_SYNC_CREATOR_MISMATCH',
    'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN',
    'PRIVILEGED_OVERWRITE',
  ]) {
    assert.match(codes, new RegExp(expected), expected);
  }
  const auditSummaries = Object.values(adapter.store.auditLogs)
    .map(({ beforeSummary = '', afterSummary = '' }) => `${beforeSummary}\n${afterSummary}`)
    .join('\n');
  assert.doesNotMatch(auditSummaries, /999/);
});

test('14. Live HTTP /api/financial-sync: rejection, strictCosts cannot be relaxed, history not overwritten', async () => {
  const port = 19500 + Math.floor(Math.random() * 1000);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-fin-sync-http-'));
  const stateFile = path.join(tmpDir, 'financial-store.json');
  const seed = {
    products: { p1: { ownerId: 'owner_test', name: 'Phone', updatedAt: NOW_ISO() } },
    productFinancials: { p1: { ownerId: 'owner_test', costPrice: 999 } },
    sales: {
      s_recent: { ownerId: 'owner_test', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p1', qty: 1 }] },
      s_missing: { ownerId: 'owner_test', createdAt: NOW_ISO(), createdByName: 'Cashier A', subtotal: 100, items: [{ productId: 'p_missing', qty: 1 }] },
      s_old: { ownerId: 'owner_test', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
      s_hist: { ownerId: 'owner_test', createdAt: OLD_ISO(), createdByName: 'Cashier A', subtotal: 200, items: [{ productId: 'p1', qty: 1 }] },
    },
    saleFinancials: {
      s_hist: { ownerId: 'owner_test', costTotal: 80, profit: 120, lineCosts: [80], lineProductIds: ['p1'], updatedAt: OLD_ISO() },
    },
  };
  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      WA_AGENT_STORE_BACKEND: 'file',
      WA_AGENT_STATE_FILE: path.join(tmpDir, 'state.json'),
      ALLOW_TEST_AUTH: 'true',
      ALLOW_TEST_FINANCIAL_SYNC: 'true',
      TEST_FINANCIAL_SYNC_STORE_JSON: JSON.stringify(seed),
      TEST_FINANCIAL_SYNC_STATE_FILE: stateFile,
      ERP_WORKSPACE_OWNER_ID: 'owner_test',
      TEST_AUTH_USERS_JSON: JSON.stringify({
        'tok-cashier': { uid: 'u_cashier', ownerId: 'owner_test', role: 'cashier', active: true, displayName: 'Cashier A' },
        'tok-viewer': { uid: 'u_viewer', ownerId: 'owner_test', role: 'viewer', active: true },
        'tok-mgr': { uid: 'u_mgr', ownerId: 'owner_test', role: 'manager', active: true, displayName: 'Manager A', canViewCosts: true, canEditCosts: false },
        'tok-mgr-edit': { uid: 'u_mgr_edit', ownerId: 'owner_test', role: 'manager', active: true, displayName: 'Manager B', canViewCosts: true, canEditCosts: true },
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server.js startup timeout')), 10_000);
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('Server listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`server.js exited early with code ${code}`));
      });
    });
    const base = `http://127.0.0.1:${port}`;
    const sync = async (token, body) => {
      const resp = await fetch(`${base}/api/financial-sync`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: resp.status, json: await resp.json() };
    };

    const viewer = await sync('tok-viewer', { kind: 'sale', entityId: 's_recent' });
    assert.equal(viewer.status, 403);
    assert.equal(viewer.json.code, 'FINANCIAL_SYNC_FORBIDDEN_ROLE');
    assert.equal(readState().saleFinancials.s_recent, undefined);

    const stale = await sync('tok-cashier', { kind: 'sale', entityId: 's_old' });
    assert.equal(stale.status, 403);
    assert.equal(stale.json.code, 'FINANCIAL_SYNC_STALE_ENTITY');
    assert.equal(readState().saleFinancials.s_old, undefined);

    for (const token of ['tok-cashier', 'tok-mgr']) {
      const overwrite = await sync(token, { kind: 'sale', entityId: 's_hist' });
      assert.equal(overwrite.status, 403, token);
      assert.equal(overwrite.json.code, 'FINANCIAL_SYNC_OVERWRITE_FORBIDDEN', token);
      assert.equal(readState().saleFinancials.s_hist.costTotal, 80);
      assert.equal(readState().saleFinancials.s_hist.profit, 120);
    }

    // Caller-supplied strictCosts:false (and a spoofed role) must be ignored.
    const missing = await sync('tok-cashier', { kind: 'sale', entityId: 's_missing', strictCosts: false, role: 'owner', canEditCosts: true });
    assert.equal(missing.status, 422);
    assert.equal(missing.json.code, 'MISSING_PRODUCT_COST');
    assert.equal(readState().saleFinancials.s_missing, undefined);

    // Legitimate recent first-write by its creator still works, leaking no numbers.
    const recent = await sync('tok-cashier', { kind: 'sale', entityId: 's_recent' });
    assert.equal(recent.status, 200);
    assert.equal(recent.json.ok, true);
    assert.equal('profit' in recent.json, false);
    assert.equal('costTotal' in recent.json, false);
    assert.ok(readState().saleFinancials.s_recent);

    // Manager + canEditCosts overwrite preserves historical 80/120, not today's 999.
    const privileged = await sync('tok-mgr-edit', { kind: 'sale', entityId: 's_hist' });
    assert.equal(privileged.status, 200);
    assert.equal(privileged.json.overwritten, true);
    assert.equal(privileged.json.historicalCostPreserved, true);
    const state = readState();
    assert.equal(state.saleFinancials.s_hist.costTotal, 80);
    assert.equal(state.saleFinancials.s_hist.profit, 120);
    const auditRecords = Object.values(state.auditLogs || {});
    const auditSummaries = auditRecords
      .map(({ beforeSummary = '', afterSummary = '' }) => `${beforeSummary}\n${afterSummary}`)
      .join('\n');
    assert.match(auditSummaries, /FINANCIAL_SYNC_STALE_ENTITY/);
    assert.match(auditSummaries, /FINANCIAL_SYNC_OVERWRITE_FORBIDDEN/);
    assert.match(auditSummaries, /MISSING_PRODUCT_COST/);
    assert.match(auditSummaries, /PRIVILEGED_OVERWRITE/);
    assert.equal(
      auditRecords.some((record) => ['cost', 'costTotal', 'costPrice', 'profit'].some((key) => key in record)),
      false,
      'audit records must not expose financial value fields'
    );
    assert.doesNotMatch(auditSummaries, /\b(?:cost|profit|costTotal|costPrice)\s*[:=]\s*999\b/i);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
