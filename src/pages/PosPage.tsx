import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getPosDraftStorageKey } from '../utils/posTabs';
import {
  AlertTriangle,
  Archive,
  Barcode,
  Calculator,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  HelpCircle,
  Info,
  LayoutGrid,
  List,
  MessageCircle,
  MoreHorizontal,
  Package,
  PauseCircle,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Settings2,
  Share2,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  UserPlus,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useOperationId } from '../utils/operationId';
import { canSellUnavailableStock } from '../utils/accounting';
import {
  buildWhatsAppUrl,
  capPaidToTotal,
  computeExpectedSaleProfit,
  formatDateTimeAr,
  formatEGP,
  toCairoDateKey,
} from '../utils/format';
import { InvoicePrintModal } from '../components/InvoicePrintModal';
import { ProductPickerModal } from '../components/ProductPickerModal';
import { BarcodeScanButton } from '../components/BarcodeScannerModal';
import { CustomerSearchPicker } from '../components/CustomerSearchPicker';
import { InvoiceBarcodePrintModal, type InvoiceBarcodeRow } from '../components/InvoiceBarcodePrintModal';
import {
  SahlPosSettingsPopup,
  loadSahlPosUiPrefs,
  saveSahlPosUiPrefs,
  type SahlPosUiPrefs,
} from '../components/SahlPosSettingsPopup';
import type { CartItem, NavSection, PricingTier, Product, Sale, WarehouseType } from '../types';
import type { SalesSubTab } from './SalesAndTreasuryPage';

interface PosPageProps {
  isActive?: boolean;
  tabKey?: string;
  onDraftSummaryChange?: (tabKey: string, summary: { customerName: string; itemCount: number; hasContent: boolean }) => void;
  onNavigate?: (s: NavSection) => void;
  onOpenSalesTab?: (sub: SalesSubTab) => void;
}

export function PosPage({
  isActive = true,
  tabKey = 'pos',
  onDraftSummaryChange,
  onNavigate,
  onOpenSalesTab,
}: PosPageProps) {
  const {
    products,
    customers,
    sales,
    transactions,
    settings,
    activeWallets,
    canViewCosts,
    allowedTabs,
    currentAppUser,
    isOwner,
    workspaceOwnerId,
    completeSale,
    updateSaleInvoice,
    returnSale,
    addCustomer,
    updateProduct,
    saveSettings,
    getCustomerLastPrice,
    pushToast,
  } = useStore();

  const [pricingTier, setPricingTier] = useState<PricingTier>('retail');
  const [showProfit, setShowProfit] = useState(false);
  const [hideOutOfStock, setHideOutOfStock] = useState(true);
  const [queryText, setQueryText] = useState('');
  const [posPickerOpen, setPosPickerOpen] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedRowId, setSelectedRowId] = useState<string>('');
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [topMoreOpen, setTopMoreOpen] = useState(false);
  const [cartMoreOpen, setCartMoreOpen] = useState(false);

  // ELOS Modern right-side catalog filters & mobile view tab
  const [elosWarehouse, setElosWarehouse] = useState<'all' | WarehouseType>('devices');
  const [elosCategory, setElosCategory] = useState<string>('all');
  const [elosBrand, setElosBrand] = useState<string>('all');
  const [elosCondition, setElosCondition] = useState<string>('all');
  const [elosSearch, setElosSearch] = useState<string>('');
  const [elosCatalogView, setElosCatalogView] = useState<'grid' | 'table'>(() => {
    try {
      const saved = localStorage.getItem(`osama_pos_catalog_view_v1_${workspaceOwnerId || 'default'}`);
      return saved === 'table' ? 'table' : 'grid';
    } catch { return 'grid'; }
  });

  useEffect(() => {
    try { localStorage.setItem(`osama_pos_catalog_view_v1_${workspaceOwnerId || 'default'}`, elosCatalogView); } catch { /* ignore */ }
  }, [elosCatalogView, workspaceOwnerId]);
  const [elosMobileTab, setElosMobileTab] = useState<'catalog' | 'cart'>('catalog');
  const elosSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isActive) return;
    const t = window.setTimeout(() => {
      elosSearchInputRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(t);
  }, [isActive]);

  const [customerId, setCustomerId] = useState('');
  const [salespersonId, setSalespersonId] = useState('');
  const repAccounts = useMemo(
    () => customers.filter((c) => c.kind === 'rep' && !c.inactive),
    [customers]
  );
  const [discountType, setDiscountType] = useState<'fixed' | 'percent'>('fixed');
  const [discountVal, setDiscountVal] = useState(0);
  const [deliveryFee, setDeliveryFee] = useState(0);
  const DEFAULT_ADDITION_TYPES = useMemo(
    () => [
      'توصيل',
      'خدمة إضافية',
      'تركيب / لصق اسكرينة',
      'شحن',
      'نقل بيانات / سوفت وير',
      'تغليف',
      'مصاريف إدارية',
    ],
    []
  );
  const customAddTypesKey = workspaceOwnerId
    ? `osama_pos_addition_types_v1_${workspaceOwnerId}`
    : 'osama_pos_addition_types_v1_default';
  const [savedAdditionTypes, setSavedAdditionTypes] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(customAddTypesKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed)
        ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  });
  const additionTypeOptions = useMemo(
    () => Array.from(new Set([...DEFAULT_ADDITION_TYPES, ...savedAdditionTypes])),
    [DEFAULT_ADDITION_TYPES, savedAdditionTypes]
  );
  const [deliveryFeeType, setDeliveryFeeType] = useState<string>('توصيل');
  const [customAdditionType, setCustomAdditionType] = useState<string>('');
  const effectiveDeliveryFeeType =
    deliveryFeeType === '__custom__'
      ? customAdditionType.trim() || 'خدمة إضافية'
      : deliveryFeeType;
  const rememberAdditionType = (label: string) => {
    const clean = label.trim().slice(0, 78);
    if (!clean || DEFAULT_ADDITION_TYPES.includes(clean)) return;
    setSavedAdditionTypes((prev) => {
      if (prev.includes(clean)) return prev;
      const next = [...prev, clean].slice(-20);
      try {
        localStorage.setItem(customAddTypesKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };
  const [enableTradeIn, setEnableTradeIn] = useState(false);
  const [tradeInDevice, setTradeInDevice] = useState('');
  const [tradeInCredit, setTradeInCredit] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('كاش');
  const [walletName, setWalletName] = useState<string>(
    currentAppUser?.defaultWallet || activeWallets[0] || 'خزينة المحل'
  );
  const [paidOverride, setPaidOverride] = useState<string>('');
  const [note, setNote] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [invoiceCustomFields, setInvoiceCustomFields] = useState<Record<string, string>>({});
  const [saleCalcOverrides, setSaleCalcOverrides] = useState<[string, string]>(['', '']);
  const [printedSale, setPrintedSale] = useState<Sale | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingLockRef = useRef(false);

  // Auto-persist open POS cart as a local draft scoped to this invoice tab so auto-lock / switch user / reload never loses open invoices
  const draftKey = getPosDraftStorageKey(workspaceOwnerId || '', tabKey);
  const operationId = useOperationId();
  const draftHydratedRef = useRef<string>('');

  useEffect(() => {
    if (!draftKey || draftHydratedRef.current === draftKey) return;
    draftHydratedRef.current = draftKey;
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        cart?: CartItem[];
        customerId?: string;
        discountType?: 'fixed' | 'percent';
        discountVal?: number;
        deliveryFee?: number;
        deliveryFeeType?: string;
        customAdditionType?: string;
        paymentMethod?: string;
        walletName?: string;
        note?: string;
        invoiceCustomFields?: Record<string, string>;
        saleCalcOverrides?: [string, string];
      };
      if (Array.isArray(saved.cart) && saved.cart.length > 0) {
        setCart(saved.cart);
        setSelectedRowId(saved.cart[0]?.rowId || '');
        if (saved.customerId) setCustomerId(saved.customerId);
        if (saved.discountType === 'fixed' || saved.discountType === 'percent') {
          setDiscountType(saved.discountType);
        }
        if (typeof saved.discountVal === 'number') setDiscountVal(saved.discountVal);
        if (typeof saved.deliveryFee === 'number') setDeliveryFee(saved.deliveryFee);
        if (typeof saved.deliveryFeeType === 'string' && saved.deliveryFeeType) {
          setDeliveryFeeType(saved.deliveryFeeType);
        }
        if (typeof saved.customAdditionType === 'string') {
          setCustomAdditionType(saved.customAdditionType);
        }
        if (saved.paymentMethod) setPaymentMethod(saved.paymentMethod);
        if (saved.walletName) setWalletName(saved.walletName);
        if (saved.note) setNote(saved.note);
        if (saved.invoiceCustomFields && typeof saved.invoiceCustomFields === 'object') {
          setInvoiceCustomFields(saved.invoiceCustomFields);
        }
        if (Array.isArray(saved.saleCalcOverrides) && saved.saleCalcOverrides.length === 2) {
          setSaleCalcOverrides([String(saved.saleCalcOverrides[0] || ''), String(saved.saleCalcOverrides[1] || '')]);
        }
        pushToast(`تم استعادة مسودة الفاتورة المفتوحة (${saved.cart.length} صنف) تلقائياً`, 'info');
      }
    } catch {
      // ignore corrupted draft
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || draftHydratedRef.current !== draftKey || editingSale) return;
    try {
      const hasDraftData =
        cart.length > 0 ||
        Boolean(customerId) ||
        Boolean(note.trim()) ||
        discountVal > 0 ||
        deliveryFee > 0;
      if (!hasDraftData) {
        localStorage.removeItem(draftKey);
      } else {
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            cart,
            customerId,
            discountType,
            discountVal,
            deliveryFee,
            deliveryFeeType,
            customAdditionType,
            paymentMethod,
            walletName,
            note,
            invoiceCustomFields,
            saleCalcOverrides,
            savedAt: Date.now(),
          })
        );
      }
    } catch {
      // ignore quota errors
    }
  }, [
    draftKey,
    editingSale,
    cart,
    customerId,
    discountType,
    discountVal,
    deliveryFee,
    deliveryFeeType,
    customAdditionType,
    paymentMethod,
    walletName,
    note,
    invoiceCustomFields,
    saleCalcOverrides,
  ]);

  // Sahl Invoice History Browser inside POS
  const [viewedSaleIndex, setViewedSaleIndex] = useState<number | null>(null);
  const [invoiceSearchOpen, setInvoiceSearchOpen] = useState(false);
  const [invoiceSearchQuery, setInvoiceSearchQuery] = useState('');

  // Sahl POS Behavior Settings
  const [localBehavior, setLocalBehavior] = useState({
    posAutoPrint: Boolean(settings.posAutoPrint),
    posInstantScanSave: Boolean(settings.posInstantScanSave),
    posOpenCashDialog: Boolean(settings.posOpenCashDialog),
    posAllowDuplicateRows: Boolean(settings.posAllowDuplicateRows),
  });

  useEffect(() => {
    setLocalBehavior({
      posAutoPrint: Boolean(settings.posAutoPrint),
      posInstantScanSave: Boolean(settings.posInstantScanSave),
      posOpenCashDialog: Boolean(settings.posOpenCashDialog),
      posAllowDuplicateRows: Boolean(settings.posAllowDuplicateRows),
    });
  }, [
    settings.posAutoPrint,
    settings.posInstantScanSave,
    settings.posOpenCashDialog,
    settings.posAllowDuplicateRows,
  ]);

  const toggleBehavior = (key: keyof typeof localBehavior) => {
    const nextVal = !localBehavior[key];
    setLocalBehavior((prev) => ({ ...prev, [key]: nextVal }));
    if (isOwner || currentAppUser?.role === 'manager') {
      void saveSettings({ [key]: nextVal });
    }
  };

  // Sahl Video Options: Settings Popup, Barcode Labels Modal, Delivery Status & Quick Shelf Toggle
  const [sahlSettingsOpen, setSahlSettingsOpen] = useState(false);
  const [invoiceBarcodeOpen, setInvoiceBarcodeOpen] = useState(false);
  const [sahlUiPrefs, setSahlUiPrefs] = useState<SahlPosUiPrefs>(() =>
    loadSahlPosUiPrefs(workspaceOwnerId)
  );
  useEffect(() => {
    setSahlUiPrefs(loadSahlPosUiPrefs(workspaceOwnerId));
  }, [workspaceOwnerId]);
  const updateSahlUiPrefs = (next: SahlPosUiPrefs) => {
    setSahlUiPrefs(next);
    saveSahlPosUiPrefs(workspaceOwnerId, next);
  };
  const [stagedProduct, setStagedProduct] = useState<Product | null>(null);
  const [stagedQty, setStagedQty] = useState<number>(1);
  const [stagedPrice, setStagedPrice] = useState<number>(0);
  const classicSearchInputRef = useRef<HTMLInputElement | null>(null);
  const canEditInvoiceDate =
    isOwner ||
    currentAppUser?.role === 'manager' ||
    Boolean(currentAppUser?.canEditDateTime);
  const [customDateTime, setCustomDateTime] = useState('');

  // Shared Modals: F11 Cash Dialog, F7 Item Inspector, Quick Add Customer, Quick Customer Statement
  const [cashDialogOpen, setCashDialogOpen] = useState(false);
  const [cashTendered, setCashTendered] = useState<string>('');
  const [inspectorProductId, setInspectorProductId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'stock' | 'movement' | 'specs'>('stock');
  const [inspectorAltDraft, setInspectorAltDraft] = useState('');
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [quickCustForm, setQuickCustForm] = useState({
    name: '',
    phone: '',
    address: '',
    defaultPricingTier: 'retail' as PricingTier,
    segment: 'new' as 'vip' | 'sales' | 'repair' | 'both' | 'new',
    creditLimit: 5000,
  });
  const [quickStatementOpen, setQuickStatementOpen] = useState(false);

  const qtyInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const priceInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const classicQtyInputRef = useRef<HTMLInputElement | null>(null);
  const classicPriceInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const preferred =
      currentAppUser?.defaultWallet && activeWallets.includes(currentAppUser.defaultWallet)
        ? currentAppUser.defaultWallet
        : activeWallets[0];
    if (preferred && !activeWallets.includes(walletName)) {
      setWalletName(preferred);
    }
    if (preferred && paymentMethod !== 'آجل' && !activeWallets.includes(paymentMethod)) {
      setPaymentMethod(preferred);
    }
  }, [currentAppUser?.defaultWallet, activeWallets, walletName, paymentMethod]);

  const isManagerOrOwner = isOwner || currentAppUser?.role === 'manager';
  const allowInvoiceDiscount = isOwner
    ? true
    : currentAppUser?.perms?.allowInvoiceDiscount !== false;
  // Shop-wide cap from settings is the ceiling; a per-user cap of 0 means
  // "use the shop cap" (never unlimited), and a shop cap of 0 = no discount.
  const shopDiscountCapPct = settings.maxCashierDiscountPercent ?? 15;
  const userDiscountCapPct = currentAppUser?.maxDiscountPercent ?? 0;
  const maxDiscountPct = isManagerOrOwner
    ? 100
    : userDiscountCapPct > 0
      ? Math.min(userDiscountCapPct, shopDiscountCapPct)
      : shopDiscountCapPct;
  const maxDiscountAmt = isOwner ? 0 : currentAppUser?.maxDiscountAmount ?? 0;
  const canEditSalePrice = isOwner ? true : currentAppUser?.canEditSalePrice !== false;
  const canSellCredit = isOwner ? true : currentAppUser?.allowCreditSale !== false;
  const canSellBelowCost = isOwner
    ? true
    : currentAppUser?.perms?.allowSellBelowCost !== false;
  const canSellBelowMinPrice = isOwner
    ? true
    : currentAppUser?.perms?.allowSellBelowMinPrice !== false;
  const hideCustomerBalances = !isOwner && Boolean(currentAppUser?.hideCustomerBalances);
  const todaySalesOnly = !isOwner && Boolean(currentAppUser?.todaySalesOnly);
  const canAddCustomers = isOwner || allowedTabs.includes('customers');
  const canEditInventory = isOwner || allowedTabs.includes('inventory');

  const browsableSales = useMemo(() => {
    const todayKey = new Date().toISOString().slice(0, 10);
    return sales.filter((s) => !todaySalesOnly || s.createdAt.slice(0, 10) === todayKey);
  }, [sales, todaySalesOnly]);

  const heldSales = useMemo(
    () => browsableSales.filter((s) => s.status === 'held'),
    [browsableSales]
  );

  const todayCashSummary = useMemo(() => {
    const todayKey = new Date().toISOString().slice(0, 10);
    const todayCompleted = sales.filter(
      (s) => s.status === 'completed' && s.createdAt.slice(0, 10) === todayKey
    );
    return {
      count: todayCompleted.length,
      total: todayCompleted.reduce((sum, s) => sum + s.paidAmount, 0),
    };
  }, [sales]);

  const viewedSale: Sale | null =
    viewedSaleIndex !== null && browsableSales[viewedSaleIndex] ? browsableSales[viewedSaleIndex] : null;

  const selectedCustomer = customers.find((c) => c.id === customerId);

  useEffect(() => {
    if (!onDraftSummaryChange) return;
    const hasCustomValues = Object.values(invoiceCustomFields || {}).some((v) => Boolean(String(v || '').trim()));
    const hasContent =
      cart.length > 0 ||
      Boolean(customerId) ||
      Boolean(note.trim()) ||
      discountVal > 0 ||
      deliveryFee > 0 ||
      hasCustomValues;
    onDraftSummaryChange(tabKey, {
      customerName: selectedCustomer?.name || '',
      itemCount: cart.length,
      hasContent,
    });
  }, [
    onDraftSummaryChange,
    tabKey,
    selectedCustomer?.name,
    cart.length,
    customerId,
    note,
    discountVal,
    deliveryFee,
    invoiceCustomFields,
  ]);

  const activeCartItem = useMemo(() => {
    if (cart.length === 0) return null;
    return cart.find((c) => (c.rowId || c.productId) === selectedRowId) || cart[cart.length - 1];
  }, [cart, selectedRowId]);

  const handleSelectCustomer = (nextId: string) => {
    setCustomerId(nextId);
    const cust = customers.find((c) => c.id === nextId);
    if (cust) {
      if (cust.defaultPricingTier) {
        setPricingTier(cust.defaultPricingTier);
      }
      if (cust.defaultDiscountPercent && cust.defaultDiscountPercent > 0) {
        setDiscountType('percent');
        setDiscountVal(Math.min(maxDiscountPct, cust.defaultDiscountPercent));
      }
    }
  };

  const posCartCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of cart) {
      map[item.productId] = (map[item.productId] || 0) + item.qty;
    }
    return map;
  }, [cart]);

  // ELOS Modern warehouse counts, brands, and filtered cards
  const activeProducts = useMemo(
    () => products.filter((p) => !p.inactive && (!hideOutOfStock || p.isService || p.qty > 0)),
    [products, hideOutOfStock]
  );

  const elosWarehouseCounts = useMemo(
    () => ({
      devices: activeProducts.filter((p) => p.warehouse === 'devices').length,
      accessories: activeProducts.filter((p) => p.warehouse === 'accessories').length,
      parts: activeProducts.filter((p) => p.warehouse === 'parts').length,
    }),
    [activeProducts]
  );

  // Auto-fallback ELOS default warehouse tab if 'devices' is empty on first load
  useEffect(() => {
    if (elosWarehouse === 'devices' && elosWarehouseCounts.devices === 0 && activeProducts.length > 0) {
      if (elosWarehouseCounts.accessories > 0) setElosWarehouse('accessories');
      else if (elosWarehouseCounts.parts > 0) setElosWarehouse('parts');
      else setElosWarehouse('all');
    }
  }, [elosWarehouseCounts.devices, elosWarehouseCounts.accessories, elosWarehouseCounts.parts, activeProducts.length]);

  const elosBrands = useMemo(() => {
    const scoped = activeProducts.filter(
      (p) => elosWarehouse === 'all' || p.warehouse === elosWarehouse
    );
    const set = new Set<string>();
    for (const p of scoped) {
      if (p.brand && p.brand.trim()) set.add(p.brand.trim());
    }
    return Array.from(set).slice(0, 12);
  }, [activeProducts, elosWarehouse]);

  const elosCategories = useMemo(() => {
    const scoped = activeProducts.filter(
      (p) => elosWarehouse === 'all' || p.warehouse === elosWarehouse
    );
    const set = new Set<string>();
    for (const p of scoped) {
      if (p.category && p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set).slice(0, 16);
  }, [activeProducts, elosWarehouse]);

  const bestSellerCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sales) {
      if (s.status !== 'completed' && s.status !== 'partial_returned') continue;
      for (const it of s.items || []) {
        if (!it.productId) continue;
        map.set(it.productId, (map.get(it.productId) || 0) + (Number(it.qty) || 0));
      }
    }
    return map;
  }, [sales]);

  const elosFilteredProducts = useMemo(() => {
    const q = elosSearch.trim().toLowerCase();
    const filtered = activeProducts.filter((p) => {
      if (elosWarehouse !== 'all' && p.warehouse !== elosWarehouse) return false;
      if (elosCategory !== 'all' && (p.category || '').trim() !== elosCategory) return false;
      if (elosBrand !== 'all' && (p.brand || '').trim() !== elosBrand) return false;
      if (elosCondition !== 'all' && (p.condition || 'جديد') !== elosCondition) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode2 || '').toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.alternatives || '').toLowerCase().includes(q) ||
        (p.imei || '').toLowerCase().includes(q)
      );
    });

    if (!q) {
      // Default view: best-selling items first, then available stock
      return [...filtered]
        .sort((a, b) => {
          const soldDiff = (bestSellerCounts.get(b.id) || 0) - (bestSellerCounts.get(a.id) || 0);
          if (soldDiff !== 0) return soldDiff;
          const aStock = a.isService || a.qty > 0 ? 1 : 0;
          const bStock = b.isService || b.qty > 0 ? 1 : 0;
          if (bStock !== aStock) return bStock - aStock;
          return a.name.localeCompare(b.name, 'ar');
        })
        .slice(0, 72);
    }

    // Search view: exact barcode/SKU/IMEI match MUST come first (never overridden by best-sellers)
    const rankMatch = (p: Product): number => {
      const sku = p.sku.toLowerCase();
      const b2 = (p.barcode2 || '').toLowerCase();
      const imei = (p.imei || '').toLowerCase();
      const name = p.name.toLowerCase();
      if (sku === q || b2 === q || (imei && imei === q)) return 0;
      if (sku.startsWith(q) || b2.startsWith(q) || (imei && imei.startsWith(q))) return 1;
      if (name === q) return 2;
      if (name.startsWith(q)) return 3;
      return 4;
    };

    return [...filtered]
      .sort((a, b) => {
        const ra = rankMatch(a);
        const rb = rankMatch(b);
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name, 'ar');
      })
      .slice(0, 72);
  }, [activeProducts, elosWarehouse, elosCategory, elosBrand, elosCondition, elosSearch, bestSellerCounts]);

  const canSellUnavailableQty = canSellUnavailableStock({
    isOwner,
    role: currentAppUser?.role,
    allowSellUnavailableQty: currentAppUser?.perms?.allowSellUnavailableQty,
    blockZeroStockSale: settings.blockZeroStockSale,
  });

  const addToCart = (p: Product, customQty?: number, customPrice?: number) => {
    const qtyToAdd = Math.max(1, Number(customQty) || 1);
    const liveQty = Number(p.qty) || 0;
    if (!p.isService && liveQty <= 0) {
      if (!canSellUnavailableQty) {
        pushToast(`الصنف "${p.name}" رصيده 0 في المخزن — غير متاح للبيع!`, 'error');
        return;
      }
      pushToast(`تنبيه: "${p.name}" رصيده ${liveQty} — أُضيف بصلاحية المدير للبيع بمخزون صفر/سالب`, 'warning');
    }
    const remembered = customerId ? getCustomerLastPrice(customerId, p.id) : null;
    const basePrice = pricingTier === 'wholesale' ? p.wholesalePrice : p.retailPrice;
    const unitPrice = customPrice !== undefined ? Math.max(0, Number(customPrice) || 0) : (remembered ?? basePrice);
    const newRowId = `${p.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    setViewedSaleIndex(null);
    setCart((prev) => {
      const totalInCart = prev
        .filter((i) => i.productId === p.id)
        .reduce((sum, i) => sum + (Number(i.qty) || 0), 0);

      if (!p.isService && canSellUnavailableQty && totalInCart + qtyToAdd > liveQty && liveQty > 0) {
        pushToast(`تنبيه: الكمية المطلوبة من "${p.name}" تتجاوز المتاح (${liveQty}) وسيصبح الرصيد سالباً — مسموح للمدير فقط`, 'warning');
      }
      if (!p.isService && !canSellUnavailableQty && totalInCart + qtyToAdd > liveQty) {
        pushToast(`الكمية المتاحة من "${p.name}" هي ${liveQty} فقط — لا يمكن إضافة عدد أكبر!`, 'warning');
        return prev;
      }

      if (!localBehavior.posAllowDuplicateRows) {
        const idx = prev.findIndex((i) => i.productId === p.id);
        if (idx >= 0) {
          const updatedRowId = prev[idx].rowId || prev[idx].productId;
          setSelectedRowId(updatedRowId);
          return prev.map((i, k) =>
            k === idx
              ? {
                  ...i,
                  qty: i.qty + qtyToAdd,
                  unitPrice: customPrice !== undefined ? unitPrice : i.unitPrice,
                  maxQty: p.isService || canSellUnavailableQty ? 9999 : liveQty,
                }
              : i
          );
        }
      }
      setSelectedRowId(newRowId);
      return [
        ...prev,
        {
          rowId: newRowId,
          productId: p.id,
          sku: p.sku,
          name: p.name,
          warehouse: p.warehouse,
          imei: p.imei,
          qty: qtyToAdd,
          unitPrice,
          costPrice: p.costPrice,
          minPrice: p.minPrice || 0,
          maxQty: p.isService || canSellUnavailableQty ? 9999 : liveQty,
          isService: Boolean(p.isService),
          lastCustomerPrice: remembered !== null,
        },
      ];
    });
  };

  const stageOrAddProduct = (p: Product) => {
    const liveQty = Number(p.qty) || 0;
    if (!p.isService && liveQty <= 0 && !canSellUnavailableQty) {
      pushToast(`الصنف "${p.name}" رصيده 0 في المخزن — غير متاح للبيع!`, 'error');
      return;
    }
    addToCart(p);
    if (sahlUiPrefs.autoShowMoreOnAdd) {
      openInspector(p.id);
    }
  };

  const commitStagedProduct = () => {
    if (!stagedProduct) return;
    const addedId = stagedProduct.id;
    addToCart(stagedProduct, stagedQty, stagedPrice);
    setStagedProduct(null);
    setStagedQty(1);
    setStagedPrice(0);
    setQueryText('');
    if (sahlUiPrefs.autoShowMoreOnAdd) {
      openInspector(addedId);
      return;
    }
    setTimeout(() => {
      classicSearchInputRef.current?.focus();
    }, 50);
  };

  const updateRowQty = (rowKey: string, nextQty: number) => {
    setCart((prev) => {
      const target = prev.find((x) => (x.rowId || x.productId) === rowKey);
      if (!target) return prev;
      const liveProd = products.find((p) => p.id === target.productId);
      const isSrv = Boolean(target.isService || liveProd?.isService);
      const stockQty = Math.max(0, Number(liveProd?.qty ?? target.maxQty) || 0);
      const otherRowsQty = prev
        .filter((x) => x.productId === target.productId && (x.rowId || x.productId) !== rowKey)
        .reduce((sum, x) => sum + (Number(x.qty) || 0), 0);

      let clampedQty = Math.max(0, Number(nextQty) || 0);
      if (!isSrv && !canSellUnavailableQty) {
        const maxForRow = Math.max(0, stockQty - otherRowsQty);
        if (clampedQty > maxForRow) {
          pushToast(
            `الكمية المطلوبة أكبر من المتاح من "${target.name}" (المتاح بالمخزن: ${stockQty})`,
            'warning'
          );
          clampedQty = maxForRow;
        }
      }

      return prev
        .map((x) => {
          if ((x.rowId || x.productId) !== rowKey) return x;
          return {
            ...x,
            qty: clampedQty,
            maxQty: isSrv || canSellUnavailableQty ? 9999 : stockQty,
          };
        })
        .filter((x) => x.qty > 0);
    });
  };

  const updateRowPrice = (rowKey: string, nextPrice: number) => {
    if (!canEditSalePrice) return;
    setCart((prev) =>
      prev.map((x) => ((x.rowId || x.productId) === rowKey ? { ...x, unitPrice: Math.max(0, nextPrice) } : x))
    );
  };

  const removeRow = (rowKey: string) => {
    setCart((prev) => prev.filter((x) => (x.rowId || x.productId) !== rowKey));
  };

  const invoiceCustomFieldLabels = useMemo(
    () =>
      (settings.customFields?.invoiceFields || [])
        .map((x) => x.trim())
        .filter(Boolean),
    [settings.customFields?.invoiceFields]
  );

  const invoiceItemFieldLabels = useMemo(
    () =>
      (settings.customFields?.invoiceItemFields || [])
        .map((x) => x.trim())
        .filter(Boolean),
    [settings.customFields?.invoiceItemFields]
  );

  const saleCalcDefs = settings.customFields?.saleCalcFields || [
    { label: '', defaultPercent: 0, defaultAmount: 0 },
    { label: '', defaultPercent: 0, defaultAmount: 0 },
  ];

  const cartCount = cart.reduce((s, i) => s + i.qty, 0);
  const subtotal = cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
  const costTotal = cart.reduce((s, i) => s + i.costPrice * i.qty, 0);
  const discountAmount =
    discountType === 'percent' ? Math.round((subtotal * discountVal) / 100) : discountVal;
  const effectiveDiscountPct = subtotal > 0 ? (discountAmount / subtotal) * 100 : 0;
  const taxableBase = Math.max(0, subtotal - discountAmount);
  const taxAmount =
    settings.autoApplyVat && settings.vatRate > 0
      ? Math.round((taxableBase * settings.vatRate) / 100)
      : 0;

  const computedExtraCharges = useMemo(() => {
    return ([0, 1] as const)
      .map((idx) => {
        const def = saleCalcDefs[idx];
        const label = (def?.label || '').trim();
        if (!label) return null;
        const overrideStr = saleCalcOverrides[idx];
        const autoAmt =
          Math.round((taxableBase * (Number(def.defaultPercent) || 0)) / 100) +
          (Number(def.defaultAmount) || 0);
        const amount =
          overrideStr !== '' ? Math.max(0, Number(overrideStr) || 0) : Math.max(0, autoAmt);
        return {
          idx,
          label,
          percent: Number(def.defaultPercent) || 0,
          amount,
        };
      })
      .filter((x): x is { idx: 0 | 1; label: string; percent: number; amount: number } => Boolean(x));
  }, [saleCalcDefs, saleCalcOverrides, taxableBase]);

  const extraChargesTotal = computedExtraCharges.reduce((s, c) => s + c.amount, 0);
  const activeTradeIn = enableTradeIn ? tradeInCredit : 0;
  const total = Math.max(0, taxableBase + taxAmount + deliveryFee + extraChargesTotal - activeTradeIn);
  const expectedProfit = computeExpectedSaleProfit({
    subtotal,
    discount: discountAmount,
    deliveryFee,
    extraChargesTotal,
    costTotal,
  });
  const paidAmount =
    paymentMethod === 'آجل' && paidOverride === ''
      ? 0
      : paidOverride === ''
      ? total
      : Math.max(0, Number(paidOverride) || 0);

  const hasLossItem = cart.some((i) => !i.isService && i.unitPrice < i.costPrice) || expectedProfit < 0;
  const belowMinPriceItem = cart.find((ci) => {
    const prod = products.find((p) => p.id === ci.productId);
    return prod?.minPrice && prod.minPrice > 0 && ci.unitPrice < prod.minPrice;
  });

  const confirmResetInvoice = (msg = 'توجد أصناف في السلة الحالية غير محفوظة. هل تريد مسحها وبدء فاتورة جديدة؟') => {
    if (cart.length > 0 && !window.confirm(msg)) return false;
    resetInvoice();
    return true;
  };

  const resetInvoice = () => {
    setViewedSaleIndex(null);
    setEditingSale(null);
    setCart([]);
    setSelectedRowId('');
    setCustomerId('');
    setSalespersonId('');
    setDiscountType('fixed');
    setDiscountVal(0);
    setDeliveryFee(0);
    setDeliveryFeeType('توصيل');
    setCustomAdditionType('');
    setEnableTradeIn(false);
    setTradeInCredit(0);
    setTradeInDevice('');
    setPaidOverride('');
    setNote('');
    setInternalNote('');
    setCustomDateTime('');
    setInvoiceCustomFields({});
    setSaleCalcOverrides(['', '']);
    setCartMoreOpen(false);
    setTimeout(() => {
      elosSearchInputRef.current?.focus();
    }, 50);
  };

  const tryBrowseSale = (targetIndex: number) => {
    if (cart.length > 0 && !editingSale) {
      pushToast(
        'لا يمكن استعراض الفواتير السابقة وهناك فاتورة معلّقة في السلة! احفظ الفاتورة أولاً (F12) أو احذفها.',
        'warning'
      );
      return;
    }
    if (targetIndex < 0 || targetIndex >= browsableSales.length) return;
    setViewedSaleIndex(targetIndex);
  };

  const handleDeleteCurrentInvoice = async () => {
    if (viewedSale) {
      if (viewedSale.status === 'returned') {
        pushToast('هذه الفاتورة ملغاة/مرتجعة بالفعل', 'info');
        return;
      }
      if (
        !window.confirm(
          `تنبيه: هل أنت متأكد من حذف/إلغاء الفاتورة رقم ${viewedSale.invoiceNo} بالكامل؟ سيتم إرجاع الأصناف للمخزون وعكس أثر الخزينة والعميل.`
        )
      ) {
        return;
      }
      await returnSale(viewedSale);
      setViewedSaleIndex(null);
      return;
    }
    if (cart.length === 0 && !editingSale) {
      pushToast('لا توجد فاتورة مفتوحة لحذفها', 'info');
      return;
    }
    if (
      !window.confirm(
        editingSale
          ? `هل أنت متأكد من إلغاء تعديل الفاتورة ${editingSale.invoiceNo} وتفريغ السلة؟`
          : 'هل أنت متأكد من حذف الفاتورة الحالية وتفريغ السلة بالكامل؟'
      )
    ) {
      return;
    }
    resetInvoice();
    pushToast('تم حذف الفاتورة وتفريغ السلة بالكامل', 'info');
  };

  const startEditingSale = (sale: Sale) => {
    if (sale.status === 'returned') {
      pushToast('لا يمكن تعديل فاتورة مرتجعة — يمكنك إصدار فاتورة جديدة', 'warning');
      return;
    }
    if (sale.status === 'completed' && !isManagerOrOwner) {
      pushToast('تعديل الفواتير المباعة متاح لصاحب المحل أو المدير فقط', 'error');
      return;
    }
    if (!isOwner && currentAppUser?.editTodaySalesOnly) {
      const todayIso = new Date().toISOString().slice(0, 10);
      if ((sale.createdAt || '').slice(0, 10) !== todayIso) {
        pushToast('صلاحياتك تسمح بتعديل فواتير اليوم فقط', 'error');
        return;
      }
    }
    if (!sale.items || sale.items.length === 0) {
      pushToast(
        'هذه الفاتورة قديمة ولا تحتوي على أصناف مفصلة قابلة للتعديل؛ يمكنك عمل مرتجع لها وإصدار فاتورة جديدة.',
        'warning'
      );
      return;
    }
    const loadedCart: CartItem[] = sale.items.map((it, idx) => {
      const prod = products.find((p) => p.id === it.productId);
      const isService = Boolean(it.isService || prod?.isService);
      const availableQty = prod ? prod.qty : 0;
      const oldSoldQty = sale.status === 'completed' ? it.qty : 0;
      return {
        rowId: `edit-${sale.id}-${it.productId}-${idx}`,
        productId: it.productId,
        sku: it.sku || prod?.sku || '',
        name: it.name,
        warehouse: prod?.warehouse || 'parts',
        imei: prod?.imei || '',
        qty: isService ? Math.max(0.01, Number(it.qty) || 1) : Math.max(1, Number(it.qty) || 1),
        unitPrice: it.unitPrice,
        costPrice: it.costPrice,
        minPrice: prod?.minPrice || 0,
        maxQty: isService ? 9999 : Math.max(it.qty, availableQty + oldSoldQty),
        isService,
        customFields: it.customFields ? { ...it.customFields } : undefined,
      };
    });

    setEditingSale(sale);
    setViewedSaleIndex(null);
    setElosMobileTab('cart');
    setCart(loadedCart);
    setSelectedRowId(loadedCart[0]?.rowId || '');
    setCustomerId(sale.customerId || '');
    setSalespersonId(sale.salespersonId || '');
    setPricingTier(sale.pricingTier || 'retail');
    setDiscountType('fixed');
    setDiscountVal(sale.discount || 0);
    setDeliveryFee(sale.deliveryFee || 0);
    if (sale.deliveryFeeType && sale.deliveryFeeType.trim()) {
      const lbl = sale.deliveryFeeType.trim();
      if (additionTypeOptions.includes(lbl)) {
        setDeliveryFeeType(lbl);
        setCustomAdditionType('');
      } else {
        setDeliveryFeeType('__custom__');
        setCustomAdditionType(lbl);
      }
    } else {
      setDeliveryFeeType('توصيل');
      setCustomAdditionType('');
    }
    const hasTrade = sale.tradeInCredit > 0 || Boolean(sale.tradeInDevice);
    setEnableTradeIn(hasTrade);
    setTradeInDevice(sale.tradeInDevice || '');
    setTradeInCredit(sale.tradeInCredit || 0);
    setPaymentMethod(sale.paymentMethod || 'كاش');
    setWalletName(sale.walletName || currentAppUser?.defaultWallet || activeWallets[0] || 'خزينة المحل');
    setPaidOverride(sale.status === 'completed' ? String(sale.paidAmount) : '');
    setNote(sale.note || '');
    setInternalNote(sale.internalNote || '');
    setInvoiceCustomFields({ ...(sale.customFields || {}) });
    const c0 = sale.extraCharges?.[0];
    const c1 = sale.extraCharges?.[1];
    setSaleCalcOverrides([
      c0 ? String(c0.amount) : '',
      c1 ? String(c1.amount) : '',
    ]);
    setCartMoreOpen(hasTrade || sale.deliveryFee > 0 || Boolean(sale.note));
    pushToast(`وضع تعديل الفاتورة ${sale.invoiceNo} — عدّل البيانات ثم اضغط «حفظ تعديلات الفاتورة»`, 'info');
  };

  // Quick Change Discount (خصم الفكة from Sahl)
  const applyChangeDiscount = () => {
    if (cart.length === 0 || subtotal <= 0) return;
    if (!isOwner && !allowInvoiceDiscount) {
      pushToast('صلاحية حسابك لا تسمح بإضافة خصم على الفاتورة!', 'error');
      return;
    }
    const remainder = total % 10;
    if (remainder === 0) return;
    const nextAmt = (discountType === 'fixed' ? discountVal : discountAmount) + remainder;
    if (!isManagerOrOwner && nextAmt + activeTradeIn >= subtotal) {
      pushToast('لا يمكن تصفير الفاتورة بالخصم دون موافقة مدير أو مالك!', 'error');
      return;
    }
    if (!isManagerOrOwner && subtotal > 0 && ((nextAmt + activeTradeIn) / subtotal) * 100 > maxDiscountPct + 0.01) {
      pushToast(`خصم الفكة يتجاوز الحد المسموح لحسابك (${maxDiscountPct}%)!`, 'error');
      return;
    }
    if (!isOwner && maxDiscountAmt > 0 && nextAmt + activeTradeIn > maxDiscountAmt) {
      pushToast(`خصم الفكة يتجاوز أعلى قيمة مسموحة لحسابك (${formatEGP(maxDiscountAmt)})!`, 'error');
      return;
    }
    setDiscountType('fixed');
    setDiscountVal(nextAmt);
    pushToast(`تم خصم الفكة (${remainder} ج.م)`, 'info');
  };

  // Permission-safe Quick Percent Discount Shortcuts (5%, 10%, etc.)
  const applyQuickPercentDiscount = (pct: number) => {
    if (cart.length === 0 || subtotal <= 0) return;
    if (!isOwner && !allowInvoiceDiscount) {
      pushToast('صلاحية حسابك لا تسمح بإضافة خصم على الفاتورة!', 'error');
      return;
    }
    if (!isManagerOrOwner && pct > maxDiscountPct + 0.01) {
      pushToast(
        maxDiscountPct > 0
          ? `خصم ${pct}% يتجاوز الحد المسموح لحسابك (${maxDiscountPct}%)!`
          : 'الخصم غير مسموح لحسابك حسب إعدادات المحل!',
        'error'
      );
      return;
    }
    const amt = Math.round(((subtotal * pct) / 100) * 100) / 100;
    if (!isManagerOrOwner && amt + activeTradeIn >= subtotal) {
      pushToast('لا يمكن تصفير الفاتورة بالخصم دون موافقة مدير أو مالك!', 'error');
      return;
    }
    if (!isOwner && maxDiscountAmt > 0 && amt + activeTradeIn > maxDiscountAmt) {
      pushToast(`خصم ${pct}% (${formatEGP(amt)}) يتجاوز أعلى قيمة مسموحة لحسابك (${formatEGP(maxDiscountAmt)})!`, 'error');
      return;
    }
    setDiscountType('fixed');
    setDiscountVal(amt);
    pushToast(`تم تطبيق خصم ${pct}% (${formatEGP(amt)})`, 'info');
  };

  const quickPickPayment = (method: string, wallet: string) => {
    if (method === 'آجل' && !canSellCredit) {
      pushToast('صلاحية حسابك لا تسمح بالبيع الآجل!', 'error');
      return;
    }
    setPaymentMethod(method);
    setWalletName(wallet);
    if (method === 'آجل') setPaidOverride('0');
    else setPaidOverride('');
  };

  const isCreditSaleMode = paymentMethod === 'آجل' || paidAmount < total;

  const priceLabel1 = (settings.priceList1 || '').trim() || 'قطاعي';
  const priceLabel2 = (settings.priceList2 || '').trim() || 'جملة';

  const paymentOptions = useMemo(
    () => [
      ...activeWallets.map((w) => ({
        label: w,
        classicLabel: w,
        method: w,
        wallet: w,
      })),
      {
        label: 'آجل',
        classicLabel: 'آجل',
        method: 'آجل',
        wallet: currentAppUser?.defaultWallet || activeWallets[0] || 'خزينة المحل',
      },
    ],
    [currentAppUser?.defaultWallet, activeWallets]
  );

  const handleCheckout = async (
    status: 'completed' | 'held' | 'quote',
    options?: { skipCashDialog?: boolean; overridePaid?: number; autoPrint?: boolean }
  ) => {
    if (submitting || submittingLockRef.current) return;
    if (cart.length === 0) {
      pushToast('السلة فارغة — اختر أصنافاً أولاً لإتمام الفاتورة', 'warning');
      return;
    }
    if (status === 'completed' && !canSellUnavailableQty) {
      const requestedByProduct = new Map<string, { name: string; qty: number }>();
      for (const item of cart) {
        const liveProd = products.find((p) => p.id === item.productId);
        if (item.isService || liveProd?.isService) continue;
        const prevEntry = requestedByProduct.get(item.productId);
        requestedByProduct.set(item.productId, {
          name: item.name,
          qty: (prevEntry?.qty || 0) + (Number(item.qty) || 0),
        });
      }
      const oldSoldByProd = new Map<string, number>();
      if (editingSale && editingSale.status === 'completed' && Array.isArray(editingSale.items)) {
        for (const oldIt of editingSale.items) {
          if (oldIt.isService || !oldIt.productId) continue;
          oldSoldByProd.set(
            oldIt.productId,
            (oldSoldByProd.get(oldIt.productId) || 0) + (Number(oldIt.qty) || 0)
          );
        }
      }
      for (const [pid, req] of requestedByProduct.entries()) {
        const liveProd = products.find((p) => p.id === pid);
        const avail = Math.max(0, Number(liveProd?.qty) || 0) + (oldSoldByProd.get(pid) || 0);
        if (req.qty > avail) {
          pushToast(
            `الكمية المطلوبة من "${req.name}" (${req.qty}) أكبر من المتاح في المخزن (${avail})!`,
            'error'
          );
          return;
        }
      }
    }
    if (status === 'completed' && total <= 0 && !isManagerOrOwner) {
      pushToast('لا يمكن إتمام فاتورة بإجمالي صفر — تأكد من أسعار الأصناف أو الخصم!', 'error');
      return;
    }
    if (status === 'completed' && cart.some((it) => !Number.isFinite(it.unitPrice) || it.unitPrice <= 0)) {
      pushToast('يوجد صنف في السلة سعره صفر — يرجى تحديد السعر قبل إتمام البيع!', 'error');
      return;
    }
    const rawEffectivePaid =
      options?.overridePaid !== undefined ? options.overridePaid : status === 'completed' ? paidAmount : 0;
    const effectivePaid = status === 'completed' ? capPaidToTotal(rawEffectivePaid, total) : 0;

    const needsCustomerForCredit =
      status === 'completed' && (paymentMethod === 'آجل' || effectivePaid < total);

    if (needsCustomerForCredit && (!customerId || !selectedCustomer)) {
      pushToast(
        paymentMethod === 'آجل'
          ? 'اختيار العميل إجباري عند البيع الآجل! يرجى اختيار عميل مسجل.'
          : 'المبلغ المدفوع أقل من الإجمالي! اختر طريقة «آجل» وحدد عميلاً مسجلاً لإتمام البيع.',
        'error'
      );
      return;
    }

    if (
      status === 'completed' &&
      !editingSale &&
      !options?.skipCashDialog &&
      localBehavior.posOpenCashDialog &&
      paymentMethod !== 'آجل'
    ) {
      setCashTendered(String(total));
      setCashDialogOpen(true);
      return;
    }

    if (status === 'completed' && !isOwner && !allowInvoiceDiscount && discountAmount > 0) {
      pushToast('صلاحية حسابك لا تسمح بإضافة خصم على الفاتورة!', 'error');
      return;
    }
    if (status === 'completed' && !isManagerOrOwner && subtotal > 0 && discountAmount + activeTradeIn >= subtotal) {
      pushToast('لا يمكن تصفير الفاتورة بالخصم أو الاستبدال دون موافقة مدير أو مالك!', 'error');
      return;
    }
    const totalReductionPct = subtotal > 0 ? ((discountAmount + activeTradeIn) / subtotal) * 100 : 0;
    if (
      status === 'completed' &&
      !isManagerOrOwner &&
      totalReductionPct > maxDiscountPct + 0.01
    ) {
      pushToast(
        maxDiscountPct > 0
          ? `إجمالي الخصم والاستبدال (${totalReductionPct.toFixed(1)}%) يتجاوز الحد المسموح لحسابك (${maxDiscountPct}%)!`
          : 'الخصم أو الاستبدال غير مسموح لحسابك حسب إعدادات المحل!',
        'error'
      );
      return;
    }
    if (status === 'completed' && !isOwner && maxDiscountAmt > 0 && discountAmount + activeTradeIn > maxDiscountAmt) {
      pushToast(`إجمالي الخصم والاستبدال يتجاوز أعلى قيمة مسموحة لحسابك (${formatEGP(maxDiscountAmt)})!`, 'error');
      return;
    }
    if (status === 'completed' && !canSellCredit && effectivePaid < total) {
      pushToast('صلاحية حسابك لا تسمح بالبيع الآجل أو الدفع الجزئي!', 'error');
      return;
    }
    if (status === 'completed' && belowMinPriceItem && !isOwner && !canSellBelowMinPrice) {
      pushToast(`سعر "${belowMinPriceItem.name}" أقل من أقل سعر بيع مسموح!`, 'error');
      return;
    }
    if (status === 'completed' && hasLossItem) {
      const policy = settings.lossSalePolicy || 'warn';
      if (!isOwner && !canSellBelowCost) {
        pushToast('صلاحية حسابك لا تسمح بالبيع بسعر أقل من سعر الشراء (التكلفة)!', 'error');
        return;
      }
      if (policy === 'block') {
        if (!isOwner && !canSellBelowCost) {
          pushToast('سياسة المحل تمنع البيع بسعر أقل من سعر الشراء!', 'error');
          return;
        }
        const ok = window.confirm(
          'تحذير: الفاتورة تحتوي على صنف بسعر أقل من سعر الشراء (التكلفة) أو بخسارة.\nهل تريد متابعة البيع رغم سياسة المنع؟'
        );
        if (!ok) return;
      } else if (policy === 'warn') {
        const lossItems = cart.filter((i) => !i.isService && i.unitPrice < i.costPrice);
        const list = lossItems.length > 0
          ? lossItems.map((i) => `• ${i.name} (البيع: ${i.unitPrice} / التكلفة: ${i.costPrice})`).join('\n')
          : `• صافي الربح المتوقع سالب (${formatEGP(expectedProfit)})`;
        const ok = window.confirm(
          `تحذير بيع بأقل من سعر الشراء (سياسة المحل: مسموح مع تحذير):\n${list}\n\nاضغط «موافق» لمتابعة البيع أو «إلغاء» للتعديل.`
        );
        if (!ok) return;
      }
    }
    if (activeTradeIn > 0 && !tradeInDevice.trim()) {
      pushToast('يرجى كتابة اسم/موديل الجهاز المستبدل قبل خصم قيمة الاستبدال!', 'error');
      return;
    }
    if (status === 'completed' && selectedCustomer?.blacklisted && effectivePaid < total) {
      pushToast('تحذير: العميل مدرج في البلاك ليست ولا يُسمح له بالبيع الآجل!', 'error');
      return;
    }
    const priorUnpaid =
      editingSale && editingSale.status === 'completed' && editingSale.customerId === customerId
        ? Math.max(0, editingSale.total - editingSale.paidAmount)
        : 0;
    if (
      settings.enforceCreditLimit !== false &&
      status === 'completed' &&
      selectedCustomer &&
      selectedCustomer.creditLimit > 0 &&
      effectivePaid < total &&
      selectedCustomer.balance - priorUnpaid + (total - effectivePaid) > selectedCustomer.creditLimit
    ) {
      pushToast(
        `تنبيه: هذا البيع الآجل يتجاوز الحد الائتماني للعميل (${formatEGP(selectedCustomer.creditLimit)})!`,
        'error'
      );
      return;
    }

    submittingLockRef.current = true;
    setSubmitting(true);
    try {
      const cleanAddType = deliveryFee > 0 ? effectiveDeliveryFeeType : '';
      if (cleanAddType && deliveryFeeType === '__custom__') {
        rememberAdditionType(cleanAddType);
      }
      const commonPayload = {
        cart,
        customerId,
        customerName: selectedCustomer ? selectedCustomer.name : 'عميل نقدي',
        pricingTier,
        discount: discountAmount,
        taxAmount,
        deliveryFee,
        deliveryFeeType: cleanAddType,
        extraCharges: computedExtraCharges.map(({ label, percent, amount }) => ({
          label,
          percent,
          amount,
        })),
        extraChargesTotal,
        tradeInCredit: activeTradeIn,
        tradeInDevice: enableTradeIn ? tradeInDevice : '',
        paidAmount: effectivePaid,
        paymentMethod,
        walletName,
        note,
        internalNote,
        customFields: invoiceCustomFields,
        ...(salespersonId
          ? {
              salespersonId,
              salespersonName: repAccounts.find((r) => r.id === salespersonId)?.name || '',
            }
          : {}),
        status,
        operationId: operationId.current(),
        ...(!editingSale && canEditInvoiceDate && customDateTime ? { createdAt: customDateTime } : {}),
      };
      const saved = editingSale
        ? await updateSaleInvoice({ originalSale: editingSale, ...commonPayload })
        : await completeSale(commonPayload);
      if (saved) {
        operationId.reset();
        resetInvoice();
        setCashDialogOpen(false);
        const shouldOpenPrint =
          options?.autoPrint !== undefined
            ? options.autoPrint
            : status === 'quote' || (status === 'completed' && localBehavior.posAutoPrint);
        if (shouldOpenPrint && (status === 'completed' || status === 'quote')) {
          setPrintedSale(saved);
        }
      }
    } finally {
      submittingLockRef.current = false;
      setSubmitting(false);
    }
  };

  // Barcode scan Enter inside unified search bar:
  // ONLY add automatically on exact barcode/SKU/IMEI match OR when exactly 1 visible match exists.
  const handleBarcodeEnter = (rawQuery: string, clearFn: () => void, visibleMatches?: Product[]) => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) {
      setPosPickerOpen(true);
      return;
    }
    const exact = products.find(
      (p) =>
        !p.inactive &&
        (p.sku.toLowerCase() === q ||
          (p.barcode2 || '').toLowerCase() === q ||
          (p.imei && p.imei.toLowerCase() === q))
    );
    if (exact) {
      addToCart(exact);
      clearFn();
      if (localBehavior.posInstantScanSave) {
        pushToast(`تمت إضافة "${exact.name}" — اضغط F12 للحفظ والطباعة الفورية`, 'info');
      }
      return;
    }
    if (visibleMatches && visibleMatches.length === 1) {
      const single = visibleMatches[0];
      addToCart(single);
      clearFn();
      if (localBehavior.posInstantScanSave) {
        pushToast(`تمت إضافة "${single.name}" — اضغط F12 للحفظ والطباعة الفورية`, 'info');
      }
      return;
    }
    if (visibleMatches && visibleMatches.length > 1) {
      pushToast(`يوجد ${visibleMatches.length} نتائج مطابقة — اختر الصنف يدوياً أو اكتب الكود/الباركود بالكامل`, 'info');
      return;
    }
    setQueryText(rawQuery);
    setPosPickerOpen(true);
  };

  const openInspector = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    setInspectorProductId(productId);
    setInspectorTab('stock');
    setInspectorAltDraft(prod.alternatives || '');
  };

  const jumpToInvoiceSearch = () => {
    const q = invoiceSearchQuery.trim().toLowerCase();
    if (!q) return;
    const idx = browsableSales.findIndex(
      (s) => s.invoiceNo.toLowerCase().includes(q) || s.customerName.toLowerCase().includes(q)
    );
    if (idx >= 0) {
      setViewedSaleIndex(idx);
      setInvoiceSearchOpen(false);
      setInvoiceSearchQuery('');
    } else {
      pushToast(`لم يتم العثور على فاتورة مطابقة لـ "${invoiceSearchQuery}"`, 'warning');
    }
  };

  const handleCheckoutRef = useRef(handleCheckout);
  handleCheckoutRef.current = handleCheckout;

  // Complete Hotkey Suite: F4..F12 (works in BOTH Classic & ELOS modes)
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      const targetRowKey =
        selectedRowId || (cart.length > 0 ? cart[cart.length - 1].rowId || cart[cart.length - 1].productId : '');

      if (e.key === 'Escape') {
        if (posPickerOpen) {
          e.preventDefault();
          setPosPickerOpen(false);
        } else if (cashDialogOpen) {
          e.preventDefault();
          setCashDialogOpen(false);
        } else if (inspectorProductId) {
          e.preventDefault();
          setInspectorProductId(null);
        } else if (quickCustOpen) {
          e.preventDefault();
          setQuickCustOpen(false);
        } else if (quickStatementOpen) {
          e.preventDefault();
          setQuickStatementOpen(false);
        } else if (invoiceSearchOpen) {
          e.preventDefault();
          setInvoiceSearchOpen(false);
        } else if (printedSale) {
          e.preventDefault();
          setPrintedSale(null);
        } else if (sahlSettingsOpen) {
          e.preventDefault();
          setSahlSettingsOpen(false);
        } else if (invoiceBarcodeOpen) {
          e.preventDefault();
          setInvoiceBarcodeOpen(false);
        } else if (topMoreOpen) {
          e.preventDefault();
          setTopMoreOpen(false);
        } else if (cartMoreOpen) {
          e.preventDefault();
          setCartMoreOpen(false);
        } else if (queryText.trim()) {
          e.preventDefault();
          setQueryText('');
        } else if (viewedSaleIndex !== null) {
          e.preventDefault();
          setViewedSaleIndex(null);
        } else if (cart.length > 0) {
          e.preventDefault();
          pushToast('توجد فاتورة غير محفوظة — اضغط F12 للحفظ أو زر «حذف الفاتورة» للإلغاء', 'warning');
        }
        return;
      }

      if (e.key === 'F4') {
        e.preventDefault();
        if (viewedSale) setPrintedSale(viewedSale);
        else if (sales.length > 0) setPrintedSale(sales[0]);
      } else if (e.key === 'F5') {
        e.preventDefault();
        if (targetRowKey && qtyInputRefs.current[targetRowKey]) {
          qtyInputRefs.current[targetRowKey]?.focus();
          qtyInputRefs.current[targetRowKey]?.select();
        } else if (classicQtyInputRef.current) {
          classicQtyInputRef.current.focus();
          classicQtyInputRef.current.select();
        }
      } else if (e.key === 'F6') {
        e.preventDefault();
        if (!canEditSalePrice) {
          pushToast('صلاحية حسابك لا تسمح بتعديل سعر البيع!', 'error');
          return;
        }
        if (targetRowKey && priceInputRefs.current[targetRowKey]) {
          priceInputRefs.current[targetRowKey]?.focus();
          priceInputRefs.current[targetRowKey]?.select();
        } else if (classicPriceInputRef.current) {
          classicPriceInputRef.current.focus();
          classicPriceInputRef.current.select();
        }
      } else if (e.key === 'F7') {
        e.preventDefault();
        const item = cart.find((c) => (c.rowId || c.productId) === targetRowKey) || cart[cart.length - 1];
        if (item) openInspector(item.productId);
        else pushToast('اختر صنفاً في السلة لعرض بطاقة الكشف (F7)', 'info');
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (targetRowKey) removeRow(targetRowKey);
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (cart.length > 0 && !submitting) handleCheckoutRef.current('completed', { autoPrint: localBehavior.posAutoPrint });
      } else if (e.key === 'F10') {
        e.preventDefault();
        if (confirmResetInvoice('توجد أصناف في السلة الحالية. هل تريد مسحها وفتح فاتورة بيع جديدة (F10)؟')) {
          pushToast('تم فتح فاتورة بيع جديدة (F10)', 'info');
        }
      } else if (e.key === 'F11') {
        e.preventDefault();
        if (cart.length > 0) {
          setCashTendered(String(total));
          setCashDialogOpen(true);
        }
      } else if (e.key === 'F12') {
        e.preventDefault();
        if (e.repeat) return;
        if (cart.length > 0 && !submitting) handleCheckoutRef.current('completed', { autoPrint: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isActive,
    cart,
    selectedRowId,
    submitting,
    sales,
    viewedSale,
    editingSale,
    customerId,
    total,
    paidAmount,
    discountAmount,
    deliveryFee,
    tradeInCredit,
    tradeInDevice,
    note,
    paymentMethod,
    walletName,
    canEditSalePrice,
    localBehavior,
    posPickerOpen,
    cashDialogOpen,
    inspectorProductId,
    quickCustOpen,
    quickStatementOpen,
    invoiceSearchOpen,
    printedSale,
    cartMoreOpen,
    queryText,
    viewedSaleIndex,
  ]);

  const inspectorProduct = inspectorProductId
    ? products.find((p) => p.id === inspectorProductId) || null
    : null;

  const inspectorSales = useMemo(() => {
    if (!inspectorProduct) return [];
    return sales
      .filter((s) => s.itemsSummary.toLowerCase().includes(inspectorProduct.name.toLowerCase()))
      .slice(0, 12);
  }, [inspectorProduct, sales]);

  const inspectorPurchases = useMemo(() => {
    if (!inspectorProduct) return [];
    return transactions
      .filter(
        (t) =>
          t.type === 'purchase' &&
          (t.note.toLowerCase().includes(inspectorProduct.name.toLowerCase()) ||
            t.category.toLowerCase().includes(inspectorProduct.category.toLowerCase()))
      )
      .slice(0, 10);
  }, [inspectorProduct, transactions]);

  const tenderedNum = Math.max(0, Number(cashTendered) || 0);
  const cashChange = Math.max(0, tenderedNum - total);

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCustForm.name.trim()) return;
    const created = await addCustomer({
      name: quickCustForm.name.trim(),
      kind: 'customer',
      segment: quickCustForm.segment,
      phone: quickCustForm.phone.trim(),
      address: quickCustForm.address.trim(),
      defaultPricingTier: quickCustForm.defaultPricingTier,
      defaultDiscountPercent: 0,
      taxNumber: '',
      inactive: false,
      balance: 0,
      creditLimit: Math.max(0, Number(quickCustForm.creditLimit) || 0),
      loyaltyPoints: 0,
      blacklisted: false,
      blacklistReason: '',
      notes: 'أُضيف سريعاً من نقطة البيع',
    });
    if (created) {
      handleSelectCustomer(created.id);
      setQuickCustOpen(false);
      setQuickCustForm({ name: '', phone: '', address: '', defaultPricingTier: 'retail', segment: 'new', creditLimit: 5000 });
    }
  };

  // Shared Banners (Invoice Search, Edit Mode Banner, Historical Invoice Viewer)
  const renderSharedBanners = () => (
    <>
      {invoiceSearchOpen && (
        <div className="bg-cyan-500/10 border border-cyan-500/30 rounded-xl p-2.5 flex flex-wrap items-center gap-2">
          <input
            autoFocus
            value={invoiceSearchQuery}
            onChange={(e) => setInvoiceSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && jumpToInvoiceSearch()}
            placeholder="أدخل رقم الفاتورة (مثل INV-2612-...) أو اسم العميل واضغط Enter"
            className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-slate-700 text-xs font-bold outline-none focus:border-cyan-500"
          />
          <button
            type="button"
            onClick={jumpToInvoiceSearch}
            className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-xs font-extrabold"
          >
            فتح الفاتورة
          </button>
          <button
            type="button"
            onClick={() => setInvoiceSearchOpen(false)}
            className="px-3 py-2 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-bold"
          >
            إغلاق
          </button>
        </div>
      )}

      {editingSale && (
        <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-extrabold text-amber-800 dark:text-amber-300">
            <Pencil className="w-4 h-4 shrink-0" />
            <span>
              وضع تعديل الفاتورة <span className="font-mono">{editingSale.invoiceNo}</span> — عدّل الأصناف أو الكميات أو الأسعار ثم احفظ التعديلات لتسوية المخزون والخزينة تلقائياً.
            </span>
          </div>
          <button
            type="button"
            onClick={() => confirmResetInvoice('هل تريد مسح السلة الحالية؟')}
            className="px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-500/40 text-amber-700 dark:text-amber-300 font-extrabold hover:bg-amber-500/10"
          >
            إلغاء التعديل
          </button>
        </div>
      )}

      {viewedSale && (
        <div className="bg-white dark:bg-[#0f172a] border-2 border-blue-500/40 rounded-xl p-3.5 space-y-2.5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[11px] font-black">
                  فاتورة سابقة ({(viewedSaleIndex ?? 0) + 1} / {browsableSales.length})
                </span>
                <span className="font-mono font-black text-sm">{viewedSale.invoiceNo}</span>
                <span className="text-xs text-slate-500">{formatDateTimeAr(viewedSale.createdAt)}</span>
              </div>
              <div className="text-xs font-bold">
                العميل: <span className="text-blue-600 dark:text-blue-400">{viewedSale.customerName}</span> • الدفع:{' '}
                {viewedSale.paymentMethod} ({viewedSale.walletName}) • الحالة:{' '}
                <span className={viewedSale.status === 'returned' ? 'text-rose-500' : 'text-emerald-600'}>
                  {viewedSale.status === 'returned'
                    ? 'مرتجعة'
                    : viewedSale.status === 'held'
                    ? 'معلقة'
                    : viewedSale.status === 'quote'
                    ? 'عرض سعر'
                    : 'مكتملة'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={browsableSales.length === 0 || (viewedSaleIndex ?? 0) >= browsableSales.length - 1}
                onClick={() =>
                  setViewedSaleIndex((prev) =>
                    prev === null ? 0 : Math.min(browsableSales.length - 1, prev + 1)
                  )
                }
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
                title="الفاتورة الأقدم"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={viewedSaleIndex === null || viewedSaleIndex <= 0}
                onClick={() => setViewedSaleIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : 0))}
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40"
                title="الفاتورة الأحدث"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setInvoiceSearchOpen((v) => !v)}
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-blue-600"
                title="بحث برقم الفاتورة"
              >
                <Search className="w-4 h-4" />
              </button>

              {viewedSale.status !== 'returned' &&
                (viewedSale.status !== 'completed' || isManagerOrOwner) && (
                  <button
                    type="button"
                    onClick={() => startEditingSale(viewedSale)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold shadow-sm"
                  >
                    <Pencil className="w-3.5 h-3.5" /> تعديل الفاتورة
                  </button>
                )}
              <button
                type="button"
                onClick={() => setPrintedSale(viewedSale)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
              >
                <Printer className="w-3.5 h-3.5" /> طباعة (F4)
              </button>
              {viewedSale.status === 'completed' && (
                <button
                  type="button"
                  onClick={() => returnSale(viewedSale)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-bold"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> مرتجع
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewedSaleIndex(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-bold"
              >
                إغلاق
              </button>
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{viewedSale.itemsSummary}</span>
            <div className="flex items-center gap-3 font-black">
              <span>الإجمالي: {formatEGP(viewedSale.total)}</span>
              <span className="text-emerald-600">المدفوع: {formatEGP(viewedSale.paidAmount)}</span>
              {viewedSale.discount > 0 && (
                <span className="text-rose-500">الخصم: {formatEGP(viewedSale.discount)}</span>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );

  // Shared More-Options Popover Content (Behavior, Profit, Hide Zero, Trade-in, Quote, Hold)
  const renderMoreOptionsPopover = () =>
    topMoreOpen &&
    createPortal(
      <div
        className="fixed inset-0 z-[70] bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-3"
        onClick={() => setTopMoreOpen(false)}
      >
        <div
          dir="rtl"
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-sm max-h-[88dvh] overflow-y-auto bg-white dark:bg-[#0b1324] rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3 text-xs text-slate-800 dark:text-slate-100"
        >
        <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
          <span className="font-extrabold flex items-center gap-1.5">
            <Settings2 className="w-3.5 h-3.5 text-emerald-600" /> المزيد من خيارات شاشة البيع
          </span>
          <button type="button" onClick={() => setTopMoreOpen(false)}>
            <X className="w-4 h-4 text-slate-400" />
          </button>
        </div>

        {/* Trade-in + Quote + Hold shortcuts */}
        <div className="space-y-2">
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
            <label className="flex items-center justify-between cursor-pointer font-bold">
              <span className="flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 text-emerald-600" /> استبدال جهاز مستعمل (Trade-in)
              </span>
              <input
                type="checkbox"
                checked={enableTradeIn}
                onChange={(e) => setEnableTradeIn(e.target.checked)}
                className="accent-emerald-600 w-4 h-4"
              />
            </label>
            {enableTradeIn && (
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  value={tradeInDevice}
                  onChange={(e) => setTradeInDevice(e.target.value)}
                  placeholder="الجهاز المستبدل *"
                  className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                />
                <input
                  type="number"
                  value={tradeInCredit}
                  onChange={(e) => setTradeInCredit(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="القيمة ج.م"
                  className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-bold"
                />
              </div>
            )}
          </div>

          {(!editingSale || editingSale.status !== 'completed') && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => {
                  setTopMoreOpen(false);
                  void handleCheckout('quote');
                }}
                className="py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 text-amber-700 dark:text-amber-400 font-extrabold flex items-center justify-center gap-1"
              >
                <FileText className="w-3.5 h-3.5" /> عرض أسعار
              </button>
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => {
                  setTopMoreOpen(false);
                  void handleCheckout('held');
                }}
                className="py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 font-extrabold flex items-center justify-center gap-1"
              >
                <PauseCircle className="w-3.5 h-3.5" /> تعليق الفاتورة
              </button>
            </div>
          )}
        </div>

        {/* Display Toggles */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="font-bold">إخفاء الأصناف الصفرية (المتوفر فقط)</span>
            <input
              type="checkbox"
              checked={hideOutOfStock}
              onChange={() => setHideOutOfStock((v) => !v)}
              className="accent-emerald-600 w-4 h-4 shrink-0"
            />
          </label>

          {canViewCosts && (
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="font-bold inline-flex items-center gap-1.5">
                {showProfit ? <Eye className="w-3.5 h-3.5 text-emerald-500" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                إظهار ربح الفاتورة والأصناف
              </span>
              <input
                type="checkbox"
                checked={showProfit}
                onChange={() => setShowProfit((v) => !v)}
                className="accent-emerald-600 w-4 h-4 shrink-0"
              />
            </label>
          )}
        </div>

        {/* Behavior Toggles */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="text-[11px] font-extrabold text-slate-500">سلوك شاشة البيع</div>
          {[
            { key: 'posAutoPrint' as const, label: 'طباعة تلقائية بعد الحفظ' },
            { key: 'posOpenCashDialog' as const, label: 'فتح شاشة السداد وحاسبة الباقي عند الكاش' },
            { key: 'posAllowDuplicateRows' as const, label: 'تكرار نفس الصنف في سطر مستقل' },
            { key: 'posInstantScanSave' as const, label: 'وضع البيع السريع بالباركود' },
          ].map((opt) => (
            <label key={opt.key} className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="font-semibold">{opt.label}</span>
              <input
                type="checkbox"
                checked={localBehavior[opt.key]}
                onChange={() => toggleBehavior(opt.key)}
                className="accent-emerald-600 w-4 h-4 shrink-0"
              />
            </label>
          ))}
        </div>

        {/* Invoice ordering & full settings */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
          <button
            type="button"
            onClick={() => {
              setCart((prev) => [...prev]);
              setTopMoreOpen(false);
              pushToast('الأصناف مرتّبة بترتيب إدخالها الأصلي ✓', 'info');
            }}
            className="w-full py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-bold"
          >
            إعادة ترتيب الأصناف بترتيب إدخالها أول مرة
          </button>
          <button
            type="button"
            onClick={() => {
              setTopMoreOpen(false);
              setSahlSettingsOpen(true);
            }}
            className="w-full py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-black"
          >
            فتح نافذة إعدادات شاشة البيع الكاملة
          </button>
        </div>
        </div>
      </div>,
      document.body
    );

  // ===========================================================================
  // UNIFIED POS VIEW (single clean interface for desktop, tablet & mobile)
  // ===========================================================================
  const renderUnifiedPosView = () => (
    <div className="space-y-3 pb-24 xl:pb-0">
      {renderSharedBanners()}

      {/* Mobile 2-Tab Switcher (< xl) so Catalog & Cart never require long scrolling */}
      <div className="xl:hidden grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-sm sticky top-14 z-20">
        <button
          type="button"
          onClick={() => setElosMobileTab('catalog')}
          className={`py-2.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition ${
            elosMobileTab === 'catalog'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>الأصناف</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] ${
              elosMobileTab === 'catalog'
                ? 'bg-white/20 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
            }`}
          >
            {elosFilteredProducts.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setElosMobileTab('cart')}
          className={`py-2.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition ${
            elosMobileTab === 'cart'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <ShoppingCart className="w-4 h-4" />
          <span>السلة</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] ${
              elosMobileTab === 'cart'
                ? 'bg-white/20 text-white'
                : cartCount > 0
                ? 'bg-emerald-500 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
            }`}
          >
            {cartCount}
          </span>
          {total > 0 && (
            <span
              className={`text-[10px] font-black truncate max-w-[85px] ${
                elosMobileTab === 'cart' ? 'text-emerald-200' : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              • {formatEGP(total)}
            </span>
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        {/* ================= RIGHT 6 COLS: ELOS CATALOG + UNIFIED MODAL SEARCH ================= */}
        <div className={`xl:col-span-6 space-y-3 ${elosMobileTab === 'cart' ? 'hidden xl:block' : ''}`}>
          {/* Warehouse Tabs with Live Counts (Devices / Accessories / Parts) */}
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {(
              [
                { id: 'devices' as const, label: 'الأجهزة', count: elosWarehouseCounts.devices, icon: Smartphone },
                { id: 'accessories' as const, label: 'الإكسسوارات', count: elosWarehouseCounts.accessories, icon: Sparkles },
                { id: 'parts' as const, label: 'قطع الغيار', count: elosWarehouseCounts.parts, icon: Wrench },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isSelected = elosWarehouse === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setElosWarehouse(isSelected ? 'all' : tab.id);
                    setElosBrand('all');
                  }}
                  className={`flex items-center justify-between gap-1 sm:gap-2 px-2 sm:px-3.5 py-2 sm:py-2.5 rounded-xl sm:rounded-2xl border text-[11px] sm:text-xs font-extrabold transition-all ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/20'
                      : 'bg-white dark:bg-[#0f172a] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-blue-400'
                  }`}
                >
                  <span className="inline-flex items-center gap-1 sm:gap-1.5 truncate">
                    <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                    <span className="truncate">{tab.label}</span>
                  </span>
                  <span
                    className={`px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-black shrink-0 ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Slim ELOS Live Counters + Wholesale-Highlighted Pricing Tier Strip */}
          <div
            className={`rounded-2xl border px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm transition-colors ${
              pricingTier === 'wholesale'
                ? 'bg-amber-500/10 border-amber-500/50 dark:bg-amber-950/30'
                : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2.5 font-bold">
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                متاح: <strong className="text-slate-900 dark:text-white">{elosFilteredProducts.length}</strong>
              </span>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <span className="text-slate-600 dark:text-slate-300">
                السلة: <strong className="text-blue-600 dark:text-blue-400">{cartCount}</strong>
              </span>
              {pricingTier === 'wholesale' && (
                <>
                  <span className="text-amber-500/50">|</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-black">
                    وضع الجملة مفعّل
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {/* Grid / Table View Toggle */}
              <div className="flex items-center gap-1 bg-slate-200/80 dark:bg-slate-950 p-1 rounded-xl border border-slate-300 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setElosCatalogView('grid')}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg transition text-[10px] font-extrabold ${
                    elosCatalogView === 'grid'
                      ? 'bg-blue-700 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
                  }`}
                  title="عرض الأصناف كمربعات"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>مربعات</span>
                </button>
                <button
                  type="button"
                  onClick={() => setElosCatalogView('table')}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg transition text-[10px] font-extrabold ${
                    elosCatalogView === 'table'
                      ? 'bg-blue-700 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
                  }`}
                  title="عرض الأصناف كقائمة"
                >
                  <List className="w-3.5 h-3.5" />
                  <span>قائمة</span>
                </button>
              </div>

              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl text-[11px] font-extrabold">
                <button
                  type="button"
                  onClick={() => setPricingTier('retail')}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    pricingTier === 'retail' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-500'
                  }`}
                >
                  {priceLabel1}
                </button>
                <button
                  type="button"
                  onClick={() => setPricingTier('wholesale')}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    pricingTier === 'wholesale'
                      ? 'bg-amber-500 text-white shadow-sm ring-1 ring-amber-400/60'
                      : 'text-slate-500 hover:text-amber-500'
                  }`}
                >
                  {priceLabel2}
                </button>
              </div>
            </div>
          </div>

          {/* Search Bar + Quick Filters (Category / Brand / Condition) */}
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-2.5 space-y-2 shadow-sm">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 flex items-center">
                <button
                  type="button"
                  onClick={() => {
                    setQueryText(elosSearch);
                    setPosPickerOpen(true);
                  }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shadow-sm transition z-10"
                  title="فتح نافذة البحث بالأعمدة والفلترة وتخصيص الجدول"
                >
                  <Search className="w-4 h-4" />
                </button>
                <input
                  ref={elosSearchInputRef}
                  autoFocus
                  value={elosSearch}
                  onChange={(e) => setElosSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleBarcodeEnter(elosSearch, () => setElosSearch(''), elosFilteredProducts);
                    }
                  }}
                  placeholder="ابحث بالاسم أو الكود أو IMEI أو الباركود (Enter للتطابق الدقيق)..."
                  className="w-full pr-11 pl-16 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 focus:border-blue-500 text-xs font-bold outline-none transition"
                />
                <div className="absolute left-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {elosSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setElosSearch('');
                        elosSearchInputRef.current?.focus();
                      }}
                      className="p-1 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <BarcodeScanButton
                    onScan={(code) => handleBarcodeEnter(code, () => setElosSearch(''), elosFilteredProducts)}
                    title="لقط باركود أو IMEI بالكاميرا"
                  />
                </div>
              </div>

              {elosCategories.length > 0 && (
                <select
                  value={elosCategory}
                  onChange={(e) => setElosCategory(e.target.value)}
                  className="h-9 px-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold shrink-0 max-w-[125px]"
                  title="فلتر الفئة"
                >
                  <option value="all">كل الفئات</option>
                  {elosCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={elosCondition}
                onChange={(e) => setElosCondition(e.target.value)}
                className="h-9 px-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold shrink-0"
                title="فلتر الحالة"
              >
                <option value="all">كل الحالات</option>
                <option value="جديد">جديد</option>
                <option value="مستعمل">مستعمل</option>
                <option value="كسر زيرو">كسر زيرو</option>
              </select>
            </div>

            {/* Brand Filter Pills (Compact) */}
            {elosBrands.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setElosBrand('all')}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border shrink-0 transition ${
                    elosBrand === 'all'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                  }`}
                >
                  كل الماركات
                </button>
                {elosBrands.map((brand) => (
                  <button
                    key={brand}
                    type="button"
                    onClick={() => setElosBrand(brand)}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border shrink-0 transition ${
                      elosBrand === brand
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                    }`}
                  >
                    {brand}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Product Cards Grid / Compact Table View */}
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-2.5 shadow-sm">
            {elosFilteredProducts.length === 0 ? (
              <div className="py-10 text-center space-y-2.5">
                <div className="w-11 h-11 mx-auto rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center">
                  <Package className="w-5 h-5" />
                </div>
                <div className="text-xs font-extrabold text-slate-500">
                  لا توجد أصناف مطابقة في هذا القسم حالياً
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQueryText(elosSearch);
                    setPosPickerOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold"
                >
                  <Search className="w-3.5 h-3.5" /> فتح نافذة البحث الشامل بالأعمدة
                </button>
              </div>
            ) : elosCatalogView === 'grid' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-[60vh] overflow-y-auto pl-0.5">
                {elosFilteredProducts.map((p) => {
                  const inCart = posCartCounts[p.id] || 0;
                  const displayPrice = pricingTier === 'wholesale' ? p.wholesalePrice : p.retailPrice;
                  const metaLine = [p.sku, p.brand, p.condition && p.condition !== 'جديد' ? p.condition : '']
                    .filter(Boolean)
                    .join(' • ');
                  const stockLabel = p.isService
                    ? 'خدمة'
                    : p.qty <= 0
                    ? 'نفذ'
                    : p.qty === 1
                    ? 'آخر قطعة'
                    : `متاح: ${p.qty}`;
                  const stockClass = p.isService
                    ? 'bg-sky-500/15 text-sky-400'
                    : p.qty <= 0
                    ? 'bg-rose-500/20 text-rose-400'
                    : p.qty <= Math.max(1, p.minQty)
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400';

                  return (
                    <div
                      key={p.id}
                      onClick={() => addToCart(p)}
                      className={`group relative p-2.5 rounded-xl border text-right cursor-pointer transition-all flex flex-col justify-between gap-1.5 ${
                        inCart > 0
                          ? pricingTier === 'wholesale'
                            ? 'border-amber-500 bg-amber-500/10 shadow-sm'
                            : 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/25 shadow-sm'
                           : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500 hover:bg-blue-50/70 dark:hover:bg-slate-800 shadow-sm'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="font-extrabold text-[13px] text-slate-900 dark:text-white line-clamp-2 leading-snug min-h-[2.1rem]">
                          {p.name}
                        </div>
                        <div className="text-[10px] font-semibold text-slate-400 truncate">
                          {metaLine}
                        </div>
                      </div>

                      <div className="pt-1.5 border-t border-slate-200/60 dark:border-slate-800 flex items-center justify-between gap-1">
                        <span
                          className={`font-black text-[15px] leading-none ${
                            pricingTier === 'wholesale'
                              ? 'text-amber-500 dark:text-amber-400'
                              : 'text-blue-600 dark:text-blue-400'
                          }`}
                        >
                          {formatEGP(displayPrice)}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none ${stockClass}`}>
                            {stockLabel}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openInspector(p.id);
                            }}
                            className="p-0.5 rounded-md text-slate-400 hover:text-blue-500 hover:bg-blue-500/10"
                            title="تفاصيل الصنف (F7)"
                          >
                            <Info className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {inCart > 0 && (
                        <span
                          className={`absolute -top-1.5 -left-1.5 min-w-[20px] h-[20px] px-1 rounded-full text-white text-[10px] font-black flex items-center justify-center shadow ${
                            pricingTier === 'wholesale' ? 'bg-amber-500' : 'bg-blue-600'
                          }`}
                        >
                          {inCart}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="max-h-[60vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-right text-xs">
                  <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900 text-slate-500 text-[11px] font-extrabold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 px-2.5">الصنف</th>
                      <th className="py-2 px-2 hidden sm:table-cell">الكود / الماركة</th>
                      <th className="py-2 px-2 text-center">المتاح</th>
                      <th className="py-2 px-2.5 text-left">السعر</th>
                      <th className="py-2 px-1.5 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {elosFilteredProducts.map((p) => {
                      const inCart = posCartCounts[p.id] || 0;
                      const displayPrice = pricingTier === 'wholesale' ? p.wholesalePrice : p.retailPrice;
                      const stockLabel = p.isService
                        ? 'خدمة'
                        : p.qty <= 0
                        ? 'نفذ'
                        : p.qty === 1
                        ? 'آخر قطعة'
                        : `${p.qty}`;
                      const stockClass = p.isService
                        ? 'bg-sky-500/15 text-sky-400'
                        : p.qty <= 0
                        ? 'bg-rose-500/20 text-rose-400'
                        : p.qty <= Math.max(1, p.minQty)
                        ? 'bg-amber-500/20 text-amber-400'
                        : 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400';

                      return (
                        <tr
                          key={p.id}
                          onClick={() => addToCart(p)}
                          className={`cursor-pointer transition ${
                            inCart > 0
                              ? pricingTier === 'wholesale'
                                ? 'bg-amber-500/10'
                                : 'bg-blue-500/10'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <td className="py-2 px-2.5 font-extrabold text-slate-900 dark:text-white">
                            <div className="flex items-center gap-1.5">
                              {inCart > 0 && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-white text-[9px] font-black shrink-0 ${
                                    pricingTier === 'wholesale' ? 'bg-amber-500' : 'bg-blue-600'
                                  }`}
                                >
                                  {inCart}
                                </span>
                              )}
                              <span className="line-clamp-1">{p.name}</span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-[11px] text-slate-400 hidden sm:table-cell font-mono truncate max-w-[140px]">
                            {[p.sku, p.brand].filter(Boolean).join(' • ')}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${stockClass}`}>
                              {stockLabel}
                            </span>
                          </td>
                          <td
                            className={`py-2 px-2.5 text-left font-black text-sm whitespace-nowrap ${
                              pricingTier === 'wholesale'
                                ? 'text-amber-500 dark:text-amber-400'
                                : 'text-blue-600 dark:text-blue-400'
                            }`}
                          >
                            {formatEGP(displayPrice)}
                          </td>
                          <td className="py-2 px-1.5 text-center">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openInspector(p.id);
                              }}
                              className="p-1 rounded-md text-slate-400 hover:text-blue-500 hover:bg-blue-500/10"
                              title="تفاصيل الصنف (F7)"
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* ================= LEFT 6 COLS: ELOS MODERN «سلة المشتريات» + CASH DRAWER & INVOICES ================= */}
        <div className={`xl:col-span-6 space-y-3 ${elosMobileTab === 'catalog' ? 'hidden xl:block' : ''}`}>
          <div className={`rounded-2xl border shadow-sm overflow-hidden transition-colors ${cart.length === 0 ? 'bg-slate-100 dark:bg-[#111827] border-slate-300 dark:border-slate-600' : 'bg-white dark:bg-[#0f172a] border-blue-200 dark:border-blue-900/70'}`}>
            {/* Cart Header */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-600/10 text-blue-600 flex items-center justify-center">
                  <ShoppingCart className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-black text-sm flex items-center gap-1.5">
                    <span>سلة المشتريات</span>
                    <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black">
                      {cartCount}
                    </span>
                  </div>
                </div>
              </div>

              <div className="relative flex items-center gap-1.5">
                {canViewCosts && (
                  <button
                    type="button"
                    onClick={() => setShowProfit((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold border transition ${
                      showProfit
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-400'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {showProfit ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>الأرباح</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setPosPickerOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600/10 hover:bg-blue-600/20 text-blue-600 dark:text-blue-400 text-[11px] font-extrabold transition"
                  title="بحث متقدم بالأعمدة وتخصيص الجدول"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>جدول البحث</span>
                </button>

                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => setInvoiceBarcodeOpen(true)}
                  className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40"
                  title="طباعة باركود أصناف الفاتورة"
                  aria-label="طباعة باركود أصناف الفاتورة"
                >
                  <Barcode className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setTopMoreOpen((v) => !v)}
                  className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                  title="المزيد من الخيارات"
                  aria-label="المزيد من الخيارات"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {renderMoreOptionsPopover()}
              </div>
            </div>

            {/* Slim Single-Row Quick Action Buttons (Hold / Held / Return / Clear) */}
            <div className="px-3 py-1.5 bg-slate-50/70 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800 grid grid-cols-4 gap-1.5 text-[11px] font-extrabold">
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={() => handleCheckout('held')}
                className="h-8 px-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-amber-400 hover:text-amber-500 disabled:opacity-40 flex items-center justify-center gap-1 transition"
              >
                <PauseCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>تعليق</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (heldSales.length > 0) {
                    const firstHeldIdx = browsableSales.findIndex((s) => s.status === 'held');
                    if (firstHeldIdx >= 0) setViewedSaleIndex(firstHeldIdx);
                  } else {
                    pushToast('لا توجد فواتير معلقة حالياً', 'info');
                  }
                }}
                className="relative h-8 px-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-400 hover:text-blue-500 flex items-center justify-center gap-1 transition"
              >
                <Archive className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>معلقة</span>
                {heldSales.length > 0 && (
                  <span className="min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-black flex items-center justify-center">
                    {heldSales.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (allowedTabs.includes('sales') && onOpenSalesTab) {
                    onOpenSalesTab('sales_return');
                  } else if (browsableSales.length > 0) {
                    setViewedSaleIndex(0);
                  }
                }}
                className="h-8 px-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-rose-400 hover:text-rose-500 flex items-center justify-center gap-1 transition"
              >
                <RotateCcw className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span>مرتجع</span>
              </button>
              <button
                type="button"
                disabled={cart.length === 0 && !editingSale}
                onClick={() => {
                  if (cart.length > 0 && !window.confirm('هل تريد مسح جميع أصناف السلة الحالية؟')) return;
                  resetInvoice();
                }}
                className="h-8 px-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-rose-400 hover:text-rose-500 disabled:opacity-40 flex items-center justify-center gap-1 transition"
              >
                <Trash2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>مسح</span>
              </button>
            </div>

            {/* Compact Empty Cart Placeholder */}
            {cart.length === 0 ? (
              <div className="m-3 py-8 px-4 text-center flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-200/80 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300">
                <div className="w-14 h-14 rounded-2xl bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-100 flex items-center justify-center shrink-0">
                  <ShoppingCart className="w-7 h-7" />
                </div>
                <div className="text-center">
                  <div className="font-black text-sm text-slate-800 dark:text-white">
                    السلة فارغة — أضف صنفاً للبدء
                  </div>
                  <div className="text-xs mt-1 text-slate-600 dark:text-slate-300">
                    اختر من المربعات أو القائمة أو امسح الباركود
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3 space-y-2 max-h-[34vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
                {cart.map((item) => {
                  const rowKey = item.rowId || item.productId;
                  const isSelected = selectedRowId === rowKey;
                  const lineTotal = item.unitPrice * item.qty;
                  const lineProfit = (item.unitPrice - item.costPrice) * item.qty;
                  return (
                    <div
                      key={rowKey}
                      onClick={() => setSelectedRowId(rowKey)}
                      className={`p-2.5 rounded-xl border transition space-y-2 ${
                        isSelected
                          ? 'bg-blue-100 dark:bg-blue-950/60 border-blue-500 shadow-sm'
                          : 'bg-slate-100 dark:bg-slate-900 border-slate-300 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                            <span>{item.name}</span>
                            {!item.isService && item.unitPrice < item.costPrice && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px]">
                                أقل من التكلفة
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            #{item.sku} {item.imei ? `• IMEI: ${item.imei}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <div className="text-left ml-1">
                            <div className="font-black text-xs text-emerald-600 dark:text-emerald-400">
                              {formatEGP(lineTotal)}
                            </div>
                            {canViewCosts && showProfit && (
                              <div className={`text-[10px] font-bold ${lineProfit < 0 ? 'text-rose-500' : 'text-blue-500'}`}>
                                ربح: {formatEGP(lineProfit)}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openInspector(item.productId);
                            }}
                            className="p-1 rounded-lg text-blue-600 hover:bg-blue-500/10"
                            title="كشف الصنف (F7)"
                          >
                            <Info className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeRow(rowKey);
                            }}
                            className="p-1 rounded-lg text-rose-500 hover:bg-rose-500/10"
                            title="حذف (F8)"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateRowQty(rowKey, item.qty - 1);
                            }}
                            className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black text-xs"
                          >
                            -
                          </button>
                          <input
                            ref={(el) => {
                              qtyInputRefs.current[rowKey] = el;
                            }}
                            type="number"
                            min={1}
                            max={item.maxQty}
                            value={item.qty}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateRowQty(rowKey, Math.max(1, Number(e.target.value) || 1))}
                            className="w-12 h-7 text-center rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-black"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateRowQty(rowKey, item.qty + 1);
                            }}
                            className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black text-xs"
                          >
                            +
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          <input
                            ref={(el) => {
                              priceInputRefs.current[rowKey] = el;
                            }}
                            type="number"
                            disabled={!canEditSalePrice}
                            value={item.unitPrice}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateRowPrice(rowKey, Number(e.target.value) || 0)}
                            className="w-24 h-7 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-black text-center disabled:opacity-60"
                            title="سعر الوحدة (F6)"
                          />
                          <span className="text-[10px] text-slate-400 font-bold">ج.م</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Checkout Controls inside ELOS Cart */}
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 space-y-2.5 text-xs">
              {/* Dynamic Quick Payment Pills linked directly to Wallets */}
              <div className="flex flex-wrap gap-1.5">
                {paymentOptions.map((b) => {
                  const isSel =
                    paymentMethod === b.method ||
                    (paymentMethod === 'كاش' && b.wallet === walletName && b.method !== 'آجل');
                  return (
                    <button
                      key={b.method}
                      type="button"
                      onClick={() => quickPickPayment(b.method, b.wallet)}
                      className={`flex-1 min-w-[74px] py-1.5 px-2 rounded-xl font-extrabold border text-[11px] truncate transition ${
                        isSel
                          ? b.method === 'آجل'
                            ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                            : 'bg-blue-600 text-white border-blue-600 shadow-sm'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400'
                      }`}
                    >
                      {b.label}
                    </button>
                  );
                })}
              </div>

              {/* Customer (Mandatory ONLY on Credit + Clear ×); Wallet dropdown hidden since payment tabs select it directly */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-slate-500">
                    العميل{' '}
                    {isCreditSaleMode ? (
                      <span className="text-rose-500 font-extrabold">(إجباري للآجل *)</span>
                    ) : (
                      <span className="text-slate-400 font-normal">(اختياري)</span>
                    )}
                  </label>
                  <div className="flex items-center gap-1.5">
                    {paymentMethod !== 'آجل' && walletName && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-500 text-[10px] font-bold">
                        الخزينة: {walletName}
                      </span>
                    )}
                    {selectedCustomer && (
                      <button
                        type="button"
                        onClick={() => setQuickStatementOpen(true)}
                        className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-500 text-[10px] font-bold"
                      >
                        كشف
                      </button>
                    )}
                    {canAddCustomers && (
                      <button
                        type="button"
                        onClick={() => setQuickCustOpen(true)}
                        className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[10px] font-bold inline-flex items-center gap-0.5"
                      >
                        <UserPlus className="w-3 h-3" /> +
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <CustomerSearchPicker
                    customers={customers.filter((c) => !c.inactive)}
                    value={customerId}
                    onChange={(id) => handleSelectCustomer(id)}
                    placeholder="ابحث عن عميل أو اضغط لعرض كل العملاء..."
                    requiredHighlight={isCreditSaleMode && !customerId}
                    hideBalances={hideCustomerBalances}
                  />
                </div>
                {isCreditSaleMode && !customerId && (
                  <div className="mt-1 text-[10px] font-bold text-rose-500">
                    يجب اختيار عميل مسجل لإتمام البيع الآجل
                  </div>
                )}
              </div>

              {/* Discount (disabled until cart has items + permission-safe 5%/10%/فكة shortcuts) + Paid Now */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="text-[11px] font-bold text-slate-500">الخصم</label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={cart.length === 0 || (!isOwner && (!allowInvoiceDiscount || maxDiscountPct < 5))}
                        onClick={() => applyQuickPercentDiscount(5)}
                        className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-500 disabled:opacity-35 text-[10px] font-bold"
                        title="خصم 5% (حسب صلاحية الخصم)"
                      >
                        5%
                      </button>
                      <button
                        type="button"
                        disabled={cart.length === 0 || (!isOwner && (!allowInvoiceDiscount || maxDiscountPct < 10))}
                        onClick={() => applyQuickPercentDiscount(10)}
                        className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-500 disabled:opacity-35 text-[10px] font-bold"
                        title="خصم 10% (حسب صلاحية الخصم)"
                      >
                        10%
                      </button>
                      <button
                        type="button"
                        disabled={cart.length === 0 || (!isOwner && !allowInvoiceDiscount)}
                        onClick={applyChangeDiscount}
                        className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 disabled:opacity-35 text-[10px] font-bold"
                      >
                        فكة
                      </button>
                    </div>
                  </div>
                  <div className="flex items-stretch gap-1">
                    <div className="relative flex-1 min-w-0">
                      <input
                        type="number"
                        disabled={cart.length === 0}
                        value={discountVal}
                        onChange={(e) => setDiscountVal(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold tabular-nums disabled:opacity-45 disabled:cursor-not-allowed"
                      />
                      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-black text-slate-400">
                        {discountType === 'percent' ? '%' : 'ج.م'}
                      </span>
                    </div>
                    <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 text-[10px] font-black">
                      <button
                        type="button"
                        disabled={cart.length === 0}
                        onClick={() => setDiscountType('fixed')}
                        className={`px-2 transition ${discountType === 'fixed' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-500'}`}
                        title="خصم بالمبلغ (ج.م)"
                      >
                        ج.م
                      </button>
                      <button
                        type="button"
                        disabled={cart.length === 0}
                        onClick={() => setDiscountType('percent')}
                        className={`px-2 transition ${discountType === 'percent' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-500'}`}
                        title="خصم بالنسبة المئوية (%)"
                      >
                        %
                      </button>
                    </div>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">المدفوع الآن</label>
                  <input
                    type="number"
                    disabled={cart.length === 0}
                    value={paidOverride}
                    onChange={(e) => setPaidOverride(e.target.value)}
                    placeholder={cart.length === 0 ? '—' : String(paymentMethod === 'آجل' ? 0 : total)}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-45 disabled:cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Collapsible More Invoice Options */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-800/40 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCartMoreOpen((v) => !v)}
                  className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-extrabold text-slate-600 dark:text-slate-300"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <MoreHorizontal className="w-3.5 h-3.5 text-blue-600" />
                    <span>المزيد من خيارات الفاتورة (استبدال، توصيل، ملاحظة، عرض سعر)</span>
                  </span>
                  {cartMoreOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {cartMoreOpen && (
                  <div className="p-2.5 pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                    <label className="flex items-center justify-between cursor-pointer font-bold">
                      <span className="flex items-center gap-1.5">
                        <RefreshCw className="w-3.5 h-3.5 text-blue-600" /> استبدال جهاز مستعمل (Trade-in)
                      </span>
                      <input
                        type="checkbox"
                        checked={enableTradeIn}
                        onChange={(e) => setEnableTradeIn(e.target.checked)}
                        className="accent-blue-600 w-4 h-4"
                      />
                    </label>
                    {enableTradeIn && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={tradeInDevice}
                          onChange={(e) => setTradeInDevice(e.target.value)}
                          placeholder="الجهاز المستبدل *"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                        />
                        <input
                          type="number"
                          value={tradeInCredit}
                          onChange={(e) => setTradeInCredit(Math.max(0, Number(e.target.value) || 0))}
                          placeholder="القيمة ج.م"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={deliveryFeeType}
                        onChange={(e) => setDeliveryFeeType(e.target.value)}
                        className="px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold text-[11px]"
                        title="نوع الإضافة"
                      >
                        {additionTypeOptions.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                        <option value="__custom__">+ نوع مخصص...</option>
                      </select>
                      <input
                        type="number"
                        value={deliveryFee}
                        onChange={(e) => setDeliveryFee(Math.max(0, Number(e.target.value) || 0))}
                        placeholder="قيمة الإضافة (ج.م)"
                        className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                      />
                    </div>
                    {deliveryFeeType === '__custom__' && (
                      <input
                        value={customAdditionType}
                        onChange={(e) => setCustomAdditionType(e.target.value)}
                        placeholder="اكتب نوع الإضافة (مثلاً: توصيل سريع، تركيب...)"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-emerald-400 font-bold"
                      />
                    )}
                    {repAccounts.length > 0 && (
                      <div className="flex items-center gap-2">
                        <label className="text-[11px] font-bold text-slate-500 whitespace-nowrap">مندوب البيع:</label>
                        <select
                          value={salespersonId}
                          onChange={(e) => setSalespersonId(e.target.value)}
                          className="flex-1 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold text-[11px]"
                        >
                          <option value="">غير محدد</option>
                          {repAccounts.map((rep) => (
                            <option key={rep.id} value={rep.id}>
                              {rep.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {canEditInvoiceDate && !editingSale && (
                      <div className="flex items-center gap-2">
                        <label className="text-[11px] font-bold text-slate-500 whitespace-nowrap">تاريخ/وقت الفاتورة:</label>
                        <input
                          type="datetime-local"
                          value={customDateTime}
                          onChange={(e) => setCustomDateTime(e.target.value)}
                          className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-sky-300 dark:border-sky-700 font-bold text-[11px]"
                        />
                      </div>
                    )}
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="ملاحظة الفاتورة (تظهر بالطباعة)..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                    />
                    <input
                      value={internalNote}
                      onChange={(e) => setInternalNote(e.target.value)}
                      placeholder="ملاحظة داخلية سرية (لا تُطبع)..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60"
                    />
                    {(!editingSale || editingSale.status !== 'completed') && (
                      <button
                        type="button"
                        disabled={submitting || cart.length === 0}
                        onClick={() => handleCheckout('quote')}
                        className="w-full py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-400 font-bold flex items-center justify-center gap-1"
                      >
                        <FileText className="w-3.5 h-3.5" /> حفظ كعرض أسعار
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Total + Prominent «الباقي للعميل» + Unified Primary Checkout CTA */}
              <div className="space-y-2">
                <div className="flex justify-between text-slate-500 font-bold px-1 text-[11px]">
                  <span>المجموع الفرعي</span>
                  <span>{formatEGP(subtotal)}</span>
                </div>
                <div className="flex items-stretch gap-2">
                  <div className="flex-1 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-black text-xs text-emerald-900 dark:text-emerald-200">الإجمالي</div>
                      {total > paidAmount && cart.length > 0 && (
                        <div className="text-[10px] font-bold text-amber-500">
                          آجل متبقي: {formatEGP(total - paidAmount)}
                        </div>
                      )}
                      {canViewCosts && showProfit && cart.length > 0 && (
                        <div className="text-[10px] font-bold text-blue-500">
                          الربح: {formatEGP(expectedProfit)}
                        </div>
                      )}
                    </div>
                    <span className="font-black text-2xl text-emerald-600 dark:text-emerald-400 leading-none">
                      {formatEGP(total)}
                    </span>
                  </div>

                  {cart.length > 0 && paidOverride !== '' && Number(paidOverride) > total && (
                    <div className="shrink-0 px-3 py-2 rounded-2xl bg-blue-500/15 border border-blue-500/50 flex flex-col items-center justify-center text-center">
                      <span className="text-[10px] font-extrabold text-blue-400">الباقي للعميل</span>
                      <span className="font-black text-xl text-blue-400 leading-tight">
                        {formatEGP(Number(paidOverride) - total)}
                      </span>
                    </div>
                  )}
                </div>

                {editingSale ? (
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={submitting || cart.length === 0}
                      onClick={() => handleCheckout('completed', { autoPrint: true })}
                      className="col-span-2 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white font-black text-sm shadow-md flex items-center justify-center gap-2 transition"
                    >
                      <Pencil className="w-4 h-4" /> حفظ تعديلات الفاتورة
                    </button>
                    <button
                      type="button"
                      onClick={() => confirmResetInvoice('هل تريد مسح السلة الحالية؟')}
                      className="py-2.5 rounded-xl bg-slate-200 dark:bg-slate-800 font-extrabold text-xs"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={submitting || cart.length === 0}
                      onClick={() => handleCheckout('completed', { autoPrint: true })}
                      className="flex-1 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white font-black text-sm shadow-lg shadow-blue-600/20 flex items-center justify-center gap-2 transition"
                    >
                      <Check className="w-4 h-4 stroke-[3]" /> إتمام البيع (F12)
                    </button>
                    <button
                      type="button"
                      disabled={cart.length === 0}
                      onClick={() => {
                        setCashTendered(String(total));
                        setCashDialogOpen(true);
                      }}
                      className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-500/10 text-blue-500 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      title="شاشة السداد وحاسبة الباقي (F11)"
                    >
                      <Calculator className="w-5 h-5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ===== SLIM COMPACT STATUS BAR (درج الكاش اليوم + آخر الفواتير) ===== */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-sm text-xs">
            <button
              type="button"
              onClick={() => {
                if (cart.length > 0) {
                  setCashTendered(String(total));
                  setCashDialogOpen(true);
                } else if (allowedTabs.includes('transfers') && onNavigate) {
                  onNavigate('transfers');
                }
              }}
              className="flex items-center gap-2 hover:text-emerald-400 transition min-w-0"
              title="درج الكاش اليوم"
            >
              <Wallet className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="font-bold text-slate-400 truncate">درج الكاش:</span>
              <span className="font-black text-emerald-500 whitespace-nowrap">
                {formatEGP(todayCashSummary.total)}
              </span>
              <span className="text-[10px] font-bold text-slate-500 hidden sm:inline">
                ({todayCashSummary.count})
              </span>
            </button>

            <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0" />

            <button
              type="button"
              onClick={() => {
                if (browsableSales.length === 0) {
                  pushToast('لا توجد فواتير مسجلة بعد', 'info');
                  return;
                }
                setViewedSaleIndex((prev) => (prev === null ? 0 : null));
              }}
              className={`flex items-center gap-2 transition min-w-0 ${
                viewedSale ? 'text-blue-400 font-black' : 'hover:text-blue-400'
              }`}
              title="استعراض وتعديل آخر الفواتير"
            >
              <Receipt className="w-4 h-4 text-blue-500 shrink-0" />
              <span className="font-bold text-slate-400 truncate">آخر الفواتير:</span>
              <span className="font-black text-blue-500 whitespace-nowrap">
                {browsableSales.length} فاتورة
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* ELOS Floating Mobile Checkout Bar when browsing Catalog with items in cart */}
      {elosMobileTab === 'catalog' && cart.length > 0 && (
        <div className="no-print xl:hidden fixed bottom-[70px] inset-x-3 z-30">
          <button
            type="button"
            onClick={() => setElosMobileTab('cart')}
            className="w-full py-3 px-4 rounded-2xl bg-gradient-to-l from-blue-600 to-indigo-600 text-white shadow-2xl shadow-blue-600/35 flex items-center justify-between gap-2 active:scale-[0.99] transition"
          >
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-xl bg-white/20 flex items-center justify-center font-black text-xs">
                {cartCount}
              </span>
              <div className="text-right">
                <div className="text-xs font-black leading-tight">عرض السلة وإتمام البيع</div>
                <div className="text-[10px] text-blue-100 font-bold">{cart.length} صنف مختار</div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 font-black text-sm">
              <span>{formatEGP(total)}</span>
              <ChevronLeft className="w-4 h-4" />
            </div>
          </button>
        </div>
      )}
    </div>
  );

  const activeSelectedCartItem =
    cart.find((x) => (x.rowId || x.productId) === selectedRowId) || cart[cart.length - 1] || null;

  const updateSelectedItemCustomField = (fieldLabel: string, value: string) => {
    if (!activeSelectedCartItem) return;
    const targetKey = activeSelectedCartItem.rowId || activeSelectedCartItem.productId;
    setCart((prev) =>
      prev.map((x) =>
        (x.rowId || x.productId) === targetKey
          ? { ...x, customFields: { ...(x.customFields || {}), [fieldLabel]: value } }
          : x
      )
    );
  };

  const hasAnyPosCustomUi =
    invoiceCustomFieldLabels.length > 0 ||
    computedExtraCharges.length > 0 ||
    (invoiceItemFieldLabels.length > 0 && cart.length > 0);

  return (
    <>
      {renderUnifiedPosView()}

      {/* ================= DYNAMIC CUSTOM FIELDS PANEL (BOTTOM OF POS) ================= */}
      {hasAnyPosCustomUi && (
        <div className="mt-3 p-3.5 rounded-2xl bg-white dark:bg-[#0f172a] border border-sky-200/80 dark:border-sky-800/50 shadow-sm space-y-3 text-xs">
          {/* 4a. حقول حسابية للبيع (تضاف لإجمالي الفاتورة) */}
          {computedExtraCharges.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-black text-[11px] text-sky-600 dark:text-sky-400">
                إضافات حسابية على إجمالي الفاتورة (المجموع: +{formatEGP(extraChargesTotal)})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {computedExtraCharges.map((chg) => (
                  <div key={chg.idx}>
                    <label className="block font-bold mb-0.5 text-[11px]">
                      {chg.label}
                      {chg.percent > 0 && (
                        <span className="text-[10px] text-slate-400 mr-1">({chg.percent}%)</span>
                      )}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={saleCalcOverrides[chg.idx] !== '' ? saleCalcOverrides[chg.idx] : chg.amount}
                      onChange={(e) => {
                        const next: [string, string] = [saleCalcOverrides[0], saleCalcOverrides[1]];
                        next[chg.idx] = e.target.value;
                        setSaleCalcOverrides(next);
                      }}
                      className="w-full px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-black"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. حقول إضافية للفاتورة */}
          {invoiceCustomFieldLabels.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-black text-[11px] text-sky-600 dark:text-sky-400">
                حقول إضافية للفاتورة
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {invoiceCustomFieldLabels.map((lbl) => (
                  <div key={lbl}>
                    <label className="block font-bold mb-0.5 text-[11px]">{lbl}</label>
                    <input
                      value={invoiceCustomFields[lbl] || ''}
                      onChange={(e) =>
                        setInvoiceCustomFields((prev) => ({ ...prev, [lbl]: e.target.value }))
                      }
                      placeholder={lbl}
                      className="w-full px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. حقول إضافية للصنف المحدد بالفاتورة */}
          {invoiceItemFieldLabels.length > 0 && activeSelectedCartItem && (
            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="font-black text-[11px] text-emerald-600 dark:text-emerald-400">
                حقول إضافية للصنف المحدد: «{activeSelectedCartItem.name}»
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {invoiceItemFieldLabels.map((lbl) => (
                  <div key={lbl}>
                    <label className="block font-bold mb-0.5 text-[11px]">{lbl}</label>
                    <input
                      value={activeSelectedCartItem.customFields?.[lbl] || ''}
                      onChange={(e) => updateSelectedItemCustomField(lbl, e.target.value)}
                      placeholder={lbl}
                      className="w-full px-3 py-1.5 rounded-xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50 font-semibold"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= F11 CASH PAYMENT & CHANGE CALCULATOR MODAL ================= */}
      {cashDialogOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setCashDialogOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2 font-black text-base">
                <Calculator className="w-5 h-5 text-emerald-500" />
                <span>شاشة السداد وحاسبة الباقي (F11)</span>
              </div>
              <button onClick={() => setCashDialogOpen(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500">المطلوب من العميل</span>
              <span className="text-2xl font-black text-blue-600 dark:text-blue-400">{formatEGP(total)}</span>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1.5">المبلغ المستلم من العميل (ج.م)</label>
              <input
                autoFocus
                type="number"
                value={cashTendered}
                onChange={(e) => setCashTendered(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCheckout('completed', {
                      skipCashDialog: true,
                      overridePaid: Math.min(total, tenderedNum),
                      autoPrint: true,
                    });
                  }
                }}
                className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-blue-500/40 text-xl font-black text-center outline-none focus:border-blue-500"
              />
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 mt-2">
                {[total, 50, 100, 200, 500, 1000].map((v, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setCashTendered(String(v))}
                    className="py-2 sm:py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-500/20 text-xs sm:text-[11px] font-extrabold"
                  >
                    {i === 0 ? 'بالظبط' : v}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-between">
              <span className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                الباقي للعميل
              </span>
              <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                {formatEGP(cashChange)}
              </span>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() =>
                handleCheckout('completed', {
                  skipCashDialog: true,
                  overridePaid: Math.min(total, tenderedNum),
                  autoPrint: true,
                })
              }
              className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-sm shadow-lg"
            >
              تأكيد الاستلام وإصدار الفاتورة (Enter)
            </button>
          </div>
        </div>
      )}

      {/* ================= F7 INSTANT ITEM INSPECTOR CARD ================= */}
      {inspectorProduct && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setInspectorProductId(null)}
        >
          <div
            className="w-full max-w-xl bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <div className="text-base font-black">{inspectorProduct.name}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  #{inspectorProduct.sku}
                  {inspectorProduct.barcode2 ? ` • كود إضافي: ${inspectorProduct.barcode2}` : ''} •{' '}
                  {inspectorProduct.category}
                </div>
              </div>
              <button onClick={() => setInspectorProductId(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                <div className="text-[10px] text-slate-500 font-bold">سعر البيع</div>
                <div className="text-xs font-black text-emerald-600 mt-0.5">
                  {formatEGP(inspectorProduct.retailPrice)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20">
                <div className="text-[10px] text-slate-500 font-bold">أقل سعر بيع</div>
                <div className="text-xs font-black text-rose-500 mt-0.5">
                  {inspectorProduct.minPrice ? formatEGP(inspectorProduct.minPrice) : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-violet-500/10 border border-violet-500/20">
                <div className="text-[10px] text-slate-500 font-bold">سعر الجملة</div>
                <div className="text-xs font-black text-violet-500 mt-0.5">
                  {formatEGP(inspectorProduct.wholesalePrice)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20">
                <div className="text-[10px] text-slate-500 font-bold">جملة الجملة</div>
                <div className="text-xs font-black text-indigo-500 mt-0.5">
                  {inspectorProduct.superWholesalePrice
                    ? formatEGP(inspectorProduct.superWholesalePrice)
                    : '—'}
                </div>
              </div>
              {canViewCosts && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20">
                  <div className="text-[10px] text-slate-500 font-bold">آخر سعر شراء</div>
                  <div className="text-xs font-black text-amber-600 mt-0.5">
                    {formatEGP(inspectorProduct.costPrice)}
                  </div>
                </div>
              )}
            </div>

            <div className="flex gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold">
              {[
                { id: 'stock' as const, label: 'المخازن والكمية' },
                { id: 'movement' as const, label: `حركة الصنف (${inspectorSales.length + inspectorPurchases.length})` },
                { id: 'specs' as const, label: 'المواصفات والبدائل' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInspectorTab(t.id)}
                  className={`flex-1 py-1.5 rounded-lg transition ${
                    inspectorTab === t.id ? 'bg-blue-600 text-white shadow' : 'text-slate-500'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {inspectorTab === 'stock' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="text-slate-500">المتاح بالمخزن</div>
                  <div className="text-lg font-black mt-1">
                    {inspectorProduct.isService ? 'خدمة' : inspectorProduct.qty}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="text-slate-500">حد النواقص</div>
                  <div className="text-lg font-black mt-1">{inspectorProduct.minQty}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="text-slate-500">كمية تكفي شهر</div>
                  <div className="text-lg font-black text-blue-600 mt-1">
                    {inspectorProduct.monthlyTarget || 0}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="text-slate-500">الوحدة</div>
                  <div className="text-sm font-black mt-1.5">{inspectorProduct.unit || 'قطعة'}</div>
                </div>
              </div>
            )}

            {inspectorTab === 'movement' && (
              <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
                {inspectorSales.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-xl bg-emerald-500/10 flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-mono font-bold text-emerald-600">{s.invoiceNo}</span> •{' '}
                      <span>{s.customerName}</span>
                    </div>
                    <span className="text-slate-500">{formatDateTimeAr(s.createdAt)}</span>
                  </div>
                ))}
                {inspectorPurchases.map((t) => (
                  <div
                    key={t.id}
                    className="p-2.5 rounded-xl bg-sky-500/10 flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-mono font-bold text-sky-600">{t.refNo}</span> • {t.note}
                    </div>
                    <span className="font-black">{formatEGP(t.amount)}</span>
                  </div>
                ))}
                {inspectorSales.length === 0 && inspectorPurchases.length === 0 && (
                  <div className="text-center py-6 text-slate-400">لا توجد حركات مسجلة لهذا الصنف بعد</div>
                )}
              </div>
            )}

            {inspectorTab === 'specs' && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                    <span className="text-slate-500">الماركة:</span>{' '}
                    <span className="font-bold">{inspectorProduct.brand || '—'}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                    <span className="text-slate-500">الحالة / IMEI:</span>{' '}
                    <span className="font-bold">
                      {inspectorProduct.imei || inspectorProduct.condition || '—'}
                    </span>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    الأكواد والموديلات البديلة المطابقة
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={inspectorAltDraft}
                      onChange={(e) => setInspectorAltDraft(e.target.value)}
                      disabled={!canEditInventory}
                      placeholder="مثال: A02 / M12 / A12"
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold"
                    />
                    {canEditInventory && (
                      <button
                        type="button"
                        onClick={async () => {
                          await updateProduct(inspectorProduct.id, { alternatives: inspectorAltDraft.trim() });
                          setInspectorProductId(null);
                        }}
                        className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold"
                      >
                        حفظ البدائل
                      </button>
                    )}
                  </div>
                </div>
                {inspectorProduct.notes && (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-slate-500">
                    ملاحظات: {inspectorProduct.notes}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= QUICK ADD CUSTOMER INSIDE POS ================= */}
      {quickCustOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setQuickCustOpen(false)}
        >
          <form
            onSubmit={handleQuickAddCustomer}
            className="w-full max-w-md bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 shadow-2xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <span className="font-black text-sm">إضافة عميل جديد سريعاً (بدون مغادرة الفاتورة)</span>
              <button type="button" onClick={() => setQuickCustOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <input
              required
              autoFocus
              value={quickCustForm.name}
              onChange={(e) => setQuickCustForm({ ...quickCustForm, name: e.target.value })}
              placeholder="اسم العميل *"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
            />
            <input
              value={quickCustForm.phone}
              onChange={(e) => setQuickCustForm({ ...quickCustForm, phone: e.target.value })}
              placeholder="رقم الموبايل / واتساب"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={quickCustForm.address}
                onChange={(e) => setQuickCustForm({ ...quickCustForm, address: e.target.value })}
                placeholder="العنوان"
                className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <select
                value={quickCustForm.defaultPricingTier}
                onChange={(e) =>
                  setQuickCustForm({
                    ...quickCustForm,
                    defaultPricingTier: e.target.value as PricingTier,
                  })
                }
                className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="retail">تسعير قطاعي</option>
                <option value="wholesale">تسعير جملة</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={quickCustForm.segment}
                onChange={(e) => setQuickCustForm({ ...quickCustForm, segment: e.target.value as 'vip' | 'sales' | 'repair' | 'both' | 'new' })}
                className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="new">جديد</option>
                <option value="vip">عميل VIP</option>
                <option value="both">مبيعات وصيانة</option>
                <option value="sales">مبيعات فقط</option>
                <option value="repair">صيانة فقط</option>
              </select>
              <input
                type="number" min={0} value={quickCustForm.creditLimit}
                onChange={(e) => setQuickCustForm({ ...quickCustForm, creditLimit: Math.max(0, Number(e.target.value) || 0) })}
                placeholder="حد الائتمان (0 = بلا سقف)"
                title="حد الائتمان — 0 يعني بلا سقف"
                className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black"
            >
              حفظ واختيار العميل في الفاتورة
            </button>
          </form>
        </div>
      )}

      {/* ================= QUICK CUSTOMER STATEMENT INSIDE POS ================= */}
      {quickStatementOpen && selectedCustomer && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setQuickStatementOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 shadow-2xl max-h-[85vh] overflow-y-auto text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
              <div>
                <div className="font-black text-sm">كشف حساب سريع — {selectedCustomer.name}</div>
                <div className="text-slate-500">{selectedCustomer.phone || 'بدون رقم'}</div>
              </div>
              <div className="flex items-center gap-2">
                {selectedCustomer.phone && !hideCustomerBalances && (
                  <a
                    href={buildWhatsAppUrl(
                      selectedCustomer.phone,
                      `السلام عليكم أ/ ${selectedCustomer.name}\nرصيد حسابكم الحالي في ${settings.shopName}: ${formatEGP(selectedCustomer.balance)}`
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-xl bg-emerald-500/15 text-emerald-500"
                    title="إرسال الرصيد واتساب"
                  >
                    <MessageCircle className="w-4 h-4" />
                  </a>
                )}
                <button onClick={() => setQuickStatementOpen(false)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
            </div>

            {!hideCustomerBalances && (
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="text-slate-500">الرصيد الحالي</div>
                  <div className="text-base font-black mt-0.5 text-blue-600">
                    {formatEGP(selectedCustomer.balance)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                  <div className="text-slate-500">نقاط الولاء</div>
                  <div className="text-base font-black mt-0.5 text-amber-500">
                    {selectedCustomer.loyaltyPoints} نقطة
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="font-bold text-slate-500">آخر فواتير العميل</div>
              {sales
                .filter((s) => s.customerId === selectedCustomer.id || s.customerName === selectedCustomer.name)
                .slice(0, 10)
                .map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-mono font-bold text-blue-600">{s.invoiceNo}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[260px]">{s.itemsSummary}</div>
                    </div>
                    <div className="text-left font-black shrink-0">
                      <div>{formatEGP(s.total)}</div>
                      <div className="text-[10px] text-emerald-500">مدفوع: {formatEGP(s.paidAmount)}</div>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      <ProductPickerModal
        open={posPickerOpen}
        onClose={() => {
          setPosPickerOpen(false);
          setQueryText('');
        }}
        onSelect={(p) => {
          setPosPickerOpen(false);
          stageOrAddProduct(p);
        }}
        title="البحث عن الأصناف بالأعمدة والفلترة — بيع"
        multiAdd={false}
        onlyInStock={hideOutOfStock}
        allowServices={true}
        defaultWarehouse="all"
        selectedCounts={posCartCounts}
        initialQuery={queryText}
        onInspectProduct={(p) => {
          setPosPickerOpen(false);
          openInspector(p.id);
        }}
      />

      <InvoicePrintModal sale={printedSale} onClose={() => setPrintedSale(null)} />

      <SahlPosSettingsPopup
        open={sahlSettingsOpen}
        onClose={() => setSahlSettingsOpen(false)}
        behavior={localBehavior}
        onToggleBehavior={toggleBehavior}
        uiPrefs={sahlUiPrefs}
        onUpdateUiPrefs={updateSahlUiPrefs}
        canOpenSystemSettings={allowedTabs.includes('settings') && Boolean(onNavigate)}
        onOpenSystemSettings={() => onNavigate?.('settings')}
      />

      <InvoiceBarcodePrintModal
        open={invoiceBarcodeOpen}
        onClose={() => setInvoiceBarcodeOpen(false)}
        title={viewedSale && cart.length === 0 ? `طباعة ملصقات باركود فاتورة ${viewedSale.invoiceNo}` : 'طباعة ملصقات الباركود'}
        items={(cart.length > 0 ? cart : viewedSale?.items || []).map((it): InvoiceBarcodeRow => {
          const prod = products.find((p) => p.id === it.productId);
          return {
            productId: it.productId,
            sku: prod?.sku || it.sku || '',
            name: it.name,
            unit: prod?.unit || 'قطعة',
            qty: it.qty,
            price: it.unitPrice,
            barcode: prod?.barcode2 || '',
          };
        })}
        products={products}
        shopName={settings.shopName}
        vatRate={settings.vatRate}
        onGenerateBarcode={async (productId, newBarcode) => {
          return await updateProduct(productId, { barcode2: newBarcode });
        }}
        pushToast={pushToast}
      />
    </>
  );
}
