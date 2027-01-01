import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import {
  allocateExchangeSettlement,
  allocateInvoiceReturn,
  canSellUnavailableStock,
  defaultExchangeSettlementMode,
  manualPurchaseUnitCost,
  allocatePaymentToInvoices,
  deterministicOperationId,
  returnedSaleProfit,
  saleReturnValue,
} from '../src/utils/accounting.js';

test('credit sale return never refunds cash that was not collected', () => {
  const result = allocateInvoiceReturn({
    invoiceTotal: 1000,
    netPaidAmount: 0,
    refundValue: 300,
    refundMode: 'cash',
  });
  assert.equal(result.cashRefund, 0);
  assert.equal(result.creditDeduction, 300);
  assert.equal(result.unpaidBefore, 1000);
  assert.equal(result.unpaidAfter, 700);
});

test('partially paid sale return caps cash at net collected and reduces debt for excess', () => {
  const result = allocateInvoiceReturn({
    invoiceTotal: 1000,
    netPaidAmount: 400,
    refundValue: 800,
    refundMode: 'cash',
  });
  assert.equal(result.cashRefund, 400);
  assert.equal(result.creditDeduction, 400);
  assert.equal(result.nextNetPaid, 0);
  assert.equal(result.unpaidAfter, 200);
});

test('collection then return cannot cancel the same debt twice', () => {
  // Sale 1000, initially unpaid; return 300 on credit, collect remaining 700,
  // then return the rest. Cash cap is the 700 actually collected.
  const result = allocateInvoiceReturn({
    invoiceTotal: 1000,
    netPaidAmount: 700,
    returnedValueTotal: 300,
    refundValue: 700,
    refundMode: 'cash',
  });
  assert.equal(result.cashRefund, 700);
  assert.equal(result.creditDeduction, 0);
  assert.equal(result.unpaidAfter, 0);
});

test('purchase return uses the same cash/debt caps (10 x 100, paid 400, return 300)', () => {
  const result = allocateInvoiceReturn({
    invoiceTotal: 1000,
    netPaidAmount: 400,
    refundValue: 300,
    refundMode: 'credit',
  });
  assert.equal(result.creditDeduction, 300);
  assert.equal(result.cashRefund, 0);
  assert.equal(result.unpaidAfter, 300);
});

test('payment allocation settles oldest invoices first and leaves explicit excess', () => {
  const result = allocatePaymentToInvoices(750, [
    { id: 'sale-1', refNo: 'INV-1', dueAmount: 500 },
    { id: 'sale-2', refNo: 'INV-2', dueAmount: 400 },
  ]);
  assert.deepEqual(result.allocations, [
    { id: 'sale-1', refNo: 'INV-1', amount: 500 },
    { id: 'sale-2', refNo: 'INV-2', amount: 250 },
  ]);
  assert.equal(result.unallocatedAmount, 0);

  const excess = allocatePaymentToInvoices(1000, [
    { id: 'sale-1', refNo: 'INV-1', dueAmount: 500 },
  ]);
  assert.equal(excess.unallocatedAmount, 500);
});

test('sale return value prorates discount and VAT; profit excludes VAT', () => {
  const value = saleReturnValue({
    sale: { subtotal: 1000, discount: 100, taxAmount: 126, total: 1026 },
    rawItemsValue: 500,
  });
  assert.equal(value.afterDiscount, 450);
  assert.equal(value.refundValue, 513);
  assert.equal(returnedSaleProfit({ afterDiscount: value.afterDiscount, returnedCostTotal: 300 }), 150);
});

test('operation ids are deterministic and Firestore-safe', () => {
  assert.equal(
    deterministicOperationId('sale', 'draft_12345678'),
    'sale_draft_12345678'
  );
  assert.equal(deterministicOperationId('sale', 'bad/id with spaces'), 'sale_badidwithspaces');
});


test('policy: partial return never refunds delivery fee or extra charges', () => {
  const value = saleReturnValue({
    sale: { subtotal: 1000, discount: 0, taxAmount: 0, deliveryFee: 100, extraChargesTotal: 50, total: 1150 },
    rawItemsValue: 400,
  });
  assert.equal(value.refundValue, 400);
  assert.equal(value.deliveryFeeReturned, 0);
  assert.equal(value.extraChargesReturned, 0);
});

test('policy: exchange difference defaults to original invoice payment mode', () => {
  assert.equal(defaultExchangeSettlementMode({ invoiceTotal: 100, netPaidAmount: 100 }), 'cash');
  assert.equal(defaultExchangeSettlementMode({ invoiceTotal: 100, netPaidAmount: 0 }), 'credit');
  assert.equal(defaultExchangeSettlementMode({ invoiceTotal: 100, netPaidAmount: 40 }), 'credit');
});

test('policy: exchange pricier item, cash settlement hits treasury', () => {
  const r = allocateExchangeSettlement({ invoiceTotal: 100, netPaidAmount: 100, returnValue: 100, replacementValue: 120, settlementMode: 'cash' });
  assert.equal(r.difference, 20);
  assert.equal(r.cashIn, 20);
  assert.equal(r.cashOut, 0);
  assert.equal(r.treasuryDelta, 20);
  assert.equal(r.replacementPaidAmount, 120);
  assert.equal(r.replacementRemainingDebt, 0);
  assert.equal(r.nextOriginalNetPaid, 0);
});

test('policy: exchange cheaper item, cash settlement refunds treasury', () => {
  const r = allocateExchangeSettlement({ invoiceTotal: 100, netPaidAmount: 100, returnValue: 100, replacementValue: 80, settlementMode: 'cash' });
  assert.equal(r.difference, -20);
  assert.equal(r.cashOut, 20);
  assert.equal(r.treasuryDelta, -20);
  assert.equal(r.replacementPaidAmount, 80);
});

test('policy: exchange difference on credit hits customer account, not treasury', () => {
  const pricier = allocateExchangeSettlement({ invoiceTotal: 100, netPaidAmount: 0, returnValue: 100, replacementValue: 120, settlementMode: 'credit' });
  assert.equal(pricier.treasuryDelta, 0);
  assert.equal(pricier.creditDeduction, 100);
  assert.equal(pricier.replacementRemainingDebt, 120);
  const cheaper = allocateExchangeSettlement({ invoiceTotal: 100, netPaidAmount: 100, returnValue: 100, replacementValue: 80, settlementMode: 'credit' });
  assert.equal(cheaper.treasuryDelta, 0);
  assert.equal(cheaper.balanceReduction, 20);
  assert.equal(cheaper.replacementRemainingDebt, 0);
});

test('policy: partially paid exchange only paid part is tender', () => {
  const r = allocateExchangeSettlement({ invoiceTotal: 100, netPaidAmount: 50, returnValue: 100, replacementValue: 120, settlementMode: 'cash' });
  assert.equal(r.creditDeduction, 50);
  assert.equal(r.tenderApplied, 50);
  assert.equal(r.cashIn, 70);
  assert.equal(r.replacementPaidAmount, 120);
  assert.equal(r.nextOriginalNetPaid, 0);
});

test('policy: unavailable stock sale is manager/owner only, never cashier', () => {
  assert.equal(canSellUnavailableStock({ isOwner: true }), true);
  assert.equal(canSellUnavailableStock({ role: 'manager', allowSellUnavailableQty: true }), true);
  assert.equal(canSellUnavailableStock({ role: 'manager', allowSellUnavailableQty: false }), false);
  assert.equal(canSellUnavailableStock({ role: 'cashier', allowSellUnavailableQty: true }), false);
  assert.equal(canSellUnavailableStock({ role: 'technician', allowSellUnavailableQty: true }), false);
  assert.equal(canSellUnavailableStock({ isOwner: true, blockZeroStockSale: true }), false);
  assert.equal(canSellUnavailableStock({ role: 'manager', allowSellUnavailableQty: true, blockZeroStockSale: true }), false);
});

test('policy: manual purchase defaults to last purchase price, editable fallback to cost', () => {
  assert.equal(manualPurchaseUnitCost({ lastPurchasePrice: 90, costPrice: 70 }), 90);
  assert.equal(manualPurchaseUnitCost({ lastPurchasePrice: 0, costPrice: 70 }), 70);
  assert.equal(manualPurchaseUnitCost(null), 0);
});

test('policy wiring: exchange UI, PIN rotation, wallet balance, FIFO aging, net cash', () => {
  const trade = readFileSync(new URL('../src/pages/TradePosPage.tsx', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../src/pages/ReportsAndSettingsPage.tsx', import.meta.url), 'utf8');
  const store = readFileSync(new URL('../src/context/StoreContext.tsx', import.meta.url), 'utf8');
  const aging = readFileSync(new URL('../src/components/EnterpriseReportsPanel.tsx', import.meta.url), 'utf8');
  const repairs = readFileSync(new URL('../src/pages/RepairsPage.tsx', import.meta.url), 'utf8');
  assert.match(trade, /تسوية فرق الاستبدال/);
  assert.match(trade, /رسوم التوصيل والإضافات لا تُرد في المرتجع الجزئي/);
  assert.match(settings, /verifyQuickPin\(ownerPinCurrent/);
  assert.match(settings, /PIN الجديد يجب أن يختلف عن الحالي/);
  assert.match(store, /pinVersion: prevVersion \+ 1/);
  assert.match(store, /computeWalletBalance\(payload\.fromWallet, transactions\)/);
  assert.match(aging, /FIFO: oldest unpaid first/);
  assert.match(settings, /Net cash = signed treasury movement only/);
  assert.match(repairs, /status === 'delivered'\)\.reduce/);
  assert.match(store, /firstDueDate/);
});
