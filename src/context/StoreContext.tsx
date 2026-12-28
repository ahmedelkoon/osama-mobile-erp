import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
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
  DEFAULT_BRANCHES,
  DEFAULT_SETTINGS,
  generateCode,
  getActiveCurrencySymbol,
  setActiveCurrencySymbol,
  WALLETS,
} from '../utils/format';
import { hashQuickPin, isValidFourDigitPin, normalizePinDigits } from '../utils/pinHash';
import type {
  AppUser,
  AppUserRole,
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
  ShopSettings,
  StaffMember,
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
  'repairs',
  'installments',
  'inventory',
  'storefront',
  'sales',
  'transfers',
  'customers',
  'staff',
  'reports',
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
  appUsers: AppUser[];
  settings: ShopSettings;
  allActiveWallets: string[];
  activeWallets: string[];
  activeBranches: string[];
  toasts: ToastItem[];
  pushToast: (text: string, tone?: ToastItem['tone']) => void;
  syncPublicStore: () => Promise<number>;
  addProduct: (item: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>) => Promise<void>;
  updateProduct: (id: string, patch: Partial<Product>) => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  bulkImportProducts: (items: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>[]) => Promise<number>;
  applyStocktakeAdjustments: (adjustments: { productId: string; actualQty: number }[]) => Promise<void>;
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
    customFields?: Record<string, string>;
    status?: 'completed' | 'held' | 'quote';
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
    customFields?: Record<string, string>;
    status?: 'completed' | 'held' | 'quote';
  }) => Promise<Sale | null>;
  convertQuoteToSale: (quote: Sale, walletName: string, paymentMethod?: string) => Promise<boolean>;
  returnSale: (sale: Sale) => Promise<Transaction | null>;
  returnSaleItems: (payload: {
    sale: Sale;
    items: { productId: string; name: string; qty: number; unitPrice: number; isService?: boolean }[];
    refundMode: 'cash' | 'credit';
    walletName: string;
    note: string;
    markInvoiceReturned?: boolean;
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
  consumeRepairPart: (repair: RepairTicket, product: Product, addToFinalCost?: number) => Promise<void>;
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
  deleteCustomer: (id: string) => Promise<void>;
  collectCustomerPayment: (
    customer: Customer,
    amount: number,
    walletName: string,
    note: string,
    direction?: 'in' | 'out'
  ) => Promise<void>;
  getCustomerLastPrice: (customerId: string, productId: string) => number | null;

  addTransaction: (payload: Omit<Transaction, 'id' | 'ownerId' | 'refNo' | 'createdAt'>) => Promise<void>;
  transferBetweenWallets: (payload: {
    fromWallet: string;
    toWallet: string;
    amount: number;
    fee: number;
    note: string;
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
    paidAmount: number;
    walletName: string;
    note: string;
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
  }) => Promise<Transaction | null>;
  transferStockBetweenWarehouses: (payload: {
    productId: string;
    toWarehouse?: WarehouseType;
    toBranch?: string;
    qty: number;
    note: string;
  }) => Promise<boolean>;
  deleteTransaction: (id: string) => Promise<void>;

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

  saveSettings: (patch: Partial<ShopSettings>) => Promise<void>;
  ownerPinHash: string;
  ownerPinSalt: string;
  saveOwnerPin: (pinHash: string, pinSalt: string) => Promise<void>;
  userTablePrefs: Record<string, UserTableColumnPrefs>;
  saveUserTablePrefs: (tableKey: string, prefs: UserTableColumnPrefs) => void;
  restoreBackupJson: (backup: {
    products?: Product[];
    customers?: Customer[];
    repairs?: RepairTicket[];
    staff?: StaffMember[];
    sales?: Sale[];
    installments?: InstallmentContract[];
    transactions?: Transaction[];
    settings?: Partial<ShopSettings>;
  }) => Promise<number>;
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

  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [installments, setInstallments] = useState<InstallmentContract[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [appUsers, setAppUsers] = useState<AppUser[]>([]);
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
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  };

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
      setProducts([]);
      setSales([]);
      setRepairs([]);
      setInstallments([]);
      setCustomers([]);
      setTransactions([]);
      setStaff([]);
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

      if (hasAnyTab(['dashboard', 'pos', 'repairs', 'installments', 'inventory', 'storefront', 'sales', 'reports'])) {
        subscribeCol<Product>('products', setProducts);
      } else {
        setProducts([]);
      }

      if (hasAnyTab(['dashboard', 'pos', 'sales', 'reports', 'customers'])) {
        subscribeCol<Sale>('sales', setSales);
      } else {
        setSales([]);
      }

      if (hasAnyTab(['dashboard', 'repairs', 'reports', 'customers', 'staff'])) {
        subscribeCol<RepairTicket>('repairs', setRepairs);
      } else {
        setRepairs([]);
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
        subscribeCol<Transaction>('transactions', setTransactions);
      } else {
        setTransactions([]);
      }

      if (isManagerSession) {
        subscribeCol<StaffMember>('staff', setStaff);
      } else {
        setStaff([]);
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
      if (!item.inactive && item.showInStore && item.qty > 0) {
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
      const visibleProducts = products.filter((p) => !p.inactive && p.showInStore && p.qty > 0);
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

  const addProduct = async (item: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      const ref = await addDoc(collection(db, 'products'), {
        ...item,
        ownerId: u.uid,
        updatedAt: nowIso(),
      });
      await syncSinglePublicItem(u.uid, ref.id, item);
      pushToast(`تمت إضافة الصنف "${item.name}" للمخزن`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'products');
    }
  };

  const updateProduct = async (id: string, patch: Partial<Product>) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      const { id: _id, ownerId: _o, ...rest } = patch;
      await updateDoc(doc(db, 'products', id), { ...rest, updatedAt: nowIso() });
      const existing = products.find((p) => p.id === id);
      if (existing) {
        await syncSinglePublicItem(u.uid, id, { ...existing, ...rest });
      }
      pushToast('تم تحديث بيانات الصنف', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${id}`);
    }
  };

  const deleteProduct = async (id: string) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await deleteDoc(doc(db, 'products', id));
      await deleteDoc(doc(db, 'publicStoreItems', id)).catch(() => {});
      pushToast('تم حذف الصنف من المخزن', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${id}`);
    }
  };

  const bulkImportProducts = async (
    items: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>[]
  ): Promise<number> => {
    const u = await ensureUser();
    if (!u) return 0;
    const ts = nowIso();
    let imported = 0;
    const chunkSize = 350;
    try {
      for (let i = 0; i < items.length; i += chunkSize) {
        const chunk = items.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach((it) => {
          const ref = doc(collection(db, 'products'));
          batch.set(ref, { ...it, ownerId: u.uid, updatedAt: ts });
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

  const applyStocktakeAdjustments = async (
    adjustments: { productId: string; actualQty: number }[]
  ) => {
    const u = await ensureUser();
    if (!u || adjustments.length === 0) return;
    const ts = nowIso();
    const chunkSize = 350;
    try {
      for (let i = 0; i < adjustments.length; i += chunkSize) {
        const chunk = adjustments.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach(({ productId, actualQty }) => {
          const cleanQty = Math.max(0, Math.round(actualQty));
          const prod = products.find((p) => p.id === productId);
          batch.update(doc(db, 'products', productId), {
            qty: cleanQty,
            ...(prod ? { showInStore: cleanQty > 0 ? prod.showInStore : false } : {}),
            updatedAt: ts,
          });
        });
        await batch.commit();
      }
      // Keep storefront synced for adjusted store items
      for (const { productId, actualQty } of adjustments) {
        const prod = products.find((p) => p.id === productId);
        if (prod && prod.showInStore) {
          const cleanQty = Math.max(0, Math.round(actualQty));
          void syncSinglePublicItem(u.uid, productId, {
            ...prod,
            qty: cleanQty,
            showInStore: cleanQty > 0 ? prod.showInStore : false,
          });
        }
      }
      pushToast(`تم اعتماد تسوية الجرد لـ ${adjustments.length} صنف بنجاح!`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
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
          const patch: Partial<Product> = { updatedAt: ts };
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

  const completeSale: StoreContextValue['completeSale'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return null;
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
    // Trade-in is a tender/asset acquired at costPrice = tradeInCredit, NOT a price discount — compute profit before trade-in!
    const profit = subtotal - cleanDiscount + deliveryFee + extraChargesTotal - costTotal;
    const status = payload.status || 'completed';
    const cleanPaid = status === 'completed' ? Math.max(0, Number(payload.paidAmount) || 0) : 0;
    const prefix =
      status === 'held'
        ? 'H-'
        : status === 'quote'
        ? settings.quotePrefix || 'QT-'
        : settings.invoicePrefix || 'INV-';
    const invoiceNo = generateCode(prefix);
    const ts = nowIso();
    const actorName = getActorDisplayName();
    const structuredItems: SaleLineItem[] = payload.cart.slice(0, 100).map((i) => ({
      productId: String(i.productId || '').slice(0, 128),
      sku: String(i.sku || '').slice(0, 64),
      name: String(i.name || '').slice(0, 200),
      qty: Math.max(0, Number(i.qty) || 0),
      unitPrice: Math.max(0, Number(i.unitPrice) || 0),
      costPrice: Math.max(0, Number(i.costPrice) || 0),
      isService: Boolean(i.isService),
      ...(i.customFields && Object.keys(i.customFields).length > 0 ? { customFields: i.customFields } : {}),
    }));
    const cleanCustomFields =
      payload.customFields && Object.keys(payload.customFields).length > 0
        ? Object.fromEntries(
            Object.entries(payload.customFields)
              .filter(([k, v]) => k.trim() && String(v || '').trim())
              .slice(0, 15)
              .map(([k, v]) => [k.trim(), String(v).trim().slice(0, 160)])
          )
        : undefined;
    const saleData: Omit<Sale, 'id'> = {
      ownerId: u.uid,
      invoiceNo,
      customerId: String(payload.customerId || '').slice(0, 128),
      customerName: (payload.customerName || 'عميل نقدي').slice(0, 155),
      pricingTier: payload.pricingTier,
      itemsCount: payload.cart.reduce((s, i) => s + Math.max(0, Number(i.qty) || 0), 0),
      itemsSummary: payload.cart.map((i) => `${i.name} (×${i.qty})`).join('، ').slice(0, 950),
      items: structuredItems,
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
      costTotal,
      profit,
      paidAmount: cleanPaid,
      paymentMethod: String(payload.paymentMethod || 'كاش').slice(0, 38),
      walletName: String(payload.walletName || activeWallets[0] || 'خزينة المحل').slice(0, 78),
      status,
      note: String(payload.note || '').trim().slice(0, 490),
      ...(cleanCustomFields && Object.keys(cleanCustomFields).length > 0 ? { customFields: cleanCustomFields } : {}),
      createdByName: actorName,
      createdAt: ts,
    };

    try {
      const batch = writeBatch(db);
      const saleRef = doc(collection(db, 'sales'));
      batch.set(saleRef, saleData);
      const depletedStoreIds: string[] = [];

      if (status === 'completed') {
        const qtyByProduct = new Map<string, number>();
        payload.cart.forEach((ci) => {
          const existing = products.find((p) => p.id === ci.productId);
          if (existing && !existing.isService && !ci.isService) {
            qtyByProduct.set(existing.id, (qtyByProduct.get(existing.id) || 0) + ci.qty);
          }
        });
        qtyByProduct.forEach((deductQty, pid) => {
          const existing = products.find((p) => p.id === pid);
          if (existing) {
            const nextQty = Math.max(0, existing.qty - deductQty);
            batch.update(doc(db, 'products', existing.id), {
              qty: nextQty,
              showInStore: nextQty > 0 ? existing.showInStore : false,
              updatedAt: ts,
            });
            if (existing.showInStore && nextQty === 0) {
              depletedStoreIds.push(existing.id);
            }
          }
        });

        if (tradeInCredit > 0 && tradeInDevice) {
          const tradeRef = doc(collection(db, 'products'));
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
            costPrice: tradeInCredit,
            retailPrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
            wholesalePrice: Math.ceil((tradeInCredit * 1.08) / 5) * 5,
            showInStore: false,
            storePrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
            notes: `جهاز مستبدل ضمن فاتورة ${invoiceNo}`,
            updatedAt: ts,
          });
        }

        if (cleanPaid > 0) {
          const txRef = doc(collection(db, 'transactions'));
          batch.set(txRef, {
            ownerId: u.uid,
            refNo: generateCode('TRX-'),
            type: 'sale',
            direction: 'in',
            walletName: saleData.walletName,
            amount: cleanPaid,
            fee: 0,
            partyName: saleData.customerName,
            category: 'مبيعات نقطة البيع',
            note: `تحصيل فاتورة ${invoiceNo}`,
            createdByName: actorName,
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
                balance: cust.balance + remaining,
                loyaltyPoints: cust.loyaltyPoints + earnedPoints,
              });
            }
          }
        }
      }

      await batch.commit();
      for (const pid of depletedStoreIds) {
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
      return { id: saleRef.id, ...saleData };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'sales');
    }
  };

  const updateSaleInvoice: StoreContextValue['updateSaleInvoice'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return null;
    const { originalSale } = payload;
    const ts = nowIso();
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
    const nextStatus =
      payload.status || (originalSale.status === 'returned' ? 'completed' : originalSale.status);
    const nextPaid = nextStatus === 'completed' ? Math.max(0, Number(payload.paidAmount) || 0) : 0;

    const structuredItems: SaleLineItem[] = payload.cart.slice(0, 100).map((i) => ({
      productId: String(i.productId || '').slice(0, 128),
      sku: String(i.sku || '').slice(0, 64),
      name: String(i.name || '').slice(0, 200),
      qty: Math.max(0, Number(i.qty) || 0),
      unitPrice: Math.max(0, Number(i.unitPrice) || 0),
      costPrice: Math.max(0, Number(i.costPrice) || 0),
      isService: Boolean(i.isService),
      ...(i.customFields && Object.keys(i.customFields).length > 0 ? { customFields: i.customFields } : {}),
    }));

    const cleanCustomFields =
      payload.customFields && Object.keys(payload.customFields).length > 0
        ? Object.fromEntries(
            Object.entries(payload.customFields)
              .filter(([k, v]) => k.trim() && String(v || '').trim())
              .slice(0, 15)
              .map(([k, v]) => [k.trim(), String(v).trim().slice(0, 160)])
          )
        : {};

    const patch = {
      customerId: String(payload.customerId || '').slice(0, 128),
      customerName: (payload.customerName || 'عميل نقدي').slice(0, 155),
      pricingTier: payload.pricingTier,
      itemsCount: payload.cart.reduce((s, i) => s + Math.max(0, Number(i.qty) || 0), 0),
      itemsSummary: payload.cart.map((i) => `${i.name} (×${i.qty})`).join('، ').slice(0, 950),
      items: structuredItems,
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
      costTotal,
      profit,
      paidAmount: nextPaid,
      paymentMethod: String(payload.paymentMethod || 'كاش').slice(0, 38),
      walletName: String(payload.walletName || activeWallets[0] || 'خزينة المحل').slice(0, 78),
      status: nextStatus,
      note: String(payload.note || '').trim().slice(0, 490),
      customFields: cleanCustomFields,
    };

    const wasCompleted = originalSale.status === 'completed';
    const isNowCompleted = nextStatus === 'completed';
    const depletedStoreIds: string[] = [];

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'sales', originalSale.id), patch);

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
        const existing = products.find((p) => p.id === pid);
        if (existing && !existing.isService) {
          const nextQty = Math.max(0, existing.qty + delta);
          batch.update(doc(db, 'products', existing.id), {
            qty: nextQty,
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
        const tradeRef = doc(collection(db, 'products'));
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
          costPrice: tradeInCredit,
          retailPrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
          wholesalePrice: Math.ceil((tradeInCredit * 1.08) / 5) * 5,
          showInStore: false,
          storePrice: Math.ceil((tradeInCredit * 1.15) / 5) * 5,
          notes: `جهاز مستبدل ضمن فاتورة ${originalSale.invoiceNo}`,
          updatedAt: ts,
        });
      }

      // 2) Reconcile treasury (append-only adjustment transactions)
      const oldPaid = wasCompleted ? originalSale.paidAmount : 0;
      const oldWallet = originalSale.walletName || activeWallets[0] || 'خزينة المحل';
      const newWallet = patch.walletName;

      if (oldWallet === newWallet) {
        const paidDiff = nextPaid - oldPaid;
        if (paidDiff > 0) {
          batch.set(doc(collection(db, 'transactions')), {
            ownerId: u.uid,
            refNo: generateCode('ADJ-'),
            type: 'sale',
            direction: 'in',
            walletName: newWallet,
            amount: paidDiff,
            fee: 0,
            partyName: patch.customerName,
            category: 'تسوية تعديل فاتورة بيع',
            note: `زيادة مدفوع عند تعديل الفاتورة ${originalSale.invoiceNo}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            createdByName: actorName,
            createdAt: ts,
          });
        } else if (paidDiff < 0) {
          batch.set(doc(collection(db, 'transactions')), {
            ownerId: u.uid,
            refNo: generateCode('ADJ-'),
            type: 'sale',
            direction: 'out',
            walletName: oldWallet,
            amount: Math.abs(paidDiff),
            fee: 0,
            partyName: patch.customerName,
            category: 'تسوية تعديل فاتورة بيع',
            note: `رد فرق مدفوع عند تعديل الفاتورة ${originalSale.invoiceNo}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            createdByName: actorName,
            createdAt: ts,
          });
        }
      } else {
        if (oldPaid > 0) {
          batch.set(doc(collection(db, 'transactions')), {
            ownerId: u.uid,
            refNo: generateCode('ADJ-'),
            type: 'sale',
            direction: 'out',
            walletName: oldWallet,
            amount: oldPaid,
            fee: 0,
            partyName: originalSale.customerName,
            category: 'تسوية خزينة تعديل فاتورة',
            note: `نقل مدفوع الفاتورة ${originalSale.invoiceNo} إلى ${newWallet}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            createdByName: actorName,
            createdAt: ts,
          });
        }
        if (nextPaid > 0) {
          batch.set(doc(collection(db, 'transactions')), {
            ownerId: u.uid,
            refNo: generateCode('ADJ-'),
            type: 'sale',
            direction: 'in',
            walletName: newWallet,
            amount: nextPaid,
            fee: 0,
            partyName: patch.customerName,
            category: 'تسوية خزينة تعديل فاتورة',
            note: `تحصيل الفاتورة المعدلة ${originalSale.invoiceNo}`.slice(0, 490),
            originalRefNo: originalSale.invoiceNo,
            createdByName: actorName,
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
        const cust = customers.find((c) => c.id === newCid);
        if (cust && (debtDiff !== 0 || ptsDiff !== 0)) {
          batch.update(doc(db, 'customers', cust.id), {
            balance: cust.balance + debtDiff,
            loyaltyPoints: Math.max(0, cust.loyaltyPoints + ptsDiff),
          });
        }
      } else {
        if (oldCid && (oldRem > 0 || oldPts > 0)) {
          const oldCust = customers.find((c) => c.id === oldCid);
          if (oldCust) {
            batch.update(doc(db, 'customers', oldCust.id), {
              balance: oldCust.balance - oldRem,
              loyaltyPoints: Math.max(0, oldCust.loyaltyPoints - oldPts),
            });
          }
        }
        if (newCid && (newRem > 0 || newPts > 0)) {
          const newCust = customers.find((c) => c.id === newCid);
          if (newCust) {
            batch.update(doc(db, 'customers', newCust.id), {
              balance: newCust.balance + newRem,
              loyaltyPoints: newCust.loyaltyPoints + newPts,
            });
          }
        }
      }

      await batch.commit();
      for (const pid of depletedStoreIds) {
        void deleteDoc(doc(db, 'publicStoreItems', pid)).catch(() => {});
      }
      pushToast(`تم حفظ تعديلات الفاتورة ${originalSale.invoiceNo} وتسوية المخزون والخزينة بنجاح!`, 'success');
      return { ...originalSale, ...patch };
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

    // Validate stock availability before converting
    const qtyByProduct = new Map<string, number>();
    if (Array.isArray(quote.items)) {
      quote.items.forEach((li) => {
        if (!li.isService && li.productId && li.qty > 0) {
          qtyByProduct.set(li.productId, (qtyByProduct.get(li.productId) || 0) + li.qty);
        }
      });
    }
    const allowOutOfStock = isOwner || currentAppUser?.perms?.allowSellUnavailableQty === true;
    if (!allowOutOfStock) {
      for (const [pid, needQty] of qtyByProduct.entries()) {
        const prod = products.find((p) => p.id === pid);
        if (prod && !prod.isService && prod.qty < needQty) {
          pushToast(`الكمية المتاحة من "${prod.name}" (${prod.qty}) أقل من المطلوب (${needQty})`, 'warning');
          return false;
        }
      }
    }

    try {
      const batch = writeBatch(db);
      const depletedStoreIds: string[] = [];

      batch.update(doc(db, 'sales', quote.id), {
        status: 'completed',
        paidAmount,
        paymentMethod: effectivePayMethod,
        walletName: cleanWallet,
      });

      // Deduct stock for all non-service items
      qtyByProduct.forEach((deductQty, pid) => {
        const prod = products.find((p) => p.id === pid);
        if (prod && !prod.isService) {
          const nextQty = Math.max(0, prod.qty - deductQty);
          batch.update(doc(db, 'products', prod.id), {
            qty: nextQty,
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
        const tradeRef = doc(collection(db, 'products'));
        batch.set(tradeRef, {
          ownerId: u.uid,
          sku: generateCode('TRD-'),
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
          costPrice: quote.tradeInCredit,
          retailPrice: Math.ceil((quote.tradeInCredit * 1.15) / 5) * 5,
          wholesalePrice: Math.ceil((quote.tradeInCredit * 1.08) / 5) * 5,
          showInStore: false,
          storePrice: Math.ceil((quote.tradeInCredit * 1.15) / 5) * 5,
          notes: `جهاز مستبدل ضمن فاتورة ${quote.invoiceNo}`,
          updatedAt: ts,
        });
      }

      if (paidAmount > 0) {
        const txRef = doc(collection(db, 'transactions'));
        batch.set(txRef, {
          ownerId: u.uid,
          refNo: generateCode('TRX-'),
          type: 'sale',
          direction: 'in',
          walletName: cleanWallet,
          amount: paidAmount,
          fee: 0,
          partyName: quote.customerName,
          category: 'تحويل عرض سعر لفاتورة',
          note: `تحصيل فاتورة ${quote.invoiceNo}`,
          originalRefNo: quote.invoiceNo,
          createdByName: actorName,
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
              balance: cust.balance + remaining,
              loyaltyPoints: cust.loyaltyPoints + earnedPoints,
            });
          }
        }
      }

      await batch.commit();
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
    if (sale.status !== 'completed') {
      pushToast('لا يمكن عمل مرتجع إلا لفاتورة بيع مكتملة.', 'warning');
      return null;
    }
    const ts = nowIso();
    const actorName = getActorDisplayName();
    try {
      const batch = writeBatch(db);
      const prevReturned = sale.returnedItems || {};
      const nextReturned: Record<string, number> = { ...prevReturned };

      // Automatically restore remaining unreturned quantities of structured non-service line items back to inventory
      const restockByProduct = new Map<string, number>();
      const returnedLineItems: NonNullable<Transaction['items']> = [];
      if (Array.isArray(sale.items)) {
        sale.items.forEach((li, idx) => {
          const itemKey = `${li.productId || 'item'}_${idx}`;
          const alreadyRet = Number(prevReturned[itemKey] || prevReturned[li.productId] || 0);
          const remainingQty = Math.max(0, li.qty - alreadyRet);
          if (remainingQty > 0) {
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
            }
          }
        });
      }

      batch.update(doc(db, 'sales', sale.id), {
        status: 'returned',
        returnedItems: nextReturned,
      });

      let restockedCount = 0;
      restockByProduct.forEach((addQty, pid) => {
        const prod = products.find((p) => p.id === pid);
        if (prod && !prod.isService) {
          batch.update(doc(db, 'products', prod.id), {
            qty: prod.qty + addQty,
            updatedAt: ts,
          });
          restockedCount += addQty;
        }
      });

      // Reverse unpaid customer debt & earned loyalty points!
      const unpaidDebt = Math.max(0, sale.total - (sale.paidAmount || 0));
      const earnedPoints = Math.floor((sale.paidAmount || 0) / 100);
      if (sale.customerId && (unpaidDebt > 0 || earnedPoints > 0)) {
        const cust = customers.find((c) => c.id === sale.customerId);
        if (cust) {
          batch.update(doc(db, 'customers', cust.id), {
            balance: cust.balance - unpaidDebt,
            loyaltyPoints: Math.max(0, cust.loyaltyPoints - earnedPoints),
          });
        }
      }

      const txRef = doc(collection(db, 'transactions'));
      const txPayload: Omit<Transaction, 'id'> = {
        ownerId: u.uid,
        refNo: generateCode('SRET-'),
        type: 'sale',
        direction: 'out',
        walletName: sale.walletName || activeWallets[0] || 'خزينة المحل',
        amount: sale.paidAmount || 0,
        fee: 0,
        partyName: sale.customerName || 'عميل نقدي',
        category: unpaidDebt > 0 && (sale.paidAmount || 0) === 0 ? 'مرتجع مبيعات كامل (آجل)' : 'مرتجع مبيعات كامل',
        note: `فاتورة مرتجع كاملة للفاتورة ${sale.invoiceNo}${restockedCount > 0 ? ` (أُعيد للمخزن ${restockedCount} قطعة)` : ''}${unpaidDebt > 0 ? ` | تم إلغاء مديونية ${unpaidDebt.toLocaleString('en-US')} ${getActiveCurrencySymbol()}` : ''}`.slice(0, 480),
        items: returnedLineItems.slice(0, 100),
        invoiceTotal: sale.total,
        discountAmount: sale.discount || 0,
        originalRefNo: sale.invoiceNo,
        createdByName: actorName,
        createdAt: ts,
      };
      batch.set(txRef, txPayload);
      await batch.commit();
      pushToast(
        restockedCount > 0
          ? `تم إصدار فاتورة مرتجع ${txPayload.refNo} وإعادة ${restockedCount} قطعة للمخزن`
          : `تم إصدار فاتورة مرتجع ${txPayload.refNo} للفاتورة ${sale.invoiceNo}`,
        'warning'
      );
      return { id: txRef.id, ...txPayload };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
      return null;
    }
  };

  const returnSaleItems: StoreContextValue['returnSaleItems'] = async ({
    sale,
    items,
    refundMode,
    walletName,
    note,
    markInvoiceReturned = false,
  }) => {
    const u = await ensureUser();
    if (!u || items.length === 0) return null;
    if (sale.status !== 'completed') {
      pushToast('هذه الفاتورة غير مكتملة أو تم إرجاعها مسبقاً.', 'warning');
      return null;
    }
    const prevReturned = sale.returnedItems || {};
    const saleItemsList = Array.isArray(sale.items) ? sale.items : [];
    const nextReturned: Record<string, number> = { ...prevReturned };

    // Cap every returned quantity to remaining unreturned qty to prevent infinite repeat returns
    const cappedItems: typeof items = [];
    for (const reqItem of items) {
      if (reqItem.qty <= 0) continue;
      const matchIdx = saleItemsList.findIndex(
        (li) => li.productId === reqItem.productId && li.name === reqItem.name
      );
      const itemKey = matchIdx >= 0 ? `${reqItem.productId || 'item'}_${matchIdx}` : reqItem.productId;
      const origQty = matchIdx >= 0 ? saleItemsList[matchIdx].qty : reqItem.qty;
      const alreadyRet = Number(prevReturned[itemKey] || prevReturned[reqItem.productId] || 0);
      const maxAllow = Math.max(0, origQty - alreadyRet);
      const allowedQty = Math.min(reqItem.qty, maxAllow);
      if (allowedQty > 0) {
        nextReturned[itemKey] = alreadyRet + allowedQty;
        cappedItems.push({ ...reqItem, qty: allowedQty });
      }
    }
    if (cappedItems.length === 0) {
      pushToast('تم إرجاع كل كميات الأصناف المحددة مسبقاً من هذه الفاتورة.', 'warning');
      return null;
    }

    const isCredit = refundMode === 'credit';
    const cust = sale.customerId ? customers.find((c) => c.id === sale.customerId) : undefined;
    if (isCredit && !cust) {
      pushToast('لا يمكن التسوية على الحساب بدون عميل مسجّل على الفاتورة؛ اختر رد نقدي.', 'warning');
      return null;
    }

    const ts = nowIso();
    const actorName = getActorDisplayName();
    const rawItemsValue = cappedItems.reduce((s, i) => s + i.qty * i.unitPrice, 0);
    // Prorate invoice-level discount & VAT accurately onto returned items
    const discountRatio = sale.subtotal > 0 ? Math.min(1, Math.max(0, (sale.discount || 0) / sale.subtotal)) : 0;
    const afterDisc = rawItemsValue * (1 - discountRatio);
    const taxableSaleBase = Math.max(0, sale.subtotal - (sale.discount || 0));
    const vatRatio = taxableSaleBase > 0 && (sale.taxAmount || 0) > 0 ? (sale.taxAmount || 0) / taxableSaleBase : 0;
    const totalRefund = Math.round(afterDisc * (1 + vatRatio) * 100) / 100;

    // Check if ALL line items on the invoice are now fully returned
    const allItemsNowReturned =
      saleItemsList.length > 0 &&
      saleItemsList.every((li, idx) => {
        const key = `${li.productId || 'item'}_${idx}`;
        return Number(nextReturned[key] || 0) >= li.qty;
      });
    const shouldMarkReturned = markInvoiceReturned || allItemsNowReturned;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'sales', sale.id), {
        returnedItems: nextReturned,
        ...(shouldMarkReturned ? { status: 'returned' } : {}),
      });
      const restockMap = new Map<string, number>();
      cappedItems.forEach((li) => {
        if (!li.isService && li.productId) {
          restockMap.set(li.productId, (restockMap.get(li.productId) || 0) + li.qty);
        }
      });
      restockMap.forEach((addQty, pid) => {
        const prod = products.find((p) => p.id === pid);
        if (prod && !prod.isService) {
          batch.update(doc(db, 'products', prod.id), {
            qty: prod.qty + addQty,
            updatedAt: ts,
          });
        }
      });
      if (isCredit && cust && totalRefund > 0) {
        batch.update(doc(db, 'customers', cust.id), {
          balance: cust.balance - totalRefund,
        });
      }
      const summaryText = cappedItems.map((i) => `${i.name} (×${i.qty} @ ${i.unitPrice})`).join('، ');
      const txRef = doc(collection(db, 'transactions'));
      const txPayload: Omit<Transaction, 'id'> = {
        ownerId: u.uid,
        refNo: generateCode('SRET-'),
        type: 'sale',
        direction: 'out',
        walletName,
        amount: isCredit ? 0 : totalRefund,
        fee: 0,
        partyName: sale.customerName || 'عميل نقدي',
        category: isCredit ? 'مرتجع من فاتورة (خصم من العميل)' : 'مرتجع من فاتورة (نقدي)',
        note: `${note ? `${note} — ` : ''}مرتجع من ${sale.invoiceNo}: ${summaryText} = ${totalRefund.toLocaleString('en-US')} ${getActiveCurrencySymbol()}`.slice(0, 480),
        items: cappedItems.slice(0, 100).map((li) => ({
          productId: li.productId,
          sku: products.find((p) => p.id === li.productId)?.sku || '',
          name: li.name,
          qty: li.qty,
          unitPrice: li.unitPrice,
        })),
        invoiceTotal: totalRefund,
        discountAmount: Math.round((rawItemsValue - afterDisc) * 100) / 100,
        originalRefNo: sale.invoiceNo,
        createdByName: actorName,
        createdAt: ts,
      };
      batch.set(txRef, txPayload);
      await batch.commit();
      pushToast(`تم إصدار فاتورة مرتجع ${txPayload.refNo} من الفاتورة ${sale.invoiceNo} بنجاح`, 'warning');
      return { id: txRef.id, ...txPayload };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
      return null;
    }
  };

  const createRepair: StoreContextValue['createRepair'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return null;
    const ts = nowIso();
    const ticketNo = generateCode(settings.repairPrefix || 'R-');
    const data: Omit<RepairTicket, 'id'> = {
      ...payload,
      ownerId: u.uid,
      ticketNo,
      createdAt: ts,
      updatedAt: ts,
    };
    try {
      const batch = writeBatch(db);
      const ref = doc(collection(db, 'repairs'));
      batch.set(ref, data);
      if (payload.deposit > 0) {
        const txRef = doc(collection(db, 'transactions'));
        batch.set(txRef, {
          ownerId: u.uid,
          refNo: generateCode('REP-'),
          type: 'repair',
          direction: 'in',
          walletName: 'خزينة الصيانة',
          amount: payload.deposit,
          fee: 0,
          partyName: payload.customerName,
          category: 'عربون صيانة',
          note: `عربون تذكرة ${ticketNo} - ${payload.deviceModel}`,
          createdAt: ts,
        });
      }
      await batch.commit();
      pushToast(`تم استلام جهاز الصيانة بتذكرة ${ticketNo}`, 'success');
      return { id: ref.id, ...data };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'repairs');
    }
  };

  const updateRepairStatus = async (
    id: string,
    status: RepairStatus,
    patch?: Partial<RepairTicket>
  ) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    const current = repairs.find((r) => r.id === id);
    try {
      const batch = writeBatch(db);
      const { id: _id, ownerId: _o, ...rest } = patch || {};
      batch.update(doc(db, 'repairs', id), { ...rest, status, updatedAt: ts });
      if (status === 'delivered' && current && current.status !== 'delivered') {
        const finalCost = patch?.finalCost ?? current.finalCost ?? current.estimatedCost;
        const remaining = Math.max(0, finalCost - current.deposit);
        if (remaining > 0) {
          const txRef = doc(collection(db, 'transactions'));
          batch.set(txRef, {
            ownerId: u.uid,
            refNo: generateCode('REP-'),
            type: 'repair',
            direction: 'in',
            walletName: 'خزينة الصيانة',
            amount: remaining,
            fee: 0,
            partyName: current.customerName,
            category: 'تحصيل صيانة',
            note: `تسليم تذكرة ${current.ticketNo} - ${current.deviceModel}`,
            createdAt: ts,
          });
        }
      }
      await batch.commit();
      pushToast('تم تحديث حالة تذكرة الصيانة', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `repairs/${id}`);
    }
  };

  const consumeRepairPart = async (repair: RepairTicket, product: Product) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    try {
      const batch = writeBatch(db);
      const nextPartsCost = repair.partsCost + product.costPrice;
      const nextFinal = Math.max(repair.finalCost, nextPartsCost + 150);
      batch.update(doc(db, 'repairs', repair.id), {
        partsCost: nextPartsCost,
        finalCost: nextFinal,
        notes: `${repair.notes ? repair.notes + ' | ' : ''}تم صرف قطعة: ${product.name} (${product.costPrice} ج.م)`.slice(0, 990),
        updatedAt: ts,
      });
      batch.update(doc(db, 'products', product.id), {
        qty: Math.max(0, product.qty - 1),
        updatedAt: ts,
      });
      await batch.commit();
      pushToast(`تم صرف "${product.name}" للتذكرة ${repair.ticketNo} وخصمها من المخزن`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `repairs/${repair.id}`);
    }
  };

  const deleteRepair = async (id: string) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await deleteDoc(doc(db, 'repairs', id));
      pushToast('تم حذف تذكرة الصيانة', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `repairs/${id}`);
    }
  };

  const createInstallment: StoreContextValue['createInstallment'] = async (
    payload,
    walletName,
    productId
  ) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    const contractNo = generateCode('INS-');
    try {
      const batch = writeBatch(db);
      const ref = doc(collection(db, 'installments'));
      batch.set(ref, { ...payload, ownerId: u.uid, contractNo, createdAt: ts });
      const upfront = payload.downPayment + payload.adminFee;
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
          createdAt: ts,
        });
      }
      if (productId) {
        const prod = products.find((p) => p.id === productId);
        if (prod) {
          batch.update(doc(db, 'products', prod.id), {
            qty: Math.max(0, prod.qty - 1),
            updatedAt: ts,
          });
        }
      }
      await batch.commit();
      pushToast(`تم تسجيل عقد التقسيط ${contractNo} بنجاح!`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'installments');
    }
  };

  const payInstallmentMonth = async (contract: InstallmentContract, walletName: string) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    const nextPaid = Math.min(contract.months, contract.paidMonths + 1);
    const nextStatus = nextPaid >= contract.months ? 'completed' : 'active';
    const d = new Date(contract.nextDueDate || ts);
    d.setMonth(d.getMonth() + 1);
    const nextDueDate = d.toISOString().slice(0, 10);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'installments', contract.id), {
        paidMonths: nextPaid,
        status: nextStatus,
        nextDueDate,
      });
      const txRef = doc(collection(db, 'transactions'));
      batch.set(txRef, {
        ownerId: u.uid,
        refNo: generateCode('QST-'),
        type: 'installment',
        direction: 'in',
        walletName,
        amount: contract.monthlyAmount,
        fee: 0,
        partyName: contract.customerName,
        category: 'تحصيل قسط شهري',
        note: `قسط ${nextPaid}/${contract.months} - عقد ${contract.contractNo}`,
        createdAt: ts,
      });
      await batch.commit();
      pushToast(`تم تحصيل القسط رقم ${nextPaid} للعقد ${contract.contractNo}`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `installments/${contract.id}`);
    }
  };

  const addCustomer = async (
    payload: Omit<Customer, 'id' | 'ownerId' | 'createdAt'>
  ): Promise<Customer | null> => {
    const u = await ensureUser();
    if (!u) return null;
    try {
      const ts = nowIso();
      const docData: Omit<Customer, 'id'> = {
        ...payload,
        ownerId: u.uid,
        createdAt: ts,
      };
      const ref = await addDoc(collection(db, 'customers'), docData);
      pushToast(`تم تسجيل "${payload.name}" بنجاح`, 'success');
      return { id: ref.id, ...docData };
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
      const { id: _id, ownerId: _o, ...rest } = patch;
      await updateDoc(doc(db, 'customers', id), rest);
      pushToast('تم تحديث بيانات الحساب', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `customers/${id}`);
    }
  };

  const deleteCustomer = async (id: string) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await deleteDoc(doc(db, 'customers', id));
      pushToast('تم حذف الحساب', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customers/${id}`);
    }
  };

  const collectCustomerPayment = async (
    customer: Customer,
    amount: number,
    walletName: string,
    note: string
  ) => {
    const u = await ensureUser();
    if (!u) return;
    const ts = nowIso();
    const isSupplier = customer.kind === 'supplier';
    try {
      const batch = writeBatch(db);
      const nextBalance = isSupplier ? customer.balance + amount : customer.balance - amount;
      batch.update(doc(db, 'customers', customer.id), { balance: nextBalance });
      const txRef = doc(collection(db, 'transactions'));
      batch.set(txRef, {
        ownerId: u.uid,
        refNo: generateCode('PAY-'),
        type: 'debt_payment',
        direction: isSupplier ? 'out' : 'in',
        walletName,
        amount,
        fee: 0,
        partyName: customer.name,
        category: isSupplier ? 'سداد لمورد' : 'تحصيل مديونية عميل',
        note: note || (isSupplier ? 'دفعة مورد' : 'دفعة من حساب عميل'),
        createdAt: ts,
      });
      await batch.commit();
      pushToast(
        isSupplier
          ? `تم تسجيل دفعة ${amount} ج.م للمورد ${customer.name}`
          : `تم تحصيل ${amount} ج.م من العميل ${customer.name}`,
        'success'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `customers/${customer.id}`);
    }
  };

  const addTransaction = async (
    payload: Omit<Transaction, 'id' | 'ownerId' | 'refNo' | 'createdAt'>
  ) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await addDoc(collection(db, 'transactions'), {
        ...payload,
        ownerId: u.uid,
        refNo: generateCode('TRX-'),
        createdAt: nowIso(),
      });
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
    const prod = products.find((p) => p.id === productId);
    if (!prod || qty <= 0) return;
    const ts = nowIso();
    const totalCost = qty * unitCost;
    const isCredit = paymentMode === 'credit';
    const canEditCust = isOwner || allowedTabs.includes('customers');
    const supplier = supplierId ? customers.find((c) => c.id === supplierId) : undefined;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'products', prod.id), {
        qty: prod.qty + qty,
        costPrice: unitCost,
        updatedAt: ts,
      });
      if (isCredit && supplier && canEditCust) {
        batch.update(doc(db, 'customers', supplier.id), {
          balance: supplier.balance - totalCost,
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
        note:
          note ||
          `شراء ${isCredit ? '(آجل) ' : ''}${prod.name} (×${qty}) بسعر ${unitCost} ج.م = ${totalCost.toLocaleString('en-US')} ج.م`,
        createdAt: ts,
      });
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
  }) => {
    const u = await ensureUser();
    if (!u) return null;
    const prod = products.find((p) => p.id === productId);
    if (!prod || qty <= 0) return null;
    if (!prod.isService && qty > prod.qty) {
      pushToast(`الكمية المتاحة بالمخزن (${prod.qty}) أقل من كمية المرتجع المطلوبة`, 'warning');
      return null;
    }
    const ts = nowIso();
    const totalRefund = qty * unitCost;
    const isCredit = refundMode === 'credit';
    const canEditCust = isOwner || allowedTabs.includes('customers');
    const supplier = supplierId ? customers.find((c) => c.id === supplierId) : undefined;
    try {
      const batch = writeBatch(db);
      if (!prod.isService) {
        batch.update(doc(db, 'products', prod.id), {
          qty: Math.max(0, prod.qty - qty),
          updatedAt: ts,
        });
      }
      if (isCredit && supplier && canEditCust) {
        batch.update(doc(db, 'customers', supplier.id), {
          balance: supplier.balance + totalRefund,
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
          note ||
          `مرتجع شراء ${prod.name} (×${qty} @ ${unitCost}) = ${totalRefund.toLocaleString('en-US')} ج.م`
        ).slice(0, 480),
        items: [
          {
            productId: prod.id,
            sku: prod.sku || '',
            name: prod.name,
            qty,
            unitPrice: unitCost,
          },
        ],
        invoiceTotal: totalRefund,
        createdAt: ts,
      };
      batch.set(txRef, txPayload);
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
  }) => {
    const u = await ensureUser();
    if (!u) return null;
    const prod = products.find((p) => p.id === productId);
    if (!prod || qty <= 0) return null;
    const ts = nowIso();
    const totalRefund = qty * unitPrice;
    const isCredit = refundMode === 'credit';
    const canEditCust = isOwner || allowedTabs.includes('customers');
    const cust = customerId ? customers.find((c) => c.id === customerId) : undefined;
    try {
      const batch = writeBatch(db);
      if (!prod.isService) {
        batch.update(doc(db, 'products', prod.id), {
          qty: prod.qty + qty,
          updatedAt: ts,
        });
      }
      if (isCredit && cust && canEditCust) {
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
          `مرتجع بيع ${prod.name} (×${qty} @ ${unitPrice}) = ${totalRefund.toLocaleString('en-US')} ج.م`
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
    supplierId,
    supplierName,
    paidAmount,
    walletName,
    note,
  }) => {
    const u = await ensureUser();
    if (!u || items.length === 0) return null;
    const valid = items.filter((i) => i.qty > 0);
    if (valid.length === 0) return null;
    const ts = nowIso();
    const refNo = generateCode('PUR-');
    const subtotal = valid.reduce((s, i) => s + i.qty * i.unitCost, 0);
    const cleanDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
    const cleanExtra = Math.max(0, Number(extraChargesTotal) || 0);
    const netTotal = Math.max(0, subtotal - cleanDiscount + cleanExtra);
    const cleanPaid = Math.min(netTotal, Math.max(0, Number(paidAmount) || 0));
    const remainingDebt = Math.max(0, netTotal - cleanPaid);
    const canEditCust = isOwner || allowedTabs.includes('customers');
    const supplier = supplierId ? customers.find((c) => c.id === supplierId) : undefined;

    try {
      const batch = writeBatch(db);
      // Aggregate purchases by productId in case an item was added twice
      const agg = new Map<string, { addQty: number; unitCost: number }>();
      valid.forEach((it) => {
        const prev = agg.get(it.productId);
        agg.set(it.productId, {
          addQty: (prev?.addQty || 0) + it.qty,
          unitCost: it.unitCost,
        });
      });
      agg.forEach(({ addQty, unitCost }, pid) => {
        const prod = products.find((p) => p.id === pid);
        if (prod) {
          batch.update(doc(db, 'products', prod.id), {
            qty: prod.qty + addQty,
            costPrice: unitCost,
            updatedAt: ts,
          });
        }
      });

      if (remainingDebt > 0 && supplier && canEditCust) {
        batch.update(doc(db, 'customers', supplier.id), {
          balance: supplier.balance - remainingDebt,
        });
      }

      const summary = valid.map((i) => `${i.name} (×${i.qty} @ ${i.unitCost})`).join('، ');
      const txRef = doc(collection(db, 'transactions'));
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
        note: `${note ? `${note} — ` : ''}${summary} | إجمالي ${netTotal.toLocaleString('en-US')} ج.م${cleanDiscount > 0 ? ` (خصم ${cleanDiscount})` : ''}${remainingDebt > 0 ? ` | متبقي للمورد ${remainingDebt.toLocaleString('en-US')} ج.م` : ''}`.slice(0, 490),
        items: valid.map((i) => ({
          productId: i.productId,
          sku: i.sku || '',
          name: i.name,
          qty: i.qty,
          unitPrice: i.unitCost,
        })),
        invoiceTotal: netTotal,
        discountAmount: cleanDiscount,
        extraChargesTotal: cleanExtra,
        createdAt: ts,
      };
      batch.set(txRef, txPayload);

      await batch.commit();
      pushToast(`تم اعتماد فاتورة الشراء ${refNo} (${valid.length} صنف) وتحديث المخزن بنجاح!`, 'success');
      return { id: txRef.id, ...txPayload };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
      return null;
    }
  };

  const transferStockBetweenWarehouses: StoreContextValue['transferStockBetweenWarehouses'] = async ({
    productId,
    toWarehouse,
    qty,
    note,
  }) => {
    const u = await ensureUser();
    if (!u) return false;
    const prod = products.find((p) => p.id === productId);
    if (!prod || prod.warehouse === toWarehouse) {
      pushToast('اختر مخزناً مختلفاً عن المخزن الحالي للصنف', 'warning');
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
    try {
      const batch = writeBatch(db);
      const existingTarget = products.find(
        (p) =>
          p.id !== prod.id &&
          p.warehouse === toWarehouse &&
          (p.sku === prod.sku || p.name.trim().toLowerCase() === prod.name.trim().toLowerCase())
      );

      if (moveQty >= prod.qty && !existingTarget) {
        // Move entire item record directly to target warehouse
        batch.update(doc(db, 'products', prod.id), {
          warehouse: toWarehouse,
          notes: `${prod.notes ? `${prod.notes} | ` : ''}نُقل من ${whLabel(prod.warehouse)}${note ? `: ${note}` : ''}`.slice(0, 490),
          updatedAt: ts,
        });
      } else {
        // Deduct from source product
        batch.update(doc(db, 'products', prod.id), {
          qty: Math.max(0, prod.qty - moveQty),
          updatedAt: ts,
        });
        if (existingTarget) {
          batch.update(doc(db, 'products', existingTarget.id), {
            qty: existingTarget.qty + moveQty,
            updatedAt: ts,
          });
        } else {
          const { id: _id, ...rest } = prod;
          const destRef = doc(collection(db, 'products'));
          batch.set(destRef, {
            ...rest,
            ownerId: u.uid,
            warehouse: toWarehouse,
            qty: moveQty,
            notes: `محوّل من ${whLabel(prod.warehouse)}${note ? ` — ${note}` : ''}`.slice(0, 490),
            updatedAt: ts,
          });
        }
      }
      await batch.commit();
      pushToast(
        `تم تحويل ${moveQty} من "${prod.name}" من ${whLabel(prod.warehouse)} إلى ${whLabel(toWarehouse)} بنجاح`,
        'success'
      );
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
      return false;
    }
  };

  const deleteTransaction = async (id: string) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await deleteDoc(doc(db, 'transactions', id));
      pushToast('تم حذف الحركة المالية', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `transactions/${id}`);
    }
  };

  const addStaff = async (payload: Omit<StaffMember, 'id' | 'ownerId' | 'createdAt'>) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await addDoc(collection(db, 'staff'), {
        ...payload,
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
      await updateDoc(doc(db, 'staff', id), rest);
      pushToast('تم تحديث بيانات الموظف', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `staff/${id}`);
    }
  };

  const deleteStaff = async (id: string) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      await deleteDoc(doc(db, 'staff', id));
      pushToast('تم حذف الموظف', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `staff/${id}`);
    }
  };

  const transferBetweenWallets: StoreContextValue['transferBetweenWallets'] = async (payload) => {
    const u = await ensureUser();
    if (!u) return;
    const isOwnerNow = Boolean(user && workspaceOwnerIdRef.current && user.uid === workspaceOwnerIdRef.current);
    const forcedTarget = !isOwnerNow ? (currentAppUser?.forcedTransferTargetWallet || '').trim() : '';
    const effectiveTo = forcedTarget || payload.toWallet;
    const amount = Math.max(0, Number(payload.amount) || 0);
    const fee = Math.max(0, Number(payload.fee) || 0);
    if (amount <= 0 || !payload.fromWallet || !effectiveTo || payload.fromWallet === effectiveTo) {
      pushToast('اختر خزينتين مختلفتين وأدخل مبلغاً صحيحاً', 'warning');
      return;
    }
    const ts = nowIso();
    const refBase = generateCode('TRF-');
    try {
      const batch = writeBatch(db);
      batch.set(doc(collection(db, 'transactions')), {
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
        createdAt: ts,
      });
      batch.set(doc(collection(db, 'transactions')), {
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
        createdAt: ts,
      });
      await batch.commit();
      pushToast(`تم تحويل ${amount.toLocaleString('en-US')} ج.م من "${payload.fromWallet}" إلى "${effectiveTo}"`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions');
    }
  };

  const createAppUser: StoreContextValue['createAppUser'] = async (payload) => {
    if (!auth.currentUser || !workspaceOwnerIdRef.current || auth.currentUser.uid !== workspaceOwnerIdRef.current) {
      pushToast('فقط مدير ومالك المؤسسة يمكنه إنشاء حسابات مستخدمين جديدة.', 'error');
      return false;
    }
    const ownerId = workspaceOwnerIdRef.current;
    try {
      const cleanPin = payload.pin ? normalizePinDigits(payload.pin) : '';
      if (payload.pin && payload.pin.trim() !== '' && !isValidFourDigitPin(cleanPin)) {
        pushToast('رمز الـ PIN السريع يجب أن يتكون من 4 أرقام بالضبط.', 'warning');
        return false;
      }
      const hashedPin = cleanPin ? await hashQuickPin(cleanPin) : { pinHash: '', pinSalt: '' };
      const { uid, email, username } = await provisionStaffAuthUser(payload.username, payload.password);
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
        canRestoreBackup: Boolean(payload.canRestoreBackup),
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
        perms: payload.perms || {},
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
      pushToast(`تم إنشاء حساب المستخدم "@${username}"${linkedStaff ? ` وربطه بالموظف "${linkedStaff.name}"` : ''} بنجاح!`, 'success');
      return true;
    } catch (err) {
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
      if (patch.canRestoreBackup !== undefined) updatePayload.canRestoreBackup = patch.canRestoreBackup;
      if (patch.canEditInvoiceNumbers !== undefined) updatePayload.canEditInvoiceNumbers = patch.canEditInvoiceNumbers;
      if (patch.canEditDateTime !== undefined) updatePayload.canEditDateTime = patch.canEditDateTime;
      if (patch.canSendEInvoices !== undefined) updatePayload.canSendEInvoices = patch.canSendEInvoices;
      if (patch.allowedWarehouses !== undefined) updatePayload.allowedWarehouses = patch.allowedWarehouses.slice(0, 50);
      if (patch.allowedWallets !== undefined) updatePayload.allowedWallets = patch.allowedWallets.slice(0, 50);
      if (patch.forcedTransferTargetWallet !== undefined) {
        updatePayload.forcedTransferTargetWallet = patch.forcedTransferTargetWallet.slice(0, 80);
      }
      if (patch.perms !== undefined) updatePayload.perms = patch.perms;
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

  const saveSettings = async (patch: Partial<ShopSettings>) => {
    const u = await ensureUser();
    if (!u) return;
    try {
      const nextWallets = patch.wallets ?? settings.wallets;
      const derivedCsv =
        Array.isArray(nextWallets) && nextWallets.length > 0
          ? nextWallets
              .filter((w) => w && w.active !== false && w.name.trim())
              .map((w) => w.name.trim())
              .join('\n')
          : patch.customWalletsCsv ?? settings.customWalletsCsv ?? '';
      const rawMerged: ShopSettings = {
        ...DEFAULT_SETTINGS,
        ...settings,
        ...patch,
        customWalletsCsv: derivedCsv,
        ownerId: u.uid,
        updatedAt: nowIso(),
      };
      // Strip any accidental undefined fields so Firestore setDoc never rejects the write
      const cleanMerged = Object.fromEntries(
        Object.entries(rawMerged).filter(([, v]) => v !== undefined)
      ) as ShopSettings;
      await setDoc(doc(db, 'settings', u.uid), cleanMerged, { merge: true });
      await syncPublicStoreInfoDoc(u.uid, cleanMerged);
      pushToast('تم حفظ الإعدادات وتطبيقها على كامل السيستم بنجاح', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `settings/${u.uid}`);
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

  const restoreBackupJson = async (backup: {
    products?: Product[];
    customers?: Customer[];
    repairs?: RepairTicket[];
    staff?: StaffMember[];
    settings?: Partial<ShopSettings>;
  }) => {
    const u = await ensureUser();
    if (!u) return 0;
    const clampNum = (v: unknown, min = 0, max = 1000000000) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return min;
      return Math.min(max, Math.max(min, n));
    };
    const ts = nowIso();
    let totalRestored = 0;

    try {
      const ops: { col: string; data: Record<string, unknown> }[] = [];

      if (Array.isArray(backup.products)) {
        const validWarehouses = new Set(['devices', 'accessories', 'parts', 'assets']);
        backup.products.forEach((p, idx) => {
          ops.push({
            col: 'products',
            data: {
              ownerId: u.uid,
              sku: String(p.sku || `BK-${Date.now()}-${idx}`).slice(0, 64),
              barcode2: String(p.barcode2 || '').slice(0, 64),
              name: String(p.name || 'صنف مسترجع').slice(0, 200),
              warehouse: validWarehouses.has(p.warehouse) ? p.warehouse : 'parts',
              category: String(p.category || 'عام').slice(0, 80),
              brand: String(p.brand || '').slice(0, 60),
              imei: String(p.imei || '').slice(0, 64),
              condition: String(p.condition || 'جديد').slice(0, 40),
              unit: String(p.unit || 'قطعة').slice(0, 32),
              alternatives: String(p.alternatives || '').slice(0, 200),
              monthlyTarget: clampNum(p.monthlyTarget ?? 4),
              qty: clampNum(p.qty ?? 0),
              minQty: clampNum(p.minQty ?? 2),
              costPrice: clampNum(p.costPrice ?? 0),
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
              updatedAt: ts,
            },
          });
        });
      }

      if (Array.isArray(backup.customers)) {
        const validKinds = new Set(['customer', 'supplier', 'rep', 'other']);
        const validSegments = new Set(['vip', 'sales', 'repair', 'both', 'new']);
        backup.customers.forEach((c) => {
          ops.push({
            col: 'customers',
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
              estimatedCost: clampNum(r.estimatedCost ?? 0),
              partsCost: clampNum(r.partsCost ?? 0),
              finalCost: clampNum(r.finalCost ?? 0),
              warrantyDays: clampNum(r.warrantyDays ?? 14, 0, 3650),
              notes: String(r.notes || '').slice(0, 1000),
              createdAt: String(r.createdAt || ts).slice(0, 64),
              updatedAt: ts,
            },
          });
        });
      }

      if (Array.isArray(backup.staff)) {
        const validRoles = new Set(['manager', 'technician', 'cashier', 'partner']);
        const validCycles = new Set(['monthly', 'weekly']);
        backup.staff.forEach((s) => {
          ops.push({
            col: 'staff',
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
              createdAt: String(s.createdAt || ts).slice(0, 64),
            },
          });
        });
      }

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = ops.slice(i, i + 400);
        for (const item of chunk) {
          const ref = doc(collection(db, item.col));
          batch.set(ref, item.data);
        }
        await batch.commit();
        totalRestored += chunk.length;
      }

      if (backup.settings && typeof backup.settings === 'object') {
        const s = backup.settings;
        const mergedSettings: ShopSettings = {
          ownerId: u.uid,
          shopName: String(s.shopName || DEFAULT_SETTINGS.shopName).slice(0, 160),
          shopNameEn: String(s.shopNameEn ?? DEFAULT_SETTINGS.shopNameEn).slice(0, 160),
          tagline: String(s.tagline ?? DEFAULT_SETTINGS.tagline).slice(0, 200),
          orderPhone: String(s.orderPhone ?? DEFAULT_SETTINGS.orderPhone).slice(0, 40),
          supportPhone1: String(s.supportPhone1 ?? DEFAULT_SETTINGS.supportPhone1).slice(0, 40),
          supportPhone2: String(s.supportPhone2 ?? DEFAULT_SETTINGS.supportPhone2).slice(0, 40),
          address: String(s.address ?? DEFAULT_SETTINGS.address).slice(0, 240),
          taxNumber: String(s.taxNumber ?? DEFAULT_SETTINGS.taxNumber ?? '').slice(0, 64),
          commercialReg: String(s.commercialReg ?? DEFAULT_SETTINGS.commercialReg ?? '').slice(0, 64),
          vatRate: clampNum(s.vatRate ?? DEFAULT_SETTINGS.vatRate ?? 0, 0, 100),
          autoApplyVat: Boolean(s.autoApplyVat ?? DEFAULT_SETTINGS.autoApplyVat),
          fontScale: clampNum(s.fontScale ?? DEFAULT_SETTINGS.fontScale ?? 100, 75, 150),
          invoicePrefix: String(s.invoicePrefix ?? DEFAULT_SETTINGS.invoicePrefix).slice(0, 16),
          repairPrefix: String(s.repairPrefix ?? DEFAULT_SETTINGS.repairPrefix).slice(0, 16),
          quotePrefix: String(s.quotePrefix ?? DEFAULT_SETTINGS.quotePrefix ?? 'QT').slice(0, 16),
          printWidth: s.printWidth === '58mm' || s.printWidth === 'A4' ? s.printWidth : '80mm',
          showImeiOnInvoice: Boolean(s.showImeiOnInvoice ?? DEFAULT_SETTINGS.showImeiOnInvoice),
          showBalanceOnInvoice: Boolean(s.showBalanceOnInvoice ?? DEFAULT_SETTINGS.showBalanceOnInvoice),
          showSellerOnInvoice: Boolean(s.showSellerOnInvoice ?? DEFAULT_SETTINGS.showSellerOnInvoice),
          lossSalePolicy:
            s.lossSalePolicy === 'block' || s.lossSalePolicy === 'allow' ? s.lossSalePolicy : 'warn',
          autoMarkupDevices: clampNum(s.autoMarkupDevices ?? DEFAULT_SETTINGS.autoMarkupDevices, 0, 500),
          autoMarkupAccessories: clampNum(
            s.autoMarkupAccessories ?? DEFAULT_SETTINGS.autoMarkupAccessories,
            0,
            500
          ),
          autoMarkupParts: clampNum(s.autoMarkupParts ?? DEFAULT_SETTINGS.autoMarkupParts, 0, 500),
          commissionTiming: s.commissionTiming === 'on_ready' ? 'on_ready' : 'on_delivery',
          storeOpen: s.storeOpen !== false,
          hideStorePrices: Boolean(s.hideStorePrices ?? false),
          facebookUrl: String(s.facebookUrl ?? '').slice(0, 300),
          instagramUrl: String(s.instagramUrl ?? '').slice(0, 300),
          whatsappRepairTemplate: String(
            s.whatsappRepairTemplate ?? DEFAULT_SETTINGS.whatsappRepairTemplate
          ).slice(0, 1500),
          whatsappDebtTemplate: String(
            s.whatsappDebtTemplate ?? DEFAULT_SETTINGS.whatsappDebtTemplate ?? ''
          ).slice(0, 1500),
          invoiceFooter: String(s.invoiceFooter ?? DEFAULT_SETTINGS.invoiceFooter).slice(0, 300),
          updatedAt: ts,
        };
        await setDoc(doc(db, 'settings', u.uid), mergedSettings);
        await syncPublicStoreInfoDoc(u.uid, mergedSettings);
        totalRestored += 1;
      }

      pushToast(`تم استرجاع النسخة الاحتياطية بنجاح (${totalRestored} سجل)`, 'success');
      return totalRestored;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'backup_restore');
      return 0;
    }
  };

  const isPreviewMode = false;
  const isOwner = Boolean(user && workspaceOwnerId && user.uid === workspaceOwnerId);
  const allowedTabs: NavSection[] = isOwner
    ? ALL_NAV_TABS
    : currentAppUser?.allowedTabs?.length
    ? currentAppUser.allowedTabs
    : ['dashboard'];
  const canViewCosts = isOwner ? true : Boolean(currentAppUser?.canViewCosts);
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
      appUsers,
      settings,
      allActiveWallets,
      activeWallets,
      activeBranches,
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
      consumeRepairPart,
      deleteRepair,
      createInstallment,
      payInstallmentMonth,
      addCustomer,
      updateCustomer,
      deleteCustomer,
      collectCustomerPayment,
      getCustomerLastPrice,
      addTransaction,
      transferBetweenWallets,
      recordPurchase,
      completePurchaseInvoice,
      recordPurchaseReturn,
      recordSalesReturn,
      transferStockBetweenWarehouses,
      deleteTransaction,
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
      authNotice,
      products,
      sales,
      repairs,
      installments,
      customers,
      transactions,
      staff,
      appUsers,
      settings,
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
