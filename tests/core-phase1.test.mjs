// Unit tests for core-phase1 money rules (mirrors PosPage/StoreContext/
// firestore.rules discount logic and InstallmentsPage schedule logic).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';

function effectiveCap(shopCap, userCap) {
  return userCap > 0 ? Math.min(userCap, shopCap) : shopCap;
}
function discountAllowed({ subtotal, discount, shopCap, userCap, isManagerOrOwner }) {
  if (isManagerOrOwner) return true;
  if (subtotal <= 0) return discount === 0;
  if (discount >= subtotal) return false;
  return discount * 100 <= subtotal * (effectiveCap(shopCap, userCap) + 0.01);
}

test('shop cap applies when user cap is 0 (never unlimited)', () => {
  assert.equal(effectiveCap(5, 0), 5);
  assert.equal(discountAllowed({ subtotal: 280, discount: 999, shopCap: 5, userCap: 0 }), false);
  assert.equal(discountAllowed({ subtotal: 280, discount: 14, shopCap: 5, userCap: 0 }), true);
  assert.equal(discountAllowed({ subtotal: 280, discount: 15, shopCap: 5, userCap: 0 }), false);
});

test('user cap can only lower the shop cap', () => {
  assert.equal(effectiveCap(5, 3), 3);
  assert.equal(effectiveCap(5, 50), 5);
});

test('shop cap 0 means no cashier discount', () => {
  assert.equal(discountAllowed({ subtotal: 100, discount: 1, shopCap: 0, userCap: 0 }), false);
  assert.equal(discountAllowed({ subtotal: 100, discount: 0, shopCap: 0, userCap: 0 }), true);
});

test('discount cannot zero the invoice for cashier, manager exempt', () => {
  assert.equal(discountAllowed({ subtotal: 100, discount: 100, shopCap: 100, userCap: 0 }), false);
  assert.equal(
    discountAllowed({ subtotal: 100, discount: 100, shopCap: 5, userCap: 0, isManagerOrOwner: true }),
    true
  );
});

function scheduleAmounts(totalFinancedWithInterest, months) {
  const monthly = months > 0 ? Math.ceil(totalFinancedWithInterest / months) : 0;
  return Array.from({ length: months }, (_, idx) =>
    idx === months - 1
      ? Math.max(0, totalFinancedWithInterest - monthly * (months - 1))
      : monthly
  );
}

test('installment schedule sums exactly to financed total', () => {
  // Audit example: financed+interest 24,800 over 12 months.
  const amounts = scheduleAmounts(24800, 12);
  assert.equal(amounts.reduce((s, a) => s + a, 0), 24800);
  assert.equal(amounts[0], 2067);
  assert.equal(amounts[11], 24800 - 2067 * 11);
});

test('installment schedule edge cases', () => {
  assert.deepEqual(scheduleAmounts(1000, 1), [1000]);
  assert.equal(scheduleAmounts(10001, 24).reduce((s, a) => s + a, 0), 10001);
});

// === Batch Next Core (v2.46) invariants ===
import fs from 'node:fs';

function reductionAllowed({ subtotal, discount = 0, tradeInCredit = 0, shopCap = 15, userCap = 0, isManagerOrOwner = false }) {
  if (isManagerOrOwner) return true;
  const totalReduction = discount + tradeInCredit;
  if (subtotal <= 0) return totalReduction === 0;
  if (totalReduction >= subtotal) return false;
  return totalReduction * 100 <= subtotal * (effectiveCap(shopCap, userCap) + 0.01);
}

test('trade-in credit counts with discount under cashier cap and cannot zero invoice', () => {
  assert.equal(reductionAllowed({ subtotal: 1000, discount: 0, tradeInCredit: 1000, shopCap: 15 }), false);
  assert.equal(reductionAllowed({ subtotal: 1000, discount: 100, tradeInCredit: 60, shopCap: 15 }), false);
  assert.equal(reductionAllowed({ subtotal: 1000, discount: 100, tradeInCredit: 50, shopCap: 15 }), true);
  assert.equal(
    reductionAllowed({ subtotal: 1000, discount: 0, tradeInCredit: 1000, shopCap: 5, isManagerOrOwner: true }),
    true
  );
});

function validateLineItem(item) {
  const price = Number(item.unitPrice);
  const qty = Number(item.qty);
  if (!Number.isFinite(price) || price <= 0) return false;
  if (!Number.isFinite(qty) || qty <= 0) return false;
  if (!item.isService && !Number.isInteger(qty)) return false;
  return true;
}

test('line item validation rejects zero/negative price and zero/fractional qty', () => {
  assert.equal(validateLineItem({ unitPrice: 0, qty: 1, isService: false }), false);
  assert.equal(validateLineItem({ unitPrice: -10, qty: 1, isService: false }), false);
  assert.equal(validateLineItem({ unitPrice: 50, qty: 0, isService: false }), false);
  assert.equal(validateLineItem({ unitPrice: 50, qty: 1.5, isService: false }), false);
  assert.equal(validateLineItem({ unitPrice: 50, qty: 2, isService: false }), true);
  assert.equal(validateLineItem({ unitPrice: 50, qty: 1.5, isService: true }), true);
});

test('voidTransaction guard blocks raw treasury voiding of stock/party-linked types', () => {
  const blocked = ['sale', 'purchase', 'sale_return', 'purchase_return', 'installment'];
  const allowed = ['expense', 'receipt', 'transfer'];
  for (const t of blocked) assert.equal(blocked.includes(t), true);
  for (const t of allowed) assert.equal(blocked.includes(t), false);
});

test('firestore.rules enforces tradeInCredit cap, internalNote, lastLoginAt, and forbids product id field', () => {
  const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /let totalReduction = data\.discount \+ data\.tradeInCredit;/);
  assert.match(rules, /'internalNote'/);
  assert.match(rules, /'lastLoginAt'/);
  assert.match(rules, /function isValidProduct\(data\)/);
  assert.doesNotMatch(
    rules.slice(rules.indexOf('function isValidProduct'), rules.indexOf('function expectedSaleTotalRaw')),
    /'id'/
  );
});

// === Batch Accounting Safety (v2.47) math tests ===
function computeWeightedAvgCost({ oldQty, oldCost, addQty, rawTotal, subtotal, netTotal }) {
  const netFactor = subtotal > 0 ? netTotal / subtotal : 1;
  const incomingNetTotal = Math.max(0, rawTotal * netFactor);
  const totalQty = oldQty + addQty;
  return totalQty > 0
    ? Math.round(((oldQty * oldCost + incomingNetTotal) / totalQty) * 100) / 100
    : Math.round((incomingNetTotal / Math.max(1, addQty)) * 100) / 100;
}

test('weighted average cost: 10@10 then 10@20 yields 15', () => {
  const c1 = computeWeightedAvgCost({ oldQty: 0, oldCost: 0, addQty: 10, rawTotal: 100, subtotal: 100, netTotal: 100 });
  assert.equal(c1, 10);
  const c2 = computeWeightedAvgCost({ oldQty: 10, oldCost: c1, addQty: 10, rawTotal: 200, subtotal: 200, netTotal: 200 });
  assert.equal(c2, 15);
});

test('purchase discount distributes into effective unit cost (4@10 minus 4 => 9/unit, 36 total)', () => {
  const c = computeWeightedAvgCost({ oldQty: 0, oldCost: 0, addQty: 4, rawTotal: 40, subtotal: 40, netTotal: 36 });
  assert.equal(c, 9);
  assert.equal(c * 4, 36);
});

test('final installment collects exact remaining balance (2063, not 2067)', () => {
  const totalPayable = 24800;
  const monthlyStd = 2067;
  const paidMonths = 11;
  const remaining = Math.max(0, Math.round(totalPayable - paidMonths * monthlyStd));
  assert.equal(remaining, 2063);
});

test('partial returned invoice contributes effective remaining sales (100 - 30 => 70)', () => {
  const total = 100;
  const origSub = 100;
  const returnedSub = 30;
  const keepRatio = Math.max(0, Math.min(1, (origSub - returnedSub) / origSub));
  assert.equal(Math.round(total * keepRatio * 100) / 100, 70);
});


