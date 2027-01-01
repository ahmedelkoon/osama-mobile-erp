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
  creditLimitExceeded,
  expenseBreakdownByCategory,
  orderInvoicesForPayment,
  paymentWalletConflict,
  walletPaymentMethod,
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

import {
  canApproveStocktake,
  DATA_RESET_DELETE_COLLECTIONS,
  DATA_RESET_PRESERVED_COLLECTIONS,
  summarizeStocktakeLines,
  validateDataResetRequest,
} from '../src/utils/resetStocktakePolicy.js';

test('data reset policy is owner-only and requires backup, checksum, reason, exact phrase', () => {
  const base = {
    isOwner: true,
    scope: 'goods',
    confirmation: 'تصفير البضاعة',
    reason: 'بدء تشغيل فعلي',
    backupFileName: 'osama-erp-backup.json',
    backupChecksum: 'a'.repeat(64),
    backupSaved: true,
  };
  assert.equal(validateDataResetRequest(base).ok, true);
  assert.equal(validateDataResetRequest({ ...base, isOwner: false }).ok, false);
  assert.equal(validateDataResetRequest({ ...base, backupSaved: false }).ok, false);
  assert.equal(validateDataResetRequest({ ...base, backupChecksum: 'bad' }).ok, false);
  assert.equal(validateDataResetRequest({ ...base, confirmation: 'تصفير' }).ok, false);
  assert.equal(validateDataResetRequest({ ...base, scope: 'all', confirmation: 'تصفير كل البيانات' }).ok, true);
});

test('data reset scopes preserve settings, users, secrets, audit and archives', () => {
  assert.deepEqual(DATA_RESET_DELETE_COLLECTIONS.goods, ['publicStoreItems']);
  assert.ok(DATA_RESET_DELETE_COLLECTIONS.all.includes('sales'));
  assert.ok(DATA_RESET_DELETE_COLLECTIONS.all.includes('transactions'));
  for (const preserved of ['settings', 'appUsers', 'ownerSecrets', 'auditLogs', 'dataArchives']) {
    assert.ok(DATA_RESET_PRESERVED_COLLECTIONS.includes(preserved));
    assert.ok(!DATA_RESET_DELETE_COLLECTIONS.all.includes(preserved));
  }
});

test('stocktake summary separates shortage and surplus; approval is permissioned', () => {
  const summary = summarizeStocktakeLines([
    { systemQty: 10, countedQty: 7 },
    { systemQty: 5, countedQty: 9 },
    { systemQty: 3, countedQty: 3 },
  ]);
  assert.equal(summary.varianceLineCount, 2);
  assert.equal(summary.shortageQty, 3);
  assert.equal(summary.surplusQty, 4);
  assert.equal(summary.netDiffQty, 1);
  assert.equal(canApproveStocktake({ role: 'cashier', perms: {} }), false);
  assert.equal(canApproveStocktake({ role: 'cashier', perms: { stocktake_add: true } }), true);
  assert.equal(canApproveStocktake({ role: 'manager', perms: {} }), true);
  assert.equal(canApproveStocktake({ isOwner: true }), true);
});

test('reset and stocktake are wired as owner/archive and invoice-like documents', () => {
  const store = readFileSync(new URL('../src/context/StoreContext.tsx', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../src/pages/ReportsAndSettingsPage.tsx', import.meta.url), 'utf8');
  const inventory = readFileSync(new URL('../src/pages/InventoryAndStorePage.tsx', import.meta.url), 'utf8');
  const hub = readFileSync(new URL('../src/components/UnifiedInvoicesHub.tsx', import.meta.url), 'utf8');
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.match(store, /collection\(db, 'dataArchives'\)/);
  assert.match(store, /collection\(db, 'stocktakes'\)/);
  assert.match(store, /تغيّرت كمية/);
  assert.match(settings, /تصفير بيانات الشغل — للمالك فقط/);
  assert.match(settings, /SHA-256/);
  assert.match(inventory, /مستند جرد جديد/);
  assert.match(inventory, /جرد أعمى/);
  assert.match(hub, /Real stocktake documents/);
  assert.match(rules, /match \/stocktakes\/\{stocktakeId\}/);
  assert.match(rules, /match \/dataArchives\/\{archiveId\}/);
  assert.match(rules, /allow delete: if isWorkspaceOwner\(resource\.data\.ownerId\);/);
});

test('expense breakdown by category sums to the P&L expenses total', () => {
  const txs = [
    { type: 'expense', direction: 'out', amount: 1000, category: 'إيجار' },
    { type: 'expense', direction: 'out', amount: 300, category: 'كهرباء ومياه' },
    { type: 'salary', direction: 'out', amount: 5000, category: 'رواتب وعمولات' },
    { type: 'expense', direction: 'out', amount: 200, category: 'إيجار' },
    { type: 'expense', direction: 'out', amount: 999, category: 'إيجار', voided: true },
    { type: 'debt_payment', direction: 'in', amount: 777, category: 'تحصيل' },
  ];
  const rows = expenseBreakdownByCategory(txs);
  assert.deepEqual(rows, [
    { category: 'رواتب وعمولات', amount: 5000 },
    { category: 'إيجار', amount: 1200 },
    { category: 'كهرباء ومياه', amount: 300 },
  ]);
  assert.equal(rows.reduce((sum, r) => sum + r.amount, 0), 6500);
});

test('payment method / wallet conflict only blocks definite mismatches', () => {
  assert.equal(walletPaymentMethod('فودافون كاش'), 'فودافون كاش');
  assert.equal(walletPaymentMethod('خزينة المحل'), 'نقدي');
  assert.equal(walletPaymentMethod('عهدة أحمد'), null);
  assert.equal(paymentWalletConflict('نقدي', 'فودافون كاش'), 'فودافون كاش');
  assert.equal(paymentWalletConflict('تحويل بنكي', 'خزينة المحل'), 'نقدي');
  assert.equal(paymentWalletConflict('انستاباي', 'إنستاباي'), null);
  assert.equal(paymentWalletConflict('نقدي', 'عهدة أحمد'), null);
});

test('target invoice is allocated first, remainder stays FIFO with unallocated excess', () => {
  const invoices = [
    { id: 'a', refNo: 'INV-1', dueAmount: 100 },
    { id: 'b', refNo: 'INV-2', dueAmount: 100 },
    { id: 'c', refNo: 'INV-3', dueAmount: 100 },
  ];
  const ordered = orderInvoicesForPayment(invoices, 'c');
  assert.deepEqual(ordered.map((i) => i.id), ['c', 'a', 'b']);
  const result = allocatePaymentToInvoices(250, ordered);
  assert.deepEqual(result.allocations, [
    { id: 'c', refNo: 'INV-3', amount: 100 },
    { id: 'a', refNo: 'INV-1', amount: 100 },
    { id: 'b', refNo: 'INV-2', amount: 50 },
  ]);
  assert.equal(allocatePaymentToInvoices(400, ordered).unallocatedAmount, 100);
});

test('credit limit guard preserves opt-in semantics and 0 = no cap', () => {
  assert.equal(creditLimitExceeded({ enforceCreditLimit: false, creditLimit: 100, balance: 90, newUnpaid: 50 }), false);
  assert.equal(creditLimitExceeded({ enforceCreditLimit: true, creditLimit: 0, balance: 99999, newUnpaid: 50 }), false);
  assert.equal(creditLimitExceeded({ enforceCreditLimit: true, creditLimit: 100, balance: 90, newUnpaid: 50 }), true);
  assert.equal(creditLimitExceeded({ enforceCreditLimit: true, creditLimit: 100, balance: 90, priorUnpaid: 40, newUnpaid: 50 }), false);
});

test('voucher audit, staff ledger, salary pay and settlement UI are wired', () => {
  const store = readFileSync(new URL('../src/context/StoreContext.tsx', import.meta.url), 'utf8');
  const voucher = readFileSync(new URL('../src/pages/VoucherPage.tsx', import.meta.url), 'utf8');
  const staffPage = readFileSync(new URL('../src/pages/CustomersAndStaffPage.tsx', import.meta.url), 'utf8');
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.match(store, /إنشاء سند قبض/);
  assert.match(store, /إلغاء سند صرف\/قبض/);
  assert.match(store, /collection\(db, 'staffMovements'\)|operationDocRef\('staffMovements'/);
  assert.match(store, /payStaffSalary/);
  assert.match(voucher, /سداد فاتورة محددة/);
  assert.match(voucher, /paymentWalletConflict/);
  assert.match(staffPage, /صرف الراتب من الخزينة/);
  assert.match(staffPage, /سجل سلف وخصومات/);
  assert.match(staffPage, /قيد تسوية رصيد/);
  assert.match(rules, /match \/staffMovements\/\{movementId\}/);
});


test('voiding a receipt caps invoice allocation reversal and voids linked salary movement', () => {
  const store = readFileSync(new URL('../src/context/StoreContext.tsx', import.meta.url), 'utf8');
  const types = readFileSync(new URL('../src/types.ts', import.meta.url), 'utf8');
  const staffPage = readFileSync(new URL('../src/pages/CustomersAndStaffPage.tsx', import.meta.url), 'utf8');
  assert.match(store, /amountToReverse: roundMoney\(Math\.min\(/);
  assert.match(store, /Number\(isSale \? allocationData\.paidAmount : allocationData\.amount\)/);
  assert.match(store, /salaryMovementRefs[\s\S]*?salaryMovementSnaps/);
  assert.match(store, /voided: true,\s*voidedAt: ts,\s*voidedBy: actorName,\s*voidReason: cleanReason/);
  assert.match(types, /interface StaffMovement[\s\S]*?voided\?: boolean/);
  assert.match(staffPage, /mv\.kind === 'salary' && !mv\.voided/);
  assert.match(staffPage, /mv\.voided \? ' — ملغي' : ''/);
});
