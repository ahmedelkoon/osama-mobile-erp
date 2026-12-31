import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildFinancialMigrationPlan,
  runFinancialMigration,
} from '../scripts/migrate-financials.mjs';
import { syncFinancialRecord } from '../server/financialSync.js';
import { mergeIsolatedErpFinancials } from '../server/erpDataProvider.js';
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
      store[col][id] = next;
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

  // Rollback restores EVERY legacy inline field cleanly (including transactions!)
  const rbRes = await runFinancialMigration(adapter, { mode: 'rollback', backupPath: '/bk/prod.json' });
  assert.equal(rbRes.ok, true);
  assert.equal(rbRes.restored, 4);
  assert.equal(adapter.store.transactions.t1.costTotal, 5000);
  assert.equal(adapter.store.transactions.t1.items[0].unitPrice, 5000);
  assert.equal(adapter.store.transactions.t1.items[0].priorCostPrice, 4800);
});

test('4. Authoritative server syncFinancialRecord preserves exact cost/profit on unauthorized cashier writes without leaking values', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', name: 'Cable', retailPrice: 100 } },
    productFinancials: { p1: { ownerId: 'o1', costPrice: 40 } },
    sales: {
      s_cashier: {
        ownerId: 'o1',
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
        partsLog: [{ productId: 'p1', name: 'Cable', cost: 0, at: 't' }],
      },
    },
    transactions: {
      t_ret: {
        ownerId: 'o1',
        type: 'sale',
        direction: 'out',
        invoiceTotal: 100,
        items: [{ productId: 'p1', qty: 1, unitPrice: 100 }],
      },
    },
  });

  // Sale sync: 2*40=80 cost; profit = 200 - 20 + 10 - 80 = 110
  const sRes = await syncFinancialRecord(adapter, { kind: 'sale', entityId: 's_cashier', ownerId: 'o1' });
  assert.equal(sRes.ok, true);
  assert.equal('costTotal' in sRes, false); // NEVER leaked in response!
  assert.equal('profit' in sRes, false);
  assert.equal(adapter.store.saleFinancials.s_cashier.costTotal, 80);
  assert.equal(adapter.store.saleFinancials.s_cashier.profit, 110);
  assert.deepEqual(adapter.store.saleFinancials.s_cashier.lineCosts, [40]);

  // Repair part sync
  const rRes = await syncFinancialRecord(adapter, { kind: 'repair', entityId: 'r_tech', ownerId: 'o1' });
  assert.equal(rRes.ok, true);
  assert.equal('partsCost' in rRes, false);
  assert.equal(adapter.store.repairFinancials.r_tech.partsCost, 40);

  // Return transaction sync
  const tRes = await syncFinancialRecord(adapter, { kind: 'transaction_return', entityId: 't_ret', ownerId: 'o1' });
  assert.equal(tRes.ok, true);
  assert.equal(adapter.store.transactionFinancials.t_ret.costTotal, -40);
  assert.equal(adapter.store.transactionFinancials.t_ret.profit, -60);

  // Trade-in product sync reads authoritative sale.tradeInCredit
  adapter.store.products.trd1 = { ownerId: 'o1', name: 'Used Phone', sourceSaleId: 's_cashier' };
  const trdRes = await syncFinancialRecord(adapter, { kind: 'trade_in_product', entityId: 'trd1', ownerId: 'o1' });
  assert.equal(trdRes.ok, true);
  assert.equal(adapter.store.productFinancials.trd1.costPrice, 50);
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
