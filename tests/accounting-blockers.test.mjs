import assert from 'node:assert/strict';
import test from 'node:test';

import {
  allocateInvoiceReturn,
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
