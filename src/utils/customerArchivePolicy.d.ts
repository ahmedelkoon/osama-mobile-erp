export interface CustomerLinksSummary {
  hasBalance: boolean;
  balance: number;
  linkedSales: number;
  linkedTransactions: number;
  linkedRepairs: number;
  linkedInstallments: number;
  totalLinks: number;
  shouldArchive: boolean;
}

export interface CustomerArchiveDataSources {
  sales?: Array<{ customerId?: string; customerName?: string }>;
  transactions?: Array<{ partyId?: string; partyName?: string }>;
  repairs?: Array<{ customerId?: string; customerName?: string }>;
  installments?: Array<{ customerId?: string; customerName?: string }>;
}

export function findCustomerLinks(
  customer: { id?: string; name?: string; balance?: number },
  data?: CustomerArchiveDataSources
): CustomerLinksSummary;

export function getCustomerArchiveAction(
  customer: { id?: string; name?: string; balance?: number },
  data?: CustomerArchiveDataSources
): { mode: 'archive' | 'delete'; links: CustomerLinksSummary };
