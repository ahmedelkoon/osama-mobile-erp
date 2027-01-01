import type { Product, RepairTicket, Sale, SaleLineItem, Transaction } from '../types';

export interface ProductFinancialDoc {
  ownerId: string;
  costPrice: number;
  lastPurchasePrice?: number;
  lastPurchaseAt?: string;
  updatedAt?: string;
}

export interface SaleFinancialDoc {
  ownerId: string;
  costTotal: number;
  profit: number;
  lineCosts?: Array<number | null>;
  updatedAt?: string;
}

export interface RepairFinancialDoc {
  ownerId: string;
  partsCost: number;
  lineCosts?: Array<number | null>;
  updatedAt?: string;
}

export interface TransactionFinancialDoc {
  ownerId: string;
  costTotal?: number;
  profit?: number;
  priorCostPrices?: Array<number | null>;
  purchaseUnitCosts?: Array<number | null>;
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
export function stripProductFinancials<T extends Partial<Product>>(product: T): Omit<T, 'costPrice' | 'lastPurchasePrice'> {
  const { costPrice: _c, lastPurchasePrice: _l, ...safe } = product;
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
    return { ...stripProductFinancials(product), costPrice: 0, lastPurchasePrice: 0 } as Product;
  }
  const resolvedCost = fin !== undefined ? Math.max(0, Number(fin.costPrice) || 0) : Math.max(0, Number(product.costPrice) || 0);
  const lastPurchasePrice = fin?.lastPurchasePrice !== undefined
    ? Math.max(0, Number(fin.lastPurchasePrice) || 0)
    : Math.max(0, Number(product.lastPurchasePrice) || 0);
  return { ...product, costPrice: resolvedCost, lastPurchasePrice };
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
        if (typeof isolatedCost === 'number' && Number.isFinite(isolatedCost)) {
          return { ...li, costPrice: Math.max(0, isolatedCost) };
        }
        return li;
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
        return typeof isolated === 'number' && Number.isFinite(isolated)
          ? { ...pl, cost: Math.max(0, isolated) }
          : pl;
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
  const { costTotal: _ct, profit: _p, internalNote: _in, items, note, ...safe } = tx as T & { internalNote?: unknown };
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
      const { priorCostPrice: _pc, costPrice: _lc, ...safeLine } = li as typeof li & { costPrice?: unknown };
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
        const isolatedPriorCost = fin?.priorCostPrices?.[idx];
        const isolatedPurchaseCost = fin?.purchaseUnitCosts?.[idx];
        const priorCostPrice =
          typeof isolatedPriorCost === 'number' && Number.isFinite(isolatedPriorCost)
            ? isolatedPriorCost
            : li.priorCostPrice;
        const unitPrice =
          isPurchaseDoc && typeof isolatedPurchaseCost === 'number' && Number.isFinite(isolatedPurchaseCost)
            ? isolatedPurchaseCost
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

/**
 * Legacy sensitive top-level fields that may still exist on PUBLIC documents
 * created before financial isolation. Public writes must never (re)write them,
 * and relevant updates/restore must explicitly deleteField() them so a merge
 * update cannot keep leaking the old value. The values themselves live only
 * in the isolated *Financials / salePrivateNotes collections.
 */
export const LEGACY_SENSITIVE_FIELDS_BY_COLLECTION: Record<string, readonly string[]> = {
  products: ['costPrice', 'lastPurchasePrice'],
  sales: ['costTotal', 'profit', 'internalNote'],
  repairs: ['partsCost'],
  transactions: ['costTotal', 'profit'],
};

/** Every top-level key that must never appear on a public document write. */
export const SENSITIVE_PUBLIC_KEYS: readonly string[] = [
  'costPrice',
  'lastPurchasePrice',
  'costTotal',
  'profit',
  'partsCost',
  'internalNote',
  'priorCostPrice',
  'lineCosts',
  'priorCostPrices',
  'purchaseUnitCosts',
];

/** Public copy of sale line items: legacy/merged costPrice is dropped. */
export function publicSaleLineItems<T extends Record<string, unknown>>(items: readonly T[]): Record<string, unknown>[] {
  return items.map((li) => {
    const { costPrice: _lc, priorCostPrice: _pc, ...safeLine } = li;
    return safeLine;
  });
}

/**
 * Public copy of transaction line items. Purchase documents additionally zero
 * unitPrice because there it IS the purchase cost; sale-return documents keep
 * the selling unitPrice (not sensitive).
 */
export function publicTransactionLineItems<T extends Record<string, unknown>>(
  items: readonly T[],
  zeroUnitPrice: boolean
): Record<string, unknown>[] {
  return items.map((li) => {
    const { costPrice: _lc, priorCostPrice: _pc, ...safeLine } = li;
    return zeroUnitPrice ? { ...safeLine, unitPrice: 0 } : safeLine;
  });
}

/** Public copy of a repair parts log: per-part cost is zeroed, never copied. */
export function publicRepairPartsLog<T extends Record<string, unknown>>(partsLog: readonly T[]): Record<string, unknown>[] {
  return partsLog.map((pl) => ({ ...pl, cost: 0 }));
}

/**
 * Generic guard for spread payloads headed to a public collection: removes
 * every sensitive top-level key and sanitizes nested items/partsLog so an
 * old document object (or a caller payload) cannot smuggle costs back in.
 */
export function stripSensitivePublicFields<T extends Record<string, unknown>>(record: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (SENSITIVE_PUBLIC_KEYS.includes(key)) continue;
    out[key] = value;
  }
  const isPurchaseDoc =
    String(record.type || '') === 'purchase' ||
    String(record.type || '') === 'purchase_return' ||
    String(record.category || '').includes('شراء');
  if (Array.isArray(out.items)) {
    out.items = publicTransactionLineItems(out.items as Record<string, unknown>[], isPurchaseDoc);
  }
  if (Array.isArray(out.partsLog)) {
    out.partsLog = publicRepairPartsLog(out.partsLog as Record<string, unknown>[]);
  }
  if (typeof out.note === 'string' && isPurchaseDoc) {
    out.note = sanitizeTransactionNote(out.note, true);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Client financial-sync outbox (pure helpers; storage/fetch live in   */
/* StoreContext). Entries carry ONLY kind + entityId + owner uid —     */
/* never any cost/profit numbers — so persisting them locally is safe. */
/* The server recomputes from authoritative data and setDoc()s the     */
/* isolated financial doc, so replaying an entry is idempotent and     */
/* cannot duplicate a financial effect.                                */
/* ------------------------------------------------------------------ */

export type FinancialSyncKind =
  | 'sale'
  | 'repair'
  | 'trade_in_product'
  | 'transaction_return'
  | 'transfer_product';

export interface FinancialSyncOutboxEntry {
  kind: FinancialSyncKind;
  entityId: string;
  ownerUid: string;
  attempts: number;
  queuedAt: string;
  lastErrorCode?: string;
}

export const FINANCIAL_SYNC_OUTBOX_MAX = 200;

const FINANCIAL_SYNC_KINDS: readonly string[] = [
  'sale',
  'repair',
  'trade_in_product',
  'transaction_return',
  'transfer_product',
];

export function financialSyncOutboxKey(entry: Pick<FinancialSyncOutboxEntry, 'kind' | 'entityId' | 'ownerUid'>): string {
  return `${entry.ownerUid}:${entry.kind}:${entry.entityId}`;
}

/** Adds/replaces an entry, de-duplicated by owner+kind+entity (newest wins). */
export function enqueueFinancialSyncOutbox(
  entries: readonly FinancialSyncOutboxEntry[],
  entry: FinancialSyncOutboxEntry
): FinancialSyncOutboxEntry[] {
  const key = financialSyncOutboxKey(entry);
  const rest = entries.filter((e) => financialSyncOutboxKey(e) !== key);
  return [...rest, entry].slice(-FINANCIAL_SYNC_OUTBOX_MAX);
}

export function removeFinancialSyncOutboxEntry(
  entries: readonly FinancialSyncOutboxEntry[],
  entry: Pick<FinancialSyncOutboxEntry, 'kind' | 'entityId' | 'ownerUid'>
): FinancialSyncOutboxEntry[] {
  const key = financialSyncOutboxKey(entry);
  return entries.filter((e) => financialSyncOutboxKey(e) !== key);
}

/** Parses persisted outbox JSON defensively; invalid entries are dropped. */
export function parseFinancialSyncOutbox(raw: string | null | undefined): FinancialSyncOutboxEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: FinancialSyncOutboxEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      if (!FINANCIAL_SYNC_KINDS.includes(String(e.kind))) continue;
      if (typeof e.entityId !== 'string' || !e.entityId) continue;
      if (typeof e.ownerUid !== 'string' || !e.ownerUid) continue;
      out.push({
        kind: e.kind as FinancialSyncKind,
        entityId: e.entityId,
        ownerUid: e.ownerUid,
        attempts: Math.max(0, Number(e.attempts) || 0),
        queuedAt: typeof e.queuedAt === 'string' ? e.queuedAt : '',
        ...(typeof e.lastErrorCode === 'string' && e.lastErrorCode ? { lastErrorCode: e.lastErrorCode } : {}),
      });
    }
    return out.slice(-FINANCIAL_SYNC_OUTBOX_MAX);
  } catch {
    return [];
  }
}

/** Bounded exponential backoff for immediate retries: 0.8s, 2s, 5s (cap). */
export function financialSyncRetryDelayMs(attempt: number): number {
  const delays = [800, 2000, 5000];
  return delays[Math.min(Math.max(0, attempt), delays.length - 1)];
}

/**
 * Only transient failures are retried immediately. A 4xx such as 422
 * MISSING_PRODUCT_COST (strictCosts) will not heal by resending, so it stays
 * queued for a later flush (after the missing cost is fixed) and is surfaced
 * to the user instead of being silently dropped.
 */
export function isRetryableFinancialSyncStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}
