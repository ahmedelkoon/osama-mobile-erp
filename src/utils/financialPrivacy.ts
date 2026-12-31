import type { Product, RepairTicket, Sale, SaleLineItem, Transaction } from '../types';

export interface ProductFinancialDoc {
  ownerId: string;
  costPrice: number;
  updatedAt?: string;
}

export interface SaleFinancialDoc {
  ownerId: string;
  costTotal: number;
  profit: number;
  lineCosts?: number[];
  updatedAt?: string;
}

export interface RepairFinancialDoc {
  ownerId: string;
  partsCost: number;
  lineCosts?: number[];
  updatedAt?: string;
}

export interface TransactionFinancialDoc {
  ownerId: string;
  costTotal?: number;
  profit?: number;
  priorCostPrices?: number[];
  purchaseUnitCosts?: number[];
  updatedAt?: string;
}

export interface SalePrivateNoteDoc {
  ownerId: string;
  internalNote: string;
  updatedAt?: string;
}

/**
 * Strips sensitive cost fields from a product object so unauthorized sessions
 * never hold or transmit costPrice in memory or writes.
 */
export function stripProductFinancials<T extends Partial<Product>>(product: T): Omit<T, 'costPrice'> {
  const { costPrice: _c, ...safe } = product;
  return safe;
}

export function stripSaleFinancials<T extends Partial<Sale>>(sale: T): Omit<T, 'costTotal' | 'profit' | 'internalNote' | 'items'> & { items?: SaleLineItem[] } {
  const { costTotal: _ct, profit: _p, internalNote: _in, items, ...safe } = sale;
  if (!Array.isArray(items)) return safe;
  return {
    ...safe,
    items: items.map((li) => {
      const { costPrice: _lc, ...safeLine } = li;
      return safeLine as SaleLineItem;
    }),
  };
}

export function stripRepairFinancials<T extends Partial<RepairTicket>>(repair: T): Omit<T, 'partsCost' | 'partsLog'> & { partsLog?: RepairTicket['partsLog'] } {
  const { partsCost: _pc, partsLog, ...safe } = repair;
  if (!Array.isArray(partsLog)) return safe;
  return {
    ...safe,
    partsLog: partsLog.map((pl) => {
      const { cost: _c, ...safeEntry } = pl;
      return { ...safeEntry, cost: 0 };
    }),
  };
}

/**
 * Merges a public product doc with its isolated financial doc for authorized users,
 * or explicitly zeros/strips costPrice for unauthorized users.
 */
export function mergeProductWithFinancials(
  product: Product,
  fin: ProductFinancialDoc | undefined,
  canViewCosts: boolean
): Product {
  if (!canViewCosts) {
    return { ...stripProductFinancials(product), costPrice: 0 } as Product;
  }
  const resolvedCost = fin !== undefined ? Math.max(0, Number(fin.costPrice) || 0) : Math.max(0, Number(product.costPrice) || 0);
  return { ...product, costPrice: resolvedCost };
}

export function mergeSaleWithFinancials(
  sale: Sale,
  fin: SaleFinancialDoc | undefined,
  privNote: SalePrivateNoteDoc | undefined,
  canViewCosts: boolean,
  isManager: boolean
): Sale {
  const safeBase = stripSaleFinancials(sale);
  const baseItems = Array.isArray(sale.items)
    ? sale.items.map((li, idx) => {
        if (!canViewCosts) {
          const { costPrice: _lc, ...rest } = li;
          return { ...rest, costPrice: 0 } as SaleLineItem;
        }
        const isolatedCost = fin?.lineCosts?.[idx];
        const costPrice =
          isolatedCost !== undefined ? Math.max(0, Number(isolatedCost) || 0) : Math.max(0, Number(li.costPrice) || 0);
        return { ...li, costPrice };
      })
    : undefined;

  const costTotal = canViewCosts
    ? fin !== undefined
      ? Math.max(0, Number(fin.costTotal) || 0)
      : Math.max(0, Number(sale.costTotal) || 0)
    : 0;
  const profit = canViewCosts
    ? fin !== undefined
      ? Number(fin.profit) || 0
      : Number(sale.profit) || 0
    : 0;
  const internalNote = isManager
    ? privNote !== undefined
      ? String(privNote.internalNote || '')
      : String(sale.internalNote || '')
    : undefined;

  return {
    ...safeBase,
    ...(baseItems ? { items: baseItems } : {}),
    costTotal,
    profit,
    ...(internalNote ? { internalNote } : {}),
  } as Sale;
}

export function mergeRepairWithFinancials(
  repair: RepairTicket,
  fin: RepairFinancialDoc | undefined,
  canViewCosts: boolean
): RepairTicket {
  if (!canViewCosts) {
    return { ...stripRepairFinancials(repair), partsCost: 0 } as RepairTicket;
  }
  const partsCost =
    fin !== undefined ? Math.max(0, Number(fin.partsCost) || 0) : Math.max(0, Number(repair.partsCost) || 0);
  const partsLog = Array.isArray(repair.partsLog)
    ? repair.partsLog.map((pl, idx) => {
        const isolated = fin?.lineCosts?.[idx];
        return {
          ...pl,
          cost: isolated !== undefined ? Math.max(0, Number(isolated) || 0) : Math.max(0, Number(pl.cost) || 0),
        };
      })
    : repair.partsLog;
  return { ...repair, partsCost, ...(partsLog ? { partsLog } : {}) };
}

export function sanitizeTransactionNote(note: string | undefined, isPurchaseDoc: boolean): string | undefined {
  if (typeof note !== 'string') return note;
  if (!isPurchaseDoc) return note;
  // Strip inline purchase unit-cost annotations like "@ 50", "بسعر 50 ج.م", "×10 @ 50"
  return note
    .replace(/\s*@\s*[0-9]+(?:[.,][0-9]+)?/g, '')
    .replace(/بسعر\s+[0-9]+(?:[.,][0-9]+)?(?:\s*[^\s|=،]+)?/g, 'بسعر [محجوب]')
    .trim();
}

export function stripTransactionFinancials<T extends Partial<Transaction>>(
  tx: T
): Omit<T, 'costTotal' | 'profit' | 'items'> & { items?: Transaction['items'] } {
  const { costTotal: _ct, profit: _p, items, note, ...safe } = tx;
  const isPurchaseDoc =
    String(tx.type || '') === 'purchase' ||
    String(tx.type || '') === 'purchase_return' ||
    String(tx.category || '').includes('شراء');
  const safeNote = sanitizeTransactionNote(note, isPurchaseDoc);
  const out: Record<string, unknown> = {
    ...safe,
    ...(safeNote !== undefined ? { note: safeNote } : {}),
  };
  if (!Array.isArray(items)) return out as Omit<T, 'costTotal' | 'profit' | 'items'> & { items?: Transaction['items'] };
  return {
    ...out,
    items: items.map((li) => {
      const { priorCostPrice: _pc, ...safeLine } = li;
      return isPurchaseDoc ? { ...safeLine, unitPrice: 0 } : safeLine;
    }),
  } as Omit<T, 'costTotal' | 'profit' | 'items'> & { items?: Transaction['items'] };
}

export function mergeTransactionWithFinancials(
  tx: Transaction,
  fin: TransactionFinancialDoc | undefined,
  canViewCosts: boolean
): Transaction {
  if (!canViewCosts) {
    return stripTransactionFinancials(tx) as Transaction;
  }
  const isPurchaseDoc = String(tx.type || '') === 'purchase' || String(tx.type || '') === 'purchase_return';
  const costTotal =
    fin?.costTotal !== undefined ? Number(fin.costTotal) : tx.costTotal;
  const profit = fin?.profit !== undefined ? Number(fin.profit) : tx.profit;
  const items = Array.isArray(tx.items)
    ? tx.items.map((li, idx) => {
        const priorCostPrice =
          fin?.priorCostPrices?.[idx] !== undefined
            ? Number(fin.priorCostPrices[idx])
            : li.priorCostPrice;
        const unitPrice =
          isPurchaseDoc && fin?.purchaseUnitCosts?.[idx] !== undefined
            ? Number(fin.purchaseUnitCosts[idx])
            : li.unitPrice;
        return {
          ...li,
          unitPrice,
          ...(priorCostPrice !== undefined ? { priorCostPrice } : {}),
        };
      })
    : tx.items;
  return {
    ...tx,
    ...(costTotal !== undefined ? { costTotal } : {}),
    ...(profit !== undefined ? { profit } : {}),
    ...(items ? { items } : {}),
  };
}
