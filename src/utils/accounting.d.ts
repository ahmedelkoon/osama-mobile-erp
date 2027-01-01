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
export function saleReturnValue(input: {
  sale: {
    subtotal?: number;
    discount?: number;
    taxAmount?: number;
    total?: number;
    tradeInCredit?: number;
  };
  rawItemsValue: number;
}): {
  rawItemsValue: number;
  afterDiscount: number;
  refundValue: number;
  discountAmount: number;
};
export function returnedSaleProfit(input: {
  afterDiscount: number;
  returnedCostTotal: number;
}): number;
export function deterministicOperationId(prefix: string, operationId?: string): string;
export function isValidOperationId(operationId: unknown): operationId is string;
