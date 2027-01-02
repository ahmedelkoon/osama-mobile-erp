import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { getCustomerArchiveAction } from '../utils/customerArchivePolicy';
import {
  auth,
  db,
  finalizeStaffProvisioning,
  handleFirestoreError,
  isEmbeddedFrame,
  logoutUser,
  normalizeLocalhost,
  OperationType,
  provisionStaffAuthUser,
  signInWithGooglePopup,
  signInWithUsernamePassword,
} from '../firebase';
import {
  addMonthsClamped,
  capPaidToTotal,
  computeInstallmentFinancedTotal,
  computeShiftExpectedCash,
  computeWalletBalance,
  DEFAULT_BRANCHES,
  DEFAULT_SETTINGS,
  generateCode,
  getActiveCurrencySymbol,
  roundUpTo5,
  setActiveCurrencySymbol,
  WALLETS,
} from '../utils/format';
import {
  canApproveStocktake,
  DATA_RESET_DELETE_COLLECTIONS,
  DATA_RESET_PRESERVED_COLLECTIONS,
  summarizeStocktakeLines,
  validateDataResetRequest,
  type DataResetScope,
} from '../utils/resetStocktakePolicy';
import {
  enqueueFinancialSyncOutbox,
  financialSyncRetryDelayMs,
  isRetryableFinancialSyncStatus,
  LEGACY_SENSITIVE_FIELDS_BY_COLLECTION,
  mergeProductWithFinancials,
  parseFinancialSyncOutbox,
  publicRepairPartsLog,
  publicSaleLineItems,
  publicTransactionLineItems,
  removeFinancialSyncOutboxEntry,
  stripSensitivePublicFields,
  mergeRepairWithFinancials,
  mergeSaleWithFinancials,
  mergeTransactionWithFinancials,
  sanitizeTransactionNote,
  stripProductFinancials,
  stripRepairFinancials,
  stripSaleFinancials,
  stripTransactionFinancials,
  type ProductFinancialDoc,
  type RepairFinancialDoc,
  type SaleFinancialDoc,
  type SalePrivateNoteDoc,
  type FinancialSyncKind,
  type FinancialSyncOutboxEntry,
  type TransactionFinancialDoc,
} from '../utils/financialPrivacy';

/** deleteField() patch removing legacy sensitive fields from a public doc. */
function legacySensitiveDeletePatch(collectionName: string): Record<string, ReturnType<typeof deleteField>> {
  const patch: Record<string, ReturnType<typeof deleteField>> = {};
  for (const field of LEGACY_SENSITIVE_FIELDS_BY_COLLECTION[collectionName] || []) {
    patch[field] = deleteField();
  }
  return patch;
}

/** Deterministic document reference for an idempotent client operation. */
function operationDocRef(collectionName: string, prefix: string, operationId?: string) {
  const id = isValidOperationId(operationId)
    ? deterministicOperationId(prefix, operationId)
    : '';
  return id ? doc(db, collectionName, id) : doc(collection(db, collectionName));
}

/** Audit-log document written atomically inside the same transaction/batch. */
function auditDoc(
  ownerId: string,
  actorName: string,
  action: string,
  entityType: string,
  entityRef: string,
  beforeSummary: string,
  afterSummary: string,
  createdAt: string
) {
  return {
    ownerId,
    actorName: String(actorName || '').slice(0, 120),
    action: String(action).slice(0, 120),
    entityType: String(entityType).slice(0, 60),
    entityRef: String(entityRef).slice(0, 80),
    beforeSummary: String(beforeSummary || '').slice(0, 300),
    afterSummary: String(afterSummary || '').slice(0, 300),
    createdAt,
  };
}

function operationCode(prefix: string, operationId?: string): string {
  if (isValidOperationId(operationId)) {
    const compact = operationId.replace(/[^A-Za-z0-9]/g, '').slice(-10).toUpperCase();
    if (compact) return `${prefix}${compact}`;
  }
  return generateCode(prefix);
}

/**
 * Triggers authoritative server-side financial-record sync via POST /api/financial-sync
 * when an unauthorized user (e.g. cashier/tech without canViewCosts) commits a write.
 * Never expects or reads any cost/profit numbers in the response.
 *
 * Reliability (client side only): the request is first recorded in a small
 * localStorage outbox (kind + entityId + owner uid only, NO financial numbers),
 * then attempted with bounded retries on transient failures. Entries are
 * de-duplicated by owner+kind+entity and concurrent calls for the same entity
 * share one in-flight request, and the server recomputes + setDoc()s the
 * isolated financial doc from authoritative data — so a retry/replay is
 * idempotent and can never duplicate a financial effect. Anything still
 * failing stays queued and is flushed on login / reconnect; the caller gets a
 * clear result to surface to the user instead of a silent fire-and-forget.
 * strictCosts=true is always sent so a missing product cost fails loudly
 * (422) instead of silently writing zero costs.
 */
export interface FinancialSyncResult {
  ok: boolean;
  /** True when the sync is still pending in the local outbox for later flush. */
  queued: boolean;
  status?: number;
  code?: string;
}

const FINANCIAL_SYNC_OUTBOX_STORAGE_KEY = 'osama_financial_sync_outbox_v1';
const FINANCIAL_SYNC_MAX_IMMEDIATE_ATTEMPTS = 3;
const financialSyncInFlight = new Map<string, Promise<FinancialSyncResult>>();

function loadFinancialSyncOutbox(): FinancialSyncOutboxEntry[] {
  try {
    return parseFinancialSyncOutbox(window.localStorage.getItem(FINANCIAL_SYNC_OUTBOX_STORAGE_KEY));
  } catch {
    return [];
  }
}

function saveFinancialSyncOutbox(entries: FinancialSyncOutboxEntry[]): void {
  try {
    if (entries.length === 0) {
      window.localStorage.removeItem(FINANCIAL_SYNC_OUTBOX_STORAGE_KEY);
    } else {
      window.localStorage.setItem(FINANCIAL_SYNC_OUTBOX_STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    // Storage unavailable (private mode/quota): immediate retries still ran;
    // the caller is told the sync is queued/unconfirmed via the result.
  }
}

async function attemptFinancialSyncOnce(
  kind: FinancialSyncKind,
  entityId: string,
  forceTokenRefresh: boolean
): Promise<FinancialSyncResult> {
  const token = await auth.currentUser?.getIdToken?.(forceTokenRefresh);
  if (!token) return { ok: false, queued: true, code: 'NO_AUTH_TOKEN' };
  const resp = await fetch('/api/financial-sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ kind, entityId, strictCosts: true }),
  });
  if (resp.ok) return { ok: true, queued: false, status: resp.status };
  let code = `HTTP_${resp.status}`;
  try {
    const body = (await resp.json()) as { code?: unknown };
    if (typeof body?.code === 'string' && body.code) code = body.code;
  } catch {
    // Non-JSON error body: keep the HTTP status code label.
  }
  return { ok: false, queued: true, status: resp.status, code };
}

async function runFinancialSyncWithRetries(
  entry: FinancialSyncOutboxEntry
): Promise<FinancialSyncResult> {
  let last: FinancialSyncResult = { ok: false, queued: true, code: 'NOT_ATTEMPTED' };
  for (let attempt = 0; attempt < FINANCIAL_SYNC_MAX_IMMEDIATE_ATTEMPTS; attempt += 1) {
    try {
      last = await attemptFinancialSyncOnce(entry.kind, entry.entityId, attempt > 0 && last.status === 401);
    } catch (err) {
      last = {
        ok: false,
        queued: true,
        code: 'NETWORK_ERROR',
      };
      console.warn(
        '[FINANCIAL_SYNC_CLIENT_WARN]',
        entry.kind,
        entry.entityId,
        err instanceof Error ? err.message : 'unknown'
      );
    }
    if (last.ok) {
      saveFinancialSyncOutbox(removeFinancialSyncOutboxEntry(loadFinancialSyncOutbox(), entry));
      return last;
    }
    const retryable =
      last.code === 'NETWORK_ERROR' ||
      last.status === 401 ||
      (typeof last.status === 'number' && isRetryableFinancialSyncStatus(last.status));
    if (!retryable || attempt === FINANCIAL_SYNC_MAX_IMMEDIATE_ATTEMPTS - 1) break;
    await new Promise((resolve) => window.setTimeout(resolve, financialSyncRetryDelayMs(attempt)));
  }
  // Keep (or refresh) the queued entry with the failure reason for later flush.
  saveFinancialSyncOutbox(
    enqueueFinancialSyncOutbox(loadFinancialSyncOutbox(), {
      ...entry,
      attempts: entry.attempts + 1,
      ...(last.code ? { lastErrorCode: last.code } : {}),
    })
  );
  console.warn('[FINANCIAL_SYNC_QUEUED]', entry.kind, entry.entityId, last.code || last.status || 'unknown');
  return last;
}

async function notifyServerFinancialSync(
  kind: FinancialSyncKind,
  entityId: string
): Promise<FinancialSyncResult> {
  const ownerUid = auth.currentUser?.uid || '';
  if (!entityId || !ownerUid) {
    return { ok: false, queued: false, code: 'NO_AUTH_TOKEN' };
  }
  const entry: FinancialSyncOutboxEntry = {
    kind,
    entityId,
    ownerUid,
    attempts: 0,
    queuedAt: new Date().toISOString(),
  };
  // Record BEFORE attempting so a crash/close mid-request cannot lose the sync.
  saveFinancialSyncOutbox(enqueueFinancialSyncOutbox(loadFinancialSyncOutbox(), entry));
  const inFlightKey = `${ownerUid}:${kind}:${entityId}`;
  const existing = financialSyncInFlight.get(inFlightKey);
  if (existing) return existing;
  const run = runFinancialSyncWithRetries(entry).finally(() => {
    financialSyncInFlight.delete(inFlightKey);
  });
  financialSyncInFlight.set(inFlightKey, run);
  return run;
}

/** Flushes queued syncs belonging to the currently signed-in user. */
async function flushFinancialSyncOutbox(): Promise<void> {
  const ownerUid = auth.currentUser?.uid || '';
  if (!ownerUid) return;
  const pending = loadFinancialSyncOutbox().filter((e) => e.ownerUid === ownerUid);
  for (const entry of pending) {
    // Sequential + de-duplicated: replay is idempotent on the server.
    await notifyServerFinancialSync(entry.kind, entry.entityId);
  }
}

import {
  allocateExchangeSettlement,
  allocateInvoiceReturn,
  canSellUnavailableStock,
  defaultExchangeSettlementMode,
  manualPurchaseUnitCost,
  allocatePaymentToInvoices,
  creditLimitExceeded,
  deterministicOperationId,
  orderInvoicesForPayment,
  isValidOperationId,
  returnedSaleProfit,
  roundMoney,
  saleReturnValue,
} from '../utils/accounting';
import { hashQuickPin, isValidFourDigitPin, normalizePinDigits } from '../utils/pinHash';
import { playToastSound } from '../utils/sounds';
import type {
  AppUser,
  AppUserRole,
  AuditLogEntry,
  CartItem,
  Customer,
  InstallmentContract,
  NavSection,
  Product,
  PurchaseCartItem,
  RepairStatus,
  RepairTicket,
  Sale,
  SaleLineItem,
  ShiftSession,
  ShopSettings,
  StaffMember,
  StaffMovement,
  StocktakeDoc,
  Transaction,
  UserPermissionsMap,
  UserTableColumnPrefs,
  WarehouseType,
} from '../types';

export interface ToastItem {
  id: string;
  text: string;
  tone: 'success' | 'error' | 'info' | 'warning';
}

export const ALL_NAV_TABS: NavSection[] = [
  'dashboard',
  'pos',
  'sale_return',
  'purchase',
  'purchase_return',
  'repairs',
  'installments',
  'inventory',
  'storefront',
  'sales',
  'transfers',
  'voucher',
  'customers',
  'staff',
  'reports',
  'whatsapp_inbox',
  'settings',
];

export const DEFAULT_ROLE_TABS: Record<AppUserRole, NavSection[]> = {
  manager: ALL_NAV_TABS,
  cashier: ['dashboard', 'pos', 'sales', 'customers', 'inventory', 'storefront'],
  technician: ['dashboard', 'repairs', 'inventory', 'customers'],
  viewer: ['dashboard', 'inventory', 'storefront'],
};

const nowIso = () => new Date().toISOString();

interface StoreContextValue {
  user: User | null;
  authLoading: boolean;
  isPreviewMode: boolean;
  workspaceOwnerId: string | null;
  currentAppUser: AppUser | null;
  isOwner: boolean;
  allowedTabs: NavSection[];
  canViewCosts: boolean;
  canEditCosts: boolean;
  authNotice: { message: string; needsExternalBrowser: boolean } | null;
  clearAuthNotice: () => void;
  signIn: () => Promise<User | null>;
  signInStaff: (username: string, password: string) => Promise<User | null>;
  signOut: () => Promise<void>;

  products: Product[];
  sales: Sale[];
  repairs: RepairTicket[];
  installments: InstallmentContract[];
  customers: Customer[];
  transactions: Transaction[];
  staff: StaffMember[];
  staffMovements: StaffMovement[];
  appUsers: AppUser[];
  settings: ShopSettings;
  allActiveWallets: string[];
  activeWallets: string[];
  activeBranches: string[];
  shifts: ShiftSession[];
  stocktakes: StocktakeDoc[];
  auditLogs: AuditLogEntry[];
  openShift: (openingCash: number, walletName: string) => Promise<boolean>;
  closeShift: (shift: ShiftSession, countedCash: number, reason: string) => Promise<boolean>;
  logAudit: (action: string, entityType: string, entityRef: string, beforeSummary?: string, afterSummary?: string) => Promise<void>;
  toasts: ToastItem[];
  pushToast: (text: string, tone?: ToastItem['tone']) => void;
  syncPublicStore: () => Promise<number>;
  addProduct: (item: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>) => Promise<boolean>;
  updateProduct: (id: string, patch: Partial<Product>) => Promise<boolean>;
  deleteProduct: (id: string) => Promise<boolean>;
  bulkImportProducts: (items: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>[]) => Promise<number>;
  applyStocktakeAdjustments: (
    adjustments: { productId: string; actualQty: number; expectedQty?: number }[],
    options?: {
      reason?: string;
      warehouse?: WarehouseType | 'all';
      category?: string;
      blindCount?: boolean;
    }
  ) => Promise<string | null>;
  bulkUpdateCategoryPrices: (
    category: string,
    target: 'retail' | 'wholesale' | 'both',
    amountOrPercent: number,
    mode?: 'percent' | 'fixed',
    base?: 'current' | 'cost'
  ) => Promise<number>;

  completeSale: (payload: {
    cart: CartItem[];
    customerId: string;
    customerName: string;
    pricingTier: 'retail' | 'wholesale';
    discount: number;
    taxAmount?: number;
    deliveryFee: number;
    deliveryFeeType?: string;
    extraCharges?: { label: string; percent: number; amount: number }[];
    extraChargesTotal?: number;
    tradeInCredit: number;
    tradeInDevice: string;
    paidAmount: number;
    paymentMethod: string;
    walletName: string;
    note: string;
    internalNote?: string;
    customFields?: Record<string, string>;
    salespersonId?: string;
    salespersonName?: string;
    status?: 'completed' | 'held' | 'quote';
    createdAt?: string;
    operationId?: string;
  }) => Promise<Sale | null>;
  updateSaleInvoice: (payload: {
    originalSale: Sale;
    cart: CartItem[];
    customerId: string;
    customerName: string;
    pricingTier: 'retail' | 'wholesale';
    discount: number;
    taxAmount?: number;
    deliveryFee: number;
    deliveryFeeType?: string;
    extraCharges?: { label: string; percent: number; amount: number }[];
    extraChargesTotal?: number;
    tradeInCredit: number;
    tradeInDevice: string;
    paidAmount: number;
    paymentMethod: string;
    walletName: string;
    note: string;
    internalNote?: string;
    customFields?: Record<string, string>;
    salespersonId?: string;
    salespersonName?: string;
    status?: 'completed' | 'held' | 'quote';
    createdAt?: string;
    operationId?: string;
  }) => Promise<Sale | null>;
  convertQuoteToSale: (quote: Sale, walletName: string, paymentMethod?: string) => Promise<boolean>;
  returnSale: (sale: Sale) => Promise<Transaction | null>;
  returnSaleItems: (payload: {
    sale: Sale;
    items: { lineIndex?: number; productId: string; name: string; qty: number; unitPrice: number; isService?: boolean }[];
    refundMode: 'cash' | 'credit';
    excessCreditMode?: 'cash' | 'customer_credit';
    walletName: string;
    note: string;
    markInvoiceReturned?: boolean;
    operationId?: string;
    exchange?: {
      items: { productId: string; name: string; qty: number; unitPrice: number; isService?: boolean }[];
      settlementMode?: 'cash' | 'credit';
    };
  }) => Promise<Transaction | null>;

  createRepair: (
    payload: Omit<RepairTicket, 'id' | 'ownerId' | 'ticketNo' | 'createdAt' | 'updatedAt'>,
    walletName?: string
  ) => Promise<RepairTicket | null>;
  updateRepairStatus: (
    id: string,
    status: RepairStatus,
    patch?: Partial<RepairTicket>,
    walletName?: string
  ) => Promise<void>;
  updateRepairDetails: (id: string, patch: Partial<RepairTicket>) => Promise<void>;
  consumeRepairPart: (repair: RepairTicket, product: Product, addToFinalCost?: number, quantity?: number) => Promise<void>;
  deleteRepair: (id: string) => Promise<void>;

  createInstallment: (
    payload: Omit<InstallmentContract, 'id' | 'ownerId' | 'contractNo' | 'createdAt'>,
    walletName: string,
    productId?: string
  ) => Promise<boolean>;
  payInstallmentMonth: (
    contract: InstallmentContract,
    walletName: string,
    lateFee?: number
  ) => Promise<boolean>;

  addCustomer: (payload: Omit<Customer, 'id' | 'ownerId' | 'createdAt'>) => Promise<Customer | null>;
  updateCustomer: (id: string, patch: Partial<Customer>) => Promise<void>;
  deleteCustomer: (id: string) => Promise<boolean>;
  collectCustomerPayment: (
    customer: Customer,
    amount: number,
    walletName: string,
    note: string,
    direction?: 'in' | 'out',
    operationId?: string,
    targetInvoiceId?: string,
    paymentMethod?: string
  ) => Promise<void>;
  adjustCustomerBalance: (id: string, delta: number, reason: string, operationId?: string) => Promise<boolean>;
  getCustomerLastPrice: (customerId: string, productId: string) => number | null;

  addTransaction: (payload: Omit<Transaction, 'id' | 'ownerId' | 'refNo' | 'createdAt'>) => Promise<void>;
  transferBetweenWallets: (payload: {
    fromWallet: string;
    toWallet: string;
    amount: number;
    fee: number;
    note: string;
    operationId?: string;
  }) => Promise<boolean>;
  recordPurchase: (payload: {
    productId: string;
    qty: number;
    unitCost: number;
    supplierId?: string;
    supplierName: string;
    paymentMode?: 'cash' | 'credit';
    walletName: string;
    note: string;
  }) => Promise<void>;
  completePurchaseInvoice: (payload: {
    items: PurchaseCartItem[];
    discount: number;
    extraCharges?: { label: string; amount: number }[];
    extraChargesTotal?: number;
    supplierId?: string;
    supplierName: string;
    salespersonId?: string;
    salespersonName?: string;
    paidAmount: number;
    walletName: string;
    note: string;
    createdAt?: string;
    operationId?: string;
  }) => Promise<Transaction | null>;
  recordPurchaseReturn: (payload: {
    productId: string;
    qty: number;
    unitCost: number;
    supplierId?: string;
    supplierName: string;
    refundMode?: 'cash' | 'credit';
    walletName: string;
    note: string;
    createdAt?: string;
  }) => Promise<Transaction | null>;
  recordSalesReturn: (payload: {
    productId: string;
    qty: number;
    unitPrice: number;
    customerId?: string;
    customerName: string;
    refundMode?: 'cash' | 'credit';
    walletName: string;
    note: string;
    createdAt?: string;
  }) => Promise<Transaction | null>;
  transferStockBetweenWarehouses: (payload: {
    productId: string;
    toWarehouse?: WarehouseType;
    toBranch?: string;
    qty: number;
    note: string;
  }) => Promise<boolean>;
  returnPurchaseItems: (payload: {
    purchaseTx: Transaction;
    items: { lineIndex?: number; productId?: string; name: string; qty: number; unitPrice: number }[];
    refundMode: 'cash' | 'credit';
    supplierId?: string;
    walletName: string;
    note: string;
    operationId?: string;
  }) => Promise<Transaction | null>;
  voidPurchaseInvoice: (purchaseTxId: string, reason: string) => Promise<boolean>;
  voidTransaction: (id: string, reason: string) => Promise<boolean>;
  deleteTransaction: (id: string) => Promise<void>;

  addStaffMovement: (payload: {
    staffId: string;
    kind: StaffMovement['kind'];
    amount: number;
    note: string;
    operationId?: string;
  }) => Promise<boolean>;
  payStaffSalary: (payload: {
    staffId: string;
    amount: number;
    walletName: string;
    note: string;
    period?: string;
    operationId?: string;
  }) => Promise<boolean>;
  addStaff: (payload: Omit<StaffMember, 'id' | 'ownerId' | 'createdAt'>) => Promise<void>;
  updateStaff: (id: string, patch: Partial<StaffMember>) => Promise<void>;
  deleteStaff: (id: string) => Promise<void>;

  createAppUser: (payload: {
    username: string;
    password: string;
    displayName: string;
    role: AppUserRole;
    staffId: string;
    allowedTabs: NavSection[];
    canViewCosts: boolean;
    canEditCosts?: boolean;
    defaultWallet?: string;
    maxDiscountPercent?: number;
    maxDiscountAmount?: number;
    canEditSalePrice?: boolean;
    allowCreditSale?: boolean;
    todaySalesOnly?: boolean;
    editTodaySalesOnly?: boolean;
    hideTreasuryBalance?: boolean;
    hideCustomerBalances?: boolean;
    canManageProgram?: boolean;
    canBackup?: boolean;
    canRestoreBackup?: boolean;
    canEditInvoiceNumbers?: boolean;
    canEditDateTime?: boolean;
    canSendEInvoices?: boolean;
    allowedWarehouses?: string[];
    allowedWallets?: string[];
    forcedTransferTargetWallet?: string;
    perms?: UserPermissionsMap;
    pin?: string;
    active?: boolean;
  }) => Promise<boolean>;
  updateAppUser: (
    userId: string,
    patch: Partial<
      Pick<
        AppUser,
        | 'displayName'
        | 'role'
        | 'staffId'
        | 'allowedTabs'
        | 'canViewCosts'
        | 'canEditCosts'
        | 'defaultWallet'
        | 'maxDiscountPercent'
        | 'maxDiscountAmount'
        | 'canEditSalePrice'
        | 'allowCreditSale'
        | 'todaySalesOnly'
        | 'editTodaySalesOnly'
        | 'hideTreasuryBalance'
        | 'hideCustomerBalances'
        | 'canManageProgram'
        | 'canBackup'
        | 'canRestoreBackup'
        | 'canEditInvoiceNumbers'
        | 'canEditDateTime'
        | 'canSendEInvoices'
        | 'allowedWarehouses'
        | 'allowedWallets'
        | 'forcedTransferTargetWallet'
        | 'perms'
        | 'active'
      >
    > & {
      pin?: string;
      clearPin?: boolean;
    }
  ) => Promise<void>;
  deleteAppUser: (userId: string) => Promise<void>;

  saveSettings: (patch: Partial<ShopSettings>) => Promise<boolean>;
  ownerPinHash: string;
  ownerPinSalt: string;
  saveOwnerPin: (pinHash: string, pinSalt: string) => Promise<boolean>;
  userTablePrefs: Record<string, UserTableColumnPrefs>;
  saveUserTablePrefs: (tableKey: string, prefs: UserTableColumnPrefs) => void;
  restoreBackupJson: (backup: {
    schemaVersion?: number;
    costsIncluded?: boolean;
    sensitiveIncluded?: boolean;
    products?: Product[];
    customers?: Customer[];
    repairs?: RepairTicket[];
    staff?: StaffMember[];
    staffMovements?: StaffMovement[];
    sales?: Sale[];
    installments?: InstallmentContract[];
    transactions?: Transaction[];
    settings?: Partial<ShopSettings>;
  }) => Promise<number>;
  resetBusinessData: (input: {
    scope: DataResetScope;
    confirmation: string;
    reason: string;
    backupFileName: string;
    backupChecksum: string;
    backupSaved: boolean;
    backupCounts?: Record<string, number>;
  }) => Promise<{ ok: boolean; archiveId?: string; affected: Record<string, number>; error?: string }>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [workspaceOwnerId, setWorkspaceOwnerId] = useState<string | null>(null);
  const workspaceOwnerIdRef = useRef<string | null>(null);
  const authRunRef = useRef(0);
  const [currentAppUser, setCurrentAppUser] = useState<AppUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authNotice, setAuthNotice] = useState<{
    message: string;
    needsExternalBrowser: boolean;
  } | null>(null);

  const [rawProducts, setRawProducts] = useState<Product[]>([]);
  const [rawSales, setRawSales] = useState<Sale[]>([]);
  const [rawRepairs, setRawRepairs] = useState<RepairTicket[]>([]);
  const [productFinancials, setProductFinancials] = useState<Record<string, ProductFinancialDoc>>({});
  const [saleFinancials, setSaleFinancials] = useState<Record<string, SaleFinancialDoc>>({});
  const [repairFinancials, setRepairFinancials] = useState<Record<string, RepairFinancialDoc>>({});
  const [salePrivateNotes, setSalePrivateNotes] = useState<Record<string, SalePrivateNoteDoc>>({});
  const [transactionFinancials, setTransactionFinancials] = useState<Record<string, TransactionFinancialDoc>>({});
  const [installments, setInstallments] = useState<InstallmentContract[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [rawTransactions, setRawTransactions] = useState<Transaction[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [staffMovements, setStaffMovements] = useState<StaffMovement[]>([]);
  const [shifts, setShifts] = useState<ShiftSession[]>([]);
  const [stocktakes, setStocktakes] = useState<StocktakeDoc[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [appUsers, setAppUsers] = useState<AppUser[]>([]);

  const isOwnerSessionFlag = Boolean(user && workspaceOwnerId && user.uid === workspaceOwnerId);
  const isManagerSessionFlag = isOwnerSessionFlag || currentAppUser?.role === 'manager';
  const canViewCostsSessionFlag = isManagerSessionFlag || Boolean(currentAppUser?.canViewCosts);
  const canWriteCostsSessionFlag =
    isOwnerSessionFlag || (currentAppUser?.role === 'manager' && Boolean(currentAppUser?.canEditCosts));
  // Policy: selling zero/negative stock is owner/manager only (with the
  // per-manager permission), never cashier/technician, and the shop setting
  // blockZeroStockSale can disable it for everyone.
  const canSellUnavailableSession = () =>
    canSellUnavailableStock({
      isOwner: isOwnerSessionFlag,
      role: currentAppUser?.role,
      allowSellUnavailableQty: currentAppUser?.perms?.allowSellUnavailableQty,
      blockZeroStockSale: settings.blockZeroStockSale,
    });
  // Rules only let inventory/manager/owner sessions touch products.costPrice
  // (qty-only staff paths are affectedKeys-restricted), so legacy-cost
  // deleteField() on product updates is gated to those sessions.
  const canDeleteLegacyProductCostFlag =
    isManagerSessionFlag || Boolean(currentAppUser?.allowedTabs?.includes('inventory'));

  const products = useMemo<Product[]>(
    () => rawProducts.map((p) => mergeProductWithFinancials(p, productFinancials[p.id], canViewCostsSessionFlag)),
    [rawProducts, productFinancials, canViewCostsSessionFlag]
  );
  const sales = useMemo<Sale[]>(
    () =>
      rawSales.map((s) =>
        mergeSaleWithFinancials(s, saleFinancials[s.id], salePrivateNotes[s.id], canViewCostsSessionFlag, isManagerSessionFlag)
      ),
    [rawSales, saleFinancials, salePrivateNotes, canViewCostsSessionFlag, isManagerSessionFlag]
  );
  const repairs = useMemo<RepairTicket[]>(
    () => rawRepairs.map((r) => mergeRepairWithFinancials(r, repairFinancials[r.id], canViewCostsSessionFlag)),
    [rawRepairs, repairFinancials, canViewCostsSessionFlag]
  );
  const transactions = useMemo<Transaction[]>(
    () => rawTransactions.map((t) => mergeTransactionWithFinancials(t, transactionFinancials[t.id], canViewCostsSessionFlag)),
    [rawTransactions, transactionFinancials, canViewCostsSessionFlag]
  );
  const [settings, setSettings] = useState<ShopSettings>({
    ...DEFAULT_SETTINGS,
    ownerId: '',
    updatedAt: nowIso(),
  });
  const [ownerSecretsPin, setOwnerSecretsPin] = useState<{ pinHash: string; pinSalt: string }>({
    pinHash: '',
    pinSalt: '',
  });
  const [userTablePrefs, setUserTablePrefs] = useState<Record<string, UserTableColumnPrefs>>({});
  const userTablePrefsRef = useRef<Record<string, UserTableColumnPrefs>>({});
  const tablePrefsTimerRef = useRef<number | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = (text: string, tone: ToastItem['tone'] = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    playToastSound(tone);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  };

  /** Surfaces a queued/failed financial sync instead of failing silently. */
  const warnIfFinancialSyncQueued = (result: FinancialSyncResult) => {
    if (result.ok) return;
    pushToast(
      result.code === 'MISSING_PRODUCT_COST'
        ? 'تم الحفظ، لكن تعذّرت مزامنة تكلفة بعض الأصناف (تكلفة صنف مفقودة). ستُعاد المحاولة تلقائياً بعد إدخال التكلفة — راجع تكلفة الأصناف.'
        : 'تم الحفظ، لكن مزامنة التكلفة مع الخادم لم تكتمل بعد. ستُعاد المحاولة تلقائياً عند عودة الاتصال أو تسجيل الدخول.',
      'warning'
    );
  };

  // Replay any financial syncs queued by a previous session / offline period.
  useEffect(() => {
    if (!user) return;
    void flushFinancialSyncOutbox();
    const onOnline = () => void flushFinancialSyncOutbox();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [user]);

  useEffect(() => {
    normalizeLocalhost();
    const unsubs: Unsubscribe[] = [];
    const clearListeners = () => {
      while (unsubs.length) {
        const fn = unsubs.pop();
        fn?.();
      }
    };

    const resetWorkspace = () => {
      if (tablePrefsTimerRef.current) {
        window.clearTimeout(tablePrefsTimerRef.current);
        tablePrefsTimerRef.current = null;
      }
      workspaceOwnerIdRef.current = null;
      setWorkspaceOwnerId(null);
      setCurrentAppUser(null);
      setRawProducts([]);
      setRawSales([]);
      setRawRepairs([]);
      setProductFinancials({});
      setSaleFinancials({});
      setRepairFinancials({});
      setSalePrivateNotes({});
      setTransactionFinancials({});
      setInstallments([]);
      setCustomers([]);
      setRawTransactions([]);
      setStaff([]);
      setStocktakes([]);
      setAppUsers([]);
      setSettings({ ...DEFAULT_SETTINGS, ownerId: '', updatedAt: nowIso() });
      setOwnerSecretsPin({ pinHash: '', pinSalt: '' });
      userTablePrefsRef.current = {};
      setUserTablePrefs({});
    };

    const unsubAuth = onAuthStateChanged(auth, async (u) => {
      const runId = ++authRunRef.current;
      clearListeners();

      if (!u) {
        setUser(null);
        resetWorkspace();
        setAuthLoading(false);
        return;
      }

      setAuthLoading(true);
      let activeOwnerId: string | null = null;
      let staffProfile: AppUser | null = null;
      const isGoogle = u.providerData.some((p) => p.providerId === 'google.com');

      if (isGoogle) {
        // Google-authenticated owners always open their own workspace;
        // never let an external appUsers/{u.uid} doc hijack or lock out an owner.
        activeOwnerId = u.uid;
      } else {
        try {
          const appUserSnap = await getDoc(doc(db, 'appUsers', u.uid));
          if (runId !== authRunRef.current) return;

          if (appUserSnap.exists()) {
            const data = { id: appUserSnap.id, ...(appUserSnap.data() as Omit<AppUser, 'id'>) };
            if (!data.active) {
              setAuthNotice({
                message: 'تم إيقاف هذا الحساب من قِبل الإدارة. يرجى التواصل مع مدير المؤسسة.',
                needsExternalBrowser: false,
              });
              await logoutUser();
              return;
            }
            staffProfile = data;
            activeOwnerId = data.ownerId;
          } else {
            setAuthNotice({
              message: 'هذا الحساب غير مرتبط بصلاحية دخول نشطة في النظام. يرجى مراجعة مدير المؤسسة.',
              needsExternalBrowser: false,
            });
            await logoutUser();
            return;
          }
        } catch (err) {
          console.error('Auth profile check failed:', err);
          setAuthNotice({
            message: 'تعذّر التحقق من صلاحيات هذا الحساب. حاول مرة أخرى.',
            needsExternalBrowser: false,
          });
          await logoutUser();
          return;
        }
      }

      if (runId !== authRunRef.current || !activeOwnerId) return;

      workspaceOwnerIdRef.current = activeOwnerId;
      setWorkspaceOwnerId(activeOwnerId);
      setCurrentAppUser(staffProfile);
      setUser(u);
      setAuthLoading(false);

      const isOwnerSession = u.uid === activeOwnerId;
      const isManagerSession = isOwnerSession || staffProfile?.role === 'manager';

      // Keep staff profile synced live (revocations, role/permission updates, and Quick PIN changes take effect immediately)
      if (!isOwnerSession) {
        unsubs.push(
          onSnapshot(
            doc(db, 'appUsers', u.uid),
            (snap) => {
              if (!snap.exists()) {
                setAuthNotice({
                  message: 'تم إلغاء صلاحية دخول هذا الحساب من قِبل الإدارة.',
                  needsExternalBrowser: false,
                });
                void logoutUser();
                return;
              }
              const nextData = { id: snap.id, ...(snap.data() as Omit<AppUser, 'id'>) };
              if (!nextData.active) {
                setAuthNotice({
                  message: 'تم إيقاف هذا الحساب من قِبل الإدارة. يرجى التواصل مع مدير المؤسسة.',
                  needsExternalBrowser: false,
                });
                void logoutUser();
                return;
              }
              setCurrentAppUser(nextData);
            },
            () => {
              // ignore transient offline errors
            }
          )
        );
      }

      const memberTabs: NavSection[] = isOwnerSession
        ? ALL_NAV_TABS
        : staffProfile?.allowedTabs ?? [];
      const hasAnyTab = (tabs: NavSection[]) => isOwnerSession || tabs.some((t) => memberTabs.includes(t));

      const subscribeCol = <T extends { id: string; createdAt?: string; updatedAt?: string }>(
        colName: string,
        setter: React.Dispatch<React.SetStateAction<T[]>>
      ) => {
        const q = query(collection(db, colName), where('ownerId', '==', activeOwnerId));
        const un = onSnapshot(
          q,
          (snap) => {
            const list = snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) }) as T)
              .sort((a, b) => {
                const ta = a.createdAt || a.updatedAt || '';
                const tb = b.createdAt || b.updatedAt || '';
                return tb.localeCompare(ta);
              });
            setter(list);
          },
          (err) => {
            try {
              handleFirestoreError(err, OperationType.LIST, colName);
            } catch {
              pushToast(`تعذّر تحميل بيانات ${colName}`, 'error');
            }
          }
        );
        unsubs.push(un);
      };

      const canViewCostsSession = isManagerSession || Boolean(staffProfile?.canViewCosts);
      const subscribeMap = <T extends Record<string, unknown>>(
        colName: string,
        setter: React.Dispatch<React.SetStateAction<Record<string, T>>>
      ) => {
        const q = query(collection(db, colName), where('ownerId', '==', activeOwnerId));
        const un = onSnapshot(
          q,
          (snap) => {
            const next: Record<string, T> = {};
            snap.docs.forEach((d) => {
              next[d.id] = d.data() as T;
            });
            setter(next);
          },
          () => {
            // Permission-denied or offline fallback — never leak sensitive data
            setter({});
          }
        );
        unsubs.push(un);
      };

      if (hasAnyTab(['dashboard', 'pos', 'repairs', 'installments', 'inventory', 'storefront', 'sales', 'reports'])) {
        const q = query(collection(db, 'products'), where('ownerId', '==', activeOwnerId));
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              const list = snap.docs
                .map((d) => {
                  const raw = { id: d.id, ...(d.data() as Omit<Product, 'id'>) } as Product;
                  return canViewCostsSession ? raw : ({ ...stripProductFinancials(raw), costPrice: 0 } as Product);
                })
                .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
              setRawProducts(list);
            },
            (err) => {
              try {
                handleFirestoreError(err, OperationType.LIST, 'products');
              } catch {
                pushToast('تعذّر تحميل بيانات products', 'error');
              }
            }
          )
        );
        if (canViewCostsSession) {
          subscribeMap<ProductFinancialDoc & Record<string, unknown>>('productFinancials', setProductFinancials as never);
        } else {
          setProductFinancials({});
        }
      } else {
        setRawProducts([]);
        setProductFinancials({});
      }

      if (hasAnyTab(['dashboard', 'pos', 'sales', 'reports', 'customers'])) {
        const q = query(collection(db, 'sales'), where('ownerId', '==', activeOwnerId));
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              const list = snap.docs
                .map((d) => {
                  const raw = { id: d.id, ...(d.data() as Omit<Sale, 'id'>) } as Sale;
                  if (canViewCostsSession && isManagerSession) return raw;
                  if (canViewCostsSession) {
                    const { internalNote: _in, ...noNote } = raw;
                    return noNote as Sale;
                  }
                  return { ...stripSaleFinancials(raw), costTotal: 0, profit: 0 } as Sale;
                })
                .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
              setRawSales(list);
            },
            (err) => {
              try {
                handleFirestoreError(err, OperationType.LIST, 'sales');
              } catch {
                pushToast('تعذّر تحميل بيانات sales', 'error');
              }
            }
          )
        );
        if (canViewCostsSession) {
          subscribeMap<SaleFinancialDoc & Record<string, unknown>>('saleFinancials', setSaleFinancials as never);
        } else {
          setSaleFinancials({});
        }
        if (isManagerSession) {
          subscribeMap<SalePrivateNoteDoc & Record<string, unknown>>('salePrivateNotes', setSalePrivateNotes as never);
        } else {
          setSalePrivateNotes({});
        }
      } else {
        setRawSales([]);
        setSaleFinancials({});
        setSalePrivateNotes({});
      }

      if (hasAnyTab(['dashboard', 'repairs', 'reports', 'customers', 'staff'])) {
        const q = query(collection(db, 'repairs'), where('ownerId', '==', activeOwnerId));
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              const list = snap.docs
                .map((d) => {
                  const raw = { id: d.id, ...(d.data() as Omit<RepairTicket, 'id'>) } as RepairTicket;
                  return canViewCostsSession ? raw : ({ ...stripRepairFinancials(raw), partsCost: 0 } as RepairTicket);
                })
                .sort((a, b) => (b.createdAt || b.updatedAt || '').localeCompare(a.createdAt || a.updatedAt || ''));
              setRawRepairs(list);
            },
            (err) => {
              try {
                handleFirestoreError(err, OperationType.LIST, 'repairs');
              } catch {
                pushToast('تعذّر تحميل بيانات repairs', 'error');
              }
            }
          )
        );
        if (canViewCostsSession) {
          subscribeMap<RepairFinancialDoc & Record<string, unknown>>('repairFinancials', setRepairFinancials as never);
        } else {
          setRepairFinancials({});
        }
      } else {
        setRawRepairs([]);
        setRepairFinancials({});
      }

      if (hasAnyTab(['dashboard', 'installments', 'reports', 'customers'])) {
        subscribeCol<InstallmentContract>('installments', setInstallments);
      } else {
        setInstallments([]);
      }

      if (hasAnyTab(['dashboard', 'pos', 'sales', 'installments', 'customers', 'reports'])) {
        subscribeCol<Customer>('customers', setCustomers);
      } else {
        setCustomers([]);
      }

      if (hasAnyTab(['dashboard', 'transfers', 'sales', 'reports'])) {
        const q = query(collection(db, 'transactions'), where('ownerId', '==', activeOwnerId));
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              const list = snap.docs
                .map((d) => {
                  const raw = { id: d.id, ...(d.data() as Omit<Transaction, 'id'>) } as Transaction;
                  return canViewCostsSession ? raw : (stripTransactionFinancials(raw) as Transaction);
                })
                .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
              setRawTransactions(list);
            },
            (err) => {
              try {
                handleFirestoreError(err, OperationType.LIST, 'transactions');
              } catch {
                pushToast('تعذّر تحميل بيانات transactions', 'error');
              }
            }
          )
        );
        if (canViewCostsSession) {
          subscribeMap<TransactionFinancialDoc & Record<string, unknown>>('transactionFinancials', setTransactionFinancials as never);
        } else {
          setTransactionFinancials({});
        }
      } else {
        setRawTransactions([]);
        setTransactionFinancials({});
      }

      subscribeCol<ShiftSession>('shifts', setShifts);
      if (hasAnyTab(['dashboard', 'inventory', 'reports', 'sales'])) {
        subscribeCol<StocktakeDoc>('stocktakes', setStocktakes);
      } else {
        setStocktakes([]);
      }

      if (isManagerSession) {
        subscribeCol<StaffMember>('staff', setStaff);
        subscribeCol<StaffMovement>('staffMovements', setStaffMovements);
        subscribeCol<AuditLogEntry>('auditLogs', setAuditLogs);
      } else {
        setStaff([]);
        setStaffMovements([]);
        setAuditLogs([]);
      }

      if (isOwnerSession) {
        subscribeCol<AppUser>('appUsers', setAppUsers);
        unsubs.push(
          onSnapshot(
            doc(db, 'ownerSecrets', activeOwnerId),
            (snap) => {
              if (snap.exists()) {
                const d = snap.data() as { ownerPinHash?: string; ownerPinSalt?: string };
                setOwnerSecretsPin({
                  pinHash: String(d?.ownerPinHash || ''),
                  pinSalt: String(d?.ownerPinSalt || ''),
                });
              } else {
                setOwnerSecretsPin({ pinHash: '', pinSalt: '' });
              }
            },
            () => {
              // ignore if not yet created
            }
          )
        );
      } else {
        setAppUsers([]);
        setOwnerSecretsPin({ pinHash: '', pinSalt: '' });
      }

      const settingsRef = doc(db, 'settings', activeOwnerId);
      unsubs.push(
        onSnapshot(
          settingsRef,
          (snap) => {
            if (snap.exists()) {
              setSettings({
                ...DEFAULT_SETTINGS,
                ...(snap.data() as ShopSettings),
                ownerId: activeOwnerId!,
              });
            } else {
              setSettings({ ...DEFAULT_SETTINGS, ownerId: activeOwnerId!, updatedAt: nowIso() });
            }
          },
          (err) => {
            try {
              handleFirestoreError(err, OperationType.GET, `settings/${activeOwnerId}`);
            } catch {
              // ignore silent fallback
            }
          }
        )
      );

      const userPrefsRef = doc(db, 'userPreferences', u.uid);
      unsubs.push(
        onSnapshot(
          userPrefsRef,
          (snap) => {
            if (snap.exists()) {
              const data = snap.data() as { tablePrefs?: Record<string, UserTableColumnPrefs> };
              const next =
                data?.tablePrefs && typeof data.tablePrefs === 'object' ? data.tablePrefs : {};
              userTablePrefsRef.current = next;
              setUserTablePrefs(next);
            } else {
              userTablePrefsRef.current = {};
              setUserTablePrefs({});
            }
          },
          () => {
            // Silent fallback to per-user localStorage if offline or rules pending
          }
        )
      );
    });

    return () => {
      unsubAuth();
      clearListeners();
    };
  }, []);

  const signIn = async (): Promise<User | null> => {
    setAuthNotice(null);
    const res = await signInWithGooglePopup();
    if (res.user) {
      pushToast(`أهلاً بك يا ${res.user.displayName || 'مدير النظام'}! تم تسجيل الدخول.`, 'success');
      return res.user;
    }
    if (res.needsExternalBrowser || isEmbeddedFrame()) {
      setAuthNotice({
        message:
          res.errorMessage ||
          'افتح النظام في نافذة متصفح مستقلة لإتمام تسجيل الدخول بحساب Google.',
        needsExternalBrowser: true,
      });
    } else if (res.errorMessage) {
      setAuthNotice({ message: res.errorMessage, needsExternalBrowser: false });
    }
    return null;
  };

  const signInStaff = async (username: string, password: string): Promise<User | null> => {
    setAuthNotice(null);
    const res = await signInWithUsernamePassword(username, password);
    if (res.user) {
      // Wait for onAuthStateChanged profile validation before confirming login (avoids flashing success for disabled accounts)
      return res.user;
    }
    setAuthNotice({
      message: res.errorMessage || 'اسم المستخدم أو كلمة المرور غير صحيحة.',
      needsExternalBrowser: false,
    });
    return null;
  };

  const ensureUser = async (): Promise<{ uid: string } | null> => {
    if (auth.currentUser && workspaceOwnerIdRef.current) {
      return { uid: workspaceOwnerIdRef.current };
    }
    pushToast('يرجى تسجيل الدخول أولاً', 'warning');
    return null;
  };

  const getActorDisplayName = () => {
    if (user && workspaceOwnerIdRef.current && user.uid === workspaceOwnerIdRef.current) {
      return (user.displayName || 'المدير العام').slice(0, 120);
    }
    return (currentAppUser?.displayName || currentAppUser?.staffName || currentAppUser?.username || 'موظف').slice(0, 120);
  };

  const signOut = async () => {
    await logoutUser();
    pushToast('تم تسجيل الخروج بنجاح', 'info');
  };

  const syncSinglePublicItem = async (
    ownerId: string,
    productId: string,
    item: {
      sku: string;
      name: string;
      category: string;
      brand?: string;
      condition?: string;
      qty: number;
      retailPrice: number;
      storePrice?: number;
      showInStore: boolean;
      inactive?: boolean;
    }
  ) => {
    try {
      const ref = doc(db, 'publicStoreItems', productId);
      if (!item.inactive && item.showInStore && item.qty > 0 && Number(item.storePrice || item.retailPrice) > 0) {
        await setDoc(ref, {
          ownerId,
          productId,
          sku: String(item.sku || '').slice(0, 64),
          name: String(item.name || '').slice(0, 200),
          category: String(item.category || 'عام').slice(0, 80),
          brand: String(item.brand || '').slice(0, 60),
          condition: String(item.condition || '').slice(0, 40),
          price: Math.max(0, Number(item.storePrice || item.retailPrice) || 0),
          inStock: true,
          updatedAt: nowIso(),
        });
      } else {
        await deleteDoc(ref).catch(() => {});
      }
    } catch {
      // non-fatal storefront sync warning
    }
  };

  const syncPublicStoreInfoDoc = async (ownerId: string, s: ShopSettings) => {
    try {
      await setDoc(doc(db, 'publicStoreInfo', ownerId), {
        ownerId,
        shopName: String(s.shopName || DEFAULT_SETTINGS.shopName).slice(0, 160),
        shopNameEn: String(s.shopNameEn || '').slice(0, 160),
        tagline: String(s.tagline || '').slice(0, 200),
        orderPhone: String(s.orderPhone || '').slice(0, 40),
        address: String(s.address || '').slice(0, 240),
        storeOpen: s.storeOpen !== false,
        hideStorePrices: Boolean(s.hideStorePrices),
        facebookUrl: String(s.facebookUrl || '').slice(0, 300),
        instagramUrl: String(s.instagramUrl || '').slice(0, 300),
        currencySymbol: String(s.currencySymbol || 'ج.م').slice(0, 16),
        updatedAt: nowIso(),
      });
    } catch {
      // non-fatal
    }
  };

  const syncPublicStore = async (): Promise<number> => {
    const u = await ensureUser();
    if (!u) return 0;
    const ts = nowIso();
    try {
      if (isOwner || currentAppUser?.role === 'manager' || currentAppUser?.canManageProgram) {
        await syncPublicStoreInfoDoc(u.uid, settings);
      }
      const existingSnap = await getDocs(
        query(collection(db, 'publicStoreItems'), where('ownerId', '==', u.uid))
      );
      const visibleProducts = products.filter(
        (p) => !p.inactive && p.showInStore && p.qty > 0 && Number(p.storePrice || p.retailPrice) > 0
      );
      const visibleIds = new Set(visibleProducts.map((p) => p.id));

      let batch = writeBatch(db);
      let count = 0;

      const flush = async () => {
        if (count > 0) {
          await batch.commit();
          batch = writeBatch(db);
          count = 0;
        }
      };

      for (const d of existingSnap.docs) {
        if (!visibleIds.has(d.id)) {
          batch.delete(d.ref);
          count++;
          if (count >= 350) await flush();
        }
      }
      await flush();

      // Keep each publicStoreItems batch <= 8 items so existsAfter/getAfter rule lookups stay strictly under Firestore's 20-call batch cap.
      for (const p of visibleProducts) {
        batch.set(doc(db, 'publicStoreItems', p.id), {
          ownerId: u.uid,
          productId: p.id,
          sku: String(p.sku || '').slice(0, 64),
          name: String(p.name || '').slice(0, 200),
          category: String(p.category || 'عام').slice(0, 80),
          brand: String(p.brand || '').slice(0, 60),
          condition: String(p.condition || '').slice(0, 40),
          price: Math.max(0, Number(p.storePrice || p.retailPrice) || 0),
          inStock: true,
          updatedAt: ts,
        });
        count++;
        if (count >= 8) await flush();
      }
      await flush();
      pushToast(`تم نشر وتحديث المتجر العام بنجاح (${visibleProducts.length} منتج متاح أونلاين)`, 'success');
      return visibleProducts.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'publicStoreItems');
      return 0;
    }
  };

  const sanitizeProductPayload = (item: Partial<Product>) => {
    const num = (v: unknown, fallback = 0) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    const nextSeqSku = () => {
      let maxNum = 0;
      for (const p of products) {
        const n = Number(String(p.sku || '').trim());
        if (Number.isInteger(n) && n > maxNum && n < 100000000) maxNum = n;
      }
      return String(maxNum + 1);
    };
    const cleanCustomFields =
      item.customFields && typeof item.customFields === 'object'
        ? Object.fromEntries(
            Object.entries(item.customFields)
              .filter(([k, v]) => k.trim() && String(v ?? '').trim())
              .slice(0, 15)
              .map(([k, v]) => [k.trim(), String(v).trim().slice(0, 160)])
          )
        : undefined;
    const raw: Record<string, unknown> = {
      sku: String(item.sku || '').trim().slice(0, 64) || nextSeqSku(),
      barcode2: String(item.barcode2 || '').trim().slice(0, 64),
      name: String(item.name || '').trim().slice(0, 200),
      warehouse: ['devices', 'accessories', 'parts', 'assets'].includes(String(item.warehouse))
        ? item.warehouse
        : 'parts',
      ...(item.branch ? { branch: String(item.branch).trim().slice(0, 80) } : {}),
      category: String(item.category || '').trim().slice(0, 80) || 'عام',
      brand: String(item.brand || '').trim().slice(0, 60),
      imei: String(item.imei || '').trim().slice(0, 64),
      condition: String(item.condition || '').trim().slice(0, 40),
      unit: String(item.unit || 'قطعة').trim().slice(0, 32),
      alternatives: String(item.alternatives || '').trim().slice(0, 200),
      monthlyTarget: num(item.monthlyTarget, 0),
      qty: num(item.qty, 0),
      minQty: num(item.minQty, 0),
      costPrice: num(item.costPrice, 0),
      minPrice: num(item.minPrice, 0),
      retailPrice: num(item.retailPrice, 0),
      wholesalePrice: num(item.wholesalePrice, 0),
      superWholesalePrice: num(item.superWholesalePrice, 0),
      defaultDiscountPercent: Math.min(100, num(item.defaultDiscountPercent, 0)),
      isService: Boolean(item.isService),
      isQuickItem: Boolean(item.isQuickItem),
      inactive: Boolean(item.inactive),
      showInStore: Boolean(item.showInStore),
      storePrice: num(item.storePrice, 0),
      notes: String(item.notes || '').trim().slice(0, 500),
      ...(cleanCustomFields && Object.keys(cleanCustomFields).length > 0 ? { customFields: cleanCustomFields } : {}),
    };
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined));
  };

  const addProduct = async (item: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>): Promise<boolean> => {
    const u = await ensureUser();
    if (!u) return false;
    try {
      const clean = sanitizeProductPayload(item);
      if (!clean.name) {
        pushToast('يرجى إدخال اسم الصنف أولاً', 'error');
        return false;
      }
      const tsProd = nowIso();
      const { costPrice: isolatedCost, ...publicProduct } = clean as Record<string, unknown>;
      const batch = writeBatch(db);
      const ref = doc(collection(db, 'products'));
      batch.set(ref, { ...publicProduct, ownerId: u.uid, updatedAt: tsProd });
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'productFinancials', ref.id), {
          ownerId: u.uid,
          costPrice: Math.max(0, Number(isolatedCost) || 0),
          updatedAt: tsProd,
        });
      }
      await batch.commit();
      await syncSinglePublicItem(u.uid, ref.id, { ...item, ...(clean as Partial<Product>) });
      pushToast(`تمت إضافة الصنف "${clean.name}" للمخزن`, 'success');
      return true;
    } catch (err) {
      pushToast('تعذّر حفظ الصنف الجديد — راجع البيانات أو الصلاحيات وأعد المحاولة', 'error');
      handleFirestoreError(err, OperationType.CREATE, 'products');
      return false;
    }
  };

  const updateProduct = async (id: string, patch: Partial<Product>): Promise<boolean> => {
    const u = await ensureUser();
    if (!u) return false;
    try {
      const { id: _id, ownerId: _o, updatedAt: _u, ...rest } = patch;
      const existing = products.find((p) => p.id === id);
      const { id: _eid, ownerId: _eo, updatedAt: _eu, ...existingRest } = existing || ({} as Partial<Product>);
      const clean = sanitizeProductPayload({ ...existingRest, ...rest });
      if (!clean.name) {
        pushToast('يرجى إدخال اسم الصنف أولاً', 'error');
        return false;
      }
      const tsUpd = nowIso();
      const { costPrice: isolatedUpdCost, ...publicUpd } = clean as Record<string, unknown>;
      const batch = writeBatch(db);
      batch.update(doc(db, 'products', id), { ...publicUpd, ...legacySensitiveDeletePatch('products'), updatedAt: tsUpd });
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'productFinancials', id), {
          ownerId: u.uid,
          costPrice: Math.max(0, Number(isolatedUpdCost) || 0),
          updatedAt: tsUpd,
        }, { merge: true });
      }
      await batch.commit();
      if (existing) {
        await syncSinglePublicItem(u.uid, id, { ...existing, ...(clean as Partial<Product>) });
      }
      pushToast('تم تحديث بيانات الصنف', 'success');
      return true;
    } catch (err) {
      pushToast('تعذّر حفظ تعديل الصنف — راجع البيانات أو الصلاحيات وأعد المحاولة', 'error');
      handleFirestoreError(err, OperationType.UPDATE, `products/${id}`);
      return false;
    }
  };

  const deleteProduct = async (id: string): Promise<boolean> => {
    const u = await ensureUser();
    if (!u) return false;
    if (!isOwnerSessionFlag) {
      pushToast('حذف الصنف للمالك فقط؛ يمكنك تعطيله (غير نشط) بدلاً من حذفه.', 'error');
      return false;
    }
    const prod = products.find((p) => p.id === id);
    if (prod && prod.qty > 0) {
      pushToast(
        `لا يمكن حذف "${prod.name}" لأن رصيده في المخزن (${prod.qty}) أكبر من صفر. صفّر الكمية أولاً أو عطّله (غير نشط).`,
        'error'
      );
      return false;
    }
    const hasSaleMovement = sales.some((s) =>
      Array.isArray(s.items) && s.items.some((it) => it.productId === id)
    );
    const hasTxMovement = transactions.some((t) =>
      Array.isArray(t.items) && t.items.some((it) => it.productId === id)
    );
    const hasRepairMovement = repairs.some((r) =>
      Array.isArray(r.partsLog) && r.partsLog.some((pl) => pl.productId === id)
    );
    if (hasSaleMovement || hasTxMovement || hasRepairMovement) {
      pushToast(
        `لا يمكن حذف "${prod?.name || 'هذا الصنف'}" لأنه مرتبط بحركات بيع أو شراء أو صيانة. يمكنك تعطيله (غير نشط) بدلاً من حذفه.`,
        'error'
      );
      return false;
    }
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'products', id));
      batch.delete(doc(db, 'productFinancials', id));
      batch.delete(doc(db, 'publicStoreItems', id));
      await batch.commit();
      void logAudit('حذف صنف', 'product', prod?.sku || id, prod?.name || id, 'تم الحذف');
      pushToast('تم حذف الصنف من المخزن', 'info');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${id}`);
      return false;
    }
  };

  const bulkImportProducts = async (
    items: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>[]
  ): Promise<number> => {
    const u = await ensureUser();
    if (!u) return 0;
    const ts = nowIso();
    let imported = 0;
    const chunkSize = 175;
    try {
      for (let i = 0; i < items.length; i += chunkSize) {
        const chunk = items.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach((it) => {
          const ref = doc(collection(db, 'products'));
          const { costPrice: impCost } = it as Record<string, unknown>;
          batch.set(ref, {
            ...stripSensitivePublicFields(it as unknown as Record<string, unknown>),
            ownerId: u.uid,
            updatedAt: ts,
          });
          if (canWriteCostsSessionFlag) {
            batch.set(doc(db, 'productFinancials', ref.id), {
              ownerId: u.uid,
              costPrice: Math.max(0, Number(impCost) || 0),
              updatedAt: ts,
            });
          }
        });
        await batch.commit();
        imported += chunk.length;
      }
      pushToast(`تم استيراد ${imported.toLocaleString('en-US')} صنف بنجاح!`, 'success');
      return imported;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
    }
  };

  const applyStocktakeAdjustments: StoreContextValue['applyStocktakeAdjustments'] = async (
    adjustments,
    options = {}
  ) => {
    const u = await ensureUser();
    if (!u || adjustments.length === 0) return null;
    const ownerSession = Boolean(user && user.uid === u.uid);
    if (!canApproveStocktake({ isOwner: ownerSession, role: currentAppUser?.role, perms: currentAppUser?.perms })) {
      pushToast('اعتماد الجرد مقتصر على المالك أو المدير أو من له صلاحية الجرد.', 'error');
      return null;
    }
    const reason = String(options.reason || '').trim().slice(0, 300);
    if (reason.length < 3) {
      pushToast('اكتب سبب الجرد قبل الاعتماد حتى يبقى المستند قابلاً للمراجعة.', 'error');
      return null;
    }
    if (adjustments.length > 1000) {
      pushToast('مستند الجرد الواحد بحد أقصى 1000 صنف — قسّم الجرد حسب المخزن أو التصنيف.', 'error');
      return null;
    }
    const ts = nowIso();
    const stocktakeRef = doc(collection(db, 'stocktakes'));
    const stocktakeNo = generateCode('STK-');
    let applied = 0;
    try {
      // Fresh reads at approval time: a sale/purchase during counting must
      // stop approval instead of being overwritten by a stale absolute qty.
      const fresh = await Promise.all(
        adjustments.map(async (adj) => {
          const snap = await getDoc(doc(db, 'products', adj.productId));
          return { adj, snap };
        })
      );
      const lines = [];
      for (const { adj, snap } of fresh) {
        if (!snap.exists()) throw new Error('أحد أصناف الجرد لم يعد موجوداً — أعد تحميل المخزون وراجع الجرد.');
        const data = snap.data() as Product;
        if (data.ownerId !== u.uid) throw new Error('أحد أصناف الجرد لا يخص مساحة العمل الحالية.');
        if (data.isService) continue;
        const systemQty = Math.max(0, Math.round(Number(data.qty) || 0));
        if (adj.expectedQty !== undefined && Math.round(adj.expectedQty) !== systemQty) {
          throw new Error(`تغيّرت كمية "${data.name}" أثناء الجرد من ${Math.round(adj.expectedQty)} إلى ${systemQty} — أعد عدّ الصنف قبل الاعتماد.`);
        }
        const countedQty = Math.max(0, Math.round(Number(adj.actualQty) || 0));
        if (countedQty === systemQty) continue;
        lines.push({
          productId: snap.id,
          sku: String(data.sku || '').slice(0, 64),
          name: String(data.name || '').slice(0, 200),
          warehouse: data.warehouse,
          category: String(data.category || '').slice(0, 80),
          systemQty,
          countedQty,
          diffQty: countedQty - systemQty,
          showInStore: Boolean(data.showInStore),
        });
      }
      if (lines.length === 0) {
        pushToast('لا توجد فروقات جرد لتسويتها', 'info');
        return null;
      }
      const summary = summarizeStocktakeLines(lines);
      const publicLines = summary.lines.map(({ showInStore: _show, ...line }) => line);
      await setDoc(stocktakeRef, {
        ownerId: u.uid,
        stocktakeNo,
        status: 'draft',
        warehouse: options.warehouse || 'all',
        category: String(options.category || 'الكل').slice(0, 80),
        reason,
        blindCount: Boolean(options.blindCount),
        lines: publicLines,
        lineCount: summary.lineCount,
        varianceLineCount: summary.varianceLineCount,
        shortageQty: summary.shortageQty,
        surplusQty: summary.surplusQty,
        netDiffQty: summary.netDiffQty,
        createdByName: getActorDisplayName(),
        createdByUid: user?.uid || u.uid,
        createdAt: ts,
        updatedAt: ts,
      });
      for (let i = 0; i < lines.length; i += 350) {
        const chunk = lines.slice(i, i + 350);
        const batch = writeBatch(db);
        chunk.forEach((line) => {
          batch.update(doc(db, 'products', line.productId), {
            qty: line.countedQty,
            showInStore: line.countedQty > 0 ? line.showInStore : false,
            ...(canDeleteLegacyProductCostFlag ? legacySensitiveDeletePatch('products') : {}),
            updatedAt: ts,
          });
        });
        await batch.commit();
        applied += chunk.length;
      }
      await updateDoc(stocktakeRef, { status: 'approved', approvedAt: nowIso(), updatedAt: nowIso() });
      await addDoc(collection(db, 'auditLogs'), {
        ownerId: u.uid,
        actorName: getActorDisplayName(),
        action: `اعتماد جرد ${stocktakeNo}`,
        entityType: 'stocktake',
        entityRef: stocktakeNo,
        beforeSummary: `${summary.lineCount} صنف بفروقات`,
        afterSummary: `عجز ${summary.shortageQty} / زيادة ${summary.surplusQty} — ${reason}`.slice(0, 300),
        createdAt: nowIso(),
      }).catch(() => undefined);
      for (const line of lines) {
        const prod = products.find((p) => p.id === line.productId);
        if (prod && prod.showInStore) {
          void syncSinglePublicItem(u.uid, line.productId, {
            ...prod,
            qty: line.countedQty,
            showInStore: line.countedQty > 0 ? prod.showInStore : false,
          });
        }
      }
      pushToast(`تم اعتماد مستند الجرد ${stocktakeNo} لـ ${lines.length} صنف بنجاح!`, 'success');
      return stocktakeRef.id;
    } catch (err) {
      if (applied > 0) {
        await updateDoc(stocktakeRef, { status: 'failed', updatedAt: nowIso() }).catch(() => undefined);
        pushToast(`فشل اعتماد الجرد جزئياً بعد تسوية ${applied} صنف — راجع مستند ${stocktakeNo} قبل أي إعادة.`, 'error');
      } else {
        const msg = err instanceof Error ? err.message : '';
        if (msg) pushToast(msg, 'error');
      }
      handleFirestoreError(err, OperationType.WRITE, 'stocktakes');
      return null;
    }
  };

  const bulkUpdateCategoryPrices = async (
    category: string,
    target: 'retail' | 'wholesale' | 'both',
    amountOrPercent: number,
    mode: 'percent' | 'fixed' = 'percent',
    base: 'current' | 'cost' = 'current'
  ): Promise<number> => {
    const u = await ensureUser();
    if (!u) return 0;
    const matched = products.filter((p) => category === 'all' || p.category === category);
    if (matched.length === 0) return 0;
    const ts = nowIso();
    const calcNext = (baseVal: number) => {
      const raw =
        mode === 'fixed' ? baseVal + amountOrPercent : baseVal * (1 + amountOrPercent / 100);
      return Math.max(0, Math.ceil(raw / 5) * 5);
    };
    try {
      const chunkSize = 350;
      const updatedStoreProducts: { id: string; nextRetail: number; prod: Product }[] = [];
      for (let i = 0; i < matched.length; i += chunkSize) {
        const batch = writeBatch(db);
        matched.slice(i, i + chunkSize).forEach((p) => {
          const patch: Record<string, unknown> = {
            ...legacySensitiveDeletePatch('products'),
            updatedAt: ts,
          };
          if (target === 'retail' || target === 'both') {
            const nextRetail = calcNext(base === 'cost' ? p.costPrice : p.retailPrice);
            patch.retailPrice = nextRetail;
            patch.storePrice = nextRetail;
            if (p.showInStore && !p.inactive && p.qty > 0) {
              updatedStoreProducts.push({ id: p.id, nextRetail, prod: p });
            }
          }
          if (target === 'wholesale' || target === 'both') {
            patch.wholesalePrice = calcNext(base === 'cost' ? p.costPrice : p.wholesalePrice);
          }
          batch.update(doc(db, 'products', p.id), patch);
        });
        await batch.commit();
      }
      for (const item of updatedStoreProducts) {
        void syncSinglePublicItem(u.uid, item.id, {
          ...item.prod,
          retailPrice: item.nextRetail,
          storePrice: item.nextRetail,
        });
      }
      pushToast(
        `تم تعديل أسعار ${matched.length} صنف (${amountOrPercent > 0 ? '+' : ''}${amountOrPercent}${mode === 'fixed' ? ` ${getActiveCurrencySymbol()}` : '%'})`,
        'success'
      );
      return matched.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
    }
  };

  const resolveInvoiceTimestamp = (customCreatedAt?: string): string => {
    const canBackdate =
      isOwner ||
      currentAppUser?.role === 'manager' ||
      Boolean(currentAppUser?.canEditDateTime);
    if (canBackdate && customCreatedAt) {
      const parsed = new Date(customCreatedAt);
      if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
    }
    return nowIso();
  };

  const completeSale: StoreContextValue['completeSale'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return null;
    if (!Array.isArray(payload.cart) || payload.cart.length === 0) {
      pushToast('السلة فارغة — أضف صنفاً واحداً على الأقل قبل الحفظ!', 'error');
      return null;
    }
    for (const item of payload.cart) {
      const price = Number(item.unitPrice);
      const qty = Number(item.qty);
      if (!Number.isFinite(price) || price <= 0) {
        pushToast(`سعر الصنف "${item.name || 'غير معروف'}" غير صالح (لا يقبل صفر أو قيمة سالبة)!`, 'error');
        return null;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        pushToast(`كمية الصنف "${item.name || 'غير معروف'}" غير صالحة (لا تقبل صفر أو قيمة سالبة)!`, 'error');
        return null;
      }
      if (!item.isService && !Number.isInteger(qty)) {
        pushToast(`كمية الصنف "${item.name || 'غير معروف'}" يجب أن تكون عدداً صحيحاً (بدون كسور)!`, 'error');
        return null;
      }
    }
    const subtotal = payload.cart.reduce((s, i) => s + Math.max(0, Number(i.unitPrice) || 0) * Math.max(0, Number(i.qty) || 0), 0);
    const costTotal = payload.cart.reduce((s, i) => s + Math.max(0, Number(i.costPrice) || 0) * Math.max(0, Number(i.qty) || 0), 0);
    const rawDiscount = Number(payload.discount) || 0;
    if (rawDiscount < 0 || rawDiscount > subtotal) {
      pushToast('قيمة الخصم لا يمكن أن تكون سالبة أو أكبر من إجمالي الفاتورة!', 'error');
      return null;
    }
    const cleanDiscount = Math.min(subtotal, Math.max(0, rawDiscount));
    const taxAmount = Math.max(0, Number(payload.taxAmount) || 0);
    const deliveryFee = Math.max(0, Number(payload.deliveryFee) || 0);
    const cleanExtraCharges = Array.isArray(payload.extraCharges)
      ? payload.extraCharges.filter((c) => c && c.label.trim() && (c.amount > 0 || c.percent > 0)).slice(0, 10)
      : [];
    const extraChargesTotal =
      cleanExtraCharges.length > 0
        ? Math.max(0, Number(payload.extraChargesTotal) || cleanExtraCharges.reduce((s, c) => s + Math.max(0, Number(c.amount) || 0), 0))
        : 0;
    const tradeInDevice = String(payload.tradeInDevice || '').trim().slice(0, 195);
    const tradeInCredit = tradeInDevice ? Math.max(0, Number(payload.tradeInCredit) || 0) : 0;
    const total = Math.max(
      0,
      subtotal - cleanDiscount + taxAmount + deliveryFee + extraChargesTotal - tradeInCredit
    );
    // Trade-in is a tender/asset acquired at costPrice = tradeInCredit, NOT a price discount — compute profit before trade-in!
    const profit = subtotal - cleanDiscount + deliveryFee + extraChargesTotal - costTotal;
    const status = payload.status || 'completed';
    if (status === 'completed' && !isOwner && currentAppUser?.role !== 'manager') {
      const shopCap = settings.maxCashierDiscountPercent ?? 15;
      const userCap = currentAppUser?.maxDiscountPercent ?? 0;
      const effectiveCap = userCap > 0 ? Math.min(userCap, shopCap) : shopCap;
      const totalReduction = cleanDiscount + tradeInCredit;
      if (subtotal > 0 && totalReduction >= subtotal) {
        pushToast('لا يمكن تصفير الفاتورة بالخصم أو الاستبدال دون موافقة مدير أو مالك!', 'error');
        return null;
      }
      if (subtotal > 0 && totalReduction * 100 > subtotal * (effectiveCap + 0.01)) {
        pushToast(`إجمالي الخصم والاستبدال يتجاوز الحد المسموح لحسابك (${effectiveCap}%)!`, 'error');
        return null;
      }
    }
    const cleanPaid = status === 'completed' ? capPaidToTotal(Number(payload.paidAmount) || 0, total) : 0;
    if (status === 'completed' && cleanPaid < total && payload.customerId) {
      const creditCustomer = customers.find((c) => c.id === payload.customerId);
      if (
        creditCustomer &&
        creditLimitExceeded({
          enforceCreditLimit: settings.enforceCreditLimit === true,
          creditLimit: creditCustomer.creditLimit,
          balance: creditCustomer.balance,
          newUnpaid: total - cleanPaid,
        })
      ) {
        pushToast(
          `تنبيه: هذا البيع الآجل يتجاوز الحد الائتماني للعميل (${creditCustomer.creditLimit})!`,
          'error'
        );
        return null;
      }
    }
    const prefix =
      status === 'held'
        ? 'H-'
        : status === 'quote'
        ? settings.quotePrefix || 'QT-'
        : settings.invoicePrefix || 'INV-';
    const invoiceNo = operationCode(prefix, payload.operationId);
    const ts = resolveInvoiceTimestamp(payload.createdAt);
    const actorName = getActorDisplayName();
    const structuredItems: SaleLineItem[] = payload.cart.slice(0, 100).map((i) => {
      const matchedProd = products.find((p) => p.id === i.productId);
      const imeiVal = String((i as CartItem & { imei?: string }).imei || matchedProd?.imei || '').trim().slice(0, 64);
      return {
        productId: String(i.productId || '').slice(0, 128),
        sku: String(i.sku || '').slice(0, 64),
        name: String(i.name || '').slice(0, 200),
        qty: Math.max(0, Number(i.qty) || 0),
        unitPrice: Math.max(0, Number(i.unitPrice) || 0),
        costPrice: Math.max(0, Number(i.costPrice) || 0),
        isService: Boolean(i.isService),
        ...(imeiVal ? { imei: imeiVal } : {}),
        ...(i.customFields && Object.keys(i.customFields).length > 0 ? { customFields: i.customFields } : {}),
      };
    });
    const cleanCustomFields =
      payload.customFields && Object.keys(payload.customFields).length > 0
        ? Object.fromEntries(
            Object.entries(payload.customFields)
              .filter(([k, v]) => k.trim() && String(v || '').trim())
              .slice(0, 15)
              .map(([k, v]) => [k.trim(), String(v).trim().slice(0, 160)])
          )
        : undefined;
    const cleanInternalNote = String(payload.internalNote || '').trim().slice(0, 490);
    const saleLineCosts = structuredItems.map((li) => Math.max(0, Number(li.costPrice) || 0));
    const publicSaleItems = structuredItems.map(({ costPrice: _lc, ...rest }) => rest as SaleLineItem);
    const publicSaleData: Omit<Sale, 'id' | 'costTotal' | 'profit' | 'internalNote'> = {
      ownerId: u.uid,
      invoiceNo,
      customerId: String(payload.customerId || '').slice(0, 128),
      customerName: (payload.customerName || 'عميل نقدي').slice(0, 155),
      pricingTier: payload.pricingTier,
      itemsCount: payload.cart.reduce((s, i) => s + Math.max(0, Number(i.qty) || 0), 0),
      itemsSummary: payload.cart.map((i) => `${i.name} (×${i.qty})`).join('، ').slice(0, 950),
      items: publicSaleItems,
      subtotal,
      discount: cleanDiscount,
      taxAmount,
      deliveryFee,
      ...(deliveryFee > 0 && payload.deliveryFeeType?.trim()
        ? { deliveryFeeType: payload.deliveryFeeType.trim().slice(0, 78) }
        : {}),
      ...(cleanExtraCharges.length > 0 ? { extraCharges: cleanExtraCharges, extraChargesTotal } : {}),
      tradeInCredit,
      tradeInDevice,
      total,
      paidAmount: cleanPaid,
      paymentMethod: String(payload.paymentMethod || 'كاش').slice(0, 38),
      walletName: String(payload.walletName || activeWallets[0] || 'خزينة المحل').slice(0, 78),
      status,
      note: String(payload.note || '').trim().slice(0, 490),
      ...(cleanCustomFields && Object.keys(cleanCustomFields).length > 0 ? { customFields: cleanCustomFields } : {}),
      ...(payload.salespersonId ? { salespersonId: String(payload.salespersonId).slice(0, 128) } : {}),
      ...(payload.salespersonName ? { salespersonName: String(payload.salespersonName).trim().slice(0, 160) } : {}),
      createdByName: actorName,
      createdByUid: u.uid,
      returnedValueTotal: 0,
      ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
      createdAt: ts,
    };
    const saleData: Omit<Sale, 'id'> = {
      ...publicSaleData,
      items: structuredItems,
      costTotal: canViewCostsSessionFlag ? costTotal : 0,
      profit: canViewCostsSessionFlag ? profit : 0,
      ...(isManagerSessionFlag && cleanInternalNote ? { internalNote: cleanInternalNote } : {}),
    };

    try {
      const saleRef = operationDocRef('sales', 'sale', payload.operationId);
      const saleResult = await runTransaction(db, async (transaction) => {
      if (isValidOperationId(payload.operationId)) {
        const existingSale = await transaction.get(saleRef);
        if (existingSale.exists()) {
          const existingData = existingSale.data() as Omit<Sale, 'id'>;
          if (existingData.ownerId === u.uid && existingData.operationId === payload.operationId) {
            return { sale: { id: saleRef.id, ...existingData, items: structuredItems, costTotal: canViewCostsSessionFlag ? costTotal : 0, profit: canViewCostsSessionFlag ? profit : 0 } as Sale, createdTradeInId: '', depletedStoreIds: [] as string[], alreadyExisted: true };
          }
          throw new Error('مفتاح العملية مستخدم لفاتورة أخرى — أعد فتح المسودة وحاول من جديد.');
        }
      }
      const batch = transaction as unknown as ReturnType<typeof writeBatch>;
      batch.set(saleRef, publicSaleData);
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'saleFinancials', saleRef.id), {
          ownerId: u.uid,
          costTotal,
          profit,
          lineCosts: saleLineCosts,
          lineProductIds: structuredItems.map((li) => li.productId),
          updatedAt: ts,
        });
      }
      if (isManagerSessionFlag && cleanInternalNote) {
        batch.set(doc(db, 'salePrivateNotes', saleRef.id), {
          ownerId: u.uid,
          internalNote: cleanInternalNote,
          updatedAt: ts,
        });
      }
      const depletedStoreIds: string[] = [];
      let createdTradeInId = '';

      if (status === 'completed') {
        const qtyByProduct = new Map<string, number>();
        payload.cart.forEach((ci) => {
          const existing = products.find((p) => p.id === ci.productId);
          if (existing && !existing.isService && !ci.isService) {
            qtyByProduct.set(existing.id, (qtyByProduct.get(existing.id) || 0) + ci.qty);
          }
        });
        const allowUnavailable = canSellUnavailableSession();
        if (!allowUnavailable) {
          for (const [pid, deductQty] of qtyByProduct.entries()) {
            const existing = products.find((p) => p.id === pid);
            if (existing && deductQty > existing.qty) {
              throw new Error(`الكمية المطلوبة من "${existing.name}" (${deductQty}) أكبر من المتاح بالمخزن (${existing.qty})!`);
            }
          }
        }
        qtyByProduct.forEach((deductQty, pid) => {
          const existing = products.find((p) => p.id === pid);
          if (existing) {
            const nextQty = Math.max(0, existing.qty - deductQty);
            // Atomic decrement: concurrent cashiers cannot overwrite each
            // other's stock deduction with a stale absolute quantity.
            batch.update(doc(db, 'products', existing.id), {
              qty: increment(-deductQty),
              showInStore: nextQty > 0 ? existing.showInStore : false,
              updatedAt: ts,
            });
            if (existing.showInStore && nextQty === 0) {
              depletedStoreIds.push(existing.id);
            }
          }
        });

        if (tradeInCredit > 0 && tradeInDevice) {
          const tradeRef = operationDocRef('products', 'tradein', payload.operationId);
          createdTradeInId = tradeRef.id;
          batch.set(tradeRef, {
            ownerId: u.uid,
            sku: generateCode('TRD-'),
            name: tradeInDevice,
            warehouse: 'devices',
            branch: activeBranches[0] || 'المخزن الرئيسي',
            category: 'الأجهزة',
            brand: 'مستبدل',
            imei: '',
            condition: 'مستعمل (استبدال)',
            alternatives: '',
            monthlyTarget: 1,
            qty: 1,
            minQty: 1,
            retailPrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
            wholesalePrice: Math.ceil((tradeInCredit * 1.08) / 5) * 5,
            showInStore: false,
            storePrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
            notes: `جهاز مستبدل ضمن فاتورة ${invoiceNo}`,
            sourceSaleId: saleRef.id,
            updatedAt: ts,
          });
          if (canWriteCostsSessionFlag) {
            batch.set(doc(db, 'productFinancials', tradeRef.id), {
              ownerId: u.uid,
              costPrice: tradeInCredit,
              updatedAt: ts,
            });
          }
        }

        if (cleanPaid > 0) {
          const txRef = operationDocRef('transactions', 'salepay', payload.operationId);
          batch.set(txRef, {
            ownerId: u.uid,
            refNo: operationCode('TRX-', payload.operationId),
            type: 'sale',
            direction: 'in',
            walletName: saleData.walletName,
            amount: cleanPaid,
            fee: 0,
            partyName: saleData.customerName,
            category: 'مبيعات نقطة البيع',
            note: `تحصيل فاتورة ${invoiceNo}`,
            originalRefNo: invoiceNo,
            originalSaleId: saleRef.id,
            ...(payload.customerId ? { customerId: payload.customerId } : {}),
            ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
            createdByName: actorName,
            createdByUid: u.uid,
            createdAt: ts,
          });
        }

        if (payload.customerId) {
          const cust = customers.find((c) => c.id === payload.customerId);
          if (cust) {
            const remaining = Math.max(0, total - cleanPaid);
            const earnedPoints = Math.floor(cleanPaid / 100);
            if (remaining > 0 || earnedPoints > 0) {
              batch.update(doc(db, 'customers', cust.id), {
                balance: increment(remaining),
                loyaltyPoints: increment(earnedPoints),
              });
            }
          }
        }
      }

        return { sale: { id: saleRef.id, ...saleData } as Sale, createdTradeInId, depletedStoreIds, alreadyExisted: false };
      });
      if (saleResult.alreadyExisted) return saleResult.sale;
      if (!canWriteCostsSessionFlag) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('sale', saleRef.id));
        if (saleResult.createdTradeInId) {
          warnIfFinancialSyncQueued(await notifyServerFinancialSync('trade_in_product', saleResult.createdTradeInId));
        }
      }
      for (const pid of saleResult.depletedStoreIds) {
        void deleteDoc(doc(db, 'publicStoreItems', pid)).catch(() => {});
      }
      if (status === 'completed' && payload.customerId && settings.rememberCustomerPrice !== false) {
        try {
          const key = `osama_cust_prices_${u.uid}`;
          const prev = JSON.parse(localStorage.getItem(key) || '{}') as Record<
            string,
            Record<string, number | { price: number; at: number }>
          >;
          const custMap = prev[payload.customerId] || {};
          const nowTs = Date.now();
          payload.cart.forEach((ci) => {
            if (ci.productId && Number.isFinite(ci.unitPrice) && ci.unitPrice > 0) {
              custMap[ci.productId] = { price: ci.unitPrice, at: nowTs };
            }
          });
          prev[payload.customerId] = custMap;
          localStorage.setItem(key, JSON.stringify(prev));
        } catch {
          // non-fatal
        }
      }
      pushToast(
        status === 'held'
          ? `تم تعليق الفاتورة ${invoiceNo}`
          : status === 'quote'
          ? `تم حفظ عرض الأسعار ${invoiceNo}`
          : `تم تسجيل الفاتورة ${invoiceNo} بنجاح!`,
        'success'
      );
      return saleResult.sale;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
      let userMsg = msg.startsWith('الكمية المطلوبة') || msg.startsWith('مفتاح العملية')
        ? msg
        : 'تعذّر حفظ الفاتورة — راجع البيانات أو الصلاحيات أو الاتصال وأعد المحاولة';
      if (!msg.startsWith('الكمية المطلوبة') && !msg.startsWith('مفتاح العملية')) {
        if (code.includes('permission-denied')) {
          userMsg = `تعذّر حفظ الفاتورة بسبب الصلاحيات أو عدم توافق قواعد Firestore (${code}). لم تُمسح السلة.`;
        } else if (code.includes('unavailable') || code.includes('network-request-failed')) {
          userMsg = `تعذّر حفظ الفاتورة بسبب مشكلة في الاتصال بالإنترنت (${code}). السلة محفوظة ويمكن إعادة المحاولة.`;
        } else if (code.includes('invalid-argument') || code.includes('failed-precondition')) {
          userMsg = `تعذّر حفظ الفاتورة بسبب بيانات غير مقبولة (${code}). السلة محفوظة.`;
        } else if (code) {
          userMsg = `تعذّر حفظ الفاتورة (${code}). السلة محفوظة.`;
        }
      }
      pushToast(userMsg, 'error');
      handleFirestoreError(err, OperationType.WRITE, 'sales');
    }
  };

  const updateSaleInvoice: StoreContextValue['updateSaleInvoice'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return null;
    const originalSaleSnap = await getDoc(doc(db, 'sales', payload.originalSale.id));
    if (!originalSaleSnap.exists()) {
      pushToast('الفاتورة غير موجودة — حدّث الصفحة وحاول من جديد.', 'error');
      return null;
    }
    const originalSale = { id: originalSaleSnap.id, ...(originalSaleSnap.data() as Omit<Sale, 'id'>) } as Sale;
    if (
      originalSale.status !== payload.originalSale.status ||
      Math.abs((originalSale.total || 0) - (payload.originalSale.total || 0)) > 0.01 ||
      Math.abs((originalSale.paidAmount || 0) - (payload.originalSale.paidAmount || 0)) > 0.01 ||
      (originalSale.customerId || '') !== (payload.originalSale.customerId || '')
    ) {
      pushToast('تم تعديل الفاتورة من جهاز آخر — حدّث الصفحة وراجعها قبل الحفظ.', 'error');
      return null;
    }
    const ts = resolveInvoiceTimestamp(payload.createdAt);
    const actorName = getActorDisplayName();
    const subtotal = payload.cart.reduce((s, i) => s + Math.max(0, Number(i.unitPrice) || 0) * Math.max(0, Number(i.qty) || 0), 0);
    const costTotal = payload.cart.reduce((s, i) => s + Math.max(0, Number(i.costPrice) || 0) * Math.max(0, Number(i.qty) || 0), 0);
    const cleanDiscount = Math.min(subtotal, Math.max(0, Number(payload.discount) || 0));
    const taxAmount = Math.max(0, Number(payload.taxAmount) || 0);
    const deliveryFee = Math.max(0, Number(payload.deliveryFee) || 0);
    const cleanExtraCharges = Array.isArray(payload.extraCharges)
      ? payload.extraCharges.filter((c) => c && c.label.trim() && (c.amount > 0 || c.percent > 0)).slice(0, 10)
      : [];
    const extraChargesTotal =
      cleanExtraCharges.length > 0
        ? Math.max(0, Number(payload.extraChargesTotal) || cleanExtraCharges.reduce((s, c) => s + Math.max(0, Number(c.amount) || 0), 0))
        : 0;
    const tradeInDevice = String(payload.tradeInDevice || '').trim().slice(0, 195);
    const tradeInCredit = tradeInDevice ? Math.max(0, Number(payload.tradeInCredit) || 0) : 0;
    const total = Math.max(
      0,
      subtotal - cleanDiscount + taxAmount + deliveryFee + extraChargesTotal - tradeInCredit
    );
    // Compute profit before trade-in tender
    const profit = subtotal - cleanDiscount + deliveryFee + extraChargesTotal - costTotal;
    if (originalSale.status === 'returned' || originalSale.status === 'partial_returned') {
      pushToast('لا يمكن تعديل فاتورة تم عمل مرتجع كلي أو جزئي عليها — استخدم شاشة المرتجعات أو أنشئ فاتورة جديدة.', 'error');
      return null;
    }
    const nextStatus = payload.status || originalSale.status;
    const nextPaid = nextStatus === 'completed' ? capPaidToTotal(Number(payload.paidAmount) || 0, total) : 0;
    if (nextStatus === 'completed' && nextPaid < total && payload.customerId) {
      const creditCustomer = customers.find((c) => c.id === payload.customerId);
      const priorUnpaid =
        originalSale.status === 'completed' && originalSale.customerId === payload.customerId
          ? Math.max(0, (originalSale.total || 0) - (originalSale.returnedValueTotal || 0) - (originalSale.paidAmount || 0))
          : 0;
      if (
        creditCustomer &&
        creditLimitExceeded({
          enforceCreditLimit: settings.enforceCreditLimit === true,
          creditLimit: creditCustomer.creditLimit,
          balance: creditCustomer.balance,
          priorUnpaid,
          newUnpaid: total - nextPaid,
        })
      ) {
        pushToast(
          `تنبيه: هذا البيع الآجل يتجاوز الحد الائتماني للعميل (${creditCustomer.creditLimit})!`,
          'error'
        );
        return null;
      }
    }

    const structuredItems: SaleLineItem[] = payload.cart.slice(0, 100).map((i) => {
      const matchedProd = products.find((p) => p.id === i.productId);
      const imeiVal = String((i as CartItem & { imei?: string }).imei || matchedProd?.imei || '').trim().slice(0, 64);
      return {
        productId: String(i.productId || '').slice(0, 128),
        sku: String(i.sku || '').slice(0, 64),
        name: String(i.name || '').slice(0, 200),
        qty: Math.max(0, Number(i.qty) || 0),
        unitPrice: Math.max(0, Number(i.unitPrice) || 0),
        costPrice: Math.max(0, Number(i.costPrice) || 0),
        isService: Boolean(i.isService),
        ...(imeiVal ? { imei: imeiVal } : {}),
        ...(i.customFields && Object.keys(i.customFields).length > 0 ? { customFields: i.customFields } : {}),
      };
    });

    const cleanCustomFields =
      payload.customFields && Object.keys(payload.customFields).length > 0
        ? Object.fromEntries(
            Object.entries(payload.customFields)
              .filter(([k, v]) => k.trim() && String(v || '').trim())
              .slice(0, 15)
              .map(([k, v]) => [k.trim(), String(v).trim().slice(0, 160)])
          )
        : {};

    const cleanSalespersonId = String(payload.salespersonId ?? originalSale.salespersonId ?? '').trim().slice(0, 128);
    const cleanSalespersonName = String(payload.salespersonName ?? originalSale.salespersonName ?? '').trim().slice(0, 155);

    const updLineCosts = structuredItems.map((li) => Math.max(0, Number(li.costPrice) || 0));
    const publicUpdItems = structuredItems.map(({ costPrice: _lc, ...rest }) => rest as SaleLineItem);
    const cleanUpdInternalNote = String(payload.internalNote || '').trim().slice(0, 490);
    const patch: Record<string, unknown> = {
      customerId: String(payload.customerId || '').slice(0, 128),
      customerName: (payload.customerName || 'عميل نقدي').slice(0, 155),
      ...(cleanSalespersonId ? { salespersonId: cleanSalespersonId } : {}),
      ...(cleanSalespersonName ? { salespersonName: cleanSalespersonName } : {}),
      pricingTier: payload.pricingTier,
      itemsCount: payload.cart.reduce((s, i) => s + Math.max(0, Number(i.qty) || 0), 0),
      itemsSummary: payload.cart.map((i) => `${i.name} (×${i.qty})`).join('، ').slice(0, 950),
      items: publicUpdItems,
      subtotal,
      discount: cleanDiscount,
      taxAmount,
      deliveryFee,
      deliveryFeeType: deliveryFee > 0 ? (payload.deliveryFeeType || '').trim().slice(0, 78) : '',
      extraCharges: cleanExtraCharges,
      extraChargesTotal,
      tradeInCredit,
      tradeInDevice,
      total,
      paidAmount: nextPaid,
      paymentMethod: String(payload.paymentMethod || 'كاش').slice(0, 38),
      walletName: String(payload.walletName || activeWallets[0] || 'خزينة المحل').slice(0, 78),
      status: nextStatus,
      updatedAt: ts,
      note: String(payload.note || '').trim().slice(0, 490),
      customFields: cleanCustomFields,
      // Remove any legacy costTotal/profit/internalNote still on the public doc.
      ...legacySensitiveDeletePatch('sales'),
    };

    const wasCompleted = originalSale.status === 'completed';
    const isNowCompleted = nextStatus === 'completed';
    const depletedStoreIds: string[] = [];
    let createdTradeInId = '';

    try {
      await runTransaction(db, async (transaction) => {
      const freshSnap = await transaction.get(doc(db, 'sales', originalSale.id));
      if (!freshSnap.exists()) throw new Error('الفاتورة غير موجودة.');
      const freshSale = freshSnap.data() as Sale;
      if (
        freshSale.status !== originalSale.status ||
        Math.abs((freshSale.total || 0) - (originalSale.total || 0)) > 0.01 ||
        Math.abs((freshSale.paidAmount || 0) - (originalSale.paidAmount || 0)) > 0.01 ||
        (freshSale.returnedValueTotal || 0) !== (originalSale.returnedValueTotal || 0)
      ) {
        throw new Error('تم تعديل الفاتورة من جهاز آخر — حدّث الصفحة وراجعها قبل الحفظ.');
      }
      const freshProducts = new Map<string, Product>();
      const productIdsToRead = new Set<string>([
        ...((originalSale.items || []).map((li) => li.productId).filter(Boolean)),
        ...payload.cart.map((li) => li.productId).filter(Boolean),
      ]);
      for (const pid of productIdsToRead) {
        const snap = await transaction.get(doc(db, 'products', pid));
        if (snap.exists()) freshProducts.set(pid, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) } as Product);
      }
      const freshCustomers = new Map<string, Customer>();
      for (const cid of new Set([originalSale.customerId, payload.customerId].filter(Boolean))) {
        const snap = await transaction.get(doc(db, 'customers', cid));
        if (snap.exists()) freshCustomers.set(cid, { id: snap.id, ...(snap.data() as Omit<Customer, 'id'>) } as Customer);
      }
      const batch = transaction as unknown as ReturnType<typeof writeBatch>;
      batch.update(doc(db, 'sales', originalSale.id), patch);
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'saleFinancials', originalSale.id), {
          ownerId: u.uid,
          costTotal,
          profit,
          lineCosts: updLineCosts,
          lineProductIds: structuredItems.map((li) => li.productId),
          updatedAt: ts,
        }, { merge: true });
      }
      if (isManagerSessionFlag) {
        batch.set(doc(db, 'salePrivateNotes', originalSale.id), {
          ownerId: u.uid,
          internalNote: cleanUpdInternalNote,
          updatedAt: ts,
        }, { merge: true });
      }

      // 1) Reconcile inventory delta (restore old completed quantities, deduct new completed quantities)
      const oldQtyByProd = new Map<string, number>();
      if (wasCompleted && Array.isArray(originalSale.items)) {
        originalSale.items.forEach((li) => {
          if (!li.isService && li.productId && li.qty > 0) {
            oldQtyByProd.set(li.productId, (oldQtyByProd.get(li.productId) || 0) + li.qty);
          }
        });
      }
      const newQtyByProd = new Map<string, number>();
      if (isNowCompleted) {
        payload.cart.forEach((ci) => {
          const existing = products.find((p) => p.id === ci.productId);
          if (existing && !existing.isService && !ci.isService && ci.qty > 0) {
            newQtyByProd.set(existing.id, (newQtyByProd.get(existing.id) || 0) + ci.qty);
          }
        });
      }
      const touchedProdIds = new Set<string>([
        ...Array.from(oldQtyByProd.keys()),
        ...Array.from(newQtyByProd.keys()),
      ]);
      touchedProdIds.forEach((pid) => {
        const delta = (oldQtyByProd.get(pid) || 0) - (newQtyByProd.get(pid) || 0);
        if (delta === 0) return;
        const existing = freshProducts.get(pid) || products.find((p) => p.id === pid);
        if (existing && !existing.isService) {
          const nextQty = existing.qty + delta;
          if (nextQty < 0) throw new Error(`المخزون الحالي من "${existing.name}" لا يكفي لتعديل الفاتورة.`);
          batch.update(doc(db, 'products', existing.id), {
            qty: increment(delta),
            showInStore: nextQty > 0 ? existing.showInStore : false,
            updatedAt: ts,
          });
          if (existing.showInStore && nextQty === 0) {
            depletedStoreIds.push(existing.id);
          }
        }
      });

      // Add trade-in device when completing a previously held/quote invoice with trade-in
      if (!wasCompleted && isNowCompleted && tradeInCredit > 0 && tradeInDevice) {
        const tradeRef = operationDocRef('products', 'tradein', payload.operationId);
        createdTradeInId = tradeRef.id;
        batch.set(tradeRef, {
          ownerId: u.uid,
          sku: operationCode('TRD-', payload.operationId),
          name: tradeInDevice,
          warehouse: 'devices',
          branch: activeBranches[0] || 'المخزن الرئيسي',
          category: 'الأجهزة',
          brand: 'مستبدل',
          imei: '',
          condition: 'مستعمل (استبدال)',
          alternatives: '',
          monthlyTarget: 1,
          qty: 1,
          minQty: 1,
          retailPrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
          wholesalePrice: Math.ceil((tradeInCredit * 1.08) / 5) * 5,
          showInStore: false,
          storePrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
          notes: `جهاز مستبدل ضمن فاتورة ${originalSale.invoiceNo}`,
          sourceSaleId: originalSale.id,
          updatedAt: ts,
        });
        if (canWriteCostsSessionFlag) {
          batch.set(doc(db, 'productFinancials', tradeRef.id), {
            ownerId: u.uid,
            costPrice: tradeInCredit,
            updatedAt: ts,
          });
        }
      }

      // 2) Reconcile treasury (append-only adjustment transactions)
      const oldPaid = wasCompleted ? originalSale.paidAmount : 0;
      const oldWallet = originalSale.walletName || activeWallets[0] || 'خزينة المحل';
      const newWallet = patch.walletName;

      if (oldWallet === newWallet) {
        const paidDiff = nextPaid - oldPaid;
        if (paidDiff > 0) {
          batch.set(operationDocRef('transactions', 'saleadjin', payload.operationId), {
            ownerId: u.uid,
            refNo: operationCode('ADJ-', payload.operationId),
            type: 'sale',
            direction: 'in',
            walletName: newWallet,
            amount: paidDiff,
            fee: 0,
            partyName: patch.customerName,
            category: 'تسوية تعديل فاتورة بيع',
            note: `زيادة مدفوع عند تعديل الفاتورة ${originalSale.invoiceNo}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            originalSaleId: originalSale.id,
            ...(payload.customerId ? { customerId: payload.customerId } : {}),
            ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
            createdByName: actorName,
            createdByUid: u.uid,
            createdAt: ts,
          });
        } else if (paidDiff < 0) {
          batch.set(operationDocRef('transactions', 'saleadjout', payload.operationId), {
            ownerId: u.uid,
            refNo: operationCode('ADJ-', payload.operationId),
            type: 'sale',
            direction: 'out',
            walletName: oldWallet,
            amount: Math.abs(paidDiff),
            fee: 0,
            partyName: patch.customerName,
            category: 'تسوية تعديل فاتورة بيع',
            note: `رد فرق مدفوع عند تعديل الفاتورة ${originalSale.invoiceNo}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            originalSaleId: originalSale.id,
            ...(payload.customerId ? { customerId: payload.customerId } : {}),
            ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
            createdByName: actorName,
            createdByUid: u.uid,
            createdAt: ts,
          });
        }
      } else {
        if (oldPaid > 0) {
          batch.set(operationDocRef('transactions', 'saleadjout', payload.operationId), {
            ownerId: u.uid,
            refNo: operationCode('ADJ-', payload.operationId),
            type: 'sale',
            direction: 'out',
            walletName: oldWallet,
            amount: oldPaid,
            fee: 0,
            partyName: originalSale.customerName,
            category: 'تسوية خزينة تعديل فاتورة',
            note: `نقل مدفوع الفاتورة ${originalSale.invoiceNo} إلى ${newWallet}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            originalSaleId: originalSale.id,
            ...(payload.customerId ? { customerId: payload.customerId } : {}),
            ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
            createdByName: actorName,
            createdByUid: u.uid,
            createdAt: ts,
          });
        }
        if (nextPaid > 0) {
          batch.set(operationDocRef('transactions', 'saleadjin', payload.operationId), {
            ownerId: u.uid,
            refNo: operationCode('ADJ-', payload.operationId),
            type: 'sale',
            direction: 'in',
            walletName: newWallet,
            amount: nextPaid,
            fee: 0,
            partyName: patch.customerName,
            category: 'تسوية خزينة تعديل فاتورة',
            note: `تحصيل الفاتورة المعدلة ${originalSale.invoiceNo}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            originalSaleId: originalSale.id,
            ...(payload.customerId ? { customerId: payload.customerId } : {}),
            ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
            createdByName: actorName,
            createdByUid: u.uid,
            createdAt: ts,
          });
        }
      }

      // 3) Reconcile customer unpaid balance & loyalty points delta
      const oldRem = wasCompleted ? Math.max(0, originalSale.total - originalSale.paidAmount) : 0;
      const newRem = isNowCompleted ? Math.max(0, total - nextPaid) : 0;
      const oldPts = wasCompleted ? Math.floor((originalSale.paidAmount || 0) / 100) : 0;
      const newPts = isNowCompleted ? Math.floor(nextPaid / 100) : 0;
      const oldCid = originalSale.customerId || '';
      const newCid = payload.customerId || '';

      if (oldCid && oldCid === newCid) {
        const debtDiff = newRem - oldRem;
        const ptsDiff = newPts - oldPts;
        const cust = freshCustomers.get(newCid) || customers.find((c) => c.id === newCid);
        if (cust && (debtDiff !== 0 || ptsDiff !== 0)) {
          batch.update(doc(db, 'customers', cust.id), {
            balance: increment(debtDiff),
            loyaltyPoints: Math.max(0, cust.loyaltyPoints + ptsDiff),
          });
        }
      } else {
        if (oldCid && (oldRem > 0 || oldPts > 0)) {
          const oldCust = freshCustomers.get(oldCid) || customers.find((c) => c.id === oldCid);
          if (oldCust) {
            batch.update(doc(db, 'customers', oldCust.id), {
              balance: increment(-oldRem),
              loyaltyPoints: Math.max(0, oldCust.loyaltyPoints - oldPts),
            });
          }
        }
        if (newCid && (newRem > 0 || newPts > 0)) {
          const newCust = freshCustomers.get(newCid) || customers.find((c) => c.id === newCid);
          if (newCust) {
            batch.update(doc(db, 'customers', newCust.id), {
              balance: increment(newRem),
              loyaltyPoints: increment(newPts),
            });
          }
        }
      }

      });
      if (!canWriteCostsSessionFlag) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('sale', originalSale.id));
        if (createdTradeInId) {
          warnIfFinancialSyncQueued(await notifyServerFinancialSync('trade_in_product', createdTradeInId));
        }
      }
      for (const pid of depletedStoreIds) {
        void deleteDoc(doc(db, 'publicStoreItems', pid)).catch(() => {});
      }
      pushToast(`تم حفظ تعديلات الفاتورة ${originalSale.invoiceNo} وتسوية المخزون والخزينة بنجاح!`, 'success');
      // patch carries deleteField() sentinels for legacy fields — never hand
      // those back to the UI as if they were values.
      const { costTotal: _ct, profit: _pf, internalNote: _in, ...publicPatch } = patch;
      return { ...originalSale, ...publicPatch };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sales/${originalSale.id}`);
    }
  };

  const convertQuoteToSale = async (
    quote: Sale,
    walletName: string,
    paymentMethod?: string
  ): Promise<boolean> => {
    const u = await ensureUser();
    if (!u) return false;
    if (quote.status !== 'quote' && quote.status !== 'held') {
      pushToast('هذه الفاتورة مكتملة أو مرتجعة بالفعل.', 'warning');
      return false;
    }
    const ts = nowIso();
    const actorName = getActorDisplayName();
    const cleanWallet = (walletName || activeWallets[0] || 'خزينة المحل').slice(0, 78);
    const effectivePayMethod = (paymentMethod || cleanWallet).slice(0, 38);
    const isCredit = effectivePayMethod === 'آجل';
    const paidAmount = isCredit ? 0 : quote.total;
    if (isCredit && quote.customerId) {
      const creditCustomer = customers.find((c) => c.id === quote.customerId);
      if (
        creditCustomer &&
        creditLimitExceeded({
          enforceCreditLimit: settings.enforceCreditLimit === true,
          creditLimit: creditCustomer.creditLimit,
          balance: creditCustomer.balance,
          newUnpaid: quote.total,
        })
      ) {
        pushToast(
          `تنبيه: تحويل عرض السعر لبيع آجل يتجاوز الحد الائتماني للعميل (${creditCustomer.creditLimit})!`,
          'error'
        );
        return false;
      }
    }

    // Validate stock availability before converting
    const qtyByProduct = new Map<string, number>();
    if (Array.isArray(quote.items)) {
      quote.items.forEach((li) => {
        if (!li.isService && li.productId && li.qty > 0) {
          qtyByProduct.set(li.productId, (qtyByProduct.get(li.productId) || 0) + li.qty);
        }
      });
    }
    const allowOutOfStock = canSellUnavailableSession();
    if (!allowOutOfStock) {
      for (const [pid, needQty] of qtyByProduct.entries()) {
        const prod = products.find((p) => p.id === pid);
        if (prod && !prod.isService && prod.qty < needQty) {
          pushToast(`الكمية المتاحة من "${prod.name}" (${prod.qty}) أقل من المطلوب (${needQty})`, 'warning');
          return false;
        }
      }
    }

    const depletedStoreIds: string[] = [];
    let createdTradeInId = '';
    try {
      await runTransaction(db, async (transaction) => {
      const freshSnap = await transaction.get(doc(db, 'sales', quote.id));
      if (!freshSnap.exists()) throw new Error('عرض السعر غير موجود.');
      const freshQuote = freshSnap.data() as Sale;
      if (freshQuote.status !== 'quote' && freshQuote.status !== 'held') {
        throw new Error('هذه الفاتورة مكتملة أو مرتجعة بالفعل.');
      }
      const freshProducts = new Map<string, Product>();
      for (const pid of qtyByProduct.keys()) {
        const snap = await transaction.get(doc(db, 'products', pid));
        if (snap.exists()) freshProducts.set(pid, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) } as Product);
      }
      const batch = transaction as unknown as ReturnType<typeof writeBatch>;
      batch.update(doc(db, 'sales', quote.id), {
        status: 'completed',
        paidAmount,
        updatedAt: ts,
        paymentMethod: effectivePayMethod,
        walletName: cleanWallet,
        ...(Array.isArray(quote.items)
          ? { items: publicSaleLineItems(quote.items as unknown as Record<string, unknown>[]) }
          : {}),
        ...legacySensitiveDeletePatch('sales'),
      });

      // Deduct stock for all non-service items
      qtyByProduct.forEach((deductQty, pid) => {
        const prod = freshProducts.get(pid) || products.find((p) => p.id === pid);
        if (prod && !prod.isService) {
          const nextQty = prod.qty - deductQty;
          if (nextQty < 0 && !allowOutOfStock) throw new Error(`الكمية المتاحة من "${prod.name}" أقل من المطلوب.`);
          batch.update(doc(db, 'products', prod.id), {
            qty: increment(-deductQty),
            showInStore: nextQty > 0 ? prod.showInStore : false,
            updatedAt: ts,
          });
          if (prod.showInStore && nextQty === 0) {
            depletedStoreIds.push(prod.id);
          }
        }
      });

      // Add trade-in device if present
      if (quote.tradeInCredit > 0 && quote.tradeInDevice?.trim()) {
        const tradeRef = doc(db, 'products', deterministicOperationId('tradein', quote.id));
        createdTradeInId = tradeRef.id;
        batch.set(tradeRef, {
          ownerId: u.uid,
          sku: operationCode('TRD-', quote.id),
          name: quote.tradeInDevice.trim().slice(0, 195),
          warehouse: 'devices',
          branch: activeBranches[0] || 'المخزن الرئيسي',
          category: 'الأجهزة',
          brand: 'مستبدل',
          imei: '',
          condition: 'مستعمل (استبدال)',
          alternatives: '',
          monthlyTarget: 1,
          qty: 1,
          minQty: 1,
          retailPrice: Math.ceil((quote.tradeInCredit * 1.15) / 5) * 5,
          wholesalePrice: Math.ceil((quote.tradeInCredit * 1.08) / 5) * 5,
          showInStore: false,
          storePrice: Math.ceil((quote.tradeInCredit * 1.15) / 5) * 5,
          notes: `جهاز مستبدل ضمن فاتورة ${quote.invoiceNo}`,
          sourceSaleId: quote.id,
          updatedAt: ts,
        });
        if (canWriteCostsSessionFlag) {
          batch.set(doc(db, 'productFinancials', tradeRef.id), {
            ownerId: u.uid,
            costPrice: quote.tradeInCredit,
            updatedAt: ts,
          });
        }
      }

      if (paidAmount > 0) {
        const txRef = doc(db, 'transactions', deterministicOperationId('salepay', quote.id));
        batch.set(txRef, {
          ownerId: u.uid,
          refNo: operationCode('TRX-', quote.id),
          type: 'sale',
          direction: 'in',
          walletName: cleanWallet,
          amount: paidAmount,
          fee: 0,
          partyName: quote.customerName,
          category: 'تحويل عرض سعر لفاتورة',
          note: `تحصيل فاتورة ${quote.invoiceNo}`,
          originalRefNo: quote.invoiceNo,
          originalSaleId: quote.id,
          ...(quote.customerId ? { customerId: quote.customerId } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        });
      }

      if (quote.customerId) {
        const cust = customers.find((c) => c.id === quote.customerId);
        if (cust) {
          const remaining = Math.max(0, quote.total - paidAmount);
          const earnedPoints = Math.floor(paidAmount / 100);
          if (remaining > 0 || earnedPoints > 0) {
            batch.update(doc(db, 'customers', cust.id), {
              balance: increment(remaining),
              loyaltyPoints: increment(earnedPoints),
            });
          }
        }
      }

      });
      if (!canWriteCostsSessionFlag) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('sale', quote.id));
        if (createdTradeInId) {
          warnIfFinancialSyncQueued(await notifyServerFinancialSync('trade_in_product', createdTradeInId));
        }
      }
      for (const pid of depletedStoreIds) {
        void deleteDoc(doc(db, 'publicStoreItems', pid)).catch(() => {});
      }
      pushToast(`تم تحويل ${quote.invoiceNo} إلى فاتورة بيع مكتملة وخصم المخزون بنجاح!`, 'success');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sales/${quote.id}`);
      return false;
    }
  };

  const returnSale: StoreContextValue['returnSale'] = async (sale) => {
    const u = await ensureUser();
    if (!u) return null;
    if (sale.status !== 'completed' && sale.status !== 'partial_returned') {
      pushToast('لا يمكن عمل مرتجع إلا لفاتورة بيع مكتملة أو مرتجعة جزئياً.', 'warning');
      return null;
    }
    const ts = nowIso();
    const actorName = getActorDisplayName();
    const txRef = doc(db, 'transactions', deterministicOperationId('saleretfull', sale.id));
    try {
      const result = await runTransaction(db, async (transaction) => {
        const saleSnap = await transaction.get(doc(db, 'sales', sale.id));
        if (!saleSnap.exists()) throw new Error('الفاتورة غير موجودة.');
        const freshSale = { id: saleSnap.id, ...(saleSnap.data() as Omit<Sale, 'id'>) } as Sale;
        if (freshSale.status !== 'completed' && freshSale.status !== 'partial_returned') {
          throw new Error('هذه الفاتورة مرتجعة بالكامل أو غير مكتملة.');
        }
        const finSnap = canViewCostsSessionFlag
          ? await transaction.get(doc(db, 'saleFinancials', sale.id))
          : null;
        const saleFin = finSnap?.exists() ? (finSnap.data() as SaleFinancialDoc) : null;

        const prevReturned = freshSale.returnedItems || {};
        const nextReturned: Record<string, number> = { ...prevReturned };
        const restockByProduct = new Map<string, number>();
        const returnedCostByProduct = new Map<string, number>();
        const returnedLineItems: NonNullable<Transaction['items']> = [];
        let returnedCostTotal = 0;
        let missingHistoricalCost = false;
        const items = Array.isArray(freshSale.items) ? freshSale.items : [];
        items.forEach((li, idx) => {
          const itemKey = `${li.productId || 'item'}_${idx}`;
          const alreadyRet = Math.max(Number(li.returnedQty || 0), Number(prevReturned[itemKey] || prevReturned[li.productId] || 0));
          const remainingQty = Math.max(0, li.qty - alreadyRet);
          if (remainingQty <= 0) return;
          nextReturned[itemKey] = li.qty;
          returnedLineItems.push({
            productId: li.productId,
            sku: li.sku || '',
            name: li.name,
            qty: remainingQty,
            unitPrice: li.unitPrice,
          });
          if (!li.isService && li.productId) {
            restockByProduct.set(li.productId, (restockByProduct.get(li.productId) || 0) + remainingQty);
            const isolatedCost = saleFin?.lineCosts?.[idx];
            const legacyCost = Number((li as SaleLineItem).costPrice);
            if (typeof isolatedCost === 'number' && Number.isFinite(isolatedCost)) {
              returnedCostTotal += Math.max(0, isolatedCost) * remainingQty;
              returnedCostByProduct.set(li.productId, (returnedCostByProduct.get(li.productId) || 0) + Math.max(0, isolatedCost) * remainingQty);
            } else if (Number.isFinite(legacyCost) && legacyCost > 0) {
              returnedCostTotal += legacyCost * remainingQty;
              returnedCostByProduct.set(li.productId, (returnedCostByProduct.get(li.productId) || 0) + legacyCost * remainingQty);
            } else {
              missingHistoricalCost = true;
            }
          }
        });
        if (canWriteCostsSessionFlag && missingHistoricalCost) {
          throw new Error('لا توجد تكلفة تاريخية مسجلة لبعض بنود الفاتورة — لن يُكتب ربح مرتجع بصفر.');
        }

        const productSnaps = new Map<string, Product>();
        const productCosts = new Map<string, number>();
        for (const pid of restockByProduct.keys()) {
          const snap = await transaction.get(doc(db, 'products', pid));
          if (snap.exists()) productSnaps.set(pid, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) } as Product);
          if (canWriteCostsSessionFlag) {
            const finSnap = await transaction.get(doc(db, 'productFinancials', pid));
            if (finSnap.exists()) productCosts.set(pid, Math.max(0, Number((finSnap.data() as { costPrice?: number }).costPrice) || 0));
          }
        }
        let freshCustomer: Customer | null = null;
        if (freshSale.customerId) {
          const snap = await transaction.get(doc(db, 'customers', freshSale.customerId));
          if (snap.exists()) freshCustomer = { id: snap.id, ...(snap.data() as Omit<Customer, 'id'>) } as Customer;
        }

        const alreadyReturnedValue = Math.max(0, Number(freshSale.returnedValueTotal) || 0);
        const remainingValue = Math.max(0, roundMoney((freshSale.total || 0) - alreadyReturnedValue));
        const allocation = allocateInvoiceReturn({
          invoiceTotal: freshSale.total || 0,
          netPaidAmount: freshSale.paidAmount || 0,
          returnedValueTotal: alreadyReturnedValue,
          refundValue: remainingValue,
          refundMode: 'cash',
        });
        if (allocation.customerCredit > 0 && !freshSale.customerId) {
          throw new Error('يوجد جزء آجل من المرتجع ولا يوجد عميل مسجل لخصمه من حسابه.');
        }
        const rawRemaining = returnedLineItems.reduce((sum, li) => sum + li.qty * li.unitPrice, 0);
        const valueParts = saleReturnValue({ sale: freshSale, rawItemsValue: rawRemaining });
        const returnedProfit = returnedSaleProfit({
          afterDiscount: valueParts.afterDiscount,
          returnedCostTotal,
        });
        const pointsToReverse = Math.floor(allocation.cashRefund / 100);

        transaction.update(doc(db, 'sales', sale.id), {
          status: 'returned',
          returnedItems: nextReturned,
          items: publicSaleLineItems(items.map((li, idx) => ({ ...li, returnedQty: li.qty })) as unknown as Record<string, unknown>[]),
          paidAmount: allocation.nextNetPaid,
          returnedValueTotal: allocation.nextReturnedValueTotal,
          ...legacySensitiveDeletePatch('sales'),
        });

        let restockedCount = 0;
        restockByProduct.forEach((addQty, pid) => {
          const prod = productSnaps.get(pid);
          if (prod && !prod.isService) {
            transaction.update(doc(db, 'products', pid), { qty: increment(addQty), updatedAt: ts });
            if (canWriteCostsSessionFlag && productCosts.has(pid) && returnedCostByProduct.has(pid)) {
              const nextQty = prod.qty + addQty;
              const nextCost = nextQty > 0
                ? roundMoney((prod.qty * productCosts.get(pid)! + returnedCostByProduct.get(pid)!) / nextQty)
                : productCosts.get(pid)!;
              transaction.set(doc(db, 'productFinancials', pid), { ownerId: u.uid, costPrice: nextCost, updatedAt: ts }, { merge: true });
            }
            restockedCount += addQty;
          }
        });

        if (freshCustomer && (allocation.balanceReduction > 0 || pointsToReverse > 0)) {
          transaction.update(doc(db, 'customers', freshCustomer.id), {
            balance: increment(-allocation.balanceReduction),
            loyaltyPoints: Math.max(0, (freshCustomer.loyaltyPoints || 0) - pointsToReverse),
          });
        }

        const txPayload: Omit<Transaction, 'id'> = {
          ownerId: u.uid,
          refNo: operationCode('SRET-', sale.id),
          type: 'sale',
          direction: 'out',
          walletName: freshSale.walletName || activeWallets[0] || 'خزينة المحل',
          amount: allocation.cashRefund,
          fee: 0,
          partyName: freshSale.customerName || 'عميل نقدي',
          category: allocation.creditDeduction > 0 && allocation.cashRefund === 0
            ? 'مرتجع مبيعات كامل (آجل)'
            : 'مرتجع مبيعات كامل',
          note: `فاتورة مرتجع كاملة للفاتورة ${freshSale.invoiceNo}${restockedCount > 0 ? ` (أُعيد للمخزن ${restockedCount} قطعة)` : ''}${allocation.creditDeduction > 0 ? ` | تم إلغاء مديونية ${allocation.creditDeduction.toLocaleString('en-US')} ${getActiveCurrencySymbol()}` : ''}`.slice(0, 480),
          items: returnedLineItems.slice(0, 100),
          invoiceTotal: allocation.refundValue,
          discountAmount: valueParts.discountAmount,
          ...(freshSale.salespersonId ? { salespersonId: freshSale.salespersonId } : {}),
          ...(freshSale.salespersonName ? { salespersonName: freshSale.salespersonName } : {}),
          originalRefNo: freshSale.invoiceNo,
          originalSaleId: freshSale.id,
          ...(freshSale.customerId ? { customerId: freshSale.customerId } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        };
        transaction.set(txRef, txPayload);
        if (canWriteCostsSessionFlag) {
          transaction.set(doc(db, 'transactionFinancials', txRef.id), {
            ownerId: u.uid,
            costTotal: -roundMoney(returnedCostTotal),
            profit: -returnedProfit,
            lineProductIds: returnedLineItems.map((li) => li.productId || ''),
            updatedAt: ts,
          });
        }
        return { txPayload, restockedCount };
      });
      if (!canWriteCostsSessionFlag) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('transaction_return', txRef.id));
      }
      pushToast(
        result.restockedCount > 0
          ? `تم إصدار فاتورة مرتجع ${result.txPayload.refNo} وإعادة ${result.restockedCount} قطعة للمخزن`
          : `تم إصدار فاتورة مرتجع ${result.txPayload.refNo} للفاتورة ${sale.invoiceNo}`,
        'warning'
      );
      return { id: txRef.id, ...result.txPayload };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg) pushToast(msg, 'error');
      handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
      return null;
    }
  };

  const returnSaleItems: StoreContextValue['returnSaleItems'] = async ({
    sale,
    items,
    refundMode,
    excessCreditMode = 'cash',
    walletName,
    note,
    markInvoiceReturned = false,
    operationId,
    exchange,
  }) => {
    const u = await ensureUser();
    if (!u || items.length === 0) return null;
    const validReqs = items.filter((i) => Number(i.qty) > 0);
    if (validReqs.length === 0) return null;

    const isCredit = refundMode === 'credit';
    if (isCredit && !sale.customerId) {
      pushToast('لا يمكن التسوية على الحساب بدون عميل مسجّل على الفاتورة؛ اختر رد نقدي.', 'warning');
      return null;
    }

    const ts = nowIso();
    const actorName = getActorDisplayName();
    const cur = getActiveCurrencySymbol();
    const saleRef = doc(db, 'sales', sale.id);
    const txRef = operationDocRef('transactions', 'saleret', operationId);

    try {
      const createdTxResult = await runTransaction(db, async (transaction) => {
        if (isValidOperationId(operationId)) {
          const existingTx = await transaction.get(txRef);
          if (existingTx.exists()) {
            const data = existingTx.data() as Omit<Transaction, 'id'>;
            if (data.ownerId === u.uid && data.operationId === operationId) return { tx: { id: txRef.id, ...data } as Transaction, exchangeSaleId: '' };
            throw new Error('مفتاح العملية مستخدم لعملية أخرى — أعد فتح المسودة وحاول من جديد.');
          }
        }
        const saleSnap = await transaction.get(saleRef);
        if (!saleSnap.exists()) {
          throw new Error('لم يتم العثور على الفاتورة في قاعدة البيانات.');
        }
        const freshSale = { id: saleSnap.id, ...(saleSnap.data() as Omit<Sale, 'id'>) };
        const finSnap = canViewCostsSessionFlag
          ? await transaction.get(doc(db, 'saleFinancials', sale.id))
          : null;
        const saleFin = finSnap?.exists() ? (finSnap.data() as SaleFinancialDoc) : null;
        if (freshSale.status !== 'completed' && freshSale.status !== 'partial_returned') {
          throw new Error('هذه الفاتورة غير مكتملة أو تم إرجاعها بالكامل مسبقاً.');
        }

        const saleItemsList = Array.isArray(freshSale.items)
          ? freshSale.items.map((li) => ({ ...li }))
          : [];
        const prevReturned: Record<string, number> = { ...(freshSale.returnedItems || {}) };
        const nextReturned: Record<string, number> = { ...prevReturned };

        const resolvedItems: {
          productId: string;
          sku: string;
          name: string;
          qty: number;
          unitPrice: number;
          isService?: boolean;
          lineIndex: number;
        }[] = [];

        for (const reqItem of validReqs) {
          const reqQty = Math.round(Number(reqItem.qty) || 0);
          if (reqQty <= 0) continue;
          const matchIdx =
            typeof reqItem.lineIndex === 'number' &&
            reqItem.lineIndex >= 0 &&
            reqItem.lineIndex < saleItemsList.length
              ? reqItem.lineIndex
              : saleItemsList.findIndex(
                  (li) => li.productId === reqItem.productId && li.name === reqItem.name
                );

          if (matchIdx < 0) {
            throw new Error(`الصنف "${reqItem.name}" غير موجود في الفاتورة.`);
          }
          const line = saleItemsList[matchIdx];
          const itemKey = `${line.productId || 'item'}_${matchIdx}`;
          const alreadyRet = Math.max(
            Number(line.returnedQty || 0),
            Number(nextReturned[itemKey] || prevReturned[line.productId] || 0)
          );
          const available = Math.max(0, Number(line.qty || 0) - alreadyRet);
          if (reqQty > available) {
            throw new Error(`الكمية المطلوبة أكبر من المتاح للمرتجع (المتاح: ${available})`);
          }
          const nextLineRet = alreadyRet + reqQty;
          saleItemsList[matchIdx] = { ...line, returnedQty: nextLineRet };
          nextReturned[itemKey] = nextLineRet;
          resolvedItems.push({
            productId: line.productId,
            sku: line.sku || '',
            name: line.name,
            qty: reqQty,
            unitPrice: line.unitPrice,
            isService: line.isService,
            lineIndex: matchIdx,
          });
        }

        if (resolvedItems.length === 0) {
          throw new Error('لم يتم تحديد أي كمية صالحة للمرتجع.');
        }

        const rawItemsValue = resolvedItems.reduce((sum, i) => sum + i.qty * i.unitPrice, 0);
        let returnedCostTotal = 0;
        let missingHistoricalCost = false;
        for (const item of resolvedItems) {
          if (item.isService) continue;
          const isolatedCost = saleFin?.lineCosts?.[item.lineIndex];
          const legacyCost = Number(saleItemsList[item.lineIndex]?.costPrice);
          if (typeof isolatedCost === 'number' && Number.isFinite(isolatedCost)) {
            returnedCostTotal += Math.max(0, isolatedCost) * item.qty;
          } else if (Number.isFinite(legacyCost) && legacyCost > 0) {
            returnedCostTotal += legacyCost * item.qty;
          } else {
            missingHistoricalCost = true;
          }
        }
        if (canWriteCostsSessionFlag && missingHistoricalCost) {
          throw new Error('لا توجد تكلفة تاريخية مسجلة لبعض بنود الفاتورة — لن يُكتب ربح مرتجع بصفر.');
        }
        returnedCostTotal = roundMoney(returnedCostTotal);
        const valueParts = saleReturnValue({ sale: freshSale, rawItemsValue });
        const afterDisc = valueParts.afterDiscount;
        const totalRefund = valueParts.refundValue;
        const returnedProfit = returnedSaleProfit({ afterDiscount: afterDisc, returnedCostTotal });
        const exchangeItems = (exchange?.items || []).filter((i) => Number(i.qty) > 0 && Number(i.unitPrice) > 0);
        const replacementValue = roundMoney(exchangeItems.reduce((sum, i) => sum + i.qty * i.unitPrice, 0));
        const exchangeSettlement = exchangeItems.length > 0
          ? allocateExchangeSettlement({
              invoiceTotal: freshSale.total || 0,
              netPaidAmount: freshSale.paidAmount || 0,
              returnedValueTotal: freshSale.returnedValueTotal || 0,
              returnValue: totalRefund,
              replacementValue,
              settlementMode: exchange?.settlementMode,
            })
          : null;
        if (exchangeSettlement?.settlementMode === 'credit' && !freshSale.customerId
            && (exchangeSettlement.shortfall > 0 || exchangeSettlement.excess > 0)) {
          throw new Error('تسوية فرق الاستبدال على الحساب تتطلب عميلاً مسجلاً على الفاتورة؛ اختر التسوية النقدية.');
        }
        const baseAllocation = allocateInvoiceReturn({
          invoiceTotal: freshSale.total || 0,
          netPaidAmount: freshSale.paidAmount || 0,
          returnedValueTotal: freshSale.returnedValueTotal || 0,
          refundValue: totalRefund,
          refundMode,
          excessCreditMode,
        });
        const allocation = exchangeSettlement
          ? {
              ...baseAllocation,
              cashRefund: exchangeSettlement.cashOut,
              creditDeduction: exchangeSettlement.creditDeduction,
              customerCredit: exchangeSettlement.customerCredit,
              balanceReduction: exchangeSettlement.balanceReduction,
              nextNetPaid: exchangeSettlement.nextOriginalNetPaid,
              nextReturnedValueTotal: exchangeSettlement.nextReturnedValueTotal,
            }
          : baseAllocation;
        if (!exchangeSettlement && allocation.customerCredit > 0 && !freshSale.customerId) {
          throw new Error('يوجد جزء آجل من المرتجع ولا يوجد عميل مسجل لخصمه من حسابه.');
        }
        const creditDeduction = allocation.balanceReduction;
        const cashRefund = allocation.cashRefund;
        const unpaidOnInvoice = allocation.unpaidBefore;

        // Read all products to restock & customer doc BEFORE any writes
        const restockMap = new Map<string, number>();
        resolvedItems.forEach((li) => {
          if (!li.isService && li.productId) {
            restockMap.set(li.productId, (restockMap.get(li.productId) || 0) + li.qty);
          }
        });

        const prodSnaps: { ref: ReturnType<typeof doc>; currentQty: number; addQty: number; currentCost?: number }[] = [];
        for (const [pid, addQty] of restockMap.entries()) {
          const pRef = doc(db, 'products', pid);
          const pSnap = await transaction.get(pRef);
          let currentCost: number | undefined;
          if (canWriteCostsSessionFlag) {
            const finSnap = await transaction.get(doc(db, 'productFinancials', pid));
            if (finSnap.exists()) currentCost = Math.max(0, Number((finSnap.data() as { costPrice?: number }).costPrice) || 0);
          }
          if (pSnap.exists()) {
            const pData = pSnap.data() as Product;
            if (!pData.isService) {
              prodSnaps.push({ ref: pRef, currentQty: Number(pData.qty || 0), addQty, currentCost });
            }
          }
        }

        // Replacement (exchange) products: fresh read + stock policy check.
        const replacementSnaps: { item: (typeof exchangeItems)[number]; prod: Product; cost: number }[] = [];
        for (const item of exchangeItems) {
          const pSnap = await transaction.get(doc(db, 'products', item.productId));
          if (!pSnap.exists()) throw new Error(`صنف الاستبدال "${item.name}" غير موجود.`);
          const prod = { id: pSnap.id, ...(pSnap.data() as Omit<Product, 'id'>) } as Product;
          const restocked = restockMap.get(item.productId) || 0;
          if (!prod.isService && !item.isService
              && Number(prod.qty || 0) + restocked < item.qty
              && !canSellUnavailableSession()) {
            throw new Error(`الكمية المتاحة من صنف الاستبدال "${prod.name}" (${prod.qty}) أقل من المطلوب — بيع المخزون الصفر/السالب للمدير فقط.`);
          }
          let cost = Math.max(0, Number(prod.costPrice) || 0);
          if (canWriteCostsSessionFlag) {
            const finSnap = await transaction.get(doc(db, 'productFinancials', item.productId));
            if (finSnap.exists()) cost = Math.max(0, Number((finSnap.data() as { costPrice?: number }).costPrice) || 0);
          }
          replacementSnaps.push({ item, prod, cost });
        }

        let custRef: ReturnType<typeof doc> | null = null;
        let freshCustBalance = 0;
        let freshCustPoints = 0;
        const ptsToReverse = freshSale.customerId ? Math.floor(cashRefund / 100) : 0;
        if ((creditDeduction > 0 || ptsToReverse > 0 || (exchangeSettlement?.replacementRemainingDebt || 0) > 0) && freshSale.customerId) {
          custRef = doc(db, 'customers', freshSale.customerId);
          const cSnap = await transaction.get(custRef);
          if (!cSnap.exists()) {
            if (creditDeduction > 0 || (exchangeSettlement?.replacementRemainingDebt || 0) > 0) {
              throw new Error('لم يتم العثور على حساب العميل المرتبط بالفاتورة.');
            }
            custRef = null;
          } else {
            const cData = cSnap.data() as Customer;
            freshCustBalance = Number(cData.balance || 0);
            freshCustPoints = Number(cData.loyaltyPoints || 0);
          }
        }

        const allItemsNowReturned =
          saleItemsList.length > 0 &&
          saleItemsList.every((li) => Number(li.returnedQty || 0) >= Number(li.qty || 0));
        const nextStatus: Sale['status'] =
          markInvoiceReturned || allItemsNowReturned ? 'returned' : 'partial_returned';

        // Atomic writes. Public items are stripped of legacy line costs
        // (returnedCostTotal above was computed from the pre-strip values and
        // goes only to the isolated transactionFinancials doc / server sync).
        transaction.update(saleRef, {
          items: publicSaleLineItems(saleItemsList as unknown as Record<string, unknown>[]),
          returnedItems: nextReturned,
          status: nextStatus,
          paidAmount: allocation.nextNetPaid,
          returnedValueTotal: allocation.nextReturnedValueTotal,
          ...legacySensitiveDeletePatch('sales'),
        });

        for (const ps of prodSnaps) {
          const replacementQty = exchangeItems
            .filter((i) => i.productId === ps.ref.id && !i.isService)
            .reduce((sum, i) => sum + i.qty, 0);
          transaction.update(ps.ref, {
            qty: increment(ps.addQty - replacementQty),
            updatedAt: ts,
          });
          if (canWriteCostsSessionFlag && typeof ps.currentCost === 'number') {
            const returnedValue = resolvedItems
              .filter((li) => li.productId === ps.ref.id)
              .reduce((sum, li) => {
                const unit = saleFin?.lineCosts?.[li.lineIndex];
                return sum + li.qty * (typeof unit === 'number' ? Math.max(0, unit) : 0);
              }, 0);
            const nextQty = ps.currentQty + ps.addQty;
            if (nextQty > 0 && returnedValue > 0) {
              transaction.set(doc(db, 'productFinancials', ps.ref.id), {
                ownerId: u.uid,
                costPrice: roundMoney((ps.currentQty * ps.currentCost + returnedValue) / nextQty),
                updatedAt: ts,
              }, { merge: true });
            }
          }
        }

        const replacementDebt = exchangeSettlement?.replacementRemainingDebt || 0;
        if (custRef && (creditDeduction > 0 || replacementDebt > 0 || ptsToReverse > 0)) {
          const custPatch: Record<string, unknown> = {};
          if (creditDeduction > 0 || replacementDebt > 0) {
            custPatch.balance = increment(replacementDebt - creditDeduction);
          }
          if (ptsToReverse > 0) {
            custPatch.loyaltyPoints = Math.max(0, freshCustPoints - ptsToReverse);
          }
          transaction.update(custRef, custPatch);
        }

        let exchangeSaleId = '';
        if (exchangeSettlement && replacementSnaps.length > 0) {
          const exchangeSaleRef = operationDocRef('sales', 'exchange', operationId);
          exchangeSaleId = exchangeSaleRef.id;
          const exchangeInvoiceNo = operationCode(settings.invoicePrefix || 'INV-', operationId);
          const replacementCostTotal = roundMoney(
            replacementSnaps.reduce((sum, r) => sum + r.cost * r.item.qty, 0)
          );
          for (const r of replacementSnaps) {
            if (!r.prod.isService && !r.item.isService && !restockMap.has(r.prod.id)) {
              transaction.update(doc(db, 'products', r.prod.id), {
                qty: increment(-r.item.qty),
                showInStore: Number(r.prod.qty || 0) + (restockMap.get(r.prod.id) || 0) - r.item.qty > 0
                  ? r.prod.showInStore
                  : false,
                updatedAt: ts,
              });
            }
          }
          transaction.set(exchangeSaleRef, {
            ownerId: u.uid,
            invoiceNo: exchangeInvoiceNo,
            customerId: freshSale.customerId || '',
            customerName: freshSale.customerName || 'عميل نقدي',
            pricingTier: freshSale.pricingTier || 'retail',
            itemsCount: exchangeItems.reduce((sum, i) => sum + i.qty, 0),
            itemsSummary: exchangeItems.map((i) => `${i.name} (×${i.qty})`).join('، ').slice(0, 950),
            items: exchangeItems.slice(0, 100).map((i) => ({
              productId: i.productId,
              sku: replacementSnaps.find((r) => r.item === i)?.prod.sku || '',
              name: i.name.slice(0, 200),
              qty: i.qty,
              unitPrice: i.unitPrice,
              isService: Boolean(i.isService),
            })),
            subtotal: replacementValue,
            discount: 0,
            taxAmount: 0,
            deliveryFee: 0,
            tradeInCredit: 0,
            tradeInDevice: '',
            total: replacementValue,
            paidAmount: exchangeSettlement.replacementPaidAmount,
            paymentMethod: exchangeSettlement.settlementMode === 'cash' ? 'كاش' : 'آجل',
            walletName,
            status: 'completed',
            note: `استبدال من فاتورة ${freshSale.invoiceNo} — فرق ${exchangeSettlement.difference} ${cur} (${exchangeSettlement.settlementMode === 'cash' ? 'نقدي/خزينة' : 'آجل/حساب العميل'})`.slice(0, 490),
            returnedValueTotal: 0,
            ...(isValidOperationId(operationId) ? { operationId } : {}),
            createdByName: actorName,
            createdByUid: u.uid,
            createdAt: ts,
          });
          if (canWriteCostsSessionFlag) {
            transaction.set(doc(db, 'saleFinancials', exchangeSaleRef.id), {
              ownerId: u.uid,
              costTotal: replacementCostTotal,
              profit: roundMoney(replacementValue - replacementCostTotal),
              lineCosts: replacementSnaps.map((r) => r.cost),
              lineProductIds: exchangeItems.map((i) => i.productId),
              updatedAt: ts,
            });
          }
          if (exchangeSettlement.cashIn > 0) {
            const payRef = operationDocRef('transactions', 'exchangepay', operationId);
            transaction.set(payRef, {
              ownerId: u.uid,
              refNo: operationCode('TRX-', operationId),
              type: 'sale',
              direction: 'in',
              walletName,
              amount: exchangeSettlement.cashIn,
              fee: 0,
              partyName: freshSale.customerName || 'عميل نقدي',
              category: 'فرق استبدال (نقدي)',
              note: `فرق استبدال فاتورة ${freshSale.invoiceNo} → ${exchangeInvoiceNo}`.slice(0, 480),
              originalRefNo: freshSale.invoiceNo,
              originalSaleId: exchangeSaleRef.id,
              ...(freshSale.customerId ? { customerId: freshSale.customerId } : {}),
              ...(isValidOperationId(operationId) ? { operationId } : {}),
              createdByName: actorName,
              createdByUid: u.uid,
              createdAt: ts,
            });
          }
        }

        const summaryText = resolvedItems.map((i) => `${i.name} (×${i.qty} @ ${i.unitPrice})`).join('، ');
        const splitNote =
          creditDeduction > 0 && cashRefund > 0
            ? ` [خصم مديونية ${creditDeduction} ${cur} + نقدي ${cashRefund} ${cur}]`
            : creditDeduction > 0 && excessCreditMode === 'customer_credit' && totalRefund > unpaidOnInvoice
            ? ` [خصم مديونية + رصيد دائن للعميل]`
            : '';

        const txPayload: Omit<Transaction, 'id'> = {
          ownerId: u.uid,
          refNo: operationCode('SRET-', operationId),
          type: 'sale',
          direction: 'out',
          walletName,
          amount: cashRefund,
          fee: 0,
          partyName: freshSale.customerName || 'عميل نقدي',
          category: exchangeSettlement
            ? `استبدال من فاتورة (${exchangeSettlement.settlementMode === 'cash' ? 'فرق نقدي' : 'فرق آجل'})`
            : creditDeduction > 0 && cashRefund > 0
              ? 'مرتجع من فاتورة (خصم مديونية + نقدي)'
              : creditDeduction > 0
              ? 'مرتجع من فاتورة (خصم من العميل)'
              : 'مرتجع من فاتورة (نقدي)',
          note: `${note ? `${note} — ` : ''}مرتجع من ${freshSale.invoiceNo}: ${summaryText} = ${totalRefund.toLocaleString('en-US')} ${cur}${splitNote}`.slice(0, 480),
          items: resolvedItems.slice(0, 100).map((li) => ({
            productId: li.productId,
            sku: li.sku,
            name: li.name,
            qty: li.qty,
            unitPrice: li.unitPrice,
          })),
          invoiceTotal: totalRefund,
          discountAmount: valueParts.discountAmount,
          ...(freshSale.salespersonId ? { salespersonId: freshSale.salespersonId } : {}),
          ...(freshSale.salespersonName ? { salespersonName: freshSale.salespersonName } : {}),
          originalRefNo: freshSale.invoiceNo,
          originalSaleId: freshSale.id,
          ...(freshSale.customerId ? { customerId: freshSale.customerId } : {}),
          ...(isValidOperationId(operationId) ? { operationId } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        };
        transaction.set(txRef, txPayload);
        if (canWriteCostsSessionFlag) {
          transaction.set(doc(db, 'transactionFinancials', txRef.id), {
            ownerId: u.uid,
            costTotal: -returnedCostTotal,
            profit: -returnedProfit,
            lineProductIds: resolvedItems.map((li) => li.productId),
            updatedAt: ts,
          });
        }
        return { tx: { id: txRef.id, ...txPayload } as Transaction, exchangeSaleId };
      });
      const createdTx = createdTxResult.tx;
      if (!canWriteCostsSessionFlag) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('transaction_return', createdTx.id));
        if (createdTxResult.exchangeSaleId) {
          warnIfFinancialSyncQueued(await notifyServerFinancialSync('sale', createdTxResult.exchangeSaleId));
        }
      }

      pushToast(`تم إصدار فاتورة مرتجع ${createdTx.refNo} من الفاتورة ${sale.invoiceNo} بنجاح`, 'warning');
      return createdTx;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('الكمية المطلوبة أكبر من المتاح للمرتجع') || msg.includes('الفاتورة')) {
        pushToast(msg, 'error');
        return null;
      }
      handleFirestoreError(err, OperationType.WRITE, 'sales');
      return null;
    }
  };

  const createRepair: StoreContextValue['createRepair'] = async (payload, walletName) => {
    const u = await ensureUser();
    if (!u) return null;
    const ts = nowIso();
    const ticketNo = generateCode(settings.repairPrefix || 'R-');
    const cleanDeposit = Math.max(0, Number(payload.deposit) || 0);
    const chosenWallet = (walletName || currentAppUser?.defaultWallet || activeWallets[0] || 'الخزينة الرئيسية').slice(0, 80);
    const data: Omit<RepairTicket, 'id'> = {
      ...payload,
      deposit: cleanDeposit,
      paidAmount: cleanDeposit,
      ownerId: u.uid,
      ticketNo,
      createdAt: ts,
      statusHistory: Array.isArray(payload.statusHistory) && payload.statusHistory.length
        ? payload.statusHistory
        : [{ to: payload.status, actorName: getActorDisplayName(), actorUid: u.uid, at: ts, note: 'إنشاء تذكرة الصيانة' }],
      estimatedCost: Math.max(0, Number(payload.estimatedCost) || 0),
      finalCost: Math.max(0, Number(payload.finalCost) || 0),
      updatedAt: ts,
    };
    try {
      const batch = writeBatch(db);
      const ref = doc(collection(db, 'repairs'));
      // Public doc never carries partsCost or per-part costs from the spread payload.
      const publicRepair = stripSensitivePublicFields(data as unknown as Record<string, unknown>);
      batch.set(ref, publicRepair);
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'repairFinancials', ref.id), {
          ownerId: u.uid,
          partsCost: Math.max(0, Number(data.partsCost) || 0),
          ...(Array.isArray(data.partsLog)
            ? { lineCosts: data.partsLog.map((pl) => Math.max(0, Number(pl.cost) || 0)), lineProductIds: data.partsLog.map((pl) => String(pl.productId || '')) }
            : {}),
          updatedAt: ts,
        });
      }
      if (cleanDeposit > 0) {
        const txRef = doc(collection(db, 'transactions'));
        batch.set(txRef, {
          ownerId: u.uid,
          refNo: generateCode('REP-'),
          type: 'repair',
          direction: 'in',
          walletName: chosenWallet,
          amount: cleanDeposit,
          fee: 0,
          partyName: payload.customerName,
          category: 'عربون صيانة',
          note: `عربون تذكرة ${ticketNo} - ${payload.deviceModel}`,
          createdByName: getActorDisplayName(),
          createdAt: ts,
        });
      }
      await batch.commit();
      if (!canWriteCostsSessionFlag) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('repair', ref.id));
      }
      pushToast(`تم استلام جهاز الصيانة بتذكرة ${ticketNo}`, 'success');
      return { id: ref.id, ...data };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'repairs');
      return null;
    }
  };

  const updateRepairStatus: StoreContextValue['updateRepairStatus'] = async (
    id,
    status,
    patch,
    walletName
  ) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    const chosenWallet = (walletName || currentAppUser?.defaultWallet || activeWallets[0] || 'الخزينة الرئيسية').slice(0, 80);
    const actorName = getActorDisplayName();
    let needsServerFinancialSync = false;
    let alreadyDelivered = false;
    try {
      await runTransaction(db, async (trx) => {
        const ref = doc(db, 'repairs', id);
        const snap = await trx.get(ref);
        if (!snap.exists()) throw new Error('تذكرة الصيانة غير موجودة.');
        const current = snap.data() as RepairTicket;
        if (current.status === 'delivered' && status !== 'delivered') {
          throw new Error('التذكرة المسلّمة لا يمكن إرجاعها لمرحلة سابقة. أنشئ تذكرة ضمان مرتبطة بها عند الحاجة.');
        }
        if (current.status === 'delivered' && status === 'delivered') {
          alreadyDelivered = true;
          return;
        }
        const { id: _id, ownerId: _o, ...rest } = patch || {};
        const updatePayload: Record<string, unknown> = {
          ...stripSensitivePublicFields(rest as Record<string, unknown>),
          ...legacySensitiveDeletePatch('repairs'),
          status,
          statusHistory: [
            ...(Array.isArray(current.statusHistory) ? current.statusHistory : [{ to: current.status, actorName: 'النظام', at: current.createdAt || ts }]),
            { from: current.status, to: status, actorName, actorUid: u.uid, at: ts, note: String((rest as Record<string, unknown>).statusNote || '').slice(0, 300) || undefined },
          ].slice(-100),
          updatedAt: ts,
        };
        if (rest.partsCost !== undefined || Array.isArray(rest.partsLog)) {
          if (canWriteCostsSessionFlag) {
            trx.set(doc(db, 'repairFinancials', id), {
              ownerId: u.uid,
              partsCost: Math.max(
                0,
                Number(
                  rest.partsCost ??
                    (Array.isArray(rest.partsLog)
                      ? rest.partsLog.reduce((sum, pl) => sum + Math.max(0, Number(pl.cost) || 0), 0)
                      : 0)
                ) || 0
              ),
              ...(Array.isArray(rest.partsLog)
                ? { lineCosts: rest.partsLog.map((pl) => Math.max(0, Number(pl.cost) || 0)), lineProductIds: rest.partsLog.map((pl) => String(pl.productId || '')) }
                : {}),
              updatedAt: ts,
            }, { merge: true });
          } else if (Array.isArray(rest.partsLog)) {
            needsServerFinancialSync = true;
          }
        }
        if (status === 'delivered' && current.status !== 'delivered') {
          const finalCost = Math.max(0, Number(patch?.finalCost ?? current.finalCost ?? current.estimatedCost) || 0);
          const alreadyPaid = Math.max(0, Number(current.paidAmount ?? current.deposit ?? 0) || 0);
          const remaining = Math.max(0, finalCost - alreadyPaid);
          updatePayload.finalCost = finalCost;
          updatePayload.paidAmount = Math.max(alreadyPaid, finalCost);
          if (remaining > 0) {
            const txRef = doc(collection(db, 'transactions'));
            trx.set(txRef, {
              ownerId: u.uid,
              refNo: generateCode('REP-'),
              type: 'repair',
              direction: 'in',
              walletName: chosenWallet,
              amount: remaining,
              fee: 0,
              partyName: current.customerName,
              category: 'تحصيل صيانة',
              note: `تسليم تذكرة ${current.ticketNo} - ${current.deviceModel}`.slice(0, 490),
              createdByName: actorName,
              createdAt: ts,
            });
          }
        }
        trx.update(ref, updatePayload);
      });
      if (alreadyDelivered) {
        pushToast('التذكرة مسلّمة بالفعل، لم يتم إنشاء تحصيل جديد.', 'info');
        return;
      }
      if (needsServerFinancialSync) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('repair', id));
      }
      pushToast('تم تحديث حالة تذكرة الصيانة', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `repairs/${id}`);
    }
  };

  const updateRepairDetails: StoreContextValue['updateRepairDetails'] = async (id, patch) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    try {
      const { id: _id, ownerId: _o, status: _s, ...rest } = patch || {};
      const batch = writeBatch(db);
      batch.update(doc(db, 'repairs', id), {
        ...stripSensitivePublicFields(rest as Record<string, unknown>),
        ...legacySensitiveDeletePatch('repairs'),
        updatedAt: ts,
      });
      const hasFinancialPatch = rest.partsCost !== undefined || Array.isArray(rest.partsLog);
      if (hasFinancialPatch && canWriteCostsSessionFlag) {
        batch.set(doc(db, 'repairFinancials', id), {
          ownerId: u.uid,
          partsCost: Math.max(
            0,
            Number(
              rest.partsCost ??
                (Array.isArray(rest.partsLog)
                  ? rest.partsLog.reduce((sum, pl) => sum + Math.max(0, Number(pl.cost) || 0), 0)
                  : 0)
            ) || 0
          ),
          ...(Array.isArray(rest.partsLog)
            ? { lineCosts: rest.partsLog.map((pl) => Math.max(0, Number(pl.cost) || 0)), lineProductIds: rest.partsLog.map((pl) => String(pl.productId || '')) }
            : {}),
          updatedAt: ts,
        }, { merge: true });
      }
      await batch.commit();
      if (hasFinancialPatch && !canWriteCostsSessionFlag && Array.isArray(rest.partsLog)) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('repair', id));
      }
      pushToast('تم تحديث بيانات تذكرة الصيانة', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `repairs/${id}`);
    }
  };

  const consumeRepairPart: StoreContextValue['consumeRepairPart'] = async (
    repair,
    product,
    addToFinalCost = 0,
    quantity = 1
  ) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    const cleanQuantity = Math.max(1, Math.min(10000, Math.floor(Number(quantity) || 1)));
    try {
      let negativeQty: number | null = null;
      await runTransaction(db, async (trx) => {
        const repairRef = doc(db, 'repairs', repair.id);
        const prodRef = doc(db, 'products', product.id);
        const finRef = doc(db, 'repairFinancials', repair.id);
        const prodFinRef = doc(db, 'productFinancials', product.id);
        const [repairSnap, prodSnap, finSnap, prodFinSnap] = await Promise.all([
          trx.get(repairRef), trx.get(prodRef),
          canWriteCostsSessionFlag ? trx.get(finRef) : Promise.resolve(null),
          canWriteCostsSessionFlag ? trx.get(prodFinRef) : Promise.resolve(null),
        ]);
        if (!repairSnap.exists() || !prodSnap.exists()) throw new Error('التذكرة أو القطعة غير موجودة.');
        const freshRepair = { id: repairSnap.id, ...(repairSnap.data() as Omit<RepairTicket, 'id'>) };
        const freshProd = { id: prodSnap.id, ...(prodSnap.data() as Omit<Product, 'id'>) };
        if (freshRepair.status === 'delivered') throw new Error('لا يمكن صرف قطع غيار لتذكرة تم تسليمها بالفعل!');
        if (!freshProd.isService && freshProd.qty < cleanQuantity && !canSellUnavailableSession()) {
          throw new Error(`القطعة "${freshProd.name}" غير متوفرة في المخزن حالياً`);
        }
        const unitCost = canWriteCostsSessionFlag
          ? Math.max(0, Number(prodFinSnap?.exists() ? (prodFinSnap.data() as { costPrice?: number }).costPrice : product.costPrice) || 0)
          : Math.max(0, Number(product.costPrice) || 0);
        const prevPartsCost = finSnap?.exists()
          ? Math.max(0, Number((finSnap.data() as { partsCost?: number }).partsCost) || 0)
          : Math.max(0, Number(repair.partsCost) || 0);
        const nextPartsCost = prevPartsCost + unitCost * cleanQuantity;
        const baseFinal = (freshRepair.finalCost || 0) > 0 ? freshRepair.finalCost : (freshRepair.estimatedCost || 0);
        const nextFinal = baseFinal + Math.max(0, Number(addToFinalCost) || 0) * cleanQuantity;
        const existingLog = Array.isArray(freshRepair.partsLog) ? freshRepair.partsLog : [];
        const prevLineCosts = finSnap?.exists() && Array.isArray((finSnap.data() as { lineCosts?: number[] }).lineCosts)
          ? (finSnap.data() as { lineCosts: number[] }).lineCosts
          : existingLog.map(() => 0);
        const nextLog = [...existingLog, { productId: freshProd.id, name: freshProd.name.slice(0, 120), cost: unitCost * cleanQuantity, quantity: cleanQuantity, warehouse: freshProd.warehouse, at: ts }].slice(-50);
        const nextLineCosts = [...prevLineCosts, unitCost * cleanQuantity].slice(-50);
        trx.update(repairRef, {
          finalCost: nextFinal,
          partsLog: nextLog.map((pl) => ({ ...pl, cost: 0 })),
          ...legacySensitiveDeletePatch('repairs'),
          notes: `${freshRepair.notes ? freshRepair.notes + ' | ' : ''}تم صرف قطعة: ${freshProd.name}`.slice(0, 990),
          updatedAt: ts,
        });
        if (canWriteCostsSessionFlag) {
          trx.set(finRef, { ownerId: u.uid, partsCost: nextPartsCost, lineCosts: nextLineCosts, lineProductIds: nextLog.map((pl) => String(pl.productId || '')), updatedAt: ts }, { merge: true });
        }
        if (!freshProd.isService) {
          const nextQty = freshProd.qty - cleanQuantity;
          if (nextQty < 0) negativeQty = nextQty;
          const prodPatch: Record<string, unknown> = { qty: increment(-cleanQuantity), updatedAt: ts };
          if (nextQty <= 0 && freshProd.showInStore) {
            prodPatch.showInStore = false;
            trx.delete(doc(db, 'publicStoreItems', freshProd.id));
          }
          trx.update(prodRef, prodPatch);
        }
      });
      if (negativeQty !== null) {
        pushToast(`تنبيه: صرف "${product.name}" جعل رصيد المخزون سالباً (${negativeQty}) — مسموح للمدير فقط`, 'warning');
      }
      if (!canWriteCostsSessionFlag) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('repair', repair.id));
      }
      pushToast(`تم صرف ${cleanQuantity} من "${product.name}" للتذكرة ${repair.ticketNo} وخصمها من المخزن`, 'success');
    } catch (err) {
      if (err instanceof Error && err.message && !err.message.includes('permission')) pushToast(err.message, 'error');
      else handleFirestoreError(err, OperationType.UPDATE, `repairs/${repair.id}`);
    }
  };

  const deleteRepair = async (id: string) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await runTransaction(db, async (trx) => {
        const ref = doc(db, 'repairs', id);
        const snap = await trx.get(ref);
        if (!snap.exists()) return;
        const fresh = snap.data() as RepairTicket;
        const paid = Number(fresh.paidAmount ?? fresh.deposit ?? 0);
        const hasParts = Array.isArray(fresh.partsLog) && fresh.partsLog.length > 0;
        if (fresh.status === 'delivered' || paid > 0 || hasParts) {
          throw new Error('لا يمكن حذف تذكرة مسلّمة أو مدفوعة أو صُرفت لها قطع؛ ألغِ/عكِس الحركات أولاً.');
        }
        trx.delete(ref);
        if (isOwnerSessionFlag) trx.delete(doc(db, 'repairFinancials', id));
      });
      pushToast('تم حذف تذكرة الصيانة', 'info');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('لا يمكن حذف')) pushToast(err.message, 'error');
      else handleFirestoreError(err, OperationType.DELETE, `repairs/${id}`);
    }
  };

  const createInstallment: StoreContextValue['createInstallment'] = async (
    payload,
    walletName,
    productId
  ) => {
    const u = await ensureUser();
    if (!u) return false;
    const prod = productId ? products.find((p) => p.id === productId) : undefined;
    if (prod && prod.qty <= 0 && !canSellUnavailableSession()) {
      pushToast(`المنتج "${prod.name}" غير متوفر في المخزن حالياً`, 'error');
      return false;
    }
    const ts = nowIso();
    const contractNo = generateCode('INS-');
    try {
      const batch = writeBatch(db);
      const ref = doc(collection(db, 'installments'));
      batch.set(ref, { ...stripSensitivePublicFields(payload as unknown as Record<string, unknown>), firstDueDate: payload.nextDueDate || addMonthsClamped(ts, 1), ownerId: u.uid, contractNo, createdAt: ts });
      const upfront = Math.max(0, (payload.downPayment || 0) + (payload.adminFee || 0));
      if (upfront > 0) {
        const txRef = doc(collection(db, 'transactions'));
        batch.set(txRef, {
          ownerId: u.uid,
          refNo: generateCode('INS-'),
          type: 'installment',
          direction: 'in',
          walletName,
          amount: upfront,
          fee: 0,
          partyName: payload.customerName,
          category: 'مقدم عقد تقسيط',
          note: `عقد ${contractNo} - ${payload.deviceName}`,
          createdByName: getActorDisplayName(),
          createdAt: ts,
        });
      }
      if (prod) {
        const nextQty = Math.max(0, prod.qty - 1);
        const prodPatch: Record<string, unknown> = { qty: increment(-1), updatedAt: ts };
        if (nextQty <= 0 && prod.showInStore) {
          prodPatch.showInStore = false;
          batch.delete(doc(db, 'publicStoreItems', prod.id));
        }
        batch.update(doc(db, 'products', prod.id), prodPatch);
      }
      await batch.commit();
      pushToast(`تم تسجيل عقد التقسيط ${contractNo} بنجاح!`, 'success');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'installments');
      return false;
    }
  };

  const payInstallmentMonth: StoreContextValue['payInstallmentMonth'] = async (
    contract,
    walletName,
    lateFee = 0
  ) => {
    const u = await ensureUser();
    if (!u) return false;
    const ts = nowIso();
    const cleanLateFee = Math.max(0, Number(lateFee) || 0);
    const cur = getActiveCurrencySymbol();
    const actorName = getActorDisplayName();
    try {
      let toastMsg = '';
      await runTransaction(db, async (trx) => {
        const contractRef = doc(db, 'installments', contract.id);
        const snap = await trx.get(contractRef);
        if (!snap.exists()) {
          throw new Error('لم يتم العثور على عقد التقسيط.');
        }
        const fresh = snap.data() as InstallmentContract;
        if (fresh.paidMonths >= fresh.months || fresh.status === 'completed') {
          throw new Error('تم سداد جميع أقساط هذا العقد بالفعل');
        }
        const nextPaid = Math.min(fresh.months, fresh.paidMonths + 1);
        const nextStatus = nextPaid >= fresh.months ? 'completed' : 'active';
        const firstDue = fresh.firstDueDate
          || (fresh.nextDueDate ? addMonthsClamped(fresh.nextDueDate, -Math.max(0, fresh.paidMonths)) : addMonthsClamped(fresh.createdAt || ts, 1));
        const nextDueDate = addMonthsClamped(firstDue, nextPaid);
        const monthlyStd = Math.max(0, Number(fresh.monthlyAmount) || 0);
        const financedTotal = computeInstallmentFinancedTotal(
          fresh.totalPayable,
          fresh.downPayment,
          fresh.adminFee
        );
        const alreadyPaidPrincipal = Math.max(0, fresh.paidMonths) * monthlyStd;
        const remainingPrincipal =
          financedTotal > 0 ? Math.max(0, Math.round(financedTotal - alreadyPaidPrincipal)) : monthlyStd;
        const isFinalMonth = nextPaid >= fresh.months;
        const principalCollect = isFinalMonth
          ? remainingPrincipal
          : Math.min(monthlyStd, remainingPrincipal);
        const totalCollect = principalCollect + cleanLateFee;
        if (totalCollect <= 0) {
          throw new Error('لا يوجد مبلغ متبقي للتحصيل على هذا العقد.');
        }
        trx.update(contractRef, {
          paidMonths: nextPaid,
          status: nextStatus,
          nextDueDate,
          firstDueDate: firstDue,
        });
        const txRef = doc(collection(db, 'transactions'));
        trx.set(txRef, {
          ownerId: u.uid,
          refNo: generateCode('QST-'),
          type: 'installment',
          direction: 'in',
          walletName,
          amount: totalCollect,
          fee: 0,
          partyName: fresh.customerName,
          category:
            cleanLateFee > 0
              ? 'تحصيل قسط + غرامة تأخير'
              : isFinalMonth
              ? 'تحصيل القسط الأخير (تصفية العقد)'
              : 'تحصيل قسط شهري',
          note: `قسط ${nextPaid}/${fresh.months} - عقد ${fresh.contractNo}${isFinalMonth && principalCollect !== monthlyStd ? ` (المتبقي الفعلي: ${principalCollect} ${cur})` : ''}${cleanLateFee > 0 ? ` (غرامة تأخير: ${cleanLateFee} ${cur})` : ''}`.slice(0, 490),
          createdByName: actorName,
          createdAt: ts,
        });
        toastMsg = `تم تحصيل القسط رقم ${nextPaid} (${totalCollect.toLocaleString('en-US')} ${cur}) للعقد ${fresh.contractNo}`;
      });
      if (toastMsg) pushToast(toastMsg, 'success');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg && !/permission|missing/i.test(msg)) {
        pushToast(msg, 'warning');
        return false;
      }
      handleFirestoreError(err, OperationType.UPDATE, `installments/${contract.id}`);
      return false;
    }
  };

  const addCustomer = async (
    payload: Omit<Customer, 'id' | 'ownerId' | 'createdAt'>
  ): Promise<Customer | null> => {
    const u = await ensureUser();
    if (!u) return null;
    try {
      const ts = nowIso();
      const openingBalance = roundMoney(Number(payload.balance) || 0);
      const docData = {
        ...stripSensitivePublicFields(payload as unknown as Record<string, unknown>),
        balance: openingBalance,
        loyaltyPoints: Math.max(0, Number(payload.loyaltyPoints) || 0),
        ownerId: u.uid,
        createdAt: ts,
      };
      const ref = doc(collection(db, 'customers'));
      const batch = writeBatch(db);
      batch.set(ref, docData);
      if (openingBalance !== 0) {
        const txRef = doc(collection(db, 'transactions'));
        batch.set(txRef, {
          ownerId: u.uid,
          refNo: generateCode('OPEN-'),
          type: 'debt_payment',
          direction: openingBalance > 0 ? 'in' : 'out',
          walletName: 'تسويات',
          amount: 0,
          fee: 0,
          partyName: String(payload.name || '').slice(0, 160),
          category: 'رصيد افتتاحي',
          note: `رصيد أول مدة ${openingBalance} — قيد دفتري بلا أثر خزينة`.slice(0, 490),
          balanceDelta: openingBalance,
          ...(payload.kind === 'supplier' ? { supplierId: ref.id } : { customerId: ref.id }),
          createdByName: getActorDisplayName(),
          createdByUid: u.uid,
          createdAt: ts,
        });
      }
      await batch.commit();
      pushToast(`تم تسجيل "${payload.name}" بنجاح`, 'success');
      return { id: ref.id, ...docData } as unknown as Customer;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'customers');
    }
  };

  const getCustomerLastPrice = (customerId: string, productId: string): number | null => {
    if (!customerId || !productId || settings.rememberCustomerPrice === false) return null;
    const owner = workspaceOwnerIdRef.current;
    if (!owner) return null;
    try {
      const map = JSON.parse(localStorage.getItem(`osama_cust_prices_${owner}`) || '{}') as Record<
        string,
        Record<string, number | { price: number; at: number }>
      >;
      const entry = map?.[customerId]?.[productId];
      if (typeof entry === 'number') {
        return Number.isFinite(entry) && entry > 0 ? entry : null;
      }
      if (entry && typeof entry === 'object' && Number.isFinite(entry.price) && entry.price > 0) {
        const months = Math.max(1, settings.rememberCustomerPriceMonths ?? 12);
        const maxAgeMs = months * 30.4375 * 24 * 60 * 60 * 1000;
        if (entry.at && Date.now() - entry.at > maxAgeMs) return null;
        return entry.price;
      }
      return null;
    } catch {
      return null;
    }
  };

  const updateCustomer = async (id: string, patch: Partial<Customer>) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      const { id: _id, ownerId: _o, balance: _balance, loyaltyPoints: _points, ...rest } = patch;
      await updateDoc(doc(db, 'customers', id), stripSensitivePublicFields(rest as Record<string, unknown>));
      pushToast('تم تحديث بيانات الحساب', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `customers/${id}`);
    }
  };

  const deleteCustomer = async (id: string): Promise<boolean> => {
    const u = await ensureUser();
    if (!u) return false;
    const cust = customers.find((c) => c.id === id);
    if (!cust) return false;
    const { mode, links } = getCustomerArchiveAction(cust, {
      sales,
      transactions,
      repairs,
      installments,
    });
    if (mode === 'archive') {
      try {
        // Use existing `inactive` field so updates remain valid under Firestore rules
        // while keeping every historical invoice, payment, return, repair, and installment intact.
        await updateDoc(doc(db, 'customers', id), { inactive: true });
        void logAudit(
          'أرشفة حساب',
          'customer',
          id,
          cust.name,
          `أرشفة/إيقاف الحساب مع الاحتفاظ بالسجلات (رصيد: ${links.balance}, فواتير: ${links.linkedSales}, سندات: ${links.linkedTransactions}, صيانة: ${links.linkedRepairs}, أقساط: ${links.linkedInstallments})`
        );
        pushToast(
          `تم إيقاف/أرشفة الحساب «${cust.name}» مع الاحتفاظ بكل فواتيره وحركاته التاريخية`,
          'success'
        );
        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `customers/${id}`);
        return false;
      }
    }
    try {
      await deleteDoc(doc(db, 'customers', id));
      void logAudit('حذف حساب', 'customer', id, cust.name, 'تم حذف حساب بدون رصيد أو حركات');
      pushToast(`تم حذف الحساب «${cust.name}» لعدم وجود حركات مرتبطة به`, 'info');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `customers/${id}`);
      return false;
    }
  };

  const collectCustomerPayment: StoreContextValue['collectCustomerPayment'] = async (
    customer,
    amount,
    walletName,
    note,
    direction,
    operationId,
    targetInvoiceId,
    paymentMethod
  ) => {
    const u = await ensureUser();
    if (!u) return;
    const cleanAmount = roundMoney(Number(amount) || 0);
    if (cleanAmount <= 0) return;
    const ts = nowIso();
    const isSupplier = customer.kind === 'supplier';
    const dir: 'in' | 'out' =
      direction || (customer.balance < 0 ? 'out' : isSupplier ? 'out' : 'in');
    const cur = getActiveCurrencySymbol();
    const txRef = operationDocRef('transactions', 'pay', operationId);
    try {
      if (isValidOperationId(operationId)) {
        const existing = await getDoc(txRef);
        if (existing.exists()) return;
      }
      const candidateSales = !isSupplier && dir === 'in'
        ? sales
            .filter((sale) => sale.customerId === customer.id && (sale.status === 'completed' || sale.status === 'partial_returned'))
            .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        : [];
      const candidatePurchases = isSupplier && dir === 'out'
        ? transactions
            .filter((tx) => tx.type === 'purchase' && tx.direction === 'out' && !tx.voided && (tx.supplierId === customer.id || (!tx.supplierId && tx.partyName === customer.name)))
            .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        : [];

      const createdPayment = await runTransaction(db, async (transaction) => {
        if (isValidOperationId(operationId)) {
          const existingTx = await transaction.get(txRef);
          if (existingTx.exists()) return false;
        }
        const custSnap = await transaction.get(doc(db, 'customers', customer.id));
        if (!custSnap.exists()) throw new Error('الحساب غير موجود.');
        const freshCustomer = custSnap.data() as Customer;

        const openInvoices: { id: string; refNo: string; dueAmount: number }[] = [];
        for (const sale of candidateSales) {
          const snap = await transaction.get(doc(db, 'sales', sale.id));
          if (!snap.exists()) continue;
          const fresh = snap.data() as Sale;
          const due = roundMoney((fresh.total || 0) - (fresh.returnedValueTotal || 0) - (fresh.paidAmount || 0));
          if (due > 0) openInvoices.push({ id: sale.id, refNo: fresh.invoiceNo, dueAmount: due });
        }
        for (const purchase of candidatePurchases) {
          const snap = await transaction.get(doc(db, 'transactions', purchase.id));
          if (!snap.exists()) continue;
          const fresh = snap.data() as Transaction;
          const due = roundMoney((fresh.invoiceTotal ?? fresh.amount ?? 0) - (fresh.returnedValueTotal || 0) - (fresh.amount || 0));
          if (due > 0) openInvoices.push({ id: purchase.id, refNo: fresh.refNo, dueAmount: due });
        }
        if (targetInvoiceId && !openInvoices.some((i) => i.id === targetInvoiceId)) {
          throw new Error('الفاتورة المحددة غير مفتوحة أو لا تخص هذا الطرف — حدّث الصفحة واختر فاتورة مستحقة.');
        }
        const allocation = allocatePaymentToInvoices(
          cleanAmount,
          orderInvoicesForPayment(openInvoices, targetInvoiceId)
        );
        for (const item of allocation.allocations) {
          if (!isSupplier && dir === 'in') {
            transaction.update(doc(db, 'sales', item.id), { paidAmount: increment(item.amount) });
          } else if (isSupplier && dir === 'out') {
            transaction.update(doc(db, 'transactions', item.id), { amount: increment(item.amount) });
          }
        }

        const balanceDelta = dir === 'in' ? -cleanAmount : cleanAmount;
        transaction.update(doc(db, 'customers', customer.id), { balance: increment(balanceDelta) });
        transaction.set(txRef, {
          ownerId: u.uid,
          refNo: operationCode('PAY-', operationId),
          type: 'debt_payment',
          direction: dir,
          walletName,
          amount: cleanAmount,
          fee: 0,
          partyName: freshCustomer.name || customer.name,
          category: dir === 'out'
            ? (isSupplier ? 'سداد لمورد' : 'سند صرف لعميل')
            : (isSupplier ? 'استرداد من مورد' : 'تحصيل مديونية عميل'),
          note: String(note || (dir === 'out' ? 'سند صرف' : 'سند قبض')).slice(0, 490),
          ...(isSupplier ? { supplierId: customer.id } : { customerId: customer.id }),
          ...(allocation.allocations.length === 1 && !isSupplier
            ? { originalSaleId: allocation.allocations[0].id, originalRefNo: allocation.allocations[0].refNo }
            : allocation.allocations.length === 1 && isSupplier
              ? { originalTransactionId: allocation.allocations[0].id, originalRefNo: allocation.allocations[0].refNo }
              : {}),
          ...(allocation.allocations.length > 0 ? { allocations: allocation.allocations } : {}),
          ...(allocation.unallocatedAmount > 0 ? { unallocatedAmount: allocation.unallocatedAmount } : {}),
          ...(paymentMethod ? { paymentMethod: String(paymentMethod).slice(0, 40) } : {}),
          ...(isValidOperationId(operationId) ? { operationId } : {}),
          createdByName: getActorDisplayName(),
          createdByUid: u.uid,
          createdAt: ts,
        });
        transaction.set(
          operationDocRef('auditLogs', 'pay', operationId),
          auditDoc(
            u.uid,
            getActorDisplayName(),
            dir === 'out' ? 'إنشاء سند صرف' : 'إنشاء سند قبض',
            'transaction',
            operationCode('PAY-', operationId),
            '',
            `المبلغ ${cleanAmount} ${cur} / الطرف ${freshCustomer.name || customer.name} / الخزنة ${walletName}` +
              (allocation.allocations.length
                ? ` / فواتير: ${allocation.allocations.map((a) => `${a.refNo}:${a.amount}`).join('، ')}`
                : '') +
              (allocation.unallocatedAmount > 0 ? ` / غير مخصص ${allocation.unallocatedAmount}` : ''),
            ts
          )
        );
        return true;
      });
      if (createdPayment) pushToast(
        dir === 'out'
          ? `تم صرف ${cleanAmount} ${cur} لـ ${customer.name}`
          : `تم تحصيل ${cleanAmount} ${cur} من ${customer.name}`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg) pushToast(msg, 'error');
      handleFirestoreError(err, OperationType.UPDATE, `customers/${customer.id}`);
    }
  };

  const adjustCustomerBalance: StoreContextValue['adjustCustomerBalance'] = async (id, delta, reason, operationId) => {
    const u = await ensureUser();
    if (!u) return false;
    if (!isOwner && currentAppUser?.role !== 'manager') {
      pushToast('تسوية رصيد الحساب مقصورة على المالك أو المدير.', 'error');
      return false;
    }
    const cleanDelta = roundMoney(Number(delta) || 0);
    const cleanReason = String(reason || '').trim().slice(0, 300);
    if (cleanDelta === 0 || !cleanReason) {
      pushToast('أدخل قيمة تسوية غير صفرية وسبباً واضحاً.', 'warning');
      return false;
    }
    const txRef = operationDocRef('transactions', 'baladj', operationId);
    try {
      if (isValidOperationId(operationId)) {
        const existing = await getDoc(txRef);
        if (existing.exists()) return true;
      }
      const createdAdjustment = await runTransaction(db, async (transaction) => {
        if (isValidOperationId(operationId)) {
          const existingTx = await transaction.get(txRef);
          if (existingTx.exists()) return false;
        }
        const snap = await transaction.get(doc(db, 'customers', id));
        if (!snap.exists()) throw new Error('الحساب غير موجود.');
        const cust = snap.data() as Customer;
        transaction.update(doc(db, 'customers', id), { balance: increment(cleanDelta) });
        transaction.set(txRef, {
          ownerId: u.uid,
          refNo: operationCode('ADJ-', operationId),
          type: 'debt_payment',
          direction: cleanDelta > 0 ? 'in' : 'out',
          walletName: 'تسويات',
          amount: 0,
          fee: 0,
          partyName: cust.name,
          category: 'تسوية رصيد حساب',
          note: `تسوية رصيد ${cleanDelta > 0 ? '+' : ''}${cleanDelta} — السبب: ${cleanReason}`.slice(0, 490),
          balanceDelta: cleanDelta,
          ...(cust.kind === 'supplier' ? { supplierId: id } : { customerId: id }),
          ...(isValidOperationId(operationId) ? { operationId } : {}),
          createdByName: getActorDisplayName(),
          createdByUid: u.uid,
          createdAt: nowIso(),
        });
        transaction.set(
          operationDocRef('auditLogs', 'baladj', operationId),
          auditDoc(
            u.uid,
            getActorDisplayName(),
            'تسوية رصيد حساب',
            'customer',
            cust.name,
            `الرصيد قبل التسوية ${cust.balance}`,
            `تسوية ${cleanDelta > 0 ? '+' : ''}${cleanDelta} — السبب: ${cleanReason}`,
            nowIso()
          )
        );
        return true;
      });
      if (createdAdjustment) pushToast('تم تسجيل قيد تسوية الرصيد', 'success');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg) pushToast(msg, 'error');
      handleFirestoreError(err, OperationType.UPDATE, `customers/${id}`);
      return false;
    }
  };

  const addTransaction = async (
    payload: Omit<Transaction, 'id' | 'ownerId' | 'refNo' | 'createdAt'>
  ) => {
    const u = await ensureUser();
    if (!u) return;
    const cleanAmt = Number(payload.amount);
    const cleanFee = Math.max(0, Number(payload.fee) || 0);
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      pushToast('المبلغ يجب أن يكون رقماً موجباً أكبر من صفر!', 'error');
      return;
    }
    try {
      const ts = nowIso();
      const refNo = generateCode('TRX-');
      const batch = writeBatch(db);
      batch.set(doc(collection(db, 'transactions')), {
        // Spread payload may carry costTotal/profit/items.priorCostPrice or a
        // purchase note with unit costs — none of that reaches the public doc.
        ...stripTransactionFinancials(payload),
        amount: cleanAmt,
        fee: cleanFee,
        note: (sanitizeTransactionNote(
          String(payload.note || ''),
          String(payload.type || '') === 'purchase' ||
            String(payload.type || '') === 'purchase_return' ||
            String(payload.category || '').includes('شراء')
        ) || '').slice(0, 490),
        category: String(payload.category || '').slice(0, 78),
        ownerId: u.uid,
        refNo,
        createdByName: getActorDisplayName(),
        createdByUid: u.uid,
        createdAt: ts,
      });
      batch.set(
        doc(collection(db, 'auditLogs')),
        auditDoc(
          u.uid,
          getActorDisplayName(),
          payload.direction === 'out' ? 'إنشاء سند صرف' : 'إنشاء سند قبض',
          'transaction',
          refNo,
          '',
          `المبلغ ${cleanAmt} / البند ${String(payload.category || '').slice(0, 78)} / الطرف ${String(payload.partyName || '').slice(0, 80)} / الخزنة ${String(payload.walletName || '').slice(0, 80)}`,
          ts
        )
      );
      await batch.commit();
      pushToast('تم تسجيل الحركة المالية وتحديث الرصيد', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'transactions');
    }
  };

  const recordPurchase: StoreContextValue['recordPurchase'] = async ({
    productId,
    qty,
    unitCost,
    supplierId,
    supplierName,
    paymentMode = 'cash',
    walletName,
    note,
  }) => {
    const u = await ensureUser();
    if (!u) return;
    if (!canWriteCostsSessionFlag) {
      pushToast('تعديل تكلفة الشراء وفواتير المشتريات يتطلب حساب المالك أو مدير بصلاحية تعديل التكلفة.', 'error');
      return;
    }
    const prod = products.find((p) => p.id === productId);
    if (!prod || qty <= 0) return;
    const isCredit = paymentMode === 'credit';
    const supplier = supplierId ? customers.find((c) => c.id === supplierId) : undefined;
    if (isCredit && !supplier) {
      pushToast('يجب اختيار مورد مسجل لتسجيل عملية شراء آجل', 'warning');
      return;
    }
    const ts = nowIso();
    const totalCost = qty * unitCost;
    const cur = getActiveCurrencySymbol();
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'products', prod.id), {
        qty: increment(qty),
        ...legacySensitiveDeletePatch('products'),
        updatedAt: ts,
      });
      if (canWriteCostsSessionFlag) {
        const oldQty = Number(prod.qty) || 0;
        const oldCost = Math.max(0, Number(prod.costPrice) || 0);
        const nextAvgCost = oldQty > 0
          ? roundMoney((oldQty * oldCost + qty * unitCost) / (oldQty + qty))
          : roundMoney(unitCost);
        batch.set(doc(db, 'productFinancials', prod.id), {
          ownerId: u.uid,
          costPrice: nextAvgCost,
          lastPurchasePrice: roundMoney(unitCost),
          lastPurchaseAt: ts,
          updatedAt: ts,
        }, { merge: true });
      }
      if (isCredit && supplier) {
        batch.update(doc(db, 'customers', supplier.id), {
          balance: increment(-totalCost),
        });
      }
      const txRef = doc(collection(db, 'transactions'));
      batch.set(txRef, {
        ownerId: u.uid,
        refNo: generateCode('PUR-'),
        type: 'purchase',
        direction: 'out',
        walletName,
        amount: isCredit ? 0 : totalCost,
        fee: 0,
        partyName: supplier?.name || supplierName || 'مورد نقدي',
        category: isCredit ? `توريد آجل - ${prod.category}` : `توريد ${prod.category}`,
        note: (
          note
            ? sanitizeTransactionNote(note, true) || ''
            : `شراء ${isCredit ? '(آجل) ' : ''}${prod.name} (×${qty})`
        ).slice(0, 480),
        items: [{ productId: prod.id, sku: prod.sku || '', name: prod.name, qty, unitPrice: 0 }],
        invoiceTotal: totalCost,
        returnedValueTotal: 0,
        ...(supplier ? { supplierId: supplier.id } : {}),
        createdByName: getActorDisplayName(),
        createdByUid: u.uid,
        createdAt: ts,
      });
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'transactionFinancials', txRef.id), {
          ownerId: u.uid,
          costTotal: totalCost,
          purchaseUnitCosts: [unitCost],
          priorCostPrices: [Math.max(0, Number(prod.costPrice) || 0)],
          lineProductIds: [prod.id],
          updatedAt: ts,
        });
      }
      await batch.commit();
      pushToast(
        isCredit
          ? `تم توريد ${qty} من "${prod.name}" على حساب المورد (آجل) وتحديث المخزن`
          : `تم توريد ${qty} من "${prod.name}" وتحديث المخزن والخزينة`,
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
    }
  };

  const recordPurchaseReturn: StoreContextValue['recordPurchaseReturn'] = async ({
    productId,
    qty,
    unitCost,
    supplierId,
    supplierName,
    refundMode = 'cash',
    walletName,
    note,
    createdAt,
  }) => {
    const u = await ensureUser();
    if (!u) return null;
    // Free-form purchase returns use a manually typed price with no link to
    // the original purchase invoice, so they are manager/owner only. Staff
    // must use the invoice-linked return flow (returnPurchaseItems).
    if (!canWriteCostsSessionFlag) {
      pushToast('مرتجع الشراء اليدوي وتعديل التكلفة يتطلب حساب المالك أو مدير بصلاحية تعديل التكلفة.', 'error');
      return null;
    }
    const prod = products.find((p) => p.id === productId);
    if (!prod || qty <= 0) return null;
    if (!prod.isService && qty > prod.qty) {
      pushToast(`الكمية المتاحة بالمخزن (${prod.qty}) أقل من كمية المرتجع المطلوبة`, 'warning');
      return null;
    }
    const isCredit = refundMode === 'credit';
    const supplier = supplierId ? customers.find((c) => c.id === supplierId) : undefined;
    if (isCredit && !supplier) {
      pushToast('يجب اختيار مورد مسجل لخصم مرتجع الشراء من حسابه', 'warning');
      return null;
    }
    const ts = resolveInvoiceTimestamp(createdAt);
    const totalRefund = qty * unitCost;
    const cur = getActiveCurrencySymbol();
    try {
      const batch = writeBatch(db);
      if (!prod.isService) {
        const nextQty = Math.max(0, prod.qty - qty);
        const prodPatch: Record<string, unknown> = { qty: increment(-qty), ...legacySensitiveDeletePatch('products'), updatedAt: ts };
        if (nextQty <= 0 && prod.showInStore) {
          prodPatch.showInStore = false;
          batch.delete(doc(db, 'publicStoreItems', prod.id));
        }
        batch.update(doc(db, 'products', prod.id), prodPatch);
      }
      if (isCredit && supplier) {
        batch.update(doc(db, 'customers', supplier.id), {
          balance: increment(totalRefund),
        });
      }
      const txRef = doc(collection(db, 'transactions'));
      const txPayload: Omit<Transaction, 'id'> = {
        ownerId: u.uid,
        refNo: generateCode('PRET-'),
        type: 'purchase',
        direction: 'in',
        walletName,
        amount: isCredit ? 0 : totalRefund,
        fee: 0,
        partyName: supplier?.name || supplierName || 'مورد',
        category: isCredit ? 'مرتجع شراء (خصم من حساب المورد)' : 'مرتجع شراء نقدي',
        note: (
          note
            ? sanitizeTransactionNote(note, true) || ''
            : `مرتجع شراء ${prod.name} (×${qty})`
        ).slice(0, 480),
        items: [
          {
            productId: prod.id,
            sku: prod.sku || '',
            name: prod.name,
            qty,
            unitPrice: 0,
          },
        ],
        invoiceTotal: totalRefund,
        ...(supplier ? { supplierId: supplier.id } : {}),
        createdByName: getActorDisplayName(),
        createdByUid: u.uid,
        createdAt: ts,
      };
      batch.set(txRef, txPayload);
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'transactionFinancials', txRef.id), {
          ownerId: u.uid,
          costTotal: -totalRefund,
          purchaseUnitCosts: [unitCost],
          updatedAt: ts,
        });
      }
      await batch.commit();
      pushToast(`تم إصدار فاتورة مرتجع شراء ${txPayload.refNo} وخصم ${qty} من المخزن`, 'warning');
      return { id: txRef.id, ...txPayload };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
      return null;
    }
  };

  const recordSalesReturn: StoreContextValue['recordSalesReturn'] = async ({
    productId,
    qty,
    unitPrice,
    customerId,
    customerName,
    refundMode = 'cash',
    walletName,
    note,
    createdAt,
  }) => {
    const u = await ensureUser();
    if (!u) return null;
    if (!isOwner && currentAppUser?.role !== 'manager') {
      pushToast('مرتجع البيع الحر بسعر يدوي متاح للمدير أو المالك فقط — اربط المرتجع بفاتورة بيع أصلية!', 'error');
      return null;
    }
    const prod = products.find((p) => p.id === productId);
    if (!prod || !Number.isFinite(qty) || qty <= 0) {
      pushToast('الكمية غير صالحة للمرتجع', 'error');
      return null;
    }
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      pushToast('سعر المرتجع غير صالح (لا يقبل صفر أو قيمة سالبة)', 'error');
      return null;
    }
    const isCredit = refundMode === 'credit';
    const cust = customerId ? customers.find((c) => c.id === customerId) : undefined;
    if (isCredit && !cust) {
      pushToast('يجب اختيار عميل مسجل لخصم مرتجع المبيعات من حسابه', 'warning');
      return null;
    }
    const ts = resolveInvoiceTimestamp(createdAt);
    const totalRefund = qty * unitPrice;
    const cur = getActiveCurrencySymbol();
    try {
      const batch = writeBatch(db);
      if (!prod.isService) {
        batch.update(doc(db, 'products', prod.id), {
          qty: prod.qty + qty,
          ...legacySensitiveDeletePatch('products'),
          updatedAt: ts,
        });
      }
      if (isCredit && cust) {
        batch.update(doc(db, 'customers', cust.id), {
          balance: cust.balance - totalRefund,
        });
      }
      const txRef = doc(collection(db, 'transactions'));
      const txPayload: Omit<Transaction, 'id'> = {
        ownerId: u.uid,
        refNo: generateCode('SRET-'),
        type: 'sale',
        direction: 'out',
        walletName,
        amount: isCredit ? 0 : totalRefund,
        fee: 0,
        partyName: cust?.name || customerName || 'عميل نقدي',
        category: isCredit ? 'مرتجع مبيعات (خصم من مديونية العميل)' : 'مرتجع مبيعات نقدي',
        note: (
          note ||
          `مرتجع بيع ${prod.name} (×${qty} @ ${unitPrice}) = ${totalRefund.toLocaleString('en-US')} ${cur}`
        ).slice(0, 480),
        items: [
          {
            productId: prod.id,
            sku: prod.sku || '',
            name: prod.name,
            qty,
            unitPrice,
          },
        ],
        invoiceTotal: totalRefund,
        createdByName: getActorDisplayName(),
        createdAt: ts,
      };
      batch.set(txRef, txPayload);
      await batch.commit();
      pushToast(`تم إصدار فاتورة مرتجع بيع ${txPayload.refNo} وإعادة ${qty} للمخزن`, 'warning');
      return { id: txRef.id, ...txPayload };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
      return null;
    }
  };

  const completePurchaseInvoice: StoreContextValue['completePurchaseInvoice'] = async ({
    items,
    discount,
    extraChargesTotal = 0,
    extraCharges,
    supplierId,
    supplierName,
    salespersonId,
    salespersonName,
    paidAmount,
    walletName,
    note,
    createdAt,
    operationId,
  }) => {
    const u = await ensureUser();
    if (!u || items.length === 0) return null;
    if (!canWriteCostsSessionFlag) {
      pushToast('تعديل تكلفة الشراء وفواتير المشتريات يتطلب حساب المالك أو مدير بصلاحية تعديل التكلفة.', 'error');
      return null;
    }
    const valid = items.filter((i) => i.qty > 0).slice(0, 100);
    if (valid.length === 0) return null;
    const ts = resolveInvoiceTimestamp(createdAt);
    const refNo = operationCode('PUR-', operationId);
    const subtotal = valid.reduce((s, i) => s + i.qty * i.unitCost, 0);
    const cleanDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
    const cleanExtraList = Array.isArray(extraCharges)
      ? extraCharges
          .map((c) => ({ label: String(c.label || 'إضافة').trim().slice(0, 60), amount: Math.max(0, Number(c.amount) || 0) }))
          .filter((c) => c.amount > 0)
          .slice(0, 10)
      : [];
    const cleanExtra = cleanExtraList.length > 0
      ? cleanExtraList.reduce((s, c) => s + c.amount, 0)
      : Math.max(0, Number(extraChargesTotal) || 0);
    const netTotal = Math.max(0, subtotal - cleanDiscount + cleanExtra);
    const cleanPaid = Math.min(netTotal, Math.max(0, Number(paidAmount) || 0));
    const remainingDebt = Math.max(0, netTotal - cleanPaid);
    const supplier = supplierId ? customers.find((c) => c.id === supplierId) : undefined;
    if (remainingDebt > 0 && !supplier) {
      pushToast('يجب اختيار مورد مسجل للفاتورة الآجلة أو المدفوعة جزئياً', 'warning');
      return null;
    }
    const cur = getActiveCurrencySymbol();

    const txRef = operationDocRef('transactions', 'purchase', operationId);
    try {
      if (isValidOperationId(operationId)) {
        const existing = await getDoc(txRef);
        if (existing.exists()) {
          const data = existing.data() as Omit<Transaction, 'id'>;
          if (data.ownerId === u.uid && data.operationId === operationId) return { id: txRef.id, ...data };
          throw new Error('مفتاح العملية مستخدم لفاتورة أخرى — أعد فتح المسودة وحاول من جديد.');
        }
      }
      const created = await runTransaction(db, async (transaction) => {
      if (isValidOperationId(operationId)) {
        const existingTx = await transaction.get(txRef);
        if (existingTx.exists()) {
          const data = existingTx.data() as Omit<Transaction, 'id'>;
          if (data.ownerId === u.uid && data.operationId === operationId) return { id: txRef.id, ...data };
          throw new Error('مفتاح العملية مستخدم لفاتورة أخرى — أعد فتح المسودة وحاول من جديد.');
        }
      }
      const freshProducts = new Map<string, Product>();
      const freshCosts = new Map<string, number>();
      for (const pid of new Set(valid.map((i) => i.productId))) {
        const snap = await transaction.get(doc(db, 'products', pid));
        if (snap.exists()) freshProducts.set(pid, { id: snap.id, ...(snap.data() as Omit<Product, 'id'>) } as Product);
        const finSnap = await transaction.get(doc(db, 'productFinancials', pid));
        if (finSnap.exists()) freshCosts.set(pid, Math.max(0, Number((finSnap.data() as { costPrice?: number }).costPrice) || 0));
      }
      if (supplier) {
        const supplierSnap = await transaction.get(doc(db, 'customers', supplier.id));
        if (!supplierSnap.exists()) throw new Error('المورد غير موجود.');
      }
      const batch = transaction as unknown as ReturnType<typeof writeBatch>;
      const netFactor = subtotal > 0 ? netTotal / subtotal : 1;
      const agg = new Map<string, { addQty: number; rawTotal: number; lastUnitCost: number }>();
      valid.forEach((it) => {
        const prev = agg.get(it.productId);
        agg.set(it.productId, {
          addQty: (prev?.addQty || 0) + it.qty,
          rawTotal: (prev?.rawTotal || 0) + it.qty * it.unitCost,
          lastUnitCost: Math.max(0, Number(it.unitCost) || 0),
        });
      });
      agg.forEach(({ addQty, rawTotal, lastUnitCost }, pid) => {
        const prod = freshProducts.get(pid) || products.find((p) => p.id === pid);
        if (prod) {
          const oldQty = Number(prod.qty) || 0;
          const oldCost = freshCosts.has(pid) ? freshCosts.get(pid)! : Math.max(0, Number(prod.costPrice) || 0);
          const incomingNetTotal = Math.max(0, rawTotal * netFactor);
          const totalQty = oldQty + addQty;
          const nextAvgCost =
            oldQty > 0 && totalQty > 0
              ? Math.round(((oldQty * oldCost + incomingNetTotal) / totalQty) * 100) / 100
              : Math.round((incomingNetTotal / Math.max(1, addQty)) * 100) / 100;
          batch.update(doc(db, 'products', prod.id), {
            qty: increment(addQty),
            ...legacySensitiveDeletePatch('products'),
            updatedAt: ts,
          });
          if (canWriteCostsSessionFlag) {
            batch.set(doc(db, 'productFinancials', prod.id), {
              ownerId: u.uid,
              costPrice: nextAvgCost,
              lastPurchasePrice: roundMoney(lastUnitCost * netFactor),
              lastPurchaseAt: ts,
              updatedAt: ts,
            }, { merge: true });
          }
        }
      });

      if (remainingDebt > 0 && supplier) {
        batch.update(doc(db, 'customers', supplier.id), {
          balance: increment(-remainingDebt),
        });
      }

      const summary = valid.map((i) => `${i.name} (×${i.qty})`).join('، ');
      const txPayload: Omit<Transaction, 'id'> = {
        ownerId: u.uid,
        refNo,
        type: 'purchase',
        direction: 'out',
        walletName,
        amount: cleanPaid,
        fee: 0,
        partyName: supplier?.name || supplierName || 'مورد نقدي',
        category: remainingDebt > 0 ? 'فاتورة شراء (آجل / جزئي)' : 'فاتورة شراء نقدي',
        note: `${note ? `${sanitizeTransactionNote(note, true) || ''} — ` : ''}${summary} | إجمالي ${netTotal.toLocaleString('en-US')} ${cur}${cleanDiscount > 0 ? ` (خصم ${cleanDiscount})` : ''}${remainingDebt > 0 ? ` | متبقي للمورد ${remainingDebt.toLocaleString('en-US')} ${cur}` : ''}`.slice(0, 490),
        items: valid.map((i) => ({
          productId: i.productId,
          sku: i.sku || '',
          name: i.name,
          qty: i.qty,
          unitPrice: 0,
        })),
        invoiceTotal: netTotal,
        returnedValueTotal: 0,
        ...(supplier ? { supplierId: supplier.id } : {}),
        ...(isValidOperationId(operationId) ? { operationId } : {}),
        discountAmount: cleanDiscount,
        extraChargesTotal: cleanExtra,
        ...(cleanExtraList.length > 0 ? { extraCharges: cleanExtraList } : {}),
        ...(salespersonId ? { salespersonId: String(salespersonId).slice(0, 128) } : {}),
        ...(salespersonName ? { salespersonName: String(salespersonName).trim().slice(0, 160) } : {}),
        createdByName: getActorDisplayName(),
        createdAt: ts,
      };
      batch.set(txRef, txPayload);
      if (canWriteCostsSessionFlag) {
        batch.set(doc(db, 'transactionFinancials', txRef.id), {
          ownerId: u.uid,
          costTotal: netTotal,
          purchaseUnitCosts: valid.map((i) => Math.round(i.unitCost * netFactor * 100) / 100),
          priorCostPrices: valid.map((i) => freshCosts.has(i.productId) ? freshCosts.get(i.productId)! : Math.max(0, Number(products.find((p) => p.id === i.productId)?.costPrice) || 0)),
          lineProductIds: valid.map((i) => i.productId),
          updatedAt: ts,
        });
      }

      return { id: txRef.id, ...txPayload };
      });
      pushToast(`تم اعتماد فاتورة الشراء ${refNo} (${valid.length} صنف) وحساب متوسط التكلفة المرجح بنجاح!`, 'success');
      return created;
    } catch (err) {
      pushToast('تعذّر حفظ فاتورة الشراء — راجع البيانات أو الصلاحيات وأعد المحاولة', 'error');
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
      return null;
    }
  };

  const transferStockBetweenWarehouses: StoreContextValue['transferStockBetweenWarehouses'] = async ({
    productId,
    toWarehouse,
    toBranch,
    qty,
    note,
  }) => {
    const u = await ensureUser();
    if (!u) return false;
    const prod = products.find((p) => p.id === productId);
    if (!prod) return false;
    const targetWarehouse = toWarehouse || prod.warehouse;
    const targetBranch = toBranch !== undefined ? toBranch.trim().slice(0, 80) : (prod.branch || '');
    const sameWh = targetWarehouse === prod.warehouse;
    const sameBr = targetBranch === (prod.branch || '');
    if (sameWh && sameBr) {
      pushToast('اختر مخزناً أو فرعاً مختلفاً عن الموقع الحالي للصنف', 'warning');
      return false;
    }
    const moveQty = Math.min(prod.qty, Math.max(1, Math.round(qty)));
    if (moveQty <= 0) {
      pushToast('لا توجد كمية كافية للتحويل من هذا الصنف', 'warning');
      return false;
    }
    const ts = nowIso();
    const whLabel = (w: WarehouseType) =>
      w === 'devices' ? 'الأجهزة' : w === 'accessories' ? 'الإكسسوارات' : w === 'parts' ? 'قطع الغيار' : 'الأصول الثابتة';
    const destLabel = `${whLabel(targetWarehouse)}${targetBranch ? ` (${targetBranch})` : ''}`;
    const srcLabel = `${whLabel(prod.warehouse)}${prod.branch ? ` (${prod.branch})` : ''}`;
    try {
      const batch = writeBatch(db);
      let createdDestId = '';
      const existingTarget = products.find(
        (p) =>
          p.id !== prod.id &&
          p.warehouse === targetWarehouse &&
          (p.branch || '') === targetBranch &&
          (p.sku === prod.sku || p.name.trim().toLowerCase() === prod.name.trim().toLowerCase())
      );

      if (moveQty >= prod.qty && !existingTarget) {
        batch.update(doc(db, 'products', prod.id), {
          warehouse: targetWarehouse,
          ...(targetBranch ? { branch: targetBranch } : {}),
          notes: `${prod.notes ? `${prod.notes} | ` : ''}نُقل من ${srcLabel}${note ? `: ${note}` : ''}`.slice(0, 490),
          ...(canDeleteLegacyProductCostFlag ? legacySensitiveDeletePatch('products') : {}),
          updatedAt: ts,
        });
      } else {
        const nextSrcQty = Math.max(0, prod.qty - moveQty);
        const srcPatch: Record<string, unknown> = {
          qty: nextSrcQty,
          ...(canDeleteLegacyProductCostFlag ? legacySensitiveDeletePatch('products') : {}),
          updatedAt: ts,
        };
        if (nextSrcQty <= 0 && prod.showInStore) {
          srcPatch.showInStore = false;
          batch.delete(doc(db, 'publicStoreItems', prod.id));
        }
        batch.update(doc(db, 'products', prod.id), srcPatch);
        if (existingTarget) {
          batch.update(doc(db, 'products', existingTarget.id), {
            qty: existingTarget.qty + moveQty,
            ...(canDeleteLegacyProductCostFlag ? legacySensitiveDeletePatch('products') : {}),
            updatedAt: ts,
          });
        } else {
          const { id: _id, costPrice: trCost, ...rest } = prod;
          const destRef = doc(collection(db, 'products'));
          createdDestId = destRef.id;
          batch.set(destRef, {
            ...stripSensitivePublicFields(rest as unknown as Record<string, unknown>),
            ownerId: u.uid,
            warehouse: targetWarehouse,
            ...(targetBranch ? { branch: targetBranch } : {}),
            qty: moveQty,
            notes: `محوّل من ${srcLabel}${note ? ` — ${note}` : ''}`.slice(0, 490),
            sourceProductId: prod.id,
            updatedAt: ts,
          });
          if (canWriteCostsSessionFlag) {
            batch.set(doc(db, 'productFinancials', destRef.id), {
              ownerId: u.uid,
              costPrice: Math.max(0, Number(trCost) || 0),
              updatedAt: ts,
            });
          }
        }
      }
      await batch.commit();
      if (!canWriteCostsSessionFlag && createdDestId) {
        warnIfFinancialSyncQueued(await notifyServerFinancialSync('transfer_product', createdDestId));
      }
      pushToast(`تم تحويل ${moveQty} من "${prod.name}" إلى ${destLabel} بنجاح`, 'success');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
      return false;
    }
  };

  const returnPurchaseItems: StoreContextValue['returnPurchaseItems'] = async ({
    purchaseTx,
    items,
    refundMode,
    supplierId,
    walletName,
    note,
    operationId,
  }) => {
    const u = await ensureUser();
    if (!u || items.length === 0) return null;
    if (!canWriteCostsSessionFlag) {
      pushToast('مرتجع الشراء وتعديل التكلفة يتطلب حساب المالك أو مدير بصلاحية تعديل التكلفة.', 'error');
      return null;
    }
    const validReqs = items.filter((i) => Number(i.qty) > 0);
    if (validReqs.length === 0) return null;

    const isCredit = refundMode === 'credit';
    const matchedSupplier =
      (supplierId ? customers.find((c) => c.id === supplierId) : undefined) ||
      (purchaseTx.supplierId ? customers.find((c) => c.id === purchaseTx.supplierId) : undefined) ||
      customers.find((c) => c.kind === 'supplier' && c.name === purchaseTx.partyName);

    const ts = nowIso();
    const actorName = getActorDisplayName();
    const cur = getActiveCurrencySymbol();
    const purRef = doc(db, 'transactions', purchaseTx.id);
    const retTxRef = operationDocRef('transactions', 'purchret', operationId);

    try {
      const createdTx = await runTransaction(db, async (transaction) => {
        if (isValidOperationId(operationId)) {
          const existingTx = await transaction.get(retTxRef);
          if (existingTx.exists()) {
            const data = existingTx.data() as Omit<Transaction, 'id'>;
            if (data.ownerId === u.uid && data.operationId === operationId) return { id: retTxRef.id, ...data };
            throw new Error('مفتاح العملية مستخدم لعملية أخرى — أعد فتح المسودة وحاول من جديد.');
          }
        }
        const purSnap = await transaction.get(purRef);
        if (!purSnap.exists()) {
          throw new Error('لم يتم العثور على فاتورة الشراء.');
        }
        const freshPur = { id: purSnap.id, ...(purSnap.data() as Omit<Transaction, 'id'>) };
        const finSnap = await transaction.get(doc(db, 'transactionFinancials', purchaseTx.id));
        const purchaseFin = finSnap.exists() ? (finSnap.data() as TransactionFinancialDoc) : null;
        if (freshPur.voided) {
          throw new Error('هذه الفاتورة ملغاة ولا يمكن عمل مرتجع عليها.');
        }
        if (freshPur.returnStatus === 'returned') {
          throw new Error('تم إرجاع فاتورة الشراء بالكامل مسبقاً.');
        }

        const purItems = Array.isArray(freshPur.items) ? freshPur.items.map((li) => ({ ...li })) : [];
        const resolvedItems: { productId?: string; sku?: string; name: string; qty: number; unitPrice: number }[] = [];

        for (const reqItem of validReqs) {
          const reqQty = Math.round(Number(reqItem.qty) || 0);
          if (reqQty <= 0) continue;
          const matchIdx =
            typeof reqItem.lineIndex === 'number' && reqItem.lineIndex >= 0 && reqItem.lineIndex < purItems.length
              ? reqItem.lineIndex
              : purItems.findIndex((li) => (reqItem.productId ? li.productId === reqItem.productId : li.name === reqItem.name));
          if (matchIdx < 0) {
            throw new Error(`الصنف "${reqItem.name}" غير موجود في فاتورة الشراء.`);
          }
          const line = purItems[matchIdx];
          const alreadyRet = Number(line.returnedQty || 0);
          const available = Math.max(0, Number(line.qty || 0) - alreadyRet);
          if (reqQty > available) {
            throw new Error(`الكمية المطلوبة أكبر من المتاح للمرتجع (المتاح: ${available})`);
          }
          purItems[matchIdx] = { ...line, returnedQty: alreadyRet + reqQty };
          const isolatedUnitCost = purchaseFin?.purchaseUnitCosts?.[matchIdx];
          const legacyUnitCost = Number(line.unitPrice);
          if (!(typeof isolatedUnitCost === 'number' && Number.isFinite(isolatedUnitCost)) && !(Number.isFinite(legacyUnitCost) && legacyUnitCost > 0)) {
            throw new Error(`لا توجد تكلفة شراء تاريخية مسجلة للصنف "${line.name}" — لن يُحسب المرتجع بصفر.`);
          }
          resolvedItems.push({
            productId: line.productId,
            sku: line.sku || '',
            name: line.name,
            qty: reqQty,
            unitPrice: typeof isolatedUnitCost === 'number' && Number.isFinite(isolatedUnitCost)
              ? Math.max(0, isolatedUnitCost)
              : legacyUnitCost,
          });
        }

        if (resolvedItems.length === 0) {
          throw new Error('لم يتم تحديد أي كمية صالحة لمرتجع الشراء.');
        }

        const totalRefund = roundMoney(resolvedItems.reduce((sum, i) => sum + i.qty * i.unitPrice, 0));
        const allocation = allocateInvoiceReturn({
          invoiceTotal: freshPur.invoiceTotal ?? totalRefund,
          netPaidAmount: freshPur.amount || 0,
          returnedValueTotal: freshPur.returnedValueTotal || 0,
          refundValue: totalRefund,
          refundMode,
        });
        const effectiveSupplierId = freshPur.supplierId || matchedSupplier?.id;
        if (allocation.balanceReduction > 0 && !effectiveSupplierId) {
          throw new Error('يوجد جزء آجل من مرتجع الشراء ولا يوجد مورد مسجل لخصمه من حسابه.');
        }

        // Read products & supplier before writes
        const deductMap = new Map<string, number>();
        resolvedItems.forEach((li) => {
          if (li.productId) {
            deductMap.set(li.productId, (deductMap.get(li.productId) || 0) + li.qty);
          }
        });
        const prodSnaps: { ref: ReturnType<typeof doc>; data: Product; subQty: number; currentCost?: number }[] = [];
        for (const [pid, subQty] of deductMap.entries()) {
          const pRef = doc(db, 'products', pid);
          const pSnap = await transaction.get(pRef);
          const finSnap = await transaction.get(doc(db, 'productFinancials', pid));
          const currentCost = finSnap.exists()
            ? Math.max(0, Number((finSnap.data() as { costPrice?: number }).costPrice) || 0)
            : undefined;
          if (pSnap.exists()) {
            const pData = pSnap.data() as Product;
            if (!pData.isService) {
              if (Number(pData.qty || 0) < subQty) {
                throw new Error(`الكمية المتاحة بالمخزن للصنف "${pData.name}" (${pData.qty}) أقل من كمية المرتجع المطلوبة (${subQty}).`);
              }
              prodSnaps.push({ ref: pRef, data: pData, subQty, currentCost });
            }
          }
        }

        let supRef: ReturnType<typeof doc> | null = null;
        let freshSupBalance = 0;
        if (allocation.balanceReduction > 0 && effectiveSupplierId) {
          supRef = doc(db, 'customers', effectiveSupplierId);
          const sSnap = await transaction.get(supRef);
          if (!sSnap.exists()) {
            throw new Error('لم يتم العثور على حساب المورد.');
          }
          freshSupBalance = Number((sSnap.data() as Customer).balance || 0);
        }

        const allReturned =
          purItems.length > 0 && purItems.every((li) => Number(li.returnedQty || 0) >= Number(li.qty || 0));
        const nextReturnStatus: Transaction['returnStatus'] = allReturned ? 'returned' : 'partial_returned';

        transaction.update(purRef, {
          // Never rewrite legacy purchase unit costs / priorCostPrice on the
          // public invoice; resolvedItems keeps the real values only for the
          // refund math and the isolated transactionFinancials doc.
          items: publicTransactionLineItems(purItems as unknown as Record<string, unknown>[], true),
          returnStatus: nextReturnStatus,
          amount: allocation.nextNetPaid,
          returnedValueTotal: allocation.nextReturnedValueTotal,
          ...legacySensitiveDeletePatch('transactions'),
        });

        for (const ps of prodSnaps) {
          const nextQty = Math.max(0, Number(ps.data.qty || 0) - ps.subQty);
          const patch: Record<string, unknown> = { qty: increment(-ps.subQty), ...legacySensitiveDeletePatch('products'), updatedAt: ts };
          if (nextQty <= 0 && ps.data.showInStore) {
            patch.showInStore = false;
            transaction.delete(doc(db, 'publicStoreItems', ps.ref.id));
          }
          transaction.update(ps.ref, patch);
          if (typeof ps.currentCost === 'number') {
            const removedValue = resolvedItems
              .filter((li) => li.productId === ps.ref.id)
              .reduce((sum, li) => sum + li.qty * li.unitPrice, 0);
            const currentQty = Number(ps.data.qty || 0);
            const nextCost = currentQty > ps.subQty
              ? Math.max(0, roundMoney((currentQty * ps.currentCost - removedValue) / (currentQty - ps.subQty)))
              : ps.currentCost;
            transaction.set(doc(db, 'productFinancials', ps.ref.id), {
              ownerId: u.uid,
              costPrice: nextCost,
              updatedAt: ts,
            }, { merge: true });
          }
        }

        if (supRef && allocation.balanceReduction > 0) {
          transaction.update(supRef, {
            balance: increment(allocation.balanceReduction),
          });
        }

        const summaryText = resolvedItems.map((i) => `${i.name} (×${i.qty})`).join('، ');
        const txPayload: Omit<Transaction, 'id'> = {
          ownerId: u.uid,
          refNo: operationCode('PRET-', operationId),
          type: 'purchase',
          direction: 'in',
          walletName,
          amount: allocation.cashRefund,
          fee: 0,
          partyName: matchedSupplier?.name || freshPur.partyName || 'مورد',
          category: allocation.creditDeduction > 0 && allocation.cashRefund > 0
            ? 'مرتجع شراء (خصم مديونية + نقدي)'
            : allocation.creditDeduction > 0
              ? 'مرتجع شراء (خصم من حساب المورد)'
              : 'مرتجع شراء نقدي',
          note: `${note ? `${sanitizeTransactionNote(note, true) || ''} — ` : ''}مرتجع شراء من ${freshPur.refNo}: ${summaryText} = ${totalRefund.toLocaleString('en-US')} ${cur}`.slice(0, 480),
          items: resolvedItems.slice(0, 100).map((li) => ({ ...li, unitPrice: 0 })),
          invoiceTotal: totalRefund,
          originalRefNo: freshPur.refNo,
          originalTransactionId: freshPur.id,
          ...(effectiveSupplierId ? { supplierId: effectiveSupplierId } : {}),
          ...(isValidOperationId(operationId) ? { operationId } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        };
        transaction.set(retTxRef, txPayload);
        if (canWriteCostsSessionFlag) {
          transaction.set(doc(db, 'transactionFinancials', retTxRef.id), {
            ownerId: u.uid,
            costTotal: -totalRefund,
            purchaseUnitCosts: resolvedItems.slice(0, 100).map((li) => li.unitPrice),
            lineProductIds: resolvedItems.slice(0, 100).map((li) => li.productId || ''),
            updatedAt: ts,
          });
        }
        return { id: retTxRef.id, ...txPayload } as Transaction;
      });

      pushToast(`تم إصدار فاتورة مرتجع شراء ${createdTx.refNo} بنجاح`, 'warning');
      return createdTx;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('الكمية') || msg.includes('فاتورة') || msg.includes('مورد')) {
        pushToast(msg, 'error');
        return null;
      }
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
      return null;
    }
  };

  const voidTransaction: StoreContextValue['voidTransaction'] = async (id, reason) => {
    const u = await ensureUser();
    if (!u) return false;
    const cleanReason = String(reason || '').trim().slice(0, 280);
    if (!cleanReason) {
      pushToast('يرجى كتابة سبب إلغاء الحركة المالية.', 'warning');
      return false;
    }
    const ts = nowIso();
    const actorName = getActorDisplayName();
    const txRef = doc(db, 'transactions', id);
    const localTarget = transactions.find((t) => t.id === id);
    const pairLocal =
      localTarget &&
      localTarget.type === 'transfer' &&
      (localTarget.refNo.endsWith('-OUT') || localTarget.refNo.endsWith('-IN'))
        ? transactions.find(
            (t) =>
              t.id !== id &&
              t.refNo ===
                (localTarget.refNo.endsWith('-OUT')
                  ? `${localTarget.refNo.slice(0, -4)}-IN`
                  : `${localTarget.refNo.slice(0, -3)}-OUT`)
          )
        : undefined;

    try {
      // Firestore's web SDK transactions support document reads, not query reads.
      // Discover matching salary ledger refs first, then re-read each ref atomically below.
      const salaryMovementRefs = localTarget?.type === 'salary' && localTarget.staffId
        ? (await getDocs(query(
            collection(db, 'staffMovements'),
            where('ownerId', '==', u.uid),
            where('transactionRefNo', '==', localTarget.refNo)
          ))).docs.map((movementDoc) => movementDoc.ref)
        : [];
      await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(txRef);
        if (!snap.exists()) {
          throw new Error('لم يتم العثور على الحركة المالية.');
        }
        const orig = snap.data() as Omit<Transaction, 'id'>;
        if (orig.voided) {
          throw new Error('هذه الحركة المالية ملغاة مسبقاً.');
        }
        if (orig.reversesRefNo) {
          throw new Error('لا يمكن إلغاء قيد عكسي.');
        }
        if (['sale', 'purchase', 'sale_return', 'purchase_return', 'installment'].includes(orig.type)) {
          throw new Error(
            'لا يمكن إلغاء هذه الحركة من الخزينة وحدها لأنها مرتبطة بمخزون أو رصيد عميل/مورد أو حالة فاتورة. نفّذ المرتجع أو التعديل من شاشة الفواتير/الأقساط لعكس جميع الآثار معاً.'
          );
        }

        const pairRef = pairLocal ? doc(db, 'transactions', pairLocal.id) : null;
        const pairSnap = pairRef ? await transaction.get(pairRef) : null;
        const pairOrig = pairSnap?.exists() ? (pairSnap.data() as Omit<Transaction, 'id'>) : null;
        const partyId = orig.customerId || orig.supplierId;
        let partyExists = false;
        if (orig.type === 'debt_payment' && partyId) {
          const partySnap = await transaction.get(doc(db, 'customers', partyId));
          partyExists = partySnap.exists();
          if (!partyExists) throw new Error('حساب الطرف المرتبط بالسند غير موجود — لن يُلغى السند جزئياً.');
        }
        const allocationDocs: { id: string; amountToReverse: number; isSale: boolean }[] = [];
        if (orig.type === 'debt_payment' && Array.isArray(orig.allocations)) {
          for (const allocation of orig.allocations) {
            const isSale = Boolean(orig.customerId);
            const allocationRef = doc(db, isSale ? 'sales' : 'transactions', allocation.id);
            const allocationSnap = await transaction.get(allocationRef);
            if (!allocationSnap.exists()) {
              throw new Error('فاتورة مخصصة على السند غير موجودة — لن يُلغى السند جزئياً.');
            }
            // Returns or later adjustments may already have reduced the applied
            // amount. Reverse only what is still recorded as paid; never drive
            // an invoice/payment below zero when the original receipt is voided.
            const allocationData = allocationSnap.data();
            const currentApplied = Math.max(
              0,
              Number(isSale ? allocationData.paidAmount : allocationData.amount) || 0
            );
            allocationDocs.push({
              id: allocation.id,
              amountToReverse: roundMoney(Math.min(
                Math.max(0, Number(allocation.amount) || 0),
                currentApplied
              )),
              isSale,
            });
          }
        }

        const salaryMovementSnaps = [];
        if (orig.type === 'salary' && orig.staffId) {
          for (const movementRef of salaryMovementRefs) {
            const movementSnap = await transaction.get(movementRef);
            if (
              movementSnap.exists() &&
              movementSnap.data().ownerId === u.uid &&
              movementSnap.data().transactionRefNo === orig.refNo &&
              movementSnap.data().staffId === orig.staffId
            ) {
              salaryMovementSnaps.push(movementSnap);
            }
          }
        }

        if (orig.type === 'debt_payment' && partyId && partyExists) {
          const balanceDelta = typeof orig.balanceDelta === 'number'
            ? orig.balanceDelta
            : orig.direction === 'in' ? -orig.amount : orig.amount;
          transaction.update(doc(db, 'customers', partyId), { balance: increment(-balanceDelta) });
          for (const allocation of allocationDocs) {
            if (allocation.amountToReverse <= 0) continue;
            if (allocation.isSale) {
              transaction.update(doc(db, 'sales', allocation.id), {
                paidAmount: increment(-allocation.amountToReverse),
              });
            } else {
              transaction.update(doc(db, 'transactions', allocation.id), {
                amount: increment(-allocation.amountToReverse),
              });
            }
          }
        }
        // Keep the original salary movement for audit history, but mark it
        // voided in the same Firestore transaction as the treasury reversal.
        salaryMovementSnaps.forEach((movementDoc) => {
          transaction.update(movementDoc.ref, {
            voided: true,
            voidedAt: ts,
            voidedBy: actorName,
            voidReason: cleanReason,
          });
        });
        const voidRefNo = generateCode('VOID-');
        transaction.update(txRef, {
          voided: true,
          voidedAt: ts,
          voidedBy: actorName,
          voidReason: cleanReason,
          voidRefNo,
        });

        const revRef = doc(collection(db, 'transactions'));
        transaction.set(revRef, {
          ownerId: u.uid,
          refNo: voidRefNo,
          type: orig.type,
          direction: orig.direction === 'in' ? 'out' : 'in',
          walletName: orig.walletName,
          amount: orig.amount,
          fee: orig.fee || 0,
          partyName: orig.partyName,
          category: `قيد عكسي لإلغاء (${orig.category || orig.refNo})`.slice(0, 78),
          note: `إلغاء الحركة ${orig.refNo} — السبب: ${cleanReason} — بواسطة: ${actorName}`.slice(0, 480),
          reversesRefNo: orig.refNo,
          originalRefNo: orig.refNo,
          ...(orig.customerId ? { customerId: orig.customerId } : {}),
          ...(orig.supplierId ? { supplierId: orig.supplierId } : {}),
          ...(Array.isArray(orig.allocations) ? { allocations: orig.allocations } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        });

        if (pairRef && pairOrig && !pairOrig.voided) {
          const pairVoidRefNo = generateCode('VOID-');
          transaction.update(pairRef, {
            voided: true,
            voidedAt: ts,
            voidedBy: actorName,
            voidReason: cleanReason,
            voidRefNo: pairVoidRefNo,
          });
          const pairRevRef = doc(collection(db, 'transactions'));
          transaction.set(pairRevRef, {
            ownerId: u.uid,
            refNo: pairVoidRefNo,
            type: pairOrig.type,
            direction: pairOrig.direction === 'in' ? 'out' : 'in',
            walletName: pairOrig.walletName,
            amount: pairOrig.amount,
            fee: pairOrig.fee || 0,
            partyName: pairOrig.partyName,
            category: `قيد عكسي لإلغاء تحويل (${pairOrig.refNo})`.slice(0, 78),
            note: `إلغاء طرف التحويل ${pairOrig.refNo} — السبب: ${cleanReason} — بواسطة: ${actorName}`.slice(0, 480),
            reversesRefNo: pairOrig.refNo,
            originalRefNo: pairOrig.refNo,
            createdByName: actorName,
            createdAt: ts,
          });
        }
        transaction.set(
          doc(collection(db, 'auditLogs')),
          auditDoc(
            u.uid,
            actorName,
            'إلغاء سند صرف/قبض',
            'transaction',
            orig.refNo,
            `المبلغ ${orig.amount} / الطرف ${orig.partyName || ''} / الخزنة ${orig.walletName}`,
            `عكس ${voidRefNo} — السبب: ${cleanReason}`,
            ts
          )
        );
      });
      pushToast('تم إلغاء الحركة المالية وإنشاء قيد عكسي بنجاح', 'info');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('ملغاة') || msg.includes('عكسي') || msg.includes('الحركة')) {
        pushToast(msg, 'warning');
        return false;
      }
      handleFirestoreError(err, OperationType.UPDATE, `transactions/${id}`);
      return false;
    }
  };

  const voidPurchaseInvoice: StoreContextValue['voidPurchaseInvoice'] = async (purchaseTxId, reason) => {
    const u = await ensureUser();
    if (!u) return false;
    const canVoidPurchase =
      isOwner ||
      currentAppUser?.role === 'manager' ||
      Boolean(currentAppUser?.perms?.purchases_delete);
    if (!canVoidPurchase) {
      pushToast('لا تملك صلاحية إلغاء فواتير الشراء (purchases_delete)!', 'error');
      return false;
    }
    if (!canWriteCostsSessionFlag) {
      pushToast('إلغاء فاتورة الشراء وعكس التكلفة يتطلب حساب المالك أو مدير بصلاحية تعديل التكلفة.', 'error');
      return false;
    }
    const cleanReason = reason.trim().slice(0, 290);
    if (!cleanReason) {
      pushToast('يجب كتابة سبب إلغاء فاتورة الشراء قبل التنفيذ', 'warning');
      return false;
    }
    const actorName = getActorDisplayName();
    const ts = nowIso();
    const voidRefNo = generateCode('VOID-');

    try {
      let missingSnapshotWarning = false;
      await runTransaction(db, async (trx) => {
        // 1. ALL reads FIRST
        const txRef = doc(db, 'transactions', purchaseTxId);
        const txSnap = await trx.get(txRef);
        if (!txSnap.exists()) throw new Error('فاتورة الشراء غير موجودة.');
        const purchaseData = txSnap.data() as Transaction;

        if (purchaseData.type !== 'purchase' || purchaseData.direction !== 'out') {
          throw new Error('هذا المستند ليس فاتورة شراء صادرة.');
        }
        if (purchaseData.voided) {
          throw new Error('فاتورة الشراء ملغاة مسبقاً!');
        }
        if (purchaseData.reversesRefNo || (purchaseData.refNo || '').startsWith('VOID-')) {
          throw new Error('لا يمكن إلغاء قيد عكسي.');
        }
        if (
          purchaseData.returnStatus === 'partial_returned' ||
          purchaseData.returnStatus === 'returned' ||
          (purchaseData.items || []).some((it) => (Number(it.returnedQty) || 0) > 0)
        ) {
          throw new Error('تم عمل مرتجع جزئي أو كلي على هذه الفاتورة — استخدم مرتجع شراء بدلاً من الإلغاء الكامل.');
        }

        const finSnap = await trx.get(doc(db, 'transactionFinancials', purchaseTxId));
        const purchaseFin = finSnap.exists() ? (finSnap.data() as TransactionFinancialDoc) : null;
        const purchaseItems = purchaseData.items || [];
        const qtyByProd = new Map<string, number>();
        const priorCostByProd = new Map<string, number>();
        const purchaseValueByProd = new Map<string, number>();
        purchaseItems.forEach((it, idx) => {
          if (!it.productId || (it as { isService?: boolean }).isService) return;
          const q = Math.max(0, Number(it.qty) || 0);
          if (q > 0) qtyByProd.set(it.productId, (qtyByProd.get(it.productId) || 0) + q);
          const prior = purchaseFin?.priorCostPrices?.[idx] ?? it.priorCostPrice;
          const unit = purchaseFin?.purchaseUnitCosts?.[idx] ?? (Number(it.unitPrice) > 0 ? Number(it.unitPrice) : undefined);
          if (prior === undefined || unit === undefined) {
            missingSnapshotWarning = true;
          } else {
            if (!priorCostByProd.has(it.productId)) priorCostByProd.set(it.productId, Math.max(0, Number(prior) || 0));
            purchaseValueByProd.set(it.productId, (purchaseValueByProd.get(it.productId) || 0) + q * Math.max(0, Number(unit) || 0));
          }
        });
        if (missingSnapshotWarning) {
          throw new Error('لا توجد تكلفة شراء/تكلفة سابقة تاريخية كاملة لهذه الفاتورة — لن يُلغى الشراء مع ترك متوسط تكلفة خاطئ.');
        }

        const prodSnaps = new Map<string, { exists: boolean; qty: number; name: string; isService: boolean; costPrice: number }>();
        for (const pid of qtyByProd.keys()) {
          const pSnap = await trx.get(doc(db, 'products', pid));
          const finProductSnap = await trx.get(doc(db, 'productFinancials', pid));
          const currentCost = finProductSnap.exists()
            ? Math.max(0, Number((finProductSnap.data() as { costPrice?: number }).costPrice) || 0)
            : 0;
          if (pSnap.exists()) {
            const pData = pSnap.data() as Product;
            prodSnaps.set(pid, {
              exists: true,
              qty: Math.max(0, Number(pData.qty) || 0),
              name: pData.name || pid,
              isService: Boolean(pData.isService),
              costPrice: currentCost,
            });
          } else {
            prodSnaps.set(pid, { exists: false, qty: 0, name: pid, isService: false, costPrice: currentCost });
          }
        }

        for (const [pid, needQty] of qtyByProd.entries()) {
          const info = prodSnaps.get(pid);
          if (!info || !info.exists) {
            throw new Error(`الصنف المرتبط (${pid}) غير موجود حالياً — استخدم تسوية مخزون بدلاً من الإلغاء.`);
          }
          if (info.isService) continue;
          if (info.qty < needQty) {
            throw new Error(
              `لا يمكن إلغاء الشراء لأن المخزون الحالي من "${info.name}" (${info.qty}) أقل من الكمية المطلوب خصمها (${needQty})! استخدم مرتجع شراء أو تسوية موثقة.`
            );
          }
        }

        const invTotal = Math.max(0, Number(purchaseData.invoiceTotal ?? purchaseData.amount) || 0);
        const paidAmt = Math.max(0, Number(purchaseData.amount) || 0);
        const remainingDebt = Math.max(0, roundMoney(invTotal - (purchaseData.returnedValueTotal || 0) - paidAmt));

        const matchedSupplier = remainingDebt > 0
          ? (purchaseData.supplierId
              ? customers.find((c) => c.id === purchaseData.supplierId)
              : customers.find(
                  (c) =>
                    c.kind === 'supplier' &&
                    c.name.trim().toLowerCase() === String(purchaseData.partyName || '').trim().toLowerCase()
                ))
          : undefined;
        if (remainingDebt > 0 && !matchedSupplier) {
          throw new Error('يوجد دين متبقٍ على فاتورة الشراء ولا يمكن تحديد المورد بثقة — اربط الفاتورة بمورد قبل الإلغاء.');
        }
        let supplierExists = false;
        if (matchedSupplier) {
          const sSnap = await trx.get(doc(db, 'customers', matchedSupplier.id));
          supplierExists = sSnap.exists();
        }

        const depletedStoreIds: string[] = [];
        // 2. ALL writes AFTER reads complete
        for (const [pid, subQty] of qtyByProd.entries()) {
          const info = prodSnaps.get(pid);
          if (info?.isService) continue;
          const nextQty = Math.max(0, (info?.qty || 0) - subQty);
          const prodUpdate: Record<string, unknown> = {
            qty: increment(-subQty),
            ...legacySensitiveDeletePatch('products'),
            updatedAt: ts,
          };
          if (nextQty <= 0) {
            prodUpdate.showInStore = false;
            depletedStoreIds.push(pid);
          }
          trx.update(doc(db, 'products', pid), prodUpdate);
          if (priorCostByProd.has(pid) && canWriteCostsSessionFlag) {
            const currentQty = info?.qty || 0;
            const currentCost = info?.costPrice || 0;
            const removedValue = purchaseValueByProd.get(pid) || 0;
            const nextCost = currentQty > subQty
              ? Math.max(0, roundMoney((currentQty * currentCost - removedValue) / (currentQty - subQty)))
              : Math.max(0, Number(priorCostByProd.get(pid)) || 0);
            trx.set(doc(db, 'productFinancials', pid), {
              ownerId: u.uid,
              costPrice: nextCost,
              updatedAt: ts,
            }, { merge: true });
          }
        }

        if (matchedSupplier && supplierExists && remainingDebt > 0) {
          trx.update(doc(db, 'customers', matchedSupplier.id), {
            balance: increment(remainingDebt),
          });
        }

        trx.update(txRef, {
          voided: true,
          voidedAt: ts,
          voidedBy: actorName,
          voidReason: cleanReason,
          voidRefNo,
        });

        const revRef = doc(collection(db, 'transactions'));
        const revPayload: Omit<Transaction, 'id'> = {
          ownerId: u.uid,
          refNo: voidRefNo,
          type: 'purchase',
          direction: 'in',
          walletName: purchaseData.walletName || activeWallets[0] || 'خزينة المحل',
          amount: paidAmt,
          fee: 0,
          partyName: purchaseData.partyName || 'مورد',
          category: 'قيد عكسي لإلغاء شراء',
          note: `قيد عكسي لإلغاء فاتورة الشراء ${purchaseData.refNo} — السبب: ${cleanReason}`.slice(0, 490),
          invoiceTotal: invTotal,
          originalRefNo: purchaseData.refNo,
          originalTransactionId: purchaseTxId,
          ...(purchaseData.supplierId ? { supplierId: purchaseData.supplierId } : matchedSupplier ? { supplierId: matchedSupplier.id } : {}),
          reversesRefNo: purchaseData.refNo,
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        };
        trx.set(revRef, revPayload);
        if (canWriteCostsSessionFlag) {
          trx.set(doc(db, 'transactionFinancials', revRef.id), {
            ownerId: u.uid,
            costTotal: -invTotal,
            lineProductIds: purchaseItems.map((it) => it.productId || ''),
            updatedAt: ts,
          });
        }

        const auditRef = doc(collection(db, 'auditLogs'));
        trx.set(auditRef, {
          ownerId: u.uid,
          actorName,
          entityType: 'transaction',
          entityRef: String(purchaseData.refNo || '').slice(0, 120),
          action: 'إلغاء فاتورة شراء',
          beforeSummary: `إجمالي ${invTotal} / مدفوع ${paidAmt} / متبقٍ ${remainingDebt}`.slice(0, 290),
          afterSummary: `عكس ${voidRefNo} — السبب: ${cleanReason}`.slice(0, 290),
          createdAt: ts,
        });
        depletedStoreIds.forEach((pid) => {
          trx.delete(doc(db, 'publicStoreItems', pid));
        });
      });

      if (false) {
        pushToast('', 'warning');
      } else {
        pushToast(`تم إلغاء فاتورة الشراء بقيد عكسي ${voidRefNo} وعكس المخزون ورصيد المورد والخزينة!`, 'success');
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg) {
        pushToast(msg, 'error');
        return false;
      }
      handleFirestoreError(err, OperationType.UPDATE, `transactions/${purchaseTxId}`);
      return false;
    }
  };

  const deleteTransaction = async (id: string) => {
    await voidTransaction(id, 'إلغاء حركة مالية');
  };

  const addStaffMovement: StoreContextValue['addStaffMovement'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return false;
    if (!isOwner && currentAppUser?.role !== 'manager') {
      pushToast('حركات الموظفين مقصورة على المالك أو المدير.', 'error');
      return false;
    }
    const cleanAmount = roundMoney(Number(payload.amount) || 0);
    if (cleanAmount <= 0 || payload.kind === 'salary') {
      pushToast('أدخل مبلغاً موجباً لحركة السلفة/الخصم.', 'warning');
      return false;
    }
    const movementRef = operationDocRef('staffMovements', 'staffmov', payload.operationId);
    const ts = nowIso();
    const actorName = getActorDisplayName();
    try {
      const created = await runTransaction(db, async (transaction) => {
        if (isValidOperationId(payload.operationId)) {
          const existing = await transaction.get(movementRef);
          if (existing.exists()) return false;
        }
        const staffSnap = await transaction.get(doc(db, 'staff', payload.staffId));
        if (!staffSnap.exists()) throw new Error('الموظف غير موجود.');
        const member = staffSnap.data() as StaffMember;
        const field = payload.kind.startsWith('advance') ? 'withdrawals' : 'deductions';
        const isReversal = payload.kind.endsWith('_reversal');
        const current = Math.max(0, Number(member[field]) || 0);
        if (isReversal && cleanAmount > current) {
          throw new Error('قيمة العكس أكبر من الرصيد الحالي للسلف/الخصومات.');
        }
        transaction.update(doc(db, 'staff', payload.staffId), {
          [field]: increment(isReversal ? -cleanAmount : cleanAmount),
        });
        transaction.set(movementRef, {
          ownerId: u.uid,
          staffId: payload.staffId,
          staffName: member.name,
          kind: payload.kind,
          amount: cleanAmount,
          note: String(payload.note || '').trim().slice(0, 490),
          ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        });
        transaction.set(
          operationDocRef('auditLogs', 'staffmov', payload.operationId),
          auditDoc(
            u.uid,
            actorName,
            'حركة موظف',
            'staff',
            member.name,
            `${field === 'withdrawals' ? 'السلف' : 'الخصومات'} قبل الحركة ${current}`,
            `${payload.kind} بمبلغ ${cleanAmount}${payload.note ? ` — ${String(payload.note).trim().slice(0, 160)}` : ''}`,
            ts
          )
        );
        return true;
      });
      if (created) pushToast('تم تسجيل حركة الموظف في السجل', 'success');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg) pushToast(msg, 'error');
      handleFirestoreError(err, OperationType.UPDATE, `staff/${payload.staffId}`);
      return false;
    }
  };

  const payStaffSalary: StoreContextValue['payStaffSalary'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return false;
    if (!isOwner && currentAppUser?.role !== 'manager') {
      pushToast('صرف الرواتب مقصور على المالك أو المدير.', 'error');
      return false;
    }
    const cleanAmount = roundMoney(Number(payload.amount) || 0);
    if (cleanAmount <= 0 || !payload.walletName) {
      pushToast('أدخل مبلغ راتب موجباً واختر الخزينة.', 'warning');
      return false;
    }
    const txRef = operationDocRef('transactions', 'salary', payload.operationId);
    const movementRef = operationDocRef('staffMovements', 'salary', payload.operationId);
    const refNo = operationCode('SAL-', payload.operationId);
    const ts = nowIso();
    const actorName = getActorDisplayName();
    try {
      const created = await runTransaction(db, async (transaction) => {
        if (isValidOperationId(payload.operationId)) {
          const existing = await transaction.get(txRef);
          if (existing.exists()) return false;
        }
        const staffSnap = await transaction.get(doc(db, 'staff', payload.staffId));
        if (!staffSnap.exists()) throw new Error('الموظف غير موجود.');
        const member = staffSnap.data() as StaffMember;
        transaction.set(txRef, {
          ownerId: u.uid,
          refNo,
          type: 'salary',
          direction: 'out',
          walletName: String(payload.walletName).slice(0, 80),
          amount: cleanAmount,
          fee: 0,
          partyName: member.name,
          category: 'رواتب وعمولات',
          note: String(payload.note || `صرف راتب ${member.name}`).trim().slice(0, 490),
          staffId: payload.staffId,
          ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        });
        transaction.set(movementRef, {
          ownerId: u.uid,
          staffId: payload.staffId,
          staffName: member.name,
          kind: 'salary',
          amount: cleanAmount,
          note: String(payload.note || '').trim().slice(0, 490),
          ...(payload.period ? { period: String(payload.period).slice(0, 16) } : {}),
          transactionRefNo: refNo,
          ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
          createdByName: actorName,
          createdByUid: u.uid,
          createdAt: ts,
        });
        transaction.set(
          operationDocRef('auditLogs', 'salary', payload.operationId),
          auditDoc(
            u.uid,
            actorName,
            'صرف راتب موظف',
            'staff',
            member.name,
            '',
            `صرف ${cleanAmount} من ${payload.walletName} بسند ${refNo}${payload.period ? ` عن فترة ${payload.period}` : ''}`,
            ts
          )
        );
        return true;
      });
      if (created) pushToast(`تم صرف راتب ${cleanAmount} وتسجيله على الموظف والخزينة`, 'success');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg) pushToast(msg, 'error');
      handleFirestoreError(err, OperationType.CREATE, 'transactions');
      return false;
    }
  };

  const addStaff = async (payload: Omit<StaffMember, 'id' | 'ownerId' | 'createdAt'>) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await addDoc(collection(db, 'staff'), {
        ...stripSensitivePublicFields(payload as unknown as Record<string, unknown>),
        ownerId: u.uid,
        createdAt: nowIso(),
      });
      pushToast(`تمت إضافة "${payload.name}" للفريق`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'staff');
    }
  };

  const updateStaff = async (id: string, patch: Partial<StaffMember>) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      const { id: _id, ownerId: _o, ...rest } = patch;
      await updateDoc(doc(db, 'staff', id), stripSensitivePublicFields(rest as Record<string, unknown>));
      pushToast('تم تحديث بيانات الموظف', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `staff/${id}`);
    }
  };

  const deleteStaff = async (id: string) => {
    const u = await ensureUser();
    if (!u) return;
    const member = staff.find((item) => item.id === id);
    if (!member) return;
    try {
      // Keep payroll, advances, deductions and audit history attached to the staff record.
      await updateDoc(doc(db, 'staff', id), {
        active: false,
        archivedAt: nowIso(),
        archivedBy: u.uid,
      });
      pushToast(`تم إيقاف الموظف «${member.name}» مع الاحتفاظ بكل سجلاته وحركاته`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `staff/${id}`);
    }
  };

  const transferBetweenWallets: StoreContextValue['transferBetweenWallets'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return false;
    const isOwnerNow = Boolean(user && workspaceOwnerIdRef.current && user.uid === workspaceOwnerIdRef.current);
    const forcedTarget = !isOwnerNow ? (currentAppUser?.forcedTransferTargetWallet || '').trim() : '';
    const effectiveTo = forcedTarget || payload.toWallet;
    const amount = Math.max(0, Number(payload.amount) || 0);
    const fee = Math.max(0, Number(payload.fee) || 0);
    if (amount <= 0 || !payload.fromWallet || !effectiveTo || payload.fromWallet === effectiveTo) {
      pushToast('اختر خزينتين مختلفتين وأدخل مبلغاً صحيحاً', 'warning');
      return false;
    }
    const sourceBalance = computeWalletBalance(payload.fromWallet, transactions).balance;
    if (sourceBalance + 0.01 < amount + fee) {
      pushToast(`رصيد خزينة "${payload.fromWallet}" الحالي لا يكفي للتحويل والرسوم.`, 'error');
      return false;
    }
    const ts = nowIso();
    const refBase = operationCode('TRF-', payload.operationId);
    const cur = getActiveCurrencySymbol();
    try {
      const outRef = operationDocRef('transactions', 'trfout', payload.operationId);
      const inRef = operationDocRef('transactions', 'trfin', payload.operationId);
      if (isValidOperationId(payload.operationId)) {
        const existing = await getDoc(outRef);
        if (existing.exists()) return true;
      }
      const createdTransfer = await runTransaction(db, async (transaction) => {
      if (isValidOperationId(payload.operationId)) {
        const existingTx = await transaction.get(outRef);
        if (existingTx.exists()) return false;
      }
      const batch = transaction as unknown as ReturnType<typeof writeBatch>;
      batch.set(outRef, {
        ownerId: u.uid,
        refNo: `${refBase}-OUT`,
        type: 'transfer',
        direction: 'out',
        walletName: payload.fromWallet,
        amount,
        fee,
        partyName: effectiveTo,
        category: 'تحويل بين الخزائن',
        note: payload.note || `تحويل صادر إلى ${effectiveTo}`,
        ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
        createdByName: getActorDisplayName(),
        createdByUid: u.uid,
        createdAt: ts,
      });
      batch.set(inRef, {
        ownerId: u.uid,
        refNo: `${refBase}-IN`,
        type: 'transfer',
        direction: 'in',
        walletName: effectiveTo,
        amount,
        fee: 0,
        partyName: payload.fromWallet,
        category: 'تحويل بين الخزائن',
        note: payload.note || `تحويل وارد من ${payload.fromWallet}`,
        ...(isValidOperationId(payload.operationId) ? { operationId: payload.operationId } : {}),
        createdByName: getActorDisplayName(),
        createdByUid: u.uid,
        createdAt: ts,
      });
      return true;
      });
      if (createdTransfer) pushToast(`تم تحويل ${amount.toLocaleString('en-US')} ${cur} من "${payload.fromWallet}" إلى "${effectiveTo}"`, 'success');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
      return false;
    }
  };

  const createAppUser: StoreContextValue['createAppUser'] = async (payload) => {
    if (!auth.currentUser || !workspaceOwnerIdRef.current || auth.currentUser.uid !== workspaceOwnerIdRef.current) {
      pushToast('فقط مدير ومالك المؤسسة يمكنه إنشاء حسابات مستخدمين جديدة.', 'error');
      return false;
    }
    const ownerId = workspaceOwnerIdRef.current;
    let rollbackAuth: (() => Promise<void>) | null = null;
    try {
      const cleanPin = payload.pin ? normalizePinDigits(payload.pin) : '';
      if (payload.pin && payload.pin.trim() !== '' && !isValidFourDigitPin(cleanPin)) {
        pushToast('رمز الـ PIN السريع يجب أن يتكون من 4 أرقام بالضبط.', 'warning');
        return false;
      }
      const hashedPin = cleanPin ? await hashQuickPin(cleanPin) : { pinHash: '', pinSalt: '' };
      const { uid, email, username, rollback } = await provisionStaffAuthUser(payload.username, payload.password);
      rollbackAuth = rollback;
      const linkedStaff = staff.find((s) => s.id === payload.staffId);
      const ts = nowIso();
      const docData: Omit<AppUser, 'id'> = {
        uid,
        ownerId,
        username,
        email,
        displayName: (payload.displayName.trim() || linkedStaff?.name || username).slice(0, 120),
        staffId: linkedStaff ? linkedStaff.id : '',
        staffName: linkedStaff ? linkedStaff.name : '',
        role: payload.role,
        allowedTabs: payload.allowedTabs.length ? payload.allowedTabs : DEFAULT_ROLE_TABS[payload.role],
        canViewCosts: Boolean(payload.canViewCosts),
        canEditCosts: payload.role === 'manager' ? Boolean(payload.canEditCosts) : false,
        defaultWallet: (payload.defaultWallet || '').slice(0, 80),
        maxDiscountPercent: Math.min(100, Math.max(0, Number(payload.maxDiscountPercent ?? 100) || 0)),
        maxDiscountAmount: Math.max(0, Number(payload.maxDiscountAmount ?? 0) || 0),
        canEditSalePrice: payload.canEditSalePrice !== false,
        allowCreditSale: payload.allowCreditSale !== false,
        todaySalesOnly: Boolean(payload.todaySalesOnly),
        editTodaySalesOnly: Boolean(payload.editTodaySalesOnly),
        hideTreasuryBalance: Boolean(payload.hideTreasuryBalance),
        hideCustomerBalances: Boolean(payload.hideCustomerBalances),
        canManageProgram: Boolean(payload.canManageProgram),
        canBackup: Boolean(payload.canBackup),
        canRestoreBackup: false,
        canEditInvoiceNumbers: Boolean(payload.canEditInvoiceNumbers),
        canEditDateTime: Boolean(payload.canEditDateTime),
        canSendEInvoices: Boolean(payload.canSendEInvoices),
        allowedWarehouses: Array.isArray(payload.allowedWarehouses)
          ? payload.allowedWarehouses.slice(0, 50)
          : [],
        allowedWallets: Array.isArray(payload.allowedWallets)
          ? payload.allowedWallets.slice(0, 50)
          : [],
        forcedTransferTargetWallet: (payload.forcedTransferTargetWallet || '').slice(0, 80),
        perms: { ...(payload.perms || {}), allowSellUnavailableQty: payload.role === 'manager' ? Boolean(payload.perms?.allowSellUnavailableQty) : false },
        pinHash: hashedPin.pinHash,
        pinSalt: hashedPin.pinSalt,
        active: payload.active !== false,
        createdAt: ts,
      };
      const batch = writeBatch(db);
      batch.set(doc(db, 'appUsers', uid), docData);
      if (linkedStaff) {
        batch.update(doc(db, 'staff', linkedStaff.id), {
          linkedUserId: uid,
          linkedUsername: username,
        });
      }
      await batch.commit();
      rollbackAuth = null;
      await finalizeStaffProvisioning();
      pushToast(`تم إنشاء حساب المستخدم "@${username}"${linkedStaff ? ` وربطه بالموظف "${linkedStaff.name}"` : ''} بنجاح!`, 'success');
      return true;
    } catch (err) {
      if (rollbackAuth) {
        try {
          await rollbackAuth();
        } catch {
          // best-effort rollback
        }
      }
      const msg = err instanceof Error ? err.message : 'تعذّر إنشاء حساب المستخدم';
      pushToast(msg, 'error');
      return false;
    }
  };

  const updateAppUser: StoreContextValue['updateAppUser'] = async (userId, patch) => {
    if (!auth.currentUser || !workspaceOwnerIdRef.current || auth.currentUser.uid !== workspaceOwnerIdRef.current) {
      pushToast('فقط مدير المؤسسة يمكنه تعديل حسابات المستخدمين.', 'error');
      return;
    }
    const existing = appUsers.find((a) => a.id === userId);
    if (!existing) return;
    try {
      const batch = writeBatch(db);
      const updatePayload: Record<string, unknown> = {};
      if (patch.displayName !== undefined) updatePayload.displayName = patch.displayName.trim().slice(0, 120) || existing.displayName;
      if (patch.role !== undefined) updatePayload.role = patch.role;
      if (patch.allowedTabs !== undefined && patch.allowedTabs.length > 0) {
        updatePayload.allowedTabs = patch.allowedTabs;
      }
      if (patch.canViewCosts !== undefined) updatePayload.canViewCosts = patch.canViewCosts;
      const effectiveRole = patch.role ?? existing.role;
      if (patch.canEditCosts !== undefined) {
        updatePayload.canEditCosts = effectiveRole === 'manager' ? Boolean(patch.canEditCosts) : false;
      } else if (patch.role !== undefined && patch.role !== 'manager') {
        updatePayload.canEditCosts = false;
      }
      if (patch.defaultWallet !== undefined) updatePayload.defaultWallet = patch.defaultWallet.slice(0, 80);
      if (patch.maxDiscountPercent !== undefined) {
        updatePayload.maxDiscountPercent = Math.min(100, Math.max(0, Number(patch.maxDiscountPercent) || 0));
      }
      if (patch.maxDiscountAmount !== undefined) {
        updatePayload.maxDiscountAmount = Math.max(0, Number(patch.maxDiscountAmount) || 0);
      }
      if (patch.canEditSalePrice !== undefined) updatePayload.canEditSalePrice = patch.canEditSalePrice;
      if (patch.allowCreditSale !== undefined) updatePayload.allowCreditSale = patch.allowCreditSale;
      if (patch.todaySalesOnly !== undefined) updatePayload.todaySalesOnly = patch.todaySalesOnly;
      if (patch.editTodaySalesOnly !== undefined) updatePayload.editTodaySalesOnly = patch.editTodaySalesOnly;
      if (patch.hideTreasuryBalance !== undefined) updatePayload.hideTreasuryBalance = patch.hideTreasuryBalance;
      if (patch.hideCustomerBalances !== undefined) updatePayload.hideCustomerBalances = patch.hideCustomerBalances;
      if (patch.canManageProgram !== undefined) updatePayload.canManageProgram = patch.canManageProgram;
      if (patch.canBackup !== undefined) updatePayload.canBackup = patch.canBackup;
      if (patch.canRestoreBackup !== undefined) updatePayload.canRestoreBackup = false;
      if (patch.canEditInvoiceNumbers !== undefined) updatePayload.canEditInvoiceNumbers = patch.canEditInvoiceNumbers;
      if (patch.canEditDateTime !== undefined) updatePayload.canEditDateTime = patch.canEditDateTime;
      if (patch.canSendEInvoices !== undefined) updatePayload.canSendEInvoices = patch.canSendEInvoices;
      if (patch.allowedWarehouses !== undefined) updatePayload.allowedWarehouses = patch.allowedWarehouses.slice(0, 50);
      if (patch.allowedWallets !== undefined) updatePayload.allowedWallets = patch.allowedWallets.slice(0, 50);
      if (patch.forcedTransferTargetWallet !== undefined) {
        updatePayload.forcedTransferTargetWallet = patch.forcedTransferTargetWallet.slice(0, 80);
      }
      if (patch.perms !== undefined) {
        updatePayload.perms = {
          ...patch.perms,
          allowSellUnavailableQty: effectiveRole === 'manager' ? Boolean(patch.perms.allowSellUnavailableQty) : false,
        };
      } else if (patch.role !== undefined && patch.role !== 'manager' && existing.perms?.allowSellUnavailableQty) {
        updatePayload.perms = { ...(existing.perms || {}), allowSellUnavailableQty: false };
      }
      if (patch.clearPin) {
        updatePayload.pinHash = '';
        updatePayload.pinSalt = '';
      } else if (patch.pin && patch.pin.trim() !== '') {
        const cleanPin = normalizePinDigits(patch.pin);
        if (!isValidFourDigitPin(cleanPin)) {
          pushToast('رمز الـ PIN السريع يجب أن يتكون من 4 أرقام بالضبط.', 'warning');
          return;
        }
        const hashed = await hashQuickPin(cleanPin);
        updatePayload.pinHash = hashed.pinHash;
        updatePayload.pinSalt = hashed.pinSalt;
      }
      if (patch.active !== undefined) updatePayload.active = patch.active;

      if (patch.staffId !== undefined && patch.staffId !== existing.staffId) {
        if (existing.staffId) {
          const oldStaff = staff.find((s) => s.id === existing.staffId);
          if (oldStaff) {
            batch.update(doc(db, 'staff', oldStaff.id), { linkedUserId: '', linkedUsername: '' });
          }
        }
        const nextStaff = staff.find((s) => s.id === patch.staffId);
        updatePayload.staffId = nextStaff ? nextStaff.id : '';
        updatePayload.staffName = nextStaff ? nextStaff.name : '';
        if (nextStaff) {
          batch.update(doc(db, 'staff', nextStaff.id), {
            linkedUserId: userId,
            linkedUsername: existing.username,
          });
        }
      }

      batch.update(doc(db, 'appUsers', userId), updatePayload);
      await batch.commit();
      pushToast(`تم تحديث بيانات وصلاحيات "@${existing.username}" بنجاح`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `appUsers/${userId}`);
    }
  };

  const deleteAppUser: StoreContextValue['deleteAppUser'] = async (userId) => {
    if (!auth.currentUser || !workspaceOwnerIdRef.current || auth.currentUser.uid !== workspaceOwnerIdRef.current) {
      pushToast('فقط مدير المؤسسة يمكنه حذف حسابات المستخدمين.', 'error');
      return;
    }
    const existing = appUsers.find((a) => a.id === userId);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'appUsers', userId));
      if (existing?.staffId) {
        const linked = staff.find((s) => s.id === existing.staffId);
        if (linked) {
          batch.update(doc(db, 'staff', linked.id), { linkedUserId: '', linkedUsername: '' });
        }
      }
      await batch.commit();
      pushToast('تم إلغاء صلاحية دخول المستخدم وفك ربطه', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `appUsers/${userId}`);
    }
  };

  const saveSettings = async (patch: Partial<ShopSettings>): Promise<boolean> => {
    const u = await ensureUser();
    if (!u) return false;
    try {
      const { ownerPinHash: _h, ownerPinSalt: _s, ...safePatch } = patch as Partial<ShopSettings> & { ownerPinHash?: string; ownerPinSalt?: string };
      const nextWallets = safePatch.wallets ?? settings.wallets;
      const derivedCsv = (
        Array.isArray(nextWallets) && nextWallets.length > 0
          ? nextWallets
              .filter((w) => w && w.active !== false && w.name.trim())
              .map((w) => w.name.trim())
              .join('\n')
          : safePatch.customWalletsCsv ?? settings.customWalletsCsv ?? ''
      ).slice(0, 1200);
      const rawMerged: ShopSettings = {
        ...DEFAULT_SETTINGS,
        ...settings,
        ...safePatch,
        shopName: String((safePatch.shopName ?? settings.shopName ?? DEFAULT_SETTINGS.shopName) || DEFAULT_SETTINGS.shopName).trim().slice(0, 160) || DEFAULT_SETTINGS.shopName,
        customWalletsCsv: derivedCsv,
        ownerId: u.uid,
        updatedAt: nowIso(),
      };
      const allowedKeys = new Set<string>([
        ...Object.keys(DEFAULT_SETTINGS),
        'ownerId',
        'updatedAt',
      ]);
      const cleanMerged = Object.fromEntries(
        Object.entries(rawMerged).filter(
          ([k, v]) => v !== undefined && k !== 'ownerPinHash' && k !== 'ownerPinSalt' && allowedKeys.has(k)
        )
      ) as ShopSettings;
      if (typeof cleanMerged.fontScale === 'number' && typeof document !== 'undefined') {
        document.documentElement.style.fontSize = `${cleanMerged.fontScale}%`;
      }
      await setDoc(doc(db, 'settings', u.uid), { ...cleanMerged, ownerPinHash: deleteField(), ownerPinSalt: deleteField() }, { merge: true });
      await syncPublicStoreInfoDoc(u.uid, cleanMerged);
      pushToast('تم حفظ الإعدادات وتطبيقها على كامل السيستم بنجاح', 'success');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `settings/${u.uid}`);
      return false;
    }
  };

  const saveOwnerPin: StoreContextValue['saveOwnerPin'] = async (pinHash, pinSalt) => {
    if (!auth.currentUser || !workspaceOwnerIdRef.current || auth.currentUser.uid !== workspaceOwnerIdRef.current) {
      pushToast('فقط مالك المؤسسة يمكنه تعديل رمز القفل السريع للمالك.', 'error');
      return false;
    }
    const ownerId = workspaceOwnerIdRef.current;
    const ts = nowIso();
    try {
      // Rotation replaces hash+salt atomically and bumps pinVersion, so the
      // old PIN stops working everywhere as soon as this commits. The plain
      // PIN never leaves the owner's browser (only PBKDF2 hash+salt).
      await runTransaction(db, async (transaction) => {
        const ref = doc(db, 'ownerSecrets', ownerId);
        const snap = await transaction.get(ref);
        const prevVersion = snap.exists() ? Number((snap.data() as { pinVersion?: number }).pinVersion) || 0 : 0;
        transaction.set(ref, {
          ownerId,
          ownerPinHash: String(pinHash || '').slice(0, 256),
          ownerPinSalt: String(pinSalt || '').slice(0, 128),
          pinVersion: prevVersion + 1,
          rotatedAt: ts,
          updatedAt: ts,
        });
      });
      await setDoc(doc(db, 'settings', ownerId), { ownerPinHash: deleteField(), ownerPinSalt: deleteField() }, { merge: true }).catch(() => {});
      pushToast(pinHash ? 'تم تدوير رمز قفل المالك — الرقم القديم لم يعد صالحاً' : 'تم إلغاء رمز قفل المالك', 'success');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `ownerSecrets/${ownerId}`);
      return false;
    }
  };

  const saveUserTablePrefs = (tableKey: string, nextPrefs: UserTableColumnPrefs) => {
    const authUid = auth.currentUser?.uid;
    const ownerUid = workspaceOwnerIdRef.current;
    if (!authUid || !ownerUid || !tableKey) return;

    const merged: Record<string, UserTableColumnPrefs> = {
      ...userTablePrefsRef.current,
      [tableKey]: nextPrefs,
    };
    userTablePrefsRef.current = merged;
    setUserTablePrefs(merged);

    if (tablePrefsTimerRef.current) {
      window.clearTimeout(tablePrefsTimerRef.current);
    }
    tablePrefsTimerRef.current = window.setTimeout(() => {
      tablePrefsTimerRef.current = null;
      const currentAuthUid = auth.currentUser?.uid;
      const currentOwnerUid = workspaceOwnerIdRef.current;
      if (!currentAuthUid || !currentOwnerUid) return;
      void setDoc(
        doc(db, 'userPreferences', currentAuthUid),
        {
          uid: currentAuthUid,
          ownerId: currentOwnerUid,
          tablePrefs: userTablePrefsRef.current,
          updatedAt: nowIso(),
        },
        { merge: true }
      ).catch(() => {
        // Keep localStorage copy silently if offline
      });
    }, 450);
  };

  const restoreBackupJson: StoreContextValue['restoreBackupJson'] = async (backup) => {
    const u = await ensureUser();
    if (!u) return 0;
    if (!isOwner) {
      pushToast('استعادة النسخة الاحتياطية مقتصرة على المالك فقط.', 'error');
      return 0;
    }
    const clampNum = (v: unknown, min = 0, max = 1000000000) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return min;
      return Math.min(max, Math.max(min, n));
    };
    const isValidDocId = (id: unknown): id is string =>
      typeof id === 'string' && /^[A-Za-z0-9_-]{4,128}$/.test(id);
    const ts = nowIso();
    let totalRestored = 0;
    const sensitiveIncluded = backup.sensitiveIncluded === true || backup.costsIncluded === true;

    try {
      // Restore is owner-only (checked above). Merge writes below carry
      // deleteField() for every legacy sensitive field so restoring over an
      // existing public doc can never keep its old cost/profit/note values;
      // Isolated financial/private values are written only when the backup
      // explicitly says sensitive values were included. A backup exported
      // without cost access therefore cannot zero existing costs; existing
      // isolated docs absent from the backup are preserved, not deleted.
      const ops: { col: string; id?: string; data?: Record<string, unknown>; delete?: boolean }[] = [];
      const collectionsToCheck: [string, unknown][] = [
        ['products', backup.products], ['customers', backup.customers], ['repairs', backup.repairs],
        ['staff', backup.staff], ['sales', backup.sales], ['installments', backup.installments],
        ['transactions', backup.transactions],
      ];
      for (const [name, rows] of collectionsToCheck) {
        if (!Array.isArray(rows)) continue;
        const seen = new Set<string>();
        for (const row of rows as { id?: unknown }[]) {
          if (!isValidDocId(row?.id)) {
            throw new Error(`النسخة تحتوي سجلاً بلا معرّف صالح في ${name} — أُوقفت الاستعادة قبل أي كتابة.`);
          }
          if (seen.has(row.id)) {
            throw new Error(`النسخة تحتوي معرّفاً مكرراً في ${name} — أُوقفت الاستعادة قبل أي كتابة.`);
          }
          seen.add(row.id);
        }
      }
      const existingTxById = new Map(transactions.map((tx) => [tx.id, tx]));
      for (const tx of Array.isArray(backup.transactions) ? backup.transactions : []) {
        const existing = existingTxById.get(tx.id);
        if (existing && (existing.refNo !== tx.refNo || existing.type !== tx.type || existing.createdAt !== tx.createdAt)) {
          throw new Error('تتعارض النسخة مع حركات مالية قائمة بمعرّفاتها نفسها — استعد في قاعدة معزولة أو استخدم النسخ المُدار.');
        }
      }
      const existingSaleById = new Map(sales.map((sale) => [sale.id, sale]));
      for (const sale of Array.isArray(backup.sales) ? backup.sales : []) {
        const existing = existingSaleById.get(sale.id);
        if (existing && (existing.invoiceNo !== sale.invoiceNo || existing.createdAt !== sale.createdAt)) {
          throw new Error('تتعارض النسخة مع فواتير قائمة بمعرّفاتها نفسها — استعد في قاعدة معزولة أو استخدم النسخ المُدار.');
        }
      }

      if (Array.isArray(backup.products)) {
        const validWarehouses = new Set(['devices', 'accessories', 'parts', 'assets']);
        backup.products.forEach((p, idx) => {
          ops.push({
            col: 'products',
            id: isValidDocId(p.id) ? p.id : undefined,
            data: {
              ownerId: u.uid,
              sku: String(p.sku || `BK-${Date.now()}-${idx}`).slice(0, 64),
              barcode2: String(p.barcode2 || '').slice(0, 64),
              name: String(p.name || 'صنف مسترجع').slice(0, 200),
              warehouse: validWarehouses.has(p.warehouse) ? p.warehouse : 'parts',
              ...(p.branch ? { branch: String(p.branch).slice(0, 80) } : {}),
              category: String(p.category || 'عام').slice(0, 80),
              brand: String(p.brand || '').slice(0, 60),
              imei: String(p.imei || '').slice(0, 64),
              condition: String(p.condition || 'جديد').slice(0, 40),
              unit: String(p.unit || 'قطعة').slice(0, 32),
              alternatives: String(p.alternatives || '').slice(0, 200),
              monthlyTarget: clampNum(p.monthlyTarget ?? 4),
              qty: clampNum(p.qty ?? 0),
              minQty: clampNum(p.minQty ?? 2),
              minPrice: clampNum(p.minPrice ?? 0),
              retailPrice: clampNum(p.retailPrice ?? 0),
              wholesalePrice: clampNum(p.wholesalePrice ?? 0),
              superWholesalePrice: clampNum(p.superWholesalePrice ?? 0),
              defaultDiscountPercent: clampNum(p.defaultDiscountPercent ?? 0, 0, 100),
              isService: Boolean(p.isService),
              isQuickItem: Boolean(p.isQuickItem),
              inactive: Boolean(p.inactive),
              showInStore: Boolean(p.showInStore),
              storePrice: clampNum(p.storePrice ?? p.retailPrice ?? 0),
              notes: String(p.notes || '').slice(0, 500),
              ...(p.customFields && typeof p.customFields === 'object' ? { customFields: p.customFields } : {}),
              ...legacySensitiveDeletePatch('products'),
              updatedAt: ts,
            },
          });
          if (sensitiveIncluded && isValidDocId(p.id) && typeof p.costPrice === 'number' && Number.isFinite(p.costPrice)) {
            ops.push({
              col: 'productFinancials',
              id: p.id,
              data: { ownerId: u.uid, costPrice: clampNum(p.costPrice), updatedAt: ts },
            });
          }
        });
      }

      if (Array.isArray(backup.customers)) {
        const validKinds = new Set(['customer', 'supplier', 'rep', 'other']);
        const validSegments = new Set(['vip', 'sales', 'repair', 'both', 'new']);
        backup.customers.forEach((c) => {
          ops.push({
            col: 'customers',
            id: isValidDocId(c.id) ? c.id : undefined,
            data: {
              ownerId: u.uid,
              name: String(c.name || 'عميل').slice(0, 160),
              kind: validKinds.has(c.kind) ? c.kind : 'customer',
              segment: validSegments.has(c.segment) ? c.segment : 'new',
              phone: String(c.phone || '').slice(0, 40),
              address: String(c.address || '').slice(0, 240),
              taxNumber: String(c.taxNumber || '').slice(0, 64),
              defaultPricingTier: c.defaultPricingTier === 'wholesale' ? 'wholesale' : 'retail',
              defaultDiscountPercent: clampNum(c.defaultDiscountPercent ?? 0, 0, 100),
              inactive: Boolean(c.inactive),
              balance: clampNum(c.balance ?? 0, -1000000000, 1000000000),
              creditLimit: clampNum(c.creditLimit ?? 0),
              loyaltyPoints: clampNum(c.loyaltyPoints ?? 0),
              blacklisted: Boolean(c.blacklisted),
              blacklistReason: String(c.blacklistReason || '').slice(0, 300),
              notes: String(c.notes || '').slice(0, 500),
              ...(c.customFields && typeof c.customFields === 'object' ? { customFields: c.customFields } : {}),
              createdAt: String(c.createdAt || ts).slice(0, 64),
            },
          });
        });
      }

      if (Array.isArray(backup.repairs)) {
        const validStatuses = new Set([
          'received',
          'diagnosing',
          'waiting_approval',
          'repairing',
          'ready',
          'delivered',
        ]);
        backup.repairs.forEach((r, idx) => {
          ops.push({
            col: 'repairs',
            id: isValidDocId(r.id) ? r.id : undefined,
            data: {
              ownerId: u.uid,
              ticketNo: String(r.ticketNo || `R-BK-${idx + 1}`).slice(0, 64),
              customerName: String(r.customerName || 'عميل').slice(0, 160),
              customerPhone: String(r.customerPhone || '').slice(0, 40),
              deviceBrand: String(r.deviceBrand || 'غير محدد').slice(0, 60),
              deviceModel: String(r.deviceModel || 'غير محدد').slice(0, 120),
              imei: String(r.imei || '').slice(0, 64),
              issue: String(r.issue || 'فحص صيانة').slice(0, 600),
              technician: String(r.technician || '').slice(0, 120),
              status: validStatuses.has(r.status) ? r.status : 'received',
              deposit: clampNum(r.deposit ?? 0),
              paidAmount: clampNum(r.paidAmount ?? r.deposit ?? 0),
              estimatedCost: clampNum(r.estimatedCost ?? 0),
              finalCost: clampNum(r.finalCost ?? 0),
              warrantyDays: clampNum(r.warrantyDays ?? 14, 0, 3650),
              notes: String(r.notes || '').slice(0, 1000),
              ...(Array.isArray(r.partsLog)
                ? { partsLog: publicRepairPartsLog(r.partsLog.slice(0, 50) as unknown as Record<string, unknown>[]) }
                : { partsLog: deleteField() }),
              ...legacySensitiveDeletePatch('repairs'),
              createdAt: String(r.createdAt || ts).slice(0, 64),
              updatedAt: ts,
            },
          });
          if (sensitiveIncluded && isValidDocId(r.id) && (typeof r.partsCost === 'number' || (Array.isArray(r.partsLog) && r.partsLog.some((pl) => typeof pl.cost === 'number')))) {
            ops.push({
              col: 'repairFinancials',
              id: r.id,
              data: {
                ownerId: u.uid,
                ...(typeof r.partsCost === 'number' ? { partsCost: clampNum(r.partsCost) } : {}),
                ...(Array.isArray(r.partsLog)
                  ? {
                      lineCosts: r.partsLog.slice(0, 50).map((pl) => clampNum(pl.cost ?? 0)),
                      lineProductIds: r.partsLog.slice(0, 50).map((pl) => String((pl as { productId?: string }).productId || '')),
                    }
                  : {}),
                updatedAt: ts,
              },
            });
          }
        });
      }

      if (Array.isArray(backup.staff)) {
        const validRoles = new Set(['manager', 'technician', 'cashier', 'partner']);
        const validCycles = new Set(['monthly', 'weekly']);
        backup.staff.forEach((s) => {
          ops.push({
            col: 'staff',
            id: isValidDocId(s.id) ? s.id : undefined,
            data: {
              ownerId: u.uid,
              name: String(s.name || 'موظف').slice(0, 160),
              phone: String(s.phone || '').slice(0, 40),
              role: validRoles.has(s.role) ? s.role : 'cashier',
              salary: clampNum(s.salary ?? 0),
              payCycle: validCycles.has(s.payCycle) ? s.payCycle : 'monthly',
              commissionRate: clampNum(s.commissionRate ?? 0, 0, 100),
              leaveBalance: clampNum(s.leaveBalance ?? 14, 0, 365),
              partnerShare: clampNum(s.partnerShare ?? 0, 0, 100),
              active: s.active !== false,
              ...(s.memberType ? { memberType: s.memberType } : {}),
              ...(s.loginRole ? { loginRole: s.loginRole } : {}),
              ...(s.branch ? { branch: String(s.branch).slice(0, 100) } : {}),
              withdrawals: clampNum(s.withdrawals ?? 0),
              deductions: clampNum(s.deductions ?? 0),
              ...(s.custodyNote ? { custodyNote: String(s.custodyNote).slice(0, 240) } : {}),
              ...(s.hireDate ? { hireDate: String(s.hireDate).slice(0, 32) } : {}),
              ...(s.linkedUserId ? { linkedUserId: String(s.linkedUserId).slice(0, 128) } : {}),
              ...(s.linkedUsername ? { linkedUsername: String(s.linkedUsername).slice(0, 64) } : {}),
              createdAt: String(s.createdAt || ts).slice(0, 64),
            },
          });
        });
      }

      if (Array.isArray(backup.staffMovements)) {
        const validKinds = new Set(['advance', 'deduction', 'advance_reversal', 'deduction_reversal', 'salary']);
        backup.staffMovements.forEach((m) => {
          if (!validKinds.has(m.kind) || !(Number(m.amount) > 0)) return;
          ops.push({
            col: 'staffMovements',
            id: isValidDocId(m.id) ? m.id : undefined,
            data: {
              ownerId: u.uid,
              staffId: String(m.staffId || '').slice(0, 128),
              staffName: String(m.staffName || 'موظف').slice(0, 160),
              kind: m.kind,
              amount: clampNum(m.amount),
              note: String(m.note || '').slice(0, 490),
              ...(m.period ? { period: String(m.period).slice(0, 16) } : {}),
              ...(m.transactionRefNo ? { transactionRefNo: String(m.transactionRefNo).slice(0, 64) } : {}),
              ...(m.operationId ? { operationId: String(m.operationId).slice(0, 128) } : {}),
              ...(m.createdByName ? { createdByName: String(m.createdByName).slice(0, 120) } : {}),
              ...(m.createdByUid ? { createdByUid: String(m.createdByUid).slice(0, 128) } : {}),
              createdAt: String(m.createdAt || ts).slice(0, 64),
            },
          });
        });
      }

      if (Array.isArray(backup.sales)) {
        backup.sales.forEach((s) => {
          const { id: sid, costTotal: sCost, profit: sProfit, internalNote: sNote, items: sItems, ...rest } = s;
          const clean = Object.fromEntries(
            Object.entries(rest).filter(([, v]) => v !== undefined)
          );
          const safeItems = Array.isArray(sItems)
            ? publicSaleLineItems(sItems as unknown as Record<string, unknown>[])
            : undefined;
          ops.push({
            col: 'sales',
            id: isValidDocId(sid) ? sid : undefined,
            data: {
              ...stripSensitivePublicFields(clean),
              ...(safeItems ? { items: safeItems } : { items: deleteField() }),
              ...legacySensitiveDeletePatch('sales'),
              ownerId: u.uid,
              createdAt: String(s.createdAt || ts).slice(0, 64),
            },
          });
          if (isValidDocId(sid)) {
            const hasSaleCosts = typeof sCost === 'number' || typeof sProfit === 'number' ||
              (Array.isArray(sItems) && sItems.some((li) => typeof li.costPrice === 'number'));
            if (sensitiveIncluded && hasSaleCosts) {
              ops.push({
                col: 'saleFinancials',
                id: sid,
                data: {
                  ownerId: u.uid,
                  ...(typeof sCost === 'number' ? { costTotal: clampNum(sCost) } : {}),
                  ...(typeof sProfit === 'number' ? { profit: clampNum(sProfit, -1000000000, 1000000000) } : {}),
                  ...(Array.isArray(sItems)
                    ? {
                        lineCosts: sItems.slice(0, 100).map((li) => clampNum(li.costPrice ?? 0)),
                        lineProductIds: sItems.slice(0, 100).map((li) => String(li.productId || '')),
                      }
                    : {}),
                  updatedAt: ts,
                },
              });
            }
            if (sensitiveIncluded && typeof sNote === 'string') {
              ops.push({
                col: 'salePrivateNotes',
                id: sid,
                data: { ownerId: u.uid, internalNote: sNote.trim().slice(0, 500), updatedAt: ts },
              });
            }
          }
        });
      }

      if (Array.isArray(backup.installments)) {
        backup.installments.forEach((ins) => {
          const { id: iid, ...rest } = ins;
          const clean = Object.fromEntries(
            Object.entries(rest).filter(([, v]) => v !== undefined)
          );
          ops.push({
            col: 'installments',
            id: isValidDocId(iid) ? iid : undefined,
            data: {
              ...stripSensitivePublicFields(clean),
              ownerId: u.uid,
              createdAt: String(ins.createdAt || ts).slice(0, 64),
            },
          });
        });
      }

      if (Array.isArray(backup.transactions)) {
        backup.transactions.forEach((t) => {
          const { id: tid, ...rest } = t;
          const safeId = isValidDocId(tid) ? tid : undefined;
          const safeTx = stripTransactionFinancials(rest as Partial<Transaction>);
          const cleanSafe = Object.fromEntries(
            Object.entries(safeTx).filter(([, v]) => v !== undefined)
          );
          ops.push({
            col: 'transactions',
            id: safeId,
            data: {
              ...cleanSafe,
              ...(Array.isArray(t.items) ? {} : { items: deleteField() }),
              ...legacySensitiveDeletePatch('transactions'),
              ownerId: u.uid,
              createdAt: String(t.createdAt || ts).slice(0, 64),
            },
          });
          if (safeId) {
            const isPurchaseDoc =
              String(t.type || '') === 'purchase' || String(t.type || '') === 'purchase_return';
            const finData: Record<string, unknown> = { ownerId: u.uid, updatedAt: ts };
            let hasFin = false;
            if (typeof t.costTotal === 'number' && Number.isFinite(t.costTotal)) {
              finData.costTotal = t.costTotal;
              hasFin = true;
            }
            if (typeof t.profit === 'number' && Number.isFinite(t.profit)) {
              finData.profit = t.profit;
              hasFin = true;
            }
            if (Array.isArray(t.items) && t.items.length > 0) {
              if (t.items.some((li) => li?.priorCostPrice !== undefined)) {
                finData.priorCostPrices = t.items.map((li) => Math.max(0, Number(li?.priorCostPrice) || 0));
                hasFin = true;
              }
              if (isPurchaseDoc && t.items.some((li) => li?.unitPrice !== undefined)) {
                finData.purchaseUnitCosts = t.items.map((li) => Math.max(0, Number(li?.unitPrice) || 0));
                hasFin = true;
              }
            }
            if (Array.isArray(t.items) && t.items.length > 0) {
              finData.lineProductIds = t.items.map((li) => String(li?.productId || ''));
            }
            if (sensitiveIncluded && hasFin && canWriteCostsSessionFlag) {
              ops.push({ col: 'transactionFinancials', id: safeId, data: finData });
            }
          }
        });
      }

      for (let i = 0; i < ops.length; i += 350) {
        const batch = writeBatch(db);
        const chunk = ops.slice(i, i + 350);
        for (const item of chunk) {
          const ref = item.id ? doc(db, item.col, item.id) : doc(collection(db, item.col));
          if (item.delete) {
            batch.delete(ref);
          } else {
            batch.set(ref, item.data || {}, { merge: true });
          }
        }
        await batch.commit();
        totalRestored += chunk.filter((item) => !item.delete).length;
      }

      if (backup.settings && typeof backup.settings === 'object') {
        const { ownerPinHash: _h, ownerPinSalt: _s, ...safeSettings } = backup.settings as ShopSettings & { ownerPinHash?: string; ownerPinSalt?: string };
        const mergedSettings: ShopSettings = {
          ...DEFAULT_SETTINGS,
          ...settings,
          ...safeSettings,
          ownerId: u.uid,
          shopName: String(safeSettings.shopName || settings.shopName || DEFAULT_SETTINGS.shopName).trim().slice(0, 160) || DEFAULT_SETTINGS.shopName,
          updatedAt: ts,
        };
        const cleanSettings = Object.fromEntries(
          Object.entries(mergedSettings).filter(([k, v]) => v !== undefined && k !== 'ownerPinHash' && k !== 'ownerPinSalt')
        ) as ShopSettings;
        await setDoc(doc(db, 'settings', u.uid), { ...cleanSettings, ownerPinHash: deleteField(), ownerPinSalt: deleteField() }, { merge: true });
        await syncPublicStoreInfoDoc(u.uid, cleanSettings);
        totalRestored += 1;
      }

      pushToast(`تم استرجاع النسخة الاحتياطية بنجاح (${totalRestored} سجل)`, 'success');
      return totalRestored;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (totalRestored > 0) {
        pushToast(`فشلت الاستعادة جزئياً بعد التزام ${totalRestored} سجل — لا تعتبرها مكتملة، وراجع البيانات قبل أي إعادة.`, 'error');
      } else if (msg) {
        pushToast(msg, 'error');
      }
      handleFirestoreError(err, OperationType.WRITE, 'backup_restore');
      return totalRestored;
    }
  };

  const resetBusinessData: StoreContextValue['resetBusinessData'] = async (input) => {
    const u = await ensureUser();
    const affected: Record<string, number> = {};
    if (!u) return { ok: false, affected, error: 'يرجى تسجيل الدخول أولاً' };
    const ownerSession = Boolean(user && user.uid === u.uid);
    const validation = validateDataResetRequest({ ...input, isOwner: ownerSession });
    if (!validation.ok) {
      pushToast(validation.error, 'error');
      return { ok: false, affected, error: validation.error };
    }
    const archiveRef = doc(collection(db, 'dataArchives'));
    const ts = nowIso();
    const countsBefore: Record<string, number> = { ...(input.backupCounts || {}) };
    let manifestCreated = false;
    try {
      const deleteCollections = DATA_RESET_DELETE_COLLECTIONS[input.scope];
      const snapshots = new Map<string, { id: string; ref: ReturnType<typeof doc> }[]>();
      for (const colName of deleteCollections) {
        const snap = await getDocs(query(collection(db, colName), where('ownerId', '==', u.uid)));
        snapshots.set(colName, snap.docs.map((d) => ({ id: d.id, ref: d.ref as ReturnType<typeof doc> })));
        countsBefore[colName] = snap.size;
      }
      let goodsToZero: { id: string; ref: ReturnType<typeof doc> }[] = [];
      if (input.scope === 'goods') {
        const snap = await getDocs(query(collection(db, 'products'), where('ownerId', '==', u.uid)));
        goodsToZero = snap.docs
          .filter((d) => Number((d.data() as Product).qty) !== 0 || Boolean((d.data() as Product).showInStore))
          .map((d) => ({ id: d.id, ref: d.ref as ReturnType<typeof doc> }));
        countsBefore.products = snap.size;
        countsBefore.productsToZero = goodsToZero.length;
      }
      await setDoc(archiveRef, {
        ownerId: u.uid,
        scope: input.scope,
        status: 'started',
        reason: input.reason.trim().slice(0, 300),
        backupFileName: input.backupFileName.trim().slice(0, 200),
        backupChecksum: input.backupChecksum.toLowerCase(),
        countsBefore,
        countsAffected: {},
        preservedCollections: DATA_RESET_PRESERVED_COLLECTIONS,
        actorName: getActorDisplayName(),
        actorUid: user?.uid || u.uid,
        createdAt: ts,
        updatedAt: ts,
      });
      manifestCreated = true;
      await addDoc(collection(db, 'auditLogs'), {
        ownerId: u.uid,
        actorName: getActorDisplayName(),
        action: input.scope === 'goods' ? 'بدء تصفير البضاعة' : 'بدء تصفير كل بيانات الشغل',
        entityType: 'data_reset',
        entityRef: archiveRef.id,
        beforeSummary: `نسخة احتياطية ${input.backupFileName}`.slice(0, 300),
        afterSummary: input.reason.trim().slice(0, 300),
        createdAt: nowIso(),
      });
      const runBatches = async (
        refs: { ref: ReturnType<typeof doc> }[],
        apply: (batch: ReturnType<typeof writeBatch>, ref: ReturnType<typeof doc>) => void
      ) => {
        let done = 0;
        for (let i = 0; i < refs.length; i += 350) {
          const chunk = refs.slice(i, i + 350);
          const batch = writeBatch(db);
          chunk.forEach(({ ref }) => apply(batch, ref));
          await batch.commit();
          done += chunk.length;
        }
        return done;
      };
      if (input.scope === 'goods') {
        affected.productsZeroed = await runBatches(goodsToZero, (batch, ref) =>
          batch.update(ref, { qty: 0, showInStore: false, updatedAt: nowIso() })
        );
      }
      for (const colName of deleteCollections) {
        affected[colName] = await runBatches(snapshots.get(colName) || [], (batch, ref) => batch.delete(ref));
      }
      await updateDoc(archiveRef, {
        status: 'completed',
        countsAffected: affected,
        completedAt: nowIso(),
        updatedAt: nowIso(),
      });
      await addDoc(collection(db, 'auditLogs'), {
        ownerId: u.uid,
        actorName: getActorDisplayName(),
        action: input.scope === 'goods' ? 'اكتمل تصفير البضاعة' : 'اكتمل تصفير كل بيانات الشغل',
        entityType: 'data_reset',
        entityRef: archiveRef.id,
        beforeSummary: `أرشيف ${archiveRef.id}`,
        afterSummary: JSON.stringify(affected).slice(0, 300),
        createdAt: nowIso(),
      }).catch(() => undefined);
      pushToast('تم التصفير بنجاح مع حفظ أرشيف وسجل تدقيق.', 'success');
      return { ok: true, archiveId: archiveRef.id, affected };
    } catch (err) {
      const partial = Object.values(affected).some((n) => n > 0);
      if (manifestCreated) {
        await updateDoc(archiveRef, {
          status: partial ? 'partial' : 'failed',
          countsAffected: affected,
          updatedAt: nowIso(),
        }).catch(() => undefined);
      }
      const msg = partial
        ? 'توقف التصفير جزئياً — لا تعتبره مكتملاً، وراجع أرشيف التصفير والنسخة الاحتياطية قبل أي إعادة.'
        : 'فشل التصفير قبل اكتماله — لم يُعلن نجاحاً، وراجع الصلاحيات والقواعد.';
      pushToast(msg, 'error');
      handleFirestoreError(err, OperationType.WRITE, 'data_reset');
      return { ok: false, archiveId: manifestCreated ? archiveRef.id : undefined, affected, error: msg };
    }
  };


  const isPreviewMode = false;
  const isOwner = Boolean(user && workspaceOwnerId && user.uid === workspaceOwnerId);
  const rawAllowedTabs: NavSection[] = isOwner
    ? ALL_NAV_TABS
    : currentAppUser?.allowedTabs?.length
    ? currentAppUser.allowedTabs
    : ['dashboard'];
  const allowedTabs: NavSection[] =
    isOwner || currentAppUser?.role === 'manager'
      ? rawAllowedTabs.includes('whatsapp_inbox')
        ? rawAllowedTabs
        : [...rawAllowedTabs, 'whatsapp_inbox']
      : rawAllowedTabs.filter((t) => t !== 'whatsapp_inbox');
  const canViewCosts = isOwner ? true : Boolean(currentAppUser?.canViewCosts);
  const canEditCosts = canWriteCostsSessionFlag;
  useEffect(() => {
    setActiveCurrencySymbol(settings.currencySymbol);
  }, [settings.currencySymbol]);

  const allActiveWallets = useMemo<string[]>(() => {
    if (Array.isArray(settings.wallets) && settings.wallets.length > 0) {
      const enabled = settings.wallets
        .filter((w) => w && w.active !== false && typeof w.name === 'string' && w.name.trim())
        .map((w) => w.name.trim());
      const unique = Array.from(new Set(enabled));
      if (unique.length > 0) return unique;
    }
    const raw = (settings.customWalletsCsv || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const unique = Array.from(new Set(raw));
    return unique.length > 0 ? unique : [...WALLETS];
  }, [settings.wallets, settings.customWalletsCsv]);

  const activeWallets = useMemo<string[]>(() => {
    if (!isOwner && Array.isArray(currentAppUser?.allowedWallets) && currentAppUser.allowedWallets.length > 0) {
      const allowedSet = new Set(currentAppUser.allowedWallets);
      const filtered = allActiveWallets.filter((w) => allowedSet.has(w));
      if (filtered.length > 0) return filtered;
    }
    return allActiveWallets;
  }, [allActiveWallets, isOwner, currentAppUser?.allowedWallets]);

  const activeBranches = useMemo<string[]>(() => {
    const base =
      Array.isArray(settings.branches) && settings.branches.length > 0
        ? settings.branches
            .filter((b) => b && b.active !== false && typeof b.name === 'string' && b.name.trim())
            .map((b) => b.name.trim())
        : DEFAULT_BRANCHES.map((b) => b.name);
    const unique = Array.from(new Set(base.length > 0 ? base : DEFAULT_BRANCHES.map((b) => b.name)));
    if (!isOwner && Array.isArray(currentAppUser?.allowedWarehouses) && currentAppUser.allowedWarehouses.length > 0) {
      const allowedSet = new Set(currentAppUser.allowedWarehouses);
      const filtered = unique.filter((b) => allowedSet.has(b));
      if (filtered.length > 0) return filtered;
    }
    return unique;
  }, [settings.branches, isOwner, currentAppUser?.allowedWarehouses]);

  const ownerPinHash = ownerSecretsPin.pinHash || '';
  const ownerPinSalt = ownerSecretsPin.pinSalt || '';

  const logAudit: StoreContextValue['logAudit'] = async (
    action,
    entityType,
    entityRef,
    beforeSummary = '',
    afterSummary = ''
  ) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await addDoc(collection(db, 'auditLogs'), {
        ownerId: u.uid,
        actorName: getActorDisplayName(),
        action: String(action).slice(0, 120),
        entityType: String(entityType).slice(0, 60),
        entityRef: String(entityRef).slice(0, 80),
        beforeSummary: String(beforeSummary).slice(0, 300),
        afterSummary: String(afterSummary).slice(0, 300),
        createdAt: nowIso(),
      });
    } catch {
      // non-blocking audit log
    }
  };

  const openShift: StoreContextValue['openShift'] = async (openingCash, walletName) => {
    const u = await ensureUser();
    if (!u) return false;
    const cleanOpening = Math.max(0, Number(openingCash) || 0);
    const chosenWallet = (walletName || activeWallets[0] || 'خزينة المحل').slice(0, 80);
    const existingOpen = shifts.find((s) => s.status === 'open' && s.walletName === chosenWallet);
    if (existingOpen) {
      pushToast(`توجد وردية مفتوحة بالفعل على "${chosenWallet}" بواسطة ${existingOpen.cashierName}.`, 'warning');
      return false;
    }
    const ts = nowIso();
    const actorName = getActorDisplayName();
    try {
      await addDoc(collection(db, 'shifts'), {
        ownerId: u.uid,
        cashierName: actorName,
        walletName: chosenWallet,
        openingCash: cleanOpening,
        expectedCash: cleanOpening,
        countedCash: 0,
        diff: 0,
        tolerance: 5,
        reason: '',
        status: 'open',
        openedAt: ts,
      });
      void logAudit('فتح وردية', 'shift', chosenWallet, '', `رصيد افتتاحي ${cleanOpening} ${getActiveCurrencySymbol()}`);
      pushToast(`تم فتح الوردية على "${chosenWallet}" برصيد افتتاحي ${cleanOpening.toLocaleString('en-US')} ${getActiveCurrencySymbol()}`, 'success');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'shifts');
      return false;
    }
  };

  const closeShift: StoreContextValue['closeShift'] = async (shift, countedCash, reason) => {
    const u = await ensureUser();
    if (!u) return false;
    const cleanCounted = Math.max(0, Number(countedCash) || 0);
    const { inSum, outSum, expectedCash } = computeShiftExpectedCash(
      shift.openingCash,
      shift.walletName,
      shift.openedAt,
      transactions
    );
    void inSum;
    void outSum;
    const diff = Math.round((cleanCounted - expectedCash) * 100) / 100;
    const tolerance = shift.tolerance ?? 5;
    const cleanReason = String(reason || '').trim().slice(0, 280);
    if (Math.abs(diff) > tolerance && !cleanReason) {
      pushToast(`يوجد فرق نقدي (${diff > 0 ? '+' : ''}${diff}) أكبر من حد التسامح (${tolerance}) — يرجى كتابة السبب.`, 'warning');
      return false;
    }
    const ts = nowIso();
    const actorName = getActorDisplayName();
    const cur = getActiveCurrencySymbol();
    const shiftRef = doc(db, 'shifts', shift.id);
    try {
      await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(shiftRef);
        if (!snap.exists()) throw new Error('لم يتم العثور على الوردية.');
        if ((snap.data() as ShiftSession).status !== 'open') throw new Error('هذه الوردية مغلقة مسبقاً.');

        transaction.update(shiftRef, {
          expectedCash,
          countedCash: cleanCounted,
          diff,
          reason: cleanReason,
          status: 'closed',
          closedAt: ts,
        });

        if (diff !== 0) {
          const diffTxRef = doc(collection(db, 'transactions'));
          transaction.set(diffTxRef, {
            ownerId: u.uid,
            refNo: generateCode('SHF-'),
            type: 'expense',
            direction: diff > 0 ? 'in' : 'out',
            walletName: shift.walletName,
            amount: Math.abs(diff),
            fee: 0,
            partyName: shift.cashierName,
            category: diff > 0 ? 'زيادة عدّ وردية' : 'عجز عدّ وردية',
            note: `إقفال وردية (${shift.walletName}): متوقع ${expectedCash}، معدود ${cleanCounted}، فرق ${diff > 0 ? '+' : ''}${diff} ${cur}${cleanReason ? ` — السبب: ${cleanReason}` : ''}`.slice(0, 480),
            createdByName: actorName,
            createdAt: ts,
          });
        }
      });
      void logAudit(
        'إقفال وردية',
        'shift',
        shift.walletName,
        `متوقع ${expectedCash} ${cur}`,
        `معدود ${cleanCounted} ${cur} (فرق ${diff > 0 ? '+' : ''}${diff})`
      );
      pushToast(`تم إقفال الوردية بنجاح (الفرق: ${diff > 0 ? '+' : ''}${diff} ${cur})`, diff === 0 ? 'success' : 'warning');
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `shifts/${shift.id}`);
      return false;
    }
  };

  const value = useMemo<StoreContextValue>(
    () => ({
      user,
      authLoading,
      isPreviewMode,
      workspaceOwnerId,
      currentAppUser,
      isOwner,
      allowedTabs,
      canViewCosts,
      canEditCosts,
      authNotice,
      clearAuthNotice: () => setAuthNotice(null),
      signIn,
      signInStaff,
      signOut,
      products,
      sales,
      repairs,
      installments,
      customers,
      transactions,
      staff,
      staffMovements,
      appUsers,
      settings,
      ownerPinHash,
      ownerPinSalt,
      saveOwnerPin,
      allActiveWallets,
      activeWallets,
      activeBranches,
      shifts,
      stocktakes,
      auditLogs,
      openShift,
      closeShift,
      logAudit,
      toasts,
      pushToast,
      syncPublicStore,
      addProduct,
      updateProduct,
      deleteProduct,
      bulkImportProducts,
      applyStocktakeAdjustments,
      bulkUpdateCategoryPrices,
      completeSale,
      updateSaleInvoice,
      convertQuoteToSale,
      returnSale,
      returnSaleItems,
      createRepair,
      updateRepairStatus,
      updateRepairDetails,
      consumeRepairPart,
      deleteRepair,
      createInstallment,
      payInstallmentMonth,
      addCustomer,
      updateCustomer,
      deleteCustomer,
      collectCustomerPayment,
      adjustCustomerBalance,
      getCustomerLastPrice,
      addTransaction,
      transferBetweenWallets,
      recordPurchase,
      completePurchaseInvoice,
      recordPurchaseReturn,
      returnPurchaseItems,
      recordSalesReturn,
      transferStockBetweenWarehouses,
      voidPurchaseInvoice,
      voidTransaction,
      deleteTransaction,
      addStaffMovement,
      payStaffSalary,
      addStaff,
      updateStaff,
      deleteStaff,
      createAppUser,
      updateAppUser,
      deleteAppUser,
      saveSettings,
      userTablePrefs,
      saveUserTablePrefs,
      restoreBackupJson,
      resetBusinessData,
    }),
    [
      user,
      authLoading,
      isPreviewMode,
      workspaceOwnerId,
      currentAppUser,
      isOwner,
      allowedTabs,
      canViewCosts,
      canEditCosts,
      authNotice,
      products,
      sales,
      repairs,
      installments,
      customers,
      transactions,
      staff,
      staffMovements,
      shifts,
      stocktakes,
      auditLogs,
      appUsers,
      settings,
      ownerSecretsPin,
      userTablePrefs,
      allActiveWallets,
      activeWallets,
      activeBranches,
      toasts,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
