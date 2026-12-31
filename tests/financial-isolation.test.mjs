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
        subtotal: 200,
        items: [{ productId: 'p1', qty: 1, unitPrice: 200 }],
      },
    },
    saleFinancials: {
      s1: { ownerId: 'o1', costTotal: 80, profit: 120, lineCosts: [80] },
    },
    repairs: {
      r1: { ownerId: 'o1', partsLog: [{ productId: 'p1', qty: 2, name: 'Battery' }] },
    },
    transactions: {
      t_ret: {
        ownerId: 'o1',
        type: 'sale',
        direction: 'out',
        originalSaleId: 's1',
        invoiceTotal: 200,
        items: [{ productId: 'p1', qty: 1, unitPrice: 200 }],
      },
    },
  });

  const retRes = await syncFinancialRecord(adapter, { kind: 'transaction_return', entityId: 't_ret', ownerId: 'o1' });
  assert.equal(retRes.ok, true);
  // MUST use original sale cost (80), NOT current product cost (999)!
  assert.equal(adapter.store.transactionFinancials.t_ret.costTotal, -80);
  assert.equal(adapter.store.transactionFinancials.t_ret.profit, -120);

  const repRes = await syncFinancialRecord(adapter, { kind: 'repair', entityId: 'r1', ownerId: 'o1' });
  assert.equal(repRes.ok, true);
  assert.equal(adapter.store.repairFinancials.r1.partsCost, 1998); // 2 * 999

  // Strict mode fails cleanly when a product cost is missing
  adapter.store.sales.s_bad = { ownerId: 'o1', subtotal: 50, items: [{ productId: 'p_missing', qty: 1 }] };
  const strictRes = await syncFinancialRecord(adapter, {
    kind: 'sale',
    entityId: 's_bad',
    ownerId: 'o1',
    strictCosts: true,
  });
  assert.equal(strictRes.ok, false);
  assert.equal(strictRes.code, 'MISSING_PRODUCT_COST');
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
