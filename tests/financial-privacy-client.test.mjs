import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';

// financialPrivacy.ts is pure (type-only imports), so transpile + import it
// directly without a build step or a specific Node type-stripping version.
const privacySource = fs.readFileSync(
  path.join(process.cwd(), 'src/utils/financialPrivacy.ts'),
  'utf8'
);
const { outputText } = ts.transpileModule(privacySource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-financial-privacy-'));
const tmpModule = path.join(tmpDir, 'financialPrivacy.mjs');
fs.writeFileSync(tmpModule, outputText);
const privacy = await import(tmpModule);

const storeCtx = fs.readFileSync(
  path.join(process.cwd(), 'src/context/StoreContext.tsx'),
  'utf8'
);

test('public line items never rewrite legacy costs (sale + purchase returns)', () => {
  const saleItems = privacy.publicSaleLineItems([
    { productId: 'p1', name: 'A', qty: 2, unitPrice: 100, costPrice: 60, returnedQty: 1 },
  ]);
  assert.deepEqual(saleItems, [
    { productId: 'p1', name: 'A', qty: 2, unitPrice: 100, returnedQty: 1 },
  ]);

  const purchaseItems = privacy.publicTransactionLineItems(
    [{ productId: 'p1', name: 'A', qty: 2, unitPrice: 60, priorCostPrice: 55, costPrice: 60, returnedQty: 1 }],
    true
  );
  assert.deepEqual(purchaseItems, [
    { productId: 'p1', name: 'A', qty: 2, unitPrice: 0, returnedQty: 1 },
  ]);

  // Sale-return transaction items keep the (non-sensitive) selling price.
  const saleReturnItems = privacy.publicTransactionLineItems(
    [{ productId: 'p1', name: 'A', qty: 1, unitPrice: 100, priorCostPrice: 55 }],
    false
  );
  assert.deepEqual(saleReturnItems, [{ productId: 'p1', name: 'A', qty: 1, unitPrice: 100 }]);
});

test('spread payloads are stripped before any public write', () => {
  const tx = privacy.stripSensitivePublicFields({
    type: 'purchase',
    amount: 120,
    costTotal: 120,
    profit: 10,
    internalNote: 'secret',
    note: 'شراء كابل ×2 @ 60',
    items: [{ name: 'cable', qty: 2, unitPrice: 60, priorCostPrice: 50 }],
  });
  assert.equal('costTotal' in tx, false);
  assert.equal('profit' in tx, false);
  assert.equal('internalNote' in tx, false);
  assert.equal(tx.items[0].unitPrice, 0);
  assert.equal('priorCostPrice' in tx.items[0], false);
  assert.equal(tx.note.includes('60'), false);

  const repair = privacy.stripSensitivePublicFields({
    ticketNo: 'R-1',
    partsCost: 80,
    partsLog: [{ productId: 'p1', name: 'screen', cost: 80, at: 't' }],
  });
  assert.equal('partsCost' in repair, false);
  assert.equal(repair.partsLog[0].cost, 0);

  const strippedTx = privacy.stripTransactionFinancials({
    type: 'purchase',
    costTotal: 5,
    profit: 1,
    internalNote: 'x',
    note: 'ok',
    items: [{ name: 'a', qty: 1, unitPrice: 9, priorCostPrice: 7, costPrice: 9 }],
  });
  assert.equal('internalNote' in strippedTx, false);
  assert.equal(strippedTx.items[0].unitPrice, 0);
  assert.equal('costPrice' in strippedTx.items[0], false);
});

test('legacy sensitive fields are mapped per public collection for deleteField()', () => {
  assert.deepEqual(privacy.LEGACY_SENSITIVE_FIELDS_BY_COLLECTION.products, ['costPrice', 'lastPurchasePrice']);
  assert.deepEqual(privacy.LEGACY_SENSITIVE_FIELDS_BY_COLLECTION.sales, [
    'costTotal',
    'profit',
    'internalNote',
  ]);
  assert.deepEqual(privacy.LEGACY_SENSITIVE_FIELDS_BY_COLLECTION.repairs, ['partsCost']);
  assert.deepEqual(privacy.LEGACY_SENSITIVE_FIELDS_BY_COLLECTION.transactions, [
    'costTotal',
    'profit',
  ]);
});

test('financial-sync outbox dedupes, parses defensively, and bounds retries', () => {
  const entry = {
    kind: 'sale',
    entityId: 's1',
    ownerUid: 'u1',
    attempts: 0,
    queuedAt: '2026-12-31T00:00:00.000Z',
  };
  let outbox = privacy.enqueueFinancialSyncOutbox([], entry);
  outbox = privacy.enqueueFinancialSyncOutbox(outbox, { ...entry, attempts: 1 });
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].attempts, 1);
  // Same entity under another owner is a different entry (no cross-account flush).
  outbox = privacy.enqueueFinancialSyncOutbox(outbox, { ...entry, ownerUid: 'u2' });
  assert.equal(outbox.length, 2);
  outbox = privacy.removeFinancialSyncOutboxEntry(outbox, entry);
  assert.deepEqual(outbox.map((e) => e.ownerUid), ['u2']);

  assert.deepEqual(privacy.parseFinancialSyncOutbox('not json'), []);
  assert.deepEqual(privacy.parseFinancialSyncOutbox('[{"kind":"evil","entityId":"x","ownerUid":"u"}]'), []);
  assert.equal(privacy.parseFinancialSyncOutbox(JSON.stringify([entry]))[0].entityId, 's1');

  assert.equal(privacy.isRetryableFinancialSyncStatus(500), true);
  assert.equal(privacy.isRetryableFinancialSyncStatus(429), true);
  // Strict-cost 422 must surface, not spin in an immediate retry loop.
  assert.equal(privacy.isRetryableFinancialSyncStatus(422), false);
  assert.equal(privacy.isRetryableFinancialSyncStatus(403), false);
  assert.ok(privacy.financialSyncRetryDelayMs(99) <= 5000);
});

test('StoreContext wires strict, awaited, queued sync and deleteField cleanup', () => {
  // strictCosts always sent; no fire-and-forget call sites remain.
  assert.match(storeCtx, /body: JSON\.stringify\(\{ kind, entityId, strictCosts: true \}\)/);
  assert.doesNotMatch(storeCtx, /void notifyServerFinancialSync/);
  assert.match(storeCtx, /warnIfFinancialSyncQueued\(await notifyServerFinancialSync\('sale', saleRef\.id\)\)/);
  assert.match(storeCtx, /flushFinancialSyncOutbox/);
  assert.match(storeCtx, /osama_financial_sync_outbox_v1/);

  // Returns strip public items instead of rewriting legacy costs.
  assert.match(storeCtx, /items: publicSaleLineItems\(saleItemsList/);
  assert.match(storeCtx, /items: publicTransactionLineItems\(purItems/);

  // Spread write paths are stripped.
  assert.match(storeCtx, /\.\.\.stripTransactionFinancials\(payload\)/);
  assert.match(storeCtx, /const publicRepair = stripSensitivePublicFields\(data/);
  assert.match(storeCtx, /\.\.\.stripSensitivePublicFields\(rest as Record<string, unknown>\)/);

  // deleteField cleanup on relevant updates + restore.
  assert.match(storeCtx, /legacySensitiveDeletePatch\('sales'\)/);
  assert.match(storeCtx, /legacySensitiveDeletePatch\('repairs'\)/);
  assert.match(storeCtx, /legacySensitiveDeletePatch\('products'\)/);
  assert.match(storeCtx, /legacySensitiveDeletePatch\('transactions'\)/);
  assert.doesNotMatch(storeCtx, /ops\.push\(\{ col: 'salePrivateNotes', id: sid, delete: true \}\)/);
  assert.doesNotMatch(storeCtx, /ops\.push\(\{ col: 'transactionFinancials', id: safeId, delete: true \}\)/);

  // Restore stays owner-only.
  assert.match(
    storeCtx,
    /if \(!isOwner\) \{\s*pushToast\('استعادة النسخة الاحتياطية مقتصرة على المالك فقط\.'/
  );
});

test('isolated null line costs remain unknown instead of becoming zero', () => {
  const sale = privacy.mergeSaleWithFinancials(
    { ownerId: 'o1', items: [{ productId: 'p1', qty: 1 }, { productId: 'p2', qty: 1 }] },
    { ownerId: 'o1', costTotal: 40, profit: 60, lineCosts: [40, null] },
    undefined,
    true,
    false
  );
  assert.equal(sale.items[0].costPrice, 40);
  assert.equal('costPrice' in sale.items[1], false);

  const repair = privacy.mergeRepairWithFinancials(
    { ownerId: 'o1', partsLog: [{ productId: 'p1', qty: 1 }, { productId: 'p2', qty: 1 }] },
    { ownerId: 'o1', partsCost: 25, lineCosts: [25, null] },
    true
  );
  assert.equal(repair.partsLog[0].cost, 25);
  assert.equal('cost' in repair.partsLog[1], false);
});
