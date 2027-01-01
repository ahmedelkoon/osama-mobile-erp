export function roundMoney(value: unknown): number;
export function allocateInvoiceReturn(input: {
  invoiceTotal: number;
  netPaidAmount: number;
  returnedValueTotal?: number;
  refundValue: number;
  refundMode?: 'cash' | 'credit';
  excessCreditMode?: 'cash' | 'customer_credit';
}): {
  refundValue: number;
  cashRefund: number;
  creditDeduction: number;
  customerCredit: number;
  balanceReduction: number;
  unpaidBefore: number;
  unpaidAfter: number;
  nextNetPaid: number;
  nextReturnedValueTotal: number;
};
export function allocatePaymentToInvoices(
  amount: number,
  invoices: { id: string; refNo?: string; dueAmount: number }[]
): {
  allocations: { id: string; refNo: string; amount: number }[];
  allocatedTotal: number;
  unallocatedAmount: number;
};
export function defaultExchangeSettlementMode(input: {
  invoiceTotal: number;
  netPaidAmount: number;
}): 'cash' | 'credit';
export function allocateExchangeSettlement(input: {
  invoiceTotal: number;
  netPaidAmount: number;
  returnedValueTotal?: number;
  returnValue: number;
  replacementValue: number;
  settlementMode?: 'cash' | 'credit';
}): {
  settlementMode: 'cash' | 'credit';
  returnValue: number;
  replacementValue: number;
  difference: number;
  creditDeduction: number;
  customerCredit: number;
  tenderApplied: number;
  excess: number;
  shortfall: number;
  cashIn: number;
  cashOut: number;
  treasuryDelta: number;
  balanceReduction: number;
  replacementPaidAmount: number;
  replacementRemainingDebt: number;
  nextOriginalNetPaid: number;
  nextReturnedValueTotal: number;
  unpaidBefore: number;
};
export function canSellUnavailableStock(input: {
  isOwner?: boolean;
  role?: string;
  allowSellUnavailableQty?: boolean;
  blockZeroStockSale?: boolean;
}): boolean;
export function manualPurchaseUnitCost(product?: {
  lastPurchasePrice?: number;
  costPrice?: number;
} | null): number;
export function saleReturnValue(input: {
  sale: {
    subtotal?: number;
    discount?: number;
    taxAmount?: number;
    total?: number;
    tradeInCredit?: number;
    deliveryFee?: number;
    extraChargesTotal?: number;
  };
  rawItemsValue: number;
}): {
  rawItemsValue: number;
  afterDiscount: number;
  refundValue: number;
  discountAmount: number;
  deliveryFeeReturned: number;
  extraChargesReturned: number;
};
export function returnedSaleProfit(input: {
  afterDiscount: number;
  returnedCostTotal: number;
}): number;
export function deterministicOperationId(prefix: string, operationId?: string): string;
export function isValidOperationId(operationId: unknown): operationId is string;
export function expenseBreakdownByCategory(
  transactions: { type?: string; direction?: string; amount?: number; category?: string; partyName?: string; voided?: boolean; reversesRefNo?: string; refNo?: string }[]
): { category: string; amount: number }[];
export function walletPaymentMethod(walletName?: string): string | null;
export function paymentWalletConflict(paymentMethod?: string, walletName?: string): string | null;
export function orderInvoicesForPayment<T extends { id: string }>(invoices: T[], targetInvoiceId?: string): T[];
export function creditLimitExceeded(input: {
  enforceCreditLimit?: boolean;
  creditLimit?: number;
  balance?: number;
  priorUnpaid?: number;
  newUnpaid?: number;
}): boolean;
