import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildFinancialMigrationPlan,
  runFinancialMigration,
} from '../scripts/migrate-financials.mjs';

function makeMockAdapter(seed) {
  const store = {
    products: structuredClone(seed.products || {}),
    sales: structuredClone(seed.sales || {}),
    repairs: structuredClone(seed.repairs || {}),
    productFinancials: {},
    saleFinancials: {},
    repairFinancials: {},
    salePrivateNotes: {},
  };
  let corruptCopyOnce = false;
  let lastBackup = null;

  return {
    store,
    setCorruptCopyOnce(v) {
      corruptCopyOnce = v;
    },
    async listDocs(col) {
      return Object.entries(store[col] || {}).map(([id, data]) => ({ id, ...structuredClone(data) }));
    },
    async setDoc(col, id, data) {
      const next = structuredClone(data);
      if (corruptCopyOnce && col === 'productFinancials') {
        next.costPrice = 999999; // simulate mismatch
        corruptCopyOnce = false;
      }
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
    async saveBackup(_p, bk) {
      lastBackup = structuredClone(bk);
    },
    async loadBackup() {
      return structuredClone(lastBackup);
    },
  };
}

test('1. Migration dry-run produces accurate counts and performs ZERO writes or strips', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', sku: '1', name: 'Cable', costPrice: 40, retailPrice: 100 } },
    sales: {
      s1: {
        ownerId: 'o1',
        costTotal: 40,
        profit: 60,
        internalNote: 'خصم خاص لصديق',
        items: [{ productId: 'p1', name: 'Cable', qty: 1, unitPrice: 100, costPrice: 40 }],
      },
    },
    repairs: {
      r1: { ownerId: 'o1', partsCost: 120, partsLog: [{ productId: 'p1', name: 'Screen', cost: 120, at: '2026-12-30T10:00:00Z' }] },
    },
  });

  const res = await runFinancialMigration(adapter, { mode: 'dry-run' });
  assert.equal(res.ok, true);
  assert.equal(res.applied, false);
  assert.equal(res.counts.productsToMigrate, 1);
  assert.equal(res.counts.salesToMigrate, 1);
  assert.equal(res.counts.repairsToMigrate, 1);
  assert.equal(res.counts.isolatedWrites, 4);
  assert.equal(Object.keys(adapter.store.productFinancials).length, 0);
  assert.equal(adapter.store.products.p1.costPrice, 40);
});

test('2. Migration aborts BEFORE stripping legacy inline fields if read-back verification detects a mismatch', async () => {
  const adapter = makeMockAdapter({
    products: { p1: { ownerId: 'o1', costPrice: 40, retailPrice: 100 } },
  });
  adapter.setCorruptCopyOnce(true);

  const res = await runFinancialMigration(adapter, { mode: 'apply', backupPath: '/tmp/bk.json' });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'VERIFICATION_MISMATCH_ABORTED_BEFORE_STRIP');
  assert.equal(res.applied, false);
  assert.equal(res.mismatches.length, 1);
  assert.equal(adapter.store.products.p1.costPrice, 40); // NEVER stripped on mismatch!
});

test('3. Migration apply copies, verifies, strips ALL sensitive fields from public docs, and rollback restores exactly', async () => {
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
  });

  const applyRes = await runFinancialMigration(adapter, { mode: 'apply', backupPath: '/tmp/bk.json' });
  assert.equal(applyRes.ok, true);
  assert.equal(applyRes.applied, true);
  assert.equal(applyRes.mismatches.length, 0);

  // Public docs MUST contain ZERO sensitive fields
  assert.equal('costPrice' in adapter.store.products.p1, false);
  assert.equal('costTotal' in adapter.store.sales.s1, false);
  assert.equal('profit' in adapter.store.sales.s1, false);
  assert.equal('internalNote' in adapter.store.sales.s1, false);
  assert.equal('costPrice' in adapter.store.sales.s1.items[0], false);
  assert.equal('partsCost' in adapter.store.repairs.r1, false);
  assert.equal(adapter.store.repairs.r1.partsLog[0].cost, 0);

  // Isolated docs hold exact values
  assert.equal(adapter.store.productFinancials.p1.costPrice, 5000);
  assert.equal(adapter.store.saleFinancials.s1.costTotal, 5000);
  assert.equal(adapter.store.saleFinancials.s1.profit, 1500);
  assert.deepEqual(adapter.store.saleFinancials.s1.lineCosts, [5000]);
  assert.equal(adapter.store.salePrivateNotes.s1.internalNote, 'سري للمالك');
  assert.equal(adapter.store.repairFinancials.r1.partsCost, 300);

  // Rollback restores EVERY legacy inline field cleanly
  const rbRes = await runFinancialMigration(adapter, { mode: 'rollback', backupPath: '/tmp/bk.json' });
  assert.equal(rbRes.ok, true);
  assert.equal(rbRes.restored, 3);
  assert.equal(adapter.store.products.p1.costPrice, 5000);
  assert.equal(adapter.store.sales.s1.costTotal, 5000);
  assert.equal(adapter.store.sales.s1.profit, 1500);
  assert.equal(adapter.store.sales.s1.internalNote, 'سري للمالك');
  assert.equal(adapter.store.sales.s1.items[0].costPrice, 5000);
  assert.equal(adapter.store.repairs.r1.partsCost, 300);
  assert.equal(adapter.store.repairs.r1.partsLog[0].cost, 300);
});

test('4. financialPrivacy & StoreContext strictly isolate reads and writes for unauthorized staff', () => {
  const storeCtx = fs.readFileSync(path.join(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
  const helper = fs.readFileSync(path.join(process.cwd(), 'src/utils/financialPrivacy.ts'), 'utf8');

  assert.match(helper, /export function stripProductFinancials/);
  assert.match(helper, /export function stripSaleFinancials/);
  assert.match(helper, /export function stripRepairFinancials/);

  // Unauthorized staff NEVER subscribe to sensitive collections
  assert.match(storeCtx, /if \(canViewCostsSession\) \{\s*subscribeMap<ProductFinancialDoc/);
  assert.match(storeCtx, /if \(canViewCostsSession\) \{\s*subscribeMap<SaleFinancialDoc/);
  assert.match(storeCtx, /if \(isManagerSession\) \{\s*subscribeMap<SalePrivateNoteDoc/);
  assert.match(storeCtx, /if \(canViewCostsSession\) \{\s*subscribeMap<RepairFinancialDoc/);

  // Writes split sensitive fields into isolated collections
  assert.match(storeCtx, /batch\.set\(saleRef, publicSaleData\);/);
  assert.match(storeCtx, /doc\(db, 'saleFinancials', saleRef\.id\)/);
  assert.match(storeCtx, /doc\(db, 'salePrivateNotes', saleRef\.id\)/);
  assert.match(storeCtx, /doc\(db, 'productFinancials', ref\.id\)/);
  assert.match(storeCtx, /doc\(db, 'repairFinancials', ref\.id\)/);

  // Plan sanity
  const plan = buildFinancialMigrationPlan({ products: [{ id: 'p1', ownerId: 'o1', costPrice: 25 }] });
  assert.equal(plan.writes[0].collection, 'productFinancials');
  assert.equal(plan.strips[0].deleteFields[0], 'costPrice');
});
