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
