import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SERIAL_STATUS,
  allocateFifoBatches,
  canChangeTrackingMode,
  computeWarrantyEndDate,
  createBatchFromPurchaseLine,
  formatInternalSerial,
  reconcileSerialStocktake,
  reverseBatchAllocations,
  stripBatchPrivateFields,
  stripSerialPrivateFields,
  transitionSerialStatus,
  validateSerialBatchForPurchase,
} from '../src/utils/trackingEngine.js';

import {
  DEFAULT_ERP_POLICY_SETTINGS,
  applyRounding,
  resolveCostBasis,
  resolveSupplierPurchasePrice,
  resolveUnitPrice,
  validateReturnQuantity,
} from '../src/utils/pricingEngine.js';

test('trackingEngine: blocks changing tracking mode on stock/history unless via opening init (R-A-02)', () => {
  assert.equal(canChangeTrackingMode({ qty: 0 }, false).allowed, true);
  assert.equal(canChangeTrackingMode({ qty: 5 }, false).allowed, false);
  assert.equal(canChangeTrackingMode({ qty: 0 }, true).allowed, false);
  assert.equal(canChangeTrackingMode({ qty: 5 }, true, true).allowed, true);
});

test('trackingEngine: allocates FIFO across oldest batches first and reverses back to original lots (R-A-31, R-A-40)', () => {
  const b1 = createBatchFromPurchaseLine({
    id: 'b1',
    batchNo: 'B-001',
    productId: 'p1',
    receivedAt: '2026-12-01T10:00:00Z',
    qty: 3,
    unitCost: 100,
  });
  const b2 = createBatchFromPurchaseLine({
    id: 'b2',
    batchNo: 'B-002',
    productId: 'p1',
    receivedAt: '2026-12-10T10:00:00Z',
    qty: 5,
    unitCost: 120,
  });

  const saleAlloc = allocateFifoBatches([b2, b1], 5);
  assert.equal(saleAlloc.ok, true);
  assert.equal(saleAlloc.allocations.length, 2);
  assert.equal(saleAlloc.allocations[0].batchId, 'b1');
  assert.equal(saleAlloc.allocations[0].qty, 3);
  assert.equal(saleAlloc.allocations[1].batchId, 'b2');
  assert.equal(saleAlloc.allocations[1].qty, 2);
  assert.equal(saleAlloc.totalCost, 3 * 100 + 2 * 120);
  assert.equal(saleAlloc.effectiveUnitCost, 108);

  const reversed = reverseBatchAllocations(saleAlloc.updatedBatches, saleAlloc.allocations);
  const restoredB1 = reversed.updatedBatches.find((b) => b.id === 'b1');
  const restoredB2 = reversed.updatedBatches.find((b) => b.id === 'b2');
  assert.equal(restoredB1?.remainingQty, 3);
  assert.equal(restoredB1?.status, 'active');
  assert.equal(restoredB2?.remainingQty, 5);
  assert.equal(reversed.restoredCost, 540);
});

test('trackingEngine: blocks manual batch override for unauthorized role or missing reason (R-A-32)', () => {
  const batches = [
    createBatchFromPurchaseLine({ id: 'b1', productId: 'p1', receivedAt: '2026-12-01', qty: 2, unitCost: 100 }),
    createBatchFromPurchaseLine({ id: 'b2', productId: 'p1', receivedAt: '2026-12-02', qty: 2, unitCost: 150 }),
  ];

  // Denied for cashier
  const denied = allocateFifoBatches(batches, 1, {
    manualBatchId: 'b2',
    manualOverridePolicy: 'manager',
    actorRole: 'cashier',
    overrideReason: 'عميل طلب الدفعة الجديدة',
  });
  assert.equal(denied.ok, false);

  // Denied without reason
  const noReason = allocateFifoBatches(batches, 1, {
    manualBatchId: 'b2',
    manualOverridePolicy: 'manager',
    actorRole: 'manager',
    overrideReason: '',
  });
  assert.equal(noReason.ok, false);

  // Allowed for manager with reason
  const allowed = allocateFifoBatches(batches, 1, {
    manualBatchId: 'b2',
    manualOverridePolicy: 'manager',
    actorRole: 'manager',
    overrideReason: 'اختبار جودة الدفعة الجديدة',
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.allocations[0].batchId, 'b2');
  assert.equal(allowed.allocations[0].manualOverride, true);
});

test('trackingEngine: blocks shortage by default and flags pending reconciliation when allowed (R-A-33)', () => {
  const batches = [
    createBatchFromPurchaseLine({ id: 'b1', productId: 'p1', receivedAt: '2026-12-01', qty: 2, unitCost: 100 }),
  ];

  const blocked = allocateFifoBatches(batches, 4, { allowShortage: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.shortageQty, 2);

  const allowed = allocateFifoBatches(batches, 4, { allowShortage: true, fallbackUnitCost: 110 });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.hasShortage, true);
  assert.equal(allowed.allocations[1].pendingReconciliation, true);
  assert.equal(allowed.totalCost, 2 * 100 + 2 * 110);
});

test('trackingEngine: validates serial lists, generates unique internal format, and enforces FSM (R-A-14, R-A-15, R-A-20)', () => {
  assert.equal(formatInternalSerial('itm', 'scr 12', 7), 'ITM-SCR12-00007');

  const badCount = validateSerialBatchForPurchase(['S1', 'S2'], 3, []);
  assert.equal(badCount.ok, false);
  assert.equal(badCount.missingCount, 1);

  const dup = validateSerialBatchForPurchase(['S1', 's1', 'S2'], 3, []);
  assert.equal(dup.ok, false);
  assert.deepEqual(dup.duplicates, ['S1']);

  const used = validateSerialBatchForPurchase(['S1', 'S2'], 2, ['s2']);
  assert.equal(used.ok, false);
  assert.deepEqual(used.alreadyUsed, ['S2']);

  const ok = validateSerialBatchForPurchase(['S1', 'S2'], 2, []);
  assert.equal(ok.ok, true);

  const sold = transitionSerialStatus(
    { serialNumber: 'S1', productId: 'p1', status: SERIAL_STATUS.AVAILABLE },
    SERIAL_STATUS.SOLD,
    { actorId: 'u1', refType: 'sale', refId: 'inv-1' }
  );
  assert.equal(sold.ok, true);
  assert.equal(sold.unit.status, SERIAL_STATUS.SOLD);

  // Cannot re-sell already sold unit
  const doubleSell = transitionSerialStatus(sold.unit, SERIAL_STATUS.SOLD);
  assert.equal(doubleSell.ok, false);

  // Return to supplier is terminal
  const returnedSup = transitionSerialStatus(
    { serialNumber: 'S9', productId: 'p1', status: SERIAL_STATUS.DAMAGED },
    SERIAL_STATUS.RETURNED_TO_SUPPLIER
  );
  assert.equal(returnedSup.ok, true);
  assert.equal(transitionSerialStatus(returnedSup.unit, SERIAL_STATUS.AVAILABLE).ok, false);

  assert.equal(computeWarrantyEndDate('2027-01-01T00:00:00.000Z', 30)?.slice(0, 10), '2027-01-31');
});

test('trackingEngine: reconciles serial stocktake and strips private cost fields (R-A-62, R-G-04)', () => {
  const rec = reconcileSerialStocktake(
    [
      { serialNumber: 'S1', productId: 'p1', status: SERIAL_STATUS.AVAILABLE },
      { serialNumber: 'S2', productId: 'p1', status: SERIAL_STATUS.AVAILABLE },
      { serialNumber: 'S3', productId: 'p1', status: SERIAL_STATUS.SOLD },
    ],
    ['S1', 'S3', 'S4']
  );
  assert.deepEqual(rec.matched.map((u) => u.serialNumber), ['S1']);
  assert.deepEqual(rec.missing.map((u) => u.serialNumber), ['S2']);
  assert.equal(rec.unexpected.length, 2);

  const safeBatch = stripBatchPrivateFields({ id: 'b1', remainingQty: 4, unitCost: 200, supplierId: 'sup1' }, false);
  assert.equal('unitCost' in safeBatch, false);
  assert.equal('supplierId' in safeBatch, false);

  const safeSerial = stripSerialPrivateFields({ serialNumber: 'S1', unitCost: 500, purchasePrice: 500, supplierId: 'sup1' }, false);
  assert.equal('unitCost' in safeSerial, false);
  assert.equal('purchasePrice' in safeSerial, false);
});

test('pricingEngine: resolves cost basis, priority rules, S-09/S-10 suggestion, rounding, supplier price, and return cap', () => {
  assert.equal(DEFAULT_ERP_POLICY_SETTINGS.repairsModuleEnabled, true);
  assert.equal(DEFAULT_ERP_POLICY_SETTINGS.defaultMarginValue, 15);
  assert.equal(applyRounding(123.4, 5), 125);
  assert.equal(applyRounding(123.4, 1), 123);

  // Cost basis per tracking mode (R-B-34)
  assert.equal(
    resolveCostBasis({ trackingMode: 'fifo' }, { availableBatches: [{ remainingQty: 2, unitCost: 100 }, { remainingQty: 2, unitCost: 200 }] }).cost,
    150
  );
  assert.equal(
    resolveCostBasis({ trackingMode: 'fifo' }, { availableBatches: [{ remainingQty: 2, unitCost: 100 }] }).isEstimated,
    true
  );
  assert.equal(
    resolveCostBasis({ trackingMode: 'serial' }, { serialUnitCost: 320 }).cost,
    320
  );

  const product = { id: 'p1', trackingMode: 'quantity', retailPrice: 200, wholesalePrice: 170, averageCost: 100 };

  // Suggest-only customer last price does NOT override active list price
  const suggested = resolveUnitPrice({
    product,
    customerTier: 'retail',
    customerLastPriceEntry: { price: 185, soldAt: '2026-12-01T00:00:00Z', sourceStatus: 'completed' },
    policy: { rememberCustomerLastPrice: true, customerLastPriceMonths: 6, customerLastPricePolicy: 'suggest', roundingStep: 1 },
    nowIso: '2027-01-01T00:00:00Z',
  });
  assert.equal(suggested.price, 200);
  assert.equal(suggested.suggestedPrice, 185);

  // Auto customer last price applies when valid
  const autoApplied = resolveUnitPrice({
    product,
    customerTier: 'retail',
    customerLastPriceEntry: { price: 185, soldAt: '2026-12-01T00:00:00Z', sourceStatus: 'completed' },
    policy: { rememberCustomerLastPrice: true, customerLastPriceMonths: 6, customerLastPricePolicy: 'auto', roundingStep: 1 },
    nowIso: '2027-01-01T00:00:00Z',
  });
  assert.equal(autoApplied.price, 185);
  assert.equal(autoApplied.source, 'customer_last_sale');

  // Expired customer last price falls back to list price
  const expired = resolveUnitPrice({
    product,
    customerTier: 'retail',
    customerLastPriceEntry: { price: 185, soldAt: '2025-01-01T00:00:00Z', sourceStatus: 'completed' },
    policy: { rememberCustomerLastPrice: true, customerLastPriceMonths: 6, customerLastPricePolicy: 'auto', roundingStep: 1 },
    nowIso: '2027-01-01T00:00:00Z',
  });
  assert.equal(expired.price, 200);

  // Cost + margin (percent & fixed)
  const pct = resolveUnitPrice({
    product,
    policy: { defaultPricePolicy: 'cost_plus_margin', marginType: 'percent', defaultMarginValue: 20, roundingStep: 1 },
  });
  assert.equal(pct.price, 120);

  const fixed = resolveUnitPrice({
    product,
    policy: { defaultPricePolicy: 'cost_plus_margin', marginType: 'fixed', defaultMarginValue: 35, roundingStep: 5 },
  });
  assert.equal(fixed.price, 135);

  // Supplier last purchase price distinction (R-B-39)
  const supSpecific = resolveSupplierPurchasePrice({ id: 'p1', lastPurchasePrice: 95 }, 'sup1', { 'sup1:p1': { price: 90 } });
  assert.equal(supSpecific.isSupplierSpecific, true);
  assert.equal(supSpecific.price, 90);

  const supFallback = resolveSupplierPurchasePrice({ id: 'p1', lastPurchasePrice: 95 }, 'sup2', { 'sup1:p1': { price: 90 } });
  assert.equal(supFallback.isSupplierSpecific, false);
  assert.equal(supFallback.price, 95);

  // Return quantity cap (R-B-47 / R-B-49)
  assert.equal(validateReturnQuantity(5, 2, 3).ok, true);
  assert.equal(validateReturnQuantity(5, 2, 4).ok, false);
});
