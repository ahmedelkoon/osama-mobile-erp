/**
 * Shared accounting allocation rules.
 *
 * `paidAmount` / purchase `amount` always mean NET cash actually settled on
 * that invoice: collections increase it and cash refunds decrease it.
 * `returnedValueTotal` is the cumulative value of goods returned against the
 * invoice. Therefore:
 *   remaining debt = invoice total - returned value - net paid
 *   maximum new cash refund = net paid
 * Any return value that cannot be refunded in cash must reduce the remaining
 * debt (or, only when explicitly selected for a sale, become customer credit).
 */

export function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function nonNegative(value) {
  return Math.max(0, roundMoney(value));
}

export function allocateInvoiceReturn({
  invoiceTotal,
  netPaidAmount,
  returnedValueTotal = 0,
  refundValue,
  refundMode = 'cash',
  excessCreditMode = 'cash',
}) {
  const total = nonNegative(invoiceTotal);
  const netPaid = Math.min(total, nonNegative(netPaidAmount));
  const alreadyReturned = Math.min(total, nonNegative(returnedValueTotal));
  const requested = nonNegative(refundValue);
  const remainingInvoiceValue = roundMoney(Math.max(0, total - alreadyReturned));
  const value = Math.min(requested, remainingInvoiceValue);
  const unpaidBefore = roundMoney(Math.max(0, total - alreadyReturned - netPaid));

  let cashRefund = 0;
  let creditDeduction = 0;
  let customerCredit = 0;

  if (refundMode === 'credit') {
    if (excessCreditMode === 'customer_credit') {
      creditDeduction = Math.min(value, unpaidBefore);
      customerCredit = roundMoney(value - creditDeduction);
    } else {
      creditDeduction = Math.min(value, unpaidBefore);
      cashRefund = Math.min(roundMoney(value - creditDeduction), netPaid);
      // Any still-unallocated part can only be an explicit customer credit;
      // never invent cash that was not collected.
      customerCredit = roundMoney(value - creditDeduction - cashRefund);
    }
  } else {
    cashRefund = Math.min(value, netPaid);
    creditDeduction = Math.min(roundMoney(value - cashRefund), unpaidBefore);
    customerCredit = roundMoney(value - cashRefund - creditDeduction);
  }

  const nextNetPaid = roundMoney(netPaid - cashRefund);
  const nextReturnedValueTotal = roundMoney(alreadyReturned + value);
  const unpaidAfter = roundMoney(
    Math.max(0, total - nextReturnedValueTotal - nextNetPaid)
  );

  return {
    refundValue: value,
    cashRefund: roundMoney(cashRefund),
    creditDeduction: roundMoney(creditDeduction),
    customerCredit: roundMoney(customerCredit),
    balanceReduction: roundMoney(creditDeduction + customerCredit),
    unpaidBefore,
    unpaidAfter,
    nextNetPaid,
    nextReturnedValueTotal,
  };
}

export function allocatePaymentToInvoices(amount, invoices) {
  let remaining = nonNegative(amount);
  const allocations = [];
  for (const invoice of invoices || []) {
    if (remaining <= 0) break;
    const due = nonNegative(invoice?.dueAmount);
    if (!invoice?.id || due <= 0) continue;
    const allocated = Math.min(remaining, due);
    allocations.push({
      id: String(invoice.id),
      refNo: String(invoice.refNo || ''),
      amount: roundMoney(allocated),
    });
    remaining = roundMoney(remaining - allocated);
  }
  return {
    allocations,
    allocatedTotal: roundMoney(nonNegative(amount) - remaining),
    unallocatedAmount: remaining,
  };
}

export function defaultExchangeSettlementMode({ invoiceTotal, netPaidAmount }) {
  return nonNegative(netPaidAmount) >= nonNegative(invoiceTotal) ? 'cash' : 'credit';
}

/**
 * Exchange settlement: the returned value first cancels any unpaid part of
 * the original invoice; only the already-paid part becomes tender toward the
 * replacement. The remaining shortfall/excess is settled in cash (treasury)
 * or on the customer account, as selected. Delivery/extra charges are not
 * part of a partial return value (see saleReturnValue).
 */
export function allocateExchangeSettlement({
  invoiceTotal,
  netPaidAmount,
  returnedValueTotal = 0,
  returnValue,
  replacementValue,
  settlementMode,
}) {
  const mode = settlementMode === 'cash' || settlementMode === 'credit'
    ? settlementMode
    : defaultExchangeSettlementMode({ invoiceTotal, netPaidAmount });
  const allocation = allocateInvoiceReturn({
    invoiceTotal,
    netPaidAmount,
    returnedValueTotal,
    refundValue: returnValue,
    refundMode: 'credit',
    excessCreditMode: 'customer_credit',
  });
  const replacement = nonNegative(replacementValue);
  const tenderApplied = Math.min(allocation.customerCredit, replacement);
  const excess = roundMoney(allocation.customerCredit - tenderApplied);
  const shortfall = roundMoney(Math.max(0, replacement - tenderApplied));
  const cashIn = mode === 'cash' ? shortfall : 0;
  const cashOut = mode === 'cash' ? excess : 0;
  const replacementPaidAmount = roundMoney(tenderApplied + cashIn);
  return {
    settlementMode: mode,
    returnValue: allocation.refundValue,
    replacementValue: replacement,
    difference: roundMoney(replacement - allocation.refundValue),
    creditDeduction: allocation.creditDeduction,
    customerCredit: allocation.customerCredit,
    tenderApplied: roundMoney(tenderApplied),
    excess,
    shortfall,
    cashIn,
    cashOut,
    treasuryDelta: roundMoney(cashIn - cashOut),
    // Balance change excluding the replacement invoice's own remaining debt,
    // which the caller adds as (replacementValue - replacementPaidAmount).
    balanceReduction: roundMoney(
      allocation.creditDeduction + (mode === 'credit' ? excess : 0)
    ),
    replacementPaidAmount,
    replacementRemainingDebt: roundMoney(replacement - replacementPaidAmount),
    // Paid tender transferred to the replacement (or refunded/credited as
    // excess) is no longer net-paid on the original invoice.
    nextOriginalNetPaid: roundMoney(
      Math.min(nonNegative(invoiceTotal), nonNegative(netPaidAmount)) - allocation.customerCredit
    ),
    nextReturnedValueTotal: allocation.nextReturnedValueTotal,
    unpaidBefore: allocation.unpaidBefore,
  };
}

export function canSellUnavailableStock({ isOwner, role, allowSellUnavailableQty, blockZeroStockSale }) {
  if (blockZeroStockSale) return false;
  if (isOwner) return true;
  // Manager only: a cashier/technician permission flag never enables this.
  return role === 'manager' && allowSellUnavailableQty === true;
}

export function manualPurchaseUnitCost(product) {
  const last = Number(product?.lastPurchasePrice);
  if (Number.isFinite(last) && last > 0) return roundMoney(last);
  return nonNegative(product?.costPrice);
}

export function saleReturnValue({ sale, rawItemsValue }) {
  const subtotal = nonNegative(sale?.subtotal);
  const discount = Math.min(subtotal, nonNegative(sale?.discount));
  const taxAmount = nonNegative(sale?.taxAmount);
  const raw = nonNegative(rawItemsValue);
  const afterDiscount = subtotal > 0 ? raw * (1 - discount / subtotal) : 0;
  const taxableBase = Math.max(0, subtotal - discount);
  const withTax = taxableBase > 0 ? afterDiscount * (1 + taxAmount / taxableBase) : afterDiscount;

  // Trade-in is an asset tender, not cash. A proportional return cannot be
  // valued above the invoice's net total share.
  const total = nonNegative(sale?.total);
  const tradeInCredit = nonNegative(sale?.tradeInCredit);
  const capped =
    tradeInCredit > 0 && subtotal > 0
      ? Math.min(withTax, total * (raw / subtotal))
      : withTax;
  return {
    rawItemsValue: raw,
    afterDiscount: roundMoney(afterDiscount),
    refundValue: roundMoney(capped),
    discountAmount: roundMoney(raw - afterDiscount),
    // Policy (Ahmed, 2027-01-01): delivery fees and extra charges are never
    // refunded on a partial return; only returned items (discount/VAT
    // prorated) are valued here.
    deliveryFeeReturned: 0,
    extraChargesReturned: 0,
  };
}

export function returnedSaleProfit({ afterDiscount, returnedCostTotal }) {
  // One definition everywhere: returned profit excludes VAT, because VAT is
  // collected for the tax authority and is not shop profit.
  return roundMoney(nonNegative(afterDiscount) - nonNegative(returnedCostTotal));
}

export function deterministicOperationId(prefix, operationId) {
  const cleanPrefix = String(prefix || 'op').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'op';
  const cleanOperation = String(operationId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 96);
  return cleanOperation ? `${cleanPrefix}_${cleanOperation}` : '';
}

export function isValidOperationId(operationId) {
  return typeof operationId === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(operationId);
}

/** Expense/salary breakdown by category; sum always equals the P&L total. */
export function expenseBreakdownByCategory(transactions) {
  const byCategory = new Map();
  for (const t of transactions || []) {
    if (!t || t.voided || t.reversesRefNo || String(t.refNo || '').startsWith('VOID-')) continue;
    if (!((t.type === 'expense' || t.type === 'salary') && t.direction === 'out')) continue;
    const category = String(t.category || t.partyName || 'غير مصنّف').trim() || 'غير مصنّف';
    byCategory.set(category, roundMoney((byCategory.get(category) || 0) + nonNegative(t.amount)));
  }
  return [...byCategory.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category, 'ar'));
}

/**
 * Payment method a wallet name unambiguously implies, else null.
 * Free-form wallet names (e.g. a custody wallet) imply nothing and are
 * never blocked; only a definite mismatch is a conflict.
 */
export function walletPaymentMethod(walletName) {
  const name = String(walletName || '').trim().toLowerCase();
  if (!name) return null;
  const matches = [];
  if (/فودافون|vodafone/.test(name)) matches.push('فودافون كاش');
  if (/انستا|إنستا|instapay/.test(name)) matches.push('إنستاباي');
  if (/بنك|bank/.test(name)) matches.push('تحويل بنكي');
  if (/خزينة|خزنة|خزينه|نقدي|نقد|كاش محل|درج/.test(name) && !/فودافون/.test(name)) matches.push('نقدي');
  return matches.length === 1 ? matches[0] : null;
}

export function paymentWalletConflict(paymentMethod, walletName) {
  const implied = walletPaymentMethod(walletName);
  if (!implied || !paymentMethod) return null;
  const norm = (v) => String(v).replace(/[إأ]/g, 'ا');
  const normalized = paymentMethod === 'كاش' ? 'نقدي' : paymentMethod;
  return norm(implied) === norm(normalized) ? null : implied;
}

/** Target invoice first (when chosen), remaining invoices keep FIFO order. */
export function orderInvoicesForPayment(invoices, targetInvoiceId) {
  const list = [...(invoices || [])];
  if (!targetInvoiceId) return list;
  const idx = list.findIndex((i) => String(i?.id) === String(targetInvoiceId));
  if (idx <= 0) return list;
  const [target] = list.splice(idx, 1);
  return [target, ...list];
}

/**
 * Credit-limit guard with current semantics preserved: enforcement only
 * when explicitly enabled and limit > 0 (0 = no cap, a policy decision
 * for the owner to change, never silently flipped here).
 */
export function creditLimitExceeded({ enforceCreditLimit, creditLimit, balance, priorUnpaid = 0, newUnpaid }) {
  if (enforceCreditLimit !== true) return false;
  const limit = nonNegative(creditLimit);
  if (limit <= 0) return false;
  const projected = roundMoney((Number(balance) || 0) - nonNegative(priorUnpaid) + nonNegative(newUnpaid));
  return projected > limit;
}
