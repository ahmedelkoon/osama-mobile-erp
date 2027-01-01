import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  SlidersHorizontal,
  Share2,
  Printer,
  Calendar,
  X,
  FileText,
  RotateCcw,
  ArrowDownLeft,
  ArrowUpRight,
  ShoppingBag,
  ClipboardCheck,
  Columns3,
  Check,
  List,
  Layers,
  Trash2,
  AlertTriangle,
  ArrowLeftRight,
  Sliders,
  MoreVertical,
  Download,
  ChevronDown,
  ChevronUp,
  Eye,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useDragScroll } from '../hooks/useDragScroll';
import type { Sale, Transaction } from '../types';
import { formatEGP } from '../utils/format';

export type UnifiedMovementKind =
  | 'all'
  | 'sale'
  | 'sale_return'
  | 'quote'
  | 'purchase'
  | 'purchase_return'
  | 'receipt'
  | 'payment'
  | 'stocktake'
  | 'transfer'
  | 'adjustment';

type DatePreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'day_before'
  | 'last7'
  | 'last30'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_year'
  | 'last_year'
  | 'custom';

type ViewMode = 'invoices' | 'items';
type SortKey = 'date' | 'refNo' | 'party' | 'qty' | 'final' | 'paid' | 'credit' | 'profit';
type SortDir = 'asc' | 'desc';

interface LineDetail {
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  discount: number;
  profit: number | null;
  total: number;
  warehouse?: string;
  imei?: string;
}

interface UnifiedRow {
  id: string;
  kind: Exclude<UnifiedMovementKind, 'all'>;
  refNo: string;
  originalRefNo: string;
  dateIso: string;
  dateStr: string;
  timeStr: string;
  partyName: string;
  partyKind: string;
  partyPhone: string;
  partyTax: string;
  partyAddress: string;
  salespersonId: string;
  salespersonName: string;
  category: string;
  warehouse: string;
  paymentMethod: string;
  walletName: string;
  qtyTotal: number;
  subtotal: number;
  discount: number;
  taxAmount: number;
  extraTotal: number;
  amount: number;
  paidAmount: number;
  creditAmount: number;
  costTotal: number | null;
  profit: number | null;
  direction: 'in' | 'out' | 'neutral';
  summary: string;
  notes: string;
  internalNote: string;
  statusKey: 'paid' | 'partial' | 'credit' | 'returned' | 'voided' | 'quote' | 'other';
  statusLabel: string;
  createdBy: string;
  voided: boolean;
  lines: LineDetail[];
  sale?: Sale;
  tx?: Transaction;
}

interface UnifiedInvoicesHubProps {
  initialKind?: UnifiedMovementKind;
  onShareSale: (sale: Sale) => void;
  onShareTransaction: (tx: Transaction) => void;
  onOpenDocument?: (kind: Exclude<UnifiedMovementKind, 'all'>) => void;
}

type ColGroup = 'basic' | 'party' | 'item' | 'finance' | 'other';

type ColKey =
  | 'date'
  | 'time'
  | 'refNo'
  | 'originalRefNo'
  | 'kind'
  | 'party'
  | 'salesperson'
  | 'paymentMethod'
  | 'wallet'
  | 'itemsCount'
  | 'qty'
  | 'final'
  | 'paid'
  | 'credit'
  | 'status'
  // party
  | 'phone'
  | 'taxNumber'
  | 'address'
  // item / category
  | 'warehouse'
  | 'category'
  // finance
  | 'subtotal'
  | 'discount'
  | 'tax'
  | 'extra'
  | 'cost'
  | 'profit'
  // other
  | 'notes'
  | 'internalNote'
  | 'createdBy';

const COL_GROUPS: { id: ColGroup; label: string }[] = [
  { id: 'basic', label: 'أساسية' },
  { id: 'party', label: 'الحساب' },
  { id: 'item', label: 'الصنف / المخزن' },
  { id: 'finance', label: 'مالية' },
  { id: 'other', label: 'أخرى' },
];

const ALL_COLUMNS: {
  key: ColKey;
  label: string;
  group: ColGroup;
  defaultVisible: boolean;
  requiresCostPerm?: boolean;
}[] = [
  // Basic (clean calm defaults)
  { key: 'date', label: 'التاريخ', group: 'basic', defaultVisible: true },
  { key: 'time', label: 'الوقت', group: 'basic', defaultVisible: true },
  { key: 'refNo', label: 'رقم المستند', group: 'basic', defaultVisible: true },
  { key: 'originalRefNo', label: 'المرجع', group: 'basic', defaultVisible: false },
  { key: 'kind', label: 'النوع', group: 'basic', defaultVisible: true },
  { key: 'party', label: 'الحساب', group: 'basic', defaultVisible: true },
  { key: 'salesperson', label: 'مندوب البيع', group: 'basic', defaultVisible: false },
  { key: 'paymentMethod', label: 'طريقة السداد', group: 'basic', defaultVisible: true },
  { key: 'wallet', label: 'الخزينة', group: 'basic', defaultVisible: false },
  { key: 'itemsCount', label: 'عدد البنود', group: 'basic', defaultVisible: true },
  { key: 'qty', label: 'الكمية', group: 'basic', defaultVisible: true },
  { key: 'final', label: 'الإجمالي', group: 'basic', defaultVisible: true },
  { key: 'paid', label: 'المدفوع', group: 'basic', defaultVisible: true },
  { key: 'credit', label: 'المتبقي', group: 'basic', defaultVisible: true },
  { key: 'status', label: 'الحالة', group: 'basic', defaultVisible: true },
  // Party
  { key: 'phone', label: 'موبايل الحساب', group: 'party', defaultVisible: false },
  { key: 'taxNumber', label: 'الرقم الضريبي', group: 'party', defaultVisible: false },
  { key: 'address', label: 'العنوان', group: 'party', defaultVisible: false },
  // Item / Warehouse
  { key: 'warehouse', label: 'المخزن', group: 'item', defaultVisible: false },
  { key: 'category', label: 'البند / التصنيف', group: 'item', defaultVisible: false },
  // Finance
  { key: 'subtotal', label: 'قبل الخصم', group: 'finance', defaultVisible: false },
  { key: 'discount', label: 'الخصم', group: 'finance', defaultVisible: false },
  { key: 'tax', label: 'الضريبة', group: 'finance', defaultVisible: false },
  { key: 'extra', label: 'إضافات', group: 'finance', defaultVisible: false },
  { key: 'cost', label: 'إجمالي التكلفة', group: 'finance', defaultVisible: false, requiresCostPerm: true },
  { key: 'profit', label: 'الربح', group: 'finance', defaultVisible: false, requiresCostPerm: true },
  // Other
  { key: 'notes', label: 'ملاحظات الفاتورة', group: 'other', defaultVisible: false },
  { key: 'internalNote', label: 'ملاحظة داخلية (لا تُطبع)', group: 'other', defaultVisible: false },
  { key: 'createdBy', label: 'المستخدم', group: 'other', defaultVisible: false },
];

const KIND_META: Record<
  Exclude<UnifiedMovementKind, 'all'>,
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  sale: {
    label: 'بيع',
    badgeClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
    icon: FileText,
  },
  sale_return: {
    label: 'مرتجع بيع',
    badgeClass: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
    icon: RotateCcw,
  },
  quote: {
    label: 'عرض أسعار',
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
    icon: FileText,
  },
  purchase: {
    label: 'شراء',
    badgeClass: 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25',
    icon: ShoppingBag,
  },
  purchase_return: {
    label: 'مرتجع شراء',
    badgeClass: 'bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/25',
    icon: RotateCcw,
  },
  receipt: {
    label: 'قبض',
    badgeClass: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
    icon: ArrowDownLeft,
  },
  payment: {
    label: 'صرف',
    badgeClass: 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25',
    icon: ArrowUpRight,
  },
  stocktake: {
    label: 'جرد مخزن',
    badgeClass: 'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25',
    icon: ClipboardCheck,
  },
  transfer: {
    label: 'تحويل مخزن',
    badgeClass: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    icon: ArrowLeftRight,
  },
  adjustment: {
    label: 'تسوية مخزن',
    badgeClass: 'bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/25',
    icon: Sliders,
  },
};

const TAB_ORDER: [UnifiedMovementKind, string][] = [
  ['all', 'الكل'],
  ['sale', 'بيع'],
  ['sale_return', 'مرتجع بيع'],
  ['quote', 'عرض أسعار'],
  ['purchase', 'شراء'],
  ['purchase_return', 'مرتجع شراء'],
  ['receipt', 'قبض'],
  ['payment', 'صرف'],
  ['stocktake', 'جرد مخزن'],
  ['transfer', 'تحويل مخزن'],
  ['adjustment', 'تسوية مخزن'],
];

const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'today', label: 'اليوم' },
  { id: 'yesterday', label: 'أمس' },
  { id: 'day_before', label: 'أول أمس' },
  { id: 'last7', label: 'آخر 7 أيام' },
  { id: 'last30', label: 'آخر 30 يوماً' },
  { id: 'this_week', label: 'هذا الأسبوع' },
  { id: 'last_week', label: 'الأسبوع الماضي' },
  { id: 'this_month', label: 'هذا الشهر' },
  { id: 'last_month', label: 'الشهر الماضي' },
  { id: 'this_quarter', label: 'هذا الربع' },
  { id: 'this_year', label: 'هذه السنة' },
  { id: 'last_year', label: 'السنة الماضية' },
  { id: 'all', label: 'كل الفترات' },
  { id: 'custom', label: 'فترة مخصصة' },
];

const WH_LABELS: Record<string, string> = {
  devices: 'الأجهزة',
  accessories: 'الإكسسوارات',
  parts: 'قطع الغيار',
  assets: 'الأصول الثابتة',
};

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function toInputDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getPresetRange(preset: DatePreset): { from: Date | null; to: Date | null } {
  const now = new Date();
  if (preset === 'all' || preset === 'custom') return { from: null, to: null };
  if (preset === 'today') return { from: startOfDay(now), to: endOfDay(now) };
  if (preset === 'yesterday') {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return { from: startOfDay(y), to: endOfDay(y) };
  }
  if (preset === 'day_before') {
    const db = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
    return { from: startOfDay(db), to: endOfDay(db) };
  }
  if (preset === 'last7') {
    return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'last30') {
    return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'this_week') {
    // Egypt week starts Saturday
    const diff = (now.getDay() + 1) % 7;
    return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'last_week') {
    const diff = (now.getDay() + 1) % 7;
    const thisSat = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff);
    const lastSat = new Date(thisSat.getFullYear(), thisSat.getMonth(), thisSat.getDate() - 7);
    const lastFri = new Date(thisSat.getFullYear(), thisSat.getMonth(), thisSat.getDate() - 1);
    return { from: startOfDay(lastSat), to: endOfDay(lastFri) };
  }
  if (preset === 'this_month') {
    return { from: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'last_month') {
    return {
      from: new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0),
      to: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
    };
  }
  if (preset === 'this_quarter') {
    const qStart = Math.floor(now.getMonth() / 3) * 3;
    return { from: new Date(now.getFullYear(), qStart, 1, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'this_year') {
    return { from: new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'last_year') {
    return {
      from: new Date(now.getFullYear() - 1, 0, 1, 0, 0, 0, 0),
      to: new Date(now.getFullYear() - 1, 11, 31, 23, 59, 59, 999),
    };
  }
  return { from: null, to: null };
}

function formatDateOnly(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  } catch {
    return iso.slice(0, 10);
  }
}

function formatTimeArabic(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const h24 = d.getHours();
    const min = String(d.getMinutes()).padStart(2, '0');
    const suffix = h24 >= 12 ? 'م' : 'ص';
    const h12 = h24 % 12 || 12;
    return `${h12}:${min} ${suffix}`;
  } catch {
    return '';
  }
}

export function UnifiedInvoicesHub({
  initialKind,
  onShareSale,
  onShareTransaction,
  onOpenDocument,
}: UnifiedInvoicesHubProps) {
  const {
    sales,
    transactions,
    customers,
    products,
    auditLogs,
    stocktakes,
    activeWallets,
    workspaceOwnerId,
    user,
    isOwner,
    currentAppUser,
    userTablePrefs,
    saveUserTablePrefs,
    voidPurchaseInvoice,
    voidTransaction,
    returnSale,
    pushToast,
  } = useStore();

  // Command 3: Strict invoice cost/profit visibility (NOT granted automatically to cashiers)
  const canViewInvoiceFinancials =
    isOwner ||
    currentAppUser?.role === 'manager' ||
    Boolean(currentAppUser?.perms?.viewInvoiceCostsProfit);
  const canDeleteInvoices = isOwner || currentAppUser?.role === 'manager';
  const canVoidPurchase =
    canDeleteInvoices || Boolean(currentAppUser?.perms?.purchases_delete);

  // Command 7: Per-user cloud-synced column preferences (with workspace + user scoped localStorage fallback)
  const COL_TABLE_KEY = 'unified_invoices_hub';
  const userScopeId = user?.uid || (isOwner ? 'owner' : 'anon');
  const userColKey = `osama_erp_invoices_cols_v3_${workspaceOwnerId || 'default'}_${userScopeId}`;

  const [kindFilter, setKindFilter] = useState<UnifiedMovementKind>(initialKind || 'all');
  useEffect(() => {
    if (initialKind) setKindFilter(initialKind);
  }, [initialKind]);

  const [viewMode, setViewMode] = useState<ViewMode>('invoices');
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [detailExpanded, setDetailExpanded] = useState(true);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);

  // Primary toolbar search & always-visible date/time range (default: اليوم)
  const [search, setSearch] = useState('');
  const [datePreset, setDatePreset] = useState<DatePreset>('today');
  const [dateFrom, setDateFrom] = useState(() => toInputDate(new Date()));
  const [timeFrom, setTimeFrom] = useState('00:00');
  const [dateTo, setDateTo] = useState(() => toInputDate(new Date()));
  const [timeTo, setTimeTo] = useState('23:59');

  // Secondary filters panel
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refFilter, setRefFilter] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [partyKindFilter, setPartyKindFilter] = useState('all');
  const [salespersonFilter, setSalespersonFilter] = useState('all');
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [payModeFilter, setPayModeFilter] = useState<'all' | 'cash' | 'credit'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | UnifiedRow['statusKey']>('all');
  const [walletFilter, setWalletFilter] = useState('all');
  const [userFilter, setUserFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');

  // Menus
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  // Confirmation modal for void/return
  const [confirmDeleteRow, setConfirmDeleteRow] = useState<UnifiedRow | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingRow, setDeletingRow] = useState(false);

  const tableContainerRef = useRef<HTMLDivElement>(null);
  const invoicesDrag = useDragScroll<HTMLDivElement>();
  const itemsDrag = useDragScroll<HTMLDivElement>();

  // Per-user column preferences (cloud userTablePrefs > scoped localStorage > defaults)
  const defaultCols = useMemo(
    () => Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.defaultVisible])) as Record<ColKey, boolean>,
    []
  );

  const readLocalCols = (): Record<ColKey, boolean> => {
    try {
      const saved = localStorage.getItem(userColKey);
      if (saved) return { ...defaultCols, ...JSON.parse(saved) };
    } catch {
      // ignore
    }
    return defaultCols;
  };

  const [visibleCols, setVisibleCols] = useState<Record<ColKey, boolean>>(() => {
    const cloud = userTablePrefs?.[COL_TABLE_KEY]?.visible;
    if (cloud && typeof cloud === 'object') {
      return { ...defaultCols, ...cloud } as Record<ColKey, boolean>;
    }
    return readLocalCols();
  });

  useEffect(() => {
    const cloud = userTablePrefs?.[COL_TABLE_KEY]?.visible;
    if (cloud && typeof cloud === 'object') {
      setVisibleCols({ ...defaultCols, ...cloud } as Record<ColKey, boolean>);
      return;
    }
    setVisibleCols(readLocalCols());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userColKey, userTablePrefs?.[COL_TABLE_KEY]]);

  const persistCols = (next: Record<ColKey, boolean>) => {
    try {
      localStorage.setItem(userColKey, JSON.stringify(next));
    } catch {
      // ignore
    }
    saveUserTablePrefs(COL_TABLE_KEY, {
      order: ALL_COLUMNS.map((c) => c.key),
      visible: next,
      widths: userTablePrefs?.[COL_TABLE_KEY]?.widths || {},
    });
  };

  // Close popovers on Escape and on switching view mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setColMenuOpen(false);
        setExportMenuOpen(false);
        setOpenRowMenuId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setColMenuOpen(false);
    setExportMenuOpen(false);
    setOpenRowMenuId(null);
  }, [viewMode, kindFilter]);

  const applyPreset = (p: DatePreset) => {
    setDatePreset(p);
    if (p === 'all') {
      setDateFrom('');
      setDateTo('');
      setTimeFrom('00:00');
      setTimeTo('23:59');
      return;
    }
    if (p === 'custom') return;
    const { from, to } = getPresetRange(p);
    if (from && to) {
      setDateFrom(toInputDate(from));
      setDateTo(toInputDate(to));
      setTimeFrom('00:00');
      setTimeTo('23:59');
    }
  };

  const toggleCol = (key: ColKey) => {
    const meta = ALL_COLUMNS.find((c) => c.key === key);
    if (meta?.requiresCostPerm && !canViewInvoiceFinancials) return;
    setVisibleCols((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      persistCols(next);
      return next;
    });
  };

  const resetColumns = () => {
    setVisibleCols(defaultCols);
    persistCols(defaultCols);
    pushToast('تمت إعادة تعيين الأعمدة إلى العرض الافتراضي', 'info');
  };

  const show = (k: ColKey) => {
    const meta = ALL_COLUMNS.find((c) => c.key === k);
    if (meta?.requiresCostPerm && !canViewInvoiceFinancials) return false;
    return Boolean(visibleCols[k]);
  };

  // Lookup maps
  const customerMap = useMemo(() => {
    const map = new Map<string, { phone: string; kind: string; tax: string; address: string }>();
    for (const c of customers) {
      map.set(c.name.trim().toLowerCase(), {
        phone: c.phone || '',
        kind: c.kind || 'customer',
        tax: c.taxNumber || '',
        address: c.address || '',
      });
    }
    return map;
  }, [customers]);

  const productWarehouseMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) {
      map.set(p.id, p.warehouse);
    }
    return map;
  }, [products]);

  const saleByInvoiceNo = useMemo(() => {
    const map = new Map<string, Sale>();
    for (const s of sales) {
      if (s.invoiceNo) map.set(s.invoiceNo, s);
    }
    return map;
  }, [sales]);

  // Unified normalized rows across ALL 10 document types
  const allRows = useMemo<UnifiedRow[]>(() => {
    const rows: UnifiedRow[] = [];

    // 1. Sales & Quotes
    for (const s of sales) {
      const isQuote = s.status === 'quote' || s.status === 'held';
      const lines: LineDetail[] = (s.items || []).map((it) => {
        const lineTotal = (it.unitPrice || 0) * (it.qty || 0);
        const lineCost = (it.costPrice || 0) * (it.qty || 0);
        return {
          sku: it.sku || '',
          name: it.name || '',
          qty: it.qty || 0,
          unitPrice: it.unitPrice || 0,
          costPrice: it.costPrice || 0,
          discount: 0,
          profit: isQuote ? null : lineTotal - lineCost,
          total: lineTotal,
          warehouse: productWarehouseMap.get(it.productId) || '',
          imei: it.imei || '',
        };
      });
      const qtyTotal = lines.reduce((sum, l) => sum + l.qty, 0);
      const paid = Number(s.paidAmount) || 0;
      const credit = Math.max(0, (Number(s.total) || 0) - paid);
      const partyInfo = customerMap.get((s.customerName || '').trim().toLowerCase());
      const firstWh = lines.find((l) => l.warehouse)?.warehouse || '';
      const statusKey: UnifiedRow['statusKey'] =
        s.status === 'returned' || s.status === 'partial_returned'
          ? 'returned'
          : isQuote
          ? 'quote'
          : paid <= 0 && credit > 0
          ? 'credit'
          : credit > 0
          ? 'partial'
          : 'paid';

      rows.push({
        id: `sale-${s.id}`,
        kind: isQuote ? 'quote' : 'sale',
        refNo: s.invoiceNo,
        originalRefNo: '',
        dateIso: s.createdAt,
        dateStr: formatDateOnly(s.createdAt),
        timeStr: formatTimeArabic(s.createdAt),
        partyName: s.customerName || 'عميل نقدي',
        partyKind: partyInfo?.kind || 'customer',
        partyPhone: partyInfo?.phone || '',
        partyTax: partyInfo?.tax || '',
        partyAddress: partyInfo?.address || '',
        salespersonId: s.salespersonId || '',
        salespersonName: s.salespersonName || '',
        category: isQuote ? 'عرض أسعار' : 'مبيعات',
        warehouse: firstWh,
        paymentMethod: s.paymentMethod || (credit > 0 && paid === 0 ? 'آجل' : 'نقدي'),
        // Never display a cash wallet for completely unpaid credit invoices
        walletName: paid > 0 ? s.walletName || 'خزينة المحل' : '—',
        qtyTotal,
        subtotal: s.subtotal ?? s.total,
        discount: s.discount || 0,
        taxAmount: s.taxAmount || 0,
        extraTotal: (s.deliveryFee || 0) + (s.extraChargesTotal || 0),
        amount: s.total,
        paidAmount: paid,
        creditAmount: credit,
        costTotal: isQuote ? null : Number(s.costTotal) || 0,
        profit: isQuote ? null : Number(s.profit) || 0,
        direction: 'in',
        summary: s.itemsSummary || `${lines.length} صنف`,
        notes: s.note || '',
        internalNote: s.internalNote || '',
        statusKey,
        statusLabel:
          s.status === 'returned'
            ? 'مرتجعة بالكامل'
            : s.status === 'partial_returned'
            ? 'مرتجعة جزئياً'
            : isQuote
            ? 'عرض / معلقة'
            : statusKey === 'credit'
            ? 'آجل'
            : statusKey === 'partial'
            ? 'جزئي'
            : 'مسددة',
        createdBy: s.createdByName || '',
        voided: false,
        lines,
        sale: s,
      });
    }

    // 2. Transactions (returns, purchases, receipts, payments — exclude duplicate sale-in & VOID reversals)
    for (const tx of transactions) {
      // Command 4: Classify reversal entries FIRST so voided purchases never appear as purchase returns
      if (tx.reversesRefNo || (tx.refNo || '').startsWith('VOID-')) continue;
      if (tx.type === 'sale' && tx.direction === 'in') continue;

      let kind: Exclude<UnifiedMovementKind, 'all'> = 'receipt';
      if (
        (tx.type === 'sale' && tx.direction === 'out') ||
        tx.refNo.startsWith('RET-') ||
        tx.refNo.startsWith('SRET-') ||
        (tx.category || '').includes('مرتجع مبيعات') ||
        (tx.category || '').includes('مرتجع من فاتورة')
      ) {
        kind = 'sale_return';
      } else if (
        (tx.type === 'purchase' && tx.direction === 'in') ||
        tx.refNo.startsWith('PRET-') ||
        (tx.category || '').includes('مرتجع شراء')
      ) {
        kind = 'purchase_return';
      } else if (tx.type === 'purchase' && tx.direction === 'out') {
        kind = 'purchase';
      } else if (tx.direction === 'in') {
        kind = 'receipt';
      } else {
        kind = 'payment';
      }

      const lines: LineDetail[] = (tx.items || []).map((it) => ({
        sku: it.sku || '',
        name: it.name || '',
        qty: it.qty || 0,
        unitPrice: it.unitPrice || 0,
        costPrice: it.unitPrice || 0,
        discount: 0,
        profit: null,
        total: (it.unitPrice || 0) * (it.qty || 0),
        warehouse: productWarehouseMap.get(it.productId || '') || '',
      }));
      const qtyTotal = lines.reduce((sum, l) => sum + l.qty, 0);
      const partyInfo = customerMap.get((tx.partyName || '').trim().toLowerCase());
      const invTotal = Number(tx.invoiceTotal) || Number(tx.amount) || 0;
      const paidAmt = Number(tx.amount) || 0;
      const creditAmt = kind === 'purchase' ? Math.max(0, invTotal - paidAmt) : 0;

      // Command 3: Honest nullable costTotal / profit per document type
      let rowCostTotal: number | null = null;
      let rowProfit: number | null = null;
      if (kind === 'purchase') {
        rowCostTotal = invTotal;
        rowProfit = null; // غير منطبق
      } else if (kind === 'purchase_return') {
        rowCostTotal = -Math.abs(invTotal);
        rowProfit = null; // غير منطبق
      } else if (kind === 'sale_return') {
        if (tx.costTotal !== undefined) {
          rowCostTotal = Number(tx.costTotal);
          rowProfit = tx.profit !== undefined ? Number(tx.profit) : null;
        } else {
          // Proportional estimate from original sale when historical tx lacks saved costTotal/profit
          const origSale = tx.originalRefNo ? saleByInvoiceNo.get(tx.originalRefNo) : undefined;
          if (origSale && origSale.total > 0) {
            const ratio = Math.min(1, invTotal / origSale.total);
            rowCostTotal = -Math.round((Number(origSale.costTotal) || 0) * ratio * 100) / 100;
            rowProfit = -Math.round((Number(origSale.profit) || 0) * ratio * 100) / 100;
          }
        }
      }

      const origSaleForRep =
        kind === 'sale_return' && tx.originalRefNo ? saleByInvoiceNo.get(tx.originalRefNo) : undefined;

      rows.push({
        id: `tx-${tx.id}`,
        kind,
        refNo: tx.refNo || tx.id.slice(0, 8),
        originalRefNo: tx.originalRefNo || '',
        dateIso: tx.createdAt,
        dateStr: formatDateOnly(tx.createdAt),
        timeStr: formatTimeArabic(tx.createdAt),
        partyName: tx.partyName || tx.category || '—',
        partyKind: partyInfo?.kind || (kind === 'purchase' || kind === 'purchase_return' ? 'supplier' : 'other'),
        partyPhone: partyInfo?.phone || '',
        partyTax: partyInfo?.tax || '',
        partyAddress: partyInfo?.address || '',
        salespersonId: tx.salespersonId || origSaleForRep?.salespersonId || '',
        salespersonName: tx.salespersonName || origSaleForRep?.salespersonName || '',
        category: tx.category || '',
        warehouse: lines.find((l) => l.warehouse)?.warehouse || '',
        paymentMethod: paidAmt > 0 ? tx.walletName || 'نقدي' : 'آجل',
        walletName: paidAmt > 0 ? tx.walletName || 'خزينة المحل' : '—',
        qtyTotal,
        subtotal: invTotal,
        discount: tx.discountAmount || 0,
        taxAmount: 0,
        extraTotal: tx.extraChargesTotal || 0,
        amount: invTotal,
        paidAmount: paidAmt,
        creditAmount: creditAmt,
        costTotal: rowCostTotal,
        profit: rowProfit,
        direction: tx.direction,
        summary: [tx.category, tx.note].filter(Boolean).join(' • ') || '—',
        notes: tx.note || '',
        internalNote: '',
        statusKey: tx.voided
          ? 'voided'
          : creditAmt > 0 && paidAmt === 0
          ? 'credit'
          : creditAmt > 0
          ? 'partial'
          : 'paid',
        statusLabel: tx.voided
          ? 'ملغى'
          : creditAmt > 0 && paidAmt === 0
          ? 'آجل'
          : creditAmt > 0
          ? 'جزئي'
          : tx.direction === 'in'
          ? 'وارد'
          : 'صادر',
        createdBy: tx.createdByName || '',
        voided: Boolean(tx.voided),
        lines,
        tx,
      });
    }


    // 3a. Real stocktake documents (invoice-like, with counted/system/diff lines)
    for (const st of stocktakes) {
      const lines: LineDetail[] = (st.lines || []).map((line) => ({
        sku: line.sku || '',
        name: `${line.name || ''} — نظام ${line.systemQty} / فعلي ${line.countedQty} / فرق ${line.diffQty > 0 ? '+' : ''}${line.diffQty}`,
        qty: line.countedQty || 0,
        unitPrice: 0,
        costPrice: 0,
        discount: 0,
        profit: null,
        total: 0,
        warehouse: line.warehouse || '',
        imei: '',
      }));
      rows.push({
        id: `stocktake-${st.id}`,
        kind: 'stocktake',
        refNo: st.stocktakeNo,
        originalRefNo: '',
        dateIso: st.approvedAt || st.createdAt,
        dateStr: formatDateOnly(st.approvedAt || st.createdAt),
        timeStr: formatTimeArabic(st.approvedAt || st.createdAt),
        partyName: st.createdByName || 'النظام',
        partyKind: 'other',
        partyPhone: '',
        partyTax: '',
        partyAddress: '',
        salespersonId: '',
        salespersonName: '',
        category: st.category || 'جرد مخزن',
        warehouse: st.warehouse === 'all' ? '' : st.warehouse,
        paymentMethod: '—',
        walletName: '—',
        qtyTotal: st.netDiffQty || 0,
        subtotal: 0,
        discount: 0,
        taxAmount: 0,
        extraTotal: 0,
        amount: 0,
        paidAmount: 0,
        creditAmount: 0,
        costTotal: null,
        profit: null,
        direction: 'neutral',
        summary: `${st.lineCount} صنف — عجز ${st.shortageQty} / زيادة ${st.surplusQty}${st.blindCount ? ' — جرد أعمى' : ''}`,
        notes: st.reason || '',
        internalNote: '',
        statusKey: 'other',
        statusLabel: st.status === 'approved' ? 'جرد معتمد' : st.status === 'failed' ? 'جرد فشل جزئياً' : st.status === 'cancelled' ? 'جرد ملغى' : 'مسودة جرد',
        createdBy: st.createdByName || '',
        voided: st.status === 'cancelled' || st.status === 'failed',
        lines,
      });
    }

    // 3. Transfers / adjustments from audit logs (real stocktakes above)
    for (const log of auditLogs) {
      const act = (log.action || '').toLowerCase();
      let kind: 'stocktake' | 'transfer' | 'adjustment' | null = null;
      if (act.includes('تحويل') || act.includes('transfer')) kind = 'transfer';
      else if (act.includes('تسوية') || act.includes('adjust')) kind = 'adjustment';
      else if (log.entityType !== 'stocktake' && (log.entityType === 'product' || act.includes('جرد') || act.includes('stock'))) kind = 'stocktake';
      if (!kind) continue;

      rows.push({
        id: `audit-${log.id}`,
        kind,
        refNo: `${kind === 'transfer' ? 'TRF' : kind === 'adjustment' ? 'ADJ' : 'STK'}-${log.id.slice(0, 6).toUpperCase()}`,
        originalRefNo: '',
        dateIso: log.createdAt,
        dateStr: formatDateOnly(log.createdAt),
        timeStr: formatTimeArabic(log.createdAt),
        partyName: log.actorName || 'النظام',
        partyKind: 'other',
        partyPhone: '',
        partyTax: '',
        partyAddress: '',
        salespersonId: '',
        salespersonName: '',
        category: KIND_META[kind].label,
        warehouse: '',
        paymentMethod: '—',
        walletName: '—',
        qtyTotal: 0,
        subtotal: 0,
        discount: 0,
        taxAmount: 0,
        extraTotal: 0,
        amount: 0,
        paidAmount: 0,
        creditAmount: 0,
        costTotal: null,
        profit: null,
        direction: 'neutral',
        summary: log.action,
        notes: log.action,
        internalNote: '',
        statusKey: 'other',
        statusLabel: KIND_META[kind].label,
        createdBy: log.actorName || '',
        voided: false,
        lines: [],
      });
    }

    return rows;
  }, [sales, transactions, auditLogs, stocktakes, customerMap, productWarehouseMap, saleByInvoiceNo]);

  // Date/time window filter
  const dateFilteredRows = useMemo(() => {
    if (datePreset === 'all' && !dateFrom && !dateTo) return allRows;
    const fromDt = dateFrom ? new Date(`${dateFrom}T${timeFrom || '00:00'}:00`) : null;
    const toDt = dateTo ? new Date(`${dateTo}T${timeTo || '23:59'}:59.999`) : null;
    return allRows.filter((r) => {
      const dt = new Date(r.dateIso);
      if (Number.isNaN(dt.getTime())) return true;
      if (fromDt && dt < fromDt) return false;
      if (toDt && dt > toDt) return false;
      return true;
    });
  }, [allRows, datePreset, dateFrom, timeFrom, dateTo, timeTo]);

  // Dynamic filter options (includes ALL wallets so خزينة المحل is never missing!)
  const walletOptions = useMemo(() => {
    const set = new Set<string>(activeWallets);
    for (const r of allRows) {
      if (r.walletName && r.walletName !== '—') set.add(r.walletName);
    }
    return Array.from(set);
  }, [activeWallets, allRows]);

  const userOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRows) if (r.createdBy) set.add(r.createdBy);
    return Array.from(set);
  }, [allRows]);

  // Independent salesperson filter options: current rep accounts + any historical names on docs
  const salespersonOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers) {
      if (c.kind === 'rep' && c.name.trim()) {
        map.set(c.id, c.name.trim());
      }
    }
    for (const r of allRows) {
      if (r.salespersonId && r.salespersonName && !map.has(r.salespersonId)) {
        map.set(r.salespersonId, r.salespersonName);
      } else if (!r.salespersonId && r.salespersonName && !map.has(`name:${r.salespersonName}`)) {
        map.set(`name:${r.salespersonName}`, r.salespersonName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [customers, allRows]);

  // Command 5: baseFilteredRows applies EVERY filter EXCEPT kindFilter so tab counters ALWAYS match the table!
  const baseFilteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rq = refFilter.trim().toLowerCase();
    const pq = partyFilter.trim().toLowerCase();
    const cq = categoryFilter.trim().toLowerCase();
    const minVal = minAmount.trim() !== '' ? Number(minAmount) : null;
    const maxVal = maxAmount.trim() !== '' ? Number(maxAmount) : null;

    return dateFilteredRows.filter((r) => {
      if (rq && !`${r.refNo} ${r.originalRefNo}`.toLowerCase().includes(rq)) return false;
      if (pq && !`${r.partyName} ${r.partyPhone}`.toLowerCase().includes(pq)) return false;
      if (partyKindFilter !== 'all' && r.partyKind !== partyKindFilter) return false;
      if (salespersonFilter !== 'all') {
        if (salespersonFilter === '__none__') {
          if (r.salespersonId || r.salespersonName) return false;
        } else if (salespersonFilter.startsWith('name:')) {
          const targetName = salespersonFilter.slice(5);
          if (r.salespersonName !== targetName) return false;
        } else if (r.salespersonId !== salespersonFilter) {
          return false;
        }
      }
      if (warehouseFilter !== 'all') {
        const hasWh = r.warehouse === warehouseFilter || r.lines.some((l) => l.warehouse === warehouseFilter);
        if (!hasWh) return false;
      }
      if (walletFilter !== 'all' && r.walletName !== walletFilter) return false;
      if (payModeFilter === 'cash' && r.creditAmount > 0) return false;
      if (payModeFilter === 'credit' && r.creditAmount <= 0) return false;
      if (statusFilter !== 'all' && r.statusKey !== statusFilter) return false;
      if (userFilter !== 'all' && r.createdBy !== userFilter) return false;
      if (cq && !r.category.toLowerCase().includes(cq)) return false;
      if (minVal !== null && !Number.isNaN(minVal) && r.amount < minVal) return false;
      if (maxVal !== null && !Number.isNaN(maxVal) && r.amount > maxVal) return false;
      if (q) {
        const lineText = r.lines.map((l) => `${l.sku} ${l.name} ${l.imei || ''}`).join(' ');
        const hay = `${r.refNo} ${r.originalRefNo} ${r.partyName} ${r.partyPhone} ${r.salespersonName} ${r.walletName} ${r.category} ${r.summary} ${lineText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    dateFilteredRows,
    refFilter,
    partyFilter,
    partyKindFilter,
    salespersonFilter,
    warehouseFilter,
    walletFilter,
    payModeFilter,
    statusFilter,
    userFilter,
    categoryFilter,
    minAmount,
    maxAmount,
    search,
  ]);

  // Tab counts strictly derived from baseFilteredRows (sum of kinds === all)
  const counts = useMemo(() => {
    const map: Record<UnifiedMovementKind, number> = {
      all: baseFilteredRows.length,
      sale: 0,
      sale_return: 0,
      quote: 0,
      purchase: 0,
      purchase_return: 0,
      receipt: 0,
      payment: 0,
      stocktake: 0,
      transfer: 0,
      adjustment: 0,
    };
    for (const r of baseFilteredRows) map[r.kind] += 1;
    return map;
  }, [baseFilteredRows]);

  const filteredRows = useMemo(() => {
    const list = kindFilter === 'all' ? [...baseFilteredRows] : baseFilteredRows.filter((r) => r.kind === kindFilter);
    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'date') cmp = (a.dateIso || '').localeCompare(b.dateIso || '');
      else if (sortKey === 'refNo') cmp = a.refNo.localeCompare(b.refNo);
      else if (sortKey === 'party') cmp = a.partyName.localeCompare(b.partyName, 'ar');
      else if (sortKey === 'qty') cmp = a.qtyTotal - b.qtyTotal;
      else if (sortKey === 'final') cmp = a.amount - b.amount;
      else if (sortKey === 'paid') cmp = a.paidAmount - b.paidAmount;
      else if (sortKey === 'credit') cmp = a.creditAmount - b.creditAmount;
      else if (sortKey === 'profit') cmp = (a.profit ?? -Infinity) - (b.profit ?? -Infinity);
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [baseFilteredRows, kindFilter, sortKey, sortDir]);

  const flatItemRows = useMemo(() => {
    const list: { rowKey: string; parent: UnifiedRow; line: LineDetail }[] = [];
    for (const r of filteredRows) {
      for (let i = 0; i < r.lines.length; i++) {
        list.push({ rowKey: `${r.id}-${i}`, parent: r, line: r.lines[i] });
      }
    }
    return list;
  }, [filteredRows]);

  const selectedRow = useMemo(
    () => filteredRows.find((r) => r.id === selectedRowId) || null,
    [filteredRows, selectedRowId]
  );

  // Totals across ALL filtered non-voided results (sale profit and purchase cost kept separate & honest)
  const totals = useMemo(() => {
    let qty = 0;
    let finalAmt = 0;
    let cashTotal = 0;
    let creditTotal = 0;
    let paid = 0;
    let saleCost = 0;
    let saleProfit = 0;
    let purchaseCost = 0;
    let voidedCount = 0;
    for (const r of filteredRows) {
      if (r.voided) {
        voidedCount += 1;
        continue;
      }
      const sign = kindFilter === 'all' && (r.kind === 'sale_return' || r.kind === 'purchase_return') ? -1 : 1;
      qty += r.qtyTotal * sign;
      finalAmt += r.amount * sign;
      paid += r.paidAmount * sign;
      creditTotal += r.creditAmount * sign;
      cashTotal += r.paidAmount * sign;
      if (r.kind === 'sale' || r.kind === 'sale_return') {
        if (r.costTotal !== null) saleCost += r.costTotal;
        if (r.profit !== null) saleProfit += r.profit;
      } else if (r.kind === 'purchase' || r.kind === 'purchase_return') {
        if (r.costTotal !== null) purchaseCost += r.costTotal;
      }
    }
    return { qty, finalAmt, cashTotal, paid, creditTotal, saleCost, saleProfit, purchaseCost, voidedCount };
  }, [filteredRows, kindFilter]);

  const activeChips = useMemo(() => {
    const chips: { label: string; clear: () => void }[] = [];
    if (refFilter.trim()) chips.push({ label: `رقم: ${refFilter}`, clear: () => setRefFilter('') });
    if (partyFilter.trim()) chips.push({ label: `حساب: ${partyFilter}`, clear: () => setPartyFilter('') });
    if (partyKindFilter !== 'all') {
      const lbl =
        partyKindFilter === 'customer' ? 'عملاء' : partyKindFilter === 'supplier' ? 'موردين' : partyKindFilter === 'rep' ? 'مناديب' : 'أخرى';
      chips.push({ label: `تصنيف: ${lbl}`, clear: () => setPartyKindFilter('all') });
    }
    if (salespersonFilter !== 'all') {
      const lbl =
        salespersonFilter === '__none__'
          ? 'غير محدد'
          : salespersonOptions.find((sp) => sp.id === salespersonFilter)?.name || salespersonFilter;
      chips.push({ label: `مندوب: ${lbl}`, clear: () => setSalespersonFilter('all') });
    }
    if (warehouseFilter !== 'all') chips.push({ label: `مخزن: ${WH_LABELS[warehouseFilter] || warehouseFilter}`, clear: () => setWarehouseFilter('all') });
    if (payModeFilter !== 'all') chips.push({ label: `سداد: ${payModeFilter === 'cash' ? 'نقدي' : 'آجل'}`, clear: () => setPayModeFilter('all') });
    if (statusFilter !== 'all') chips.push({ label: `حالة: ${statusFilter}`, clear: () => setStatusFilter('all') });
    if (walletFilter !== 'all') chips.push({ label: `خزينة: ${walletFilter}`, clear: () => setWalletFilter('all') });
    if (userFilter !== 'all') chips.push({ label: `مستخدم: ${userFilter}`, clear: () => setUserFilter('all') });
    if (categoryFilter.trim()) chips.push({ label: `بند: ${categoryFilter}`, clear: () => setCategoryFilter('') });
    if (minAmount.trim() !== '') chips.push({ label: `من مبلغ: ${minAmount}`, clear: () => setMinAmount('') });
    if (maxAmount.trim() !== '') chips.push({ label: `إلى مبلغ: ${maxAmount}`, clear: () => setMaxAmount('') });
    return chips;
  }, [refFilter, partyFilter, partyKindFilter, salespersonFilter, salespersonOptions, warehouseFilter, payModeFilter, statusFilter, walletFilter, userFilter, categoryFilter, minAmount, maxAmount]);

  const clearAllFilters = () => {
    setSearch('');
    setRefFilter('');
    setPartyFilter('');
    setPartyKindFilter('all');
    setSalespersonFilter('all');
    setWarehouseFilter('all');
    setPayModeFilter('all');
    setStatusFilter('all');
    setWalletFilter('all');
    setUserFilter('all');
    setCategoryFilter('');
    setMinAmount('');
    setMaxAmount('');
  };

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(k);
      setSortDir(k === 'party' || k === 'refNo' ? 'asc' : 'desc');
    }
  };

  const SortIcon = ({ k }: { k: SortKey }) =>
    sortKey === k ? (
      sortDir === 'asc' ? <ChevronUp className="w-3 h-3 inline mr-0.5 text-sky-500" /> : <ChevronDown className="w-3 h-3 inline mr-0.5 text-sky-500" />
    ) : null;

  // Keyboard Up/Down navigation across rows
  const handleTableKeyDown = (e: React.KeyboardEvent) => {
    if (viewMode !== 'invoices' || filteredRows.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = filteredRows.findIndex((r) => r.id === selectedRowId);
      const nextIdx =
        e.key === 'ArrowDown'
          ? Math.min(filteredRows.length - 1, idx + 1)
          : Math.max(0, idx <= 0 ? 0 : idx - 1);
      setSelectedRowId(filteredRows[nextIdx].id);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteRow || deletingRow) return;
    const reason = deleteReason.trim();
    if (!reason) {
      pushToast('يرجى كتابة سبب الإلغاء قبل المتابعة', 'warning');
      return;
    }
    setDeletingRow(true);
    try {
      let ok = false;
      if (confirmDeleteRow.sale) {
        const res = await returnSale(confirmDeleteRow.sale);
        ok = Boolean(res);
      } else if (confirmDeleteRow.tx && confirmDeleteRow.kind === 'purchase') {
        ok = await voidPurchaseInvoice(confirmDeleteRow.tx.id, reason);
      } else if (confirmDeleteRow.tx) {
        ok = await voidTransaction(confirmDeleteRow.tx.id, reason);
      }
      if (ok) {
        setConfirmDeleteRow(null);
        setDeleteReason('');
      }
    } finally {
      setDeletingRow(false);
    }
  };

  const exportCsvReport = () => {
    const activeCols = ALL_COLUMNS.filter((c) => show(c.key) && c.key !== 'internalNote');
    const header = activeCols.map((c) => `"${c.label}"`).join(',');
    const csvRows = filteredRows.map((r) =>
      activeCols
        .map((c) => {
          const val =
            c.key === 'date' ? r.dateStr
            : c.key === 'time' ? r.timeStr
            : c.key === 'refNo' ? r.refNo
            : c.key === 'originalRefNo' ? r.originalRefNo
            : c.key === 'kind' ? KIND_META[r.kind].label
            : c.key === 'party' ? r.partyName
            : c.key === 'salesperson' ? (r.salespersonName || 'غير محدد')
            : c.key === 'paymentMethod' ? r.paymentMethod
            : c.key === 'wallet' ? r.walletName
            : c.key === 'itemsCount' ? r.lines.length
            : c.key === 'qty' ? r.qtyTotal
            : c.key === 'final' ? r.amount
            : c.key === 'paid' ? r.paidAmount
            : c.key === 'credit' ? r.creditAmount
            : c.key === 'status' ? r.statusLabel
            : c.key === 'phone' ? r.partyPhone
            : c.key === 'taxNumber' ? r.partyTax
            : c.key === 'address' ? r.partyAddress
            : c.key === 'warehouse' ? WH_LABELS[r.warehouse] || ''
            : c.key === 'category' ? r.category
            : c.key === 'subtotal' ? r.subtotal
            : c.key === 'discount' ? r.discount
            : c.key === 'tax' ? r.taxAmount
            : c.key === 'extra' ? r.extraTotal
            : c.key === 'cost' ? (r.costTotal === null ? 'غير منطبق' : r.costTotal)
            : c.key === 'profit' ? (r.profit === null ? 'غير منطبق' : r.profit)
            : c.key === 'notes' ? r.notes
            : r.createdBy;
          return `"${String(val ?? '').replaceAll('"', '""')}"`;
        })
        .join(',')
    );
    const bom = '\uFEFF';
    const blob = new Blob([bom + [header, ...csvRows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `invoices-${kindFilter}-${dateFrom || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
    pushToast(`تم تصدير ${filteredRows.length} سجل إلى CSV`, 'success');
  };

  const printCurrentReport = () => {
    setExportMenuOpen(false);
    window.print();
  };

  return (
    <div className="flex flex-col gap-2 text-xs min-h-[calc(100vh-140px)]">
      {/* 1. Unified Document-Type Tabs (exact Sahl order + Transfer & Adjustment) */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar bg-white dark:bg-[#0c1a2e] px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800">
        {TAB_ORDER.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setKindFilter(k)}
            className={`px-2.5 py-1.5 rounded-lg font-bold whitespace-nowrap transition text-[11px] ${
              kindFilter === k
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label} <span className="opacity-75 font-mono">({counts[k]})</span>
          </button>
        ))}
      </div>

      {/* 2. Slim Primary Toolbar (Search + Visible Date/Time Range + View Toggle + Filters + Columns + Print/Export) */}
      <div className="bg-white dark:bg-[#0c1a2e] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث: رقم الفاتورة، المرجع، الحساب، كود أو اسم الصنف..."
              className="w-full h-8 pr-8 pl-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold outline-none focus:border-sky-500"
            />
          </div>

          {/* Preset selector */}
          <select
            value={datePreset}
            onChange={(e) => applyPreset(e.target.value as DatePreset)}
            className="h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
            title="فترة جاهزة"
          >
            {DATE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          {/* Always-visible From Date+Time / To Date+Time */}
          <div className="flex items-center gap-1 bg-slate-50 dark:bg-slate-900 px-2 h-8 rounded-lg border border-slate-200 dark:border-slate-700">
            <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
            <span className="text-[10px] font-bold text-slate-400">من</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setDatePreset('custom');
              }}
              className="bg-transparent font-mono text-[11px] outline-none w-[108px]"
            />
            <input
              type="time"
              value={timeFrom}
              onChange={(e) => {
                setTimeFrom(e.target.value);
                setDatePreset('custom');
              }}
              className="bg-transparent font-mono text-[11px] outline-none w-[62px]"
            />
            <span className="text-[10px] font-bold text-slate-400 mx-0.5">إلى</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setDatePreset('custom');
              }}
              className="bg-transparent font-mono text-[11px] outline-none w-[108px]"
            />
            <input
              type="time"
              value={timeTo}
              onChange={(e) => {
                setTimeTo(e.target.value);
                setDatePreset('custom');
              }}
              className="bg-transparent font-mono text-[11px] outline-none w-[62px]"
            />
          </div>

          {/* Single clean View Mode Toggle */}
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden h-8">
            <button
              type="button"
              onClick={() => setViewMode('invoices')}
              className={`inline-flex items-center gap-1 px-2.5 font-bold transition ${
                viewMode === 'invoices'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> فواتير ({filteredRows.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('items')}
              className={`inline-flex items-center gap-1 px-2.5 font-bold transition ${
                viewMode === 'items'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300'
              }`}
            >
              <List className="w-3.5 h-3.5" /> بنود ({flatItemRows.length})
            </button>
          </div>

          {/* Filters button with active count badge */}
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            className={`h-8 inline-flex items-center gap-1 px-2.5 rounded-lg font-bold border transition ${
              filtersOpen || activeChips.length > 0
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-300'
                : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>فلاتر</span>
            {activeChips.length > 0 && (
              <span className="px-1.5 rounded-full bg-sky-600 text-white text-[10px] font-mono">
                {activeChips.length}
              </span>
            )}
          </button>

          {/* Grouped Columns picker (fixed bottom sheet on mobile, popover on desktop) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setColMenuOpen((v) => !v);
                setExportMenuOpen(false);
              }}
              aria-expanded={colMenuOpen}
              className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg font-bold border bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-sky-500"
            >
              <Columns3 className="w-3.5 h-3.5 text-sky-500" />
              <span>الأعمدة</span>
            </button>
            {colMenuOpen && (
              <>
                {/* Backdrop to close on outside click */}
                <div
                  className="fixed inset-0 z-40 bg-black/40 sm:bg-transparent"
                  onClick={() => setColMenuOpen(false)}
                />
                <div className="fixed inset-x-3 bottom-3 sm:inset-auto sm:absolute sm:left-0 sm:top-full sm:mt-1.5 w-auto sm:w-72 max-w-[calc(100vw-24px)] max-h-[75vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-700 shadow-2xl z-50 p-3 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                    <span className="font-black text-xs">اختيار الأعمدة الظاهرة</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={resetColumns}
                        className="text-[11px] font-bold text-sky-500 hover:underline px-1.5 py-1"
                      >
                        إعادة تعيين
                      </button>
                      <button
                        type="button"
                        onClick={() => setColMenuOpen(false)}
                        className="p-1 text-slate-400 hover:text-rose-500"
                        aria-label="إغلاق قائمة الأعمدة"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {COL_GROUPS.map((grp) => {
                    const cols = ALL_COLUMNS.filter(
                      (c) => c.group === grp.id && (!c.requiresCostPerm || canViewInvoiceFinancials)
                    );
                    if (cols.length === 0) return null;
                    return (
                      <div key={grp.id} className="space-y-1.5">
                        <div className="text-[10px] font-black text-slate-400 px-1">{grp.label}</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {cols.map((col) => {
                            const active = Boolean(visibleCols[col.key]);
                            return (
                              <button
                                key={col.key}
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggleCol(col.key)}
                                className={`min-h-[40px] sm:min-h-[32px] flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-right border transition ${
                                  active
                                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-300'
                                    : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200/60 dark:border-slate-800 text-slate-500'
                                }`}
                              >
                                <span className="truncate">{col.label}</span>
                                {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setColMenuOpen(false)}
                    className="w-full h-10 sm:h-8 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs transition"
                  >
                    تم
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Print / Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setExportMenuOpen((v) => !v);
                setColMenuOpen(false);
              }}
              className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg font-bold border bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-sky-500"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              <span>طباعة / تصدير</span>
            </button>
            {exportMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-700 shadow-2xl z-40 p-1 space-y-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={printCurrentReport}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                >
                  <Printer className="w-3.5 h-3.5 text-sky-500" /> طباعة التقرير الحالي
                </button>
                <button
                  type="button"
                  onClick={exportCsvReport}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-500" /> تصدير CSV (Excel)
                </button>
                {selectedRow && (selectedRow.sale || selectedRow.tx) && (
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      if (selectedRow.sale) onShareSale(selectedRow.sale);
                      else if (selectedRow.tx) onShareTransaction(selectedRow.tx);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-right"
                  >
                    <Share2 className="w-3.5 h-3.5 text-cyan-500" /> طباعة المستند المحدد
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Collapsible Secondary Filters Panel */}
        {filtersOpen && (
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">رقم الفاتورة / المرجع</label>
              <input
                value={refFilter}
                onChange={(e) => setRefFilter(e.target.value)}
                placeholder="مثال: INV-"
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">الحساب</label>
              <input
                value={partyFilter}
                onChange={(e) => setPartyFilter(e.target.value)}
                placeholder="اسم أو موبايل..."
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">تصنيف الحساب</label>
              <select
                value={partyKindFilter}
                onChange={(e) => setPartyKindFilter(e.target.value)}
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">الكل</option>
                <option value="customer">عملاء</option>
                <option value="supplier">موردين</option>
                <option value="rep">مناديب</option>
                <option value="other">أخرى</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">مندوب البيع</label>
              <select
                value={salespersonFilter}
                onChange={(e) => setSalespersonFilter(e.target.value)}
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">الكل</option>
                <option value="__none__">غير محدد</option>
                {salespersonOptions.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">المخزن</label>
              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value)}
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">كل المخازن</option>
                <option value="devices">الأجهزة</option>
                <option value="accessories">الإكسسوارات</option>
                <option value="parts">قطع الغيار</option>
                <option value="assets">الأصول الثابتة</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">طريقة السداد</label>
              <select
                value={payModeFilter}
                onChange={(e) => setPayModeFilter(e.target.value as 'all' | 'cash' | 'credit')}
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">الكل</option>
                <option value="cash">نقدي</option>
                <option value="credit">آجل</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">حالة السداد / المستند</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | UnifiedRow['statusKey'])}
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">الكل</option>
                <option value="paid">مسددة</option>
                <option value="partial">جزئي</option>
                <option value="credit">آجل</option>
                <option value="returned">مرتجعة</option>
                <option value="voided">ملغى</option>
                <option value="quote">عرض / معلقة</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">الخزينة</label>
              <select
                value={walletFilter}
                onChange={(e) => setWalletFilter(e.target.value)}
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">كل الخزائن</option>
                {walletOptions.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">المستخدم</label>
              <select
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">كل المستخدمين</option>
                {userOptions.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">اسم البند (قبض/صرف)</label>
              <input
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                placeholder="إيجار، كهرباء..."
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">المبلغ من</label>
              <input
                type="number"
                min={0}
                value={minAmount}
                onChange={(e) => setMinAmount(e.target.value)}
                placeholder="0"
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-0.5">المبلغ إلى</label>
              <input
                type="number"
                min={0}
                value={maxAmount}
                onChange={(e) => setMaxAmount(e.target.value)}
                placeholder="الكل"
                className="w-full h-8 px-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
          </div>
        )}

        {/* Active filter chips */}
        {activeChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {activeChips.map((chip, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-500/30 text-sky-700 dark:text-sky-300 text-[10px] font-bold"
              >
                {chip.label}
                <button type="button" onClick={chip.clear} className="hover:text-rose-500">
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={clearAllFilters}
              className="text-[10px] font-bold text-rose-500 hover:underline px-1"
            >
              مسح الكل
            </button>
          </div>
        )}
      </div>

      {/* 3. Wide, Slim, Excel-Smooth Continuous-Scroll Table */}
      <div
        ref={tableContainerRef}
        tabIndex={0}
        onKeyDown={handleTableKeyDown}
        className="flex-1 bg-white dark:bg-[#0c1a2e] rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col outline-none"
      >
        {viewMode === 'invoices' ? (
          <div
            ref={invoicesDrag.ref}
            {...invoicesDrag.dragScrollProps}
            className={`overflow-x-auto overflow-y-auto flex-1 max-h-[60vh] ${invoicesDrag.dragScrollClassName}`}
          >
            <table className="w-full text-[11px] text-right border-separate border-spacing-0">
              <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 sticky right-0 z-30 bg-slate-100 dark:bg-slate-900 w-9">#</th>
                  {show('date') && (
                    <th onClick={() => toggleSort('date')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 sticky right-9 z-30 bg-slate-100 dark:bg-slate-900 cursor-pointer whitespace-nowrap">
                      التاريخ <SortIcon k="date" />
                    </th>
                  )}
                  {show('time') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الوقت</th>}
                  {show('refNo') && (
                    <th onClick={() => toggleSort('refNo')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 cursor-pointer whitespace-nowrap">
                      رقم المستند <SortIcon k="refNo" />
                    </th>
                  )}
                  {show('originalRefNo') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">المرجع</th>}
                  {show('kind') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">النوع</th>}
                  {show('party') && (
                    <th onClick={() => toggleSort('party')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 cursor-pointer whitespace-nowrap">
                      الحساب <SortIcon k="party" />
                    </th>
                  )}
                  {show('salesperson') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">مندوب البيع</th>}
                  {show('phone') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">موبايل</th>}
                  {show('taxNumber') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الرقم الضريبي</th>}
                  {show('address') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">العنوان</th>}
                  {show('paymentMethod') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">طريقة السداد</th>}
                  {show('wallet') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الخزينة</th>}
                  {show('warehouse') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">المخزن</th>}
                  {show('category') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">البند</th>}
                  {show('itemsCount') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">البنود</th>}
                  {show('qty') && (
                    <th onClick={() => toggleSort('qty')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 cursor-pointer whitespace-nowrap">
                      الكمية <SortIcon k="qty" />
                    </th>
                  )}
                  {show('subtotal') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">قبل الخصم</th>}
                  {show('discount') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الخصم</th>}
                  {show('tax') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الضريبة</th>}
                  {show('extra') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">إضافات</th>}
                  {show('final') && (
                    <th onClick={() => toggleSort('final')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 cursor-pointer whitespace-nowrap">
                      الإجمالي <SortIcon k="final" />
                    </th>
                  )}
                  {show('paid') && (
                    <th onClick={() => toggleSort('paid')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 cursor-pointer whitespace-nowrap">
                      المدفوع <SortIcon k="paid" />
                    </th>
                  )}
                  {show('credit') && (
                    <th onClick={() => toggleSort('credit')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 cursor-pointer whitespace-nowrap">
                      المتبقي <SortIcon k="credit" />
                    </th>
                  )}
                  {show('cost') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">التكلفة</th>}
                  {show('profit') && (
                    <th onClick={() => toggleSort('profit')} className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 cursor-pointer whitespace-nowrap">
                      الربح <SortIcon k="profit" />
                    </th>
                  )}
                  {show('status') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الحالة</th>}
                  {show('notes') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">ملاحظات</th>}
                  {show('internalNote') && <th className="print:hidden py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">ملاحظة داخلية</th>}
                  {show('createdBy') && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">المستخدم</th>}
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 text-center w-12">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={30} className="py-12 text-center space-y-2">
                      <div className="text-slate-400 font-bold">
                        لا توجد مستندات مطابقة للفترة والفلاتر الحالية
                        {dateFrom || dateTo ? ` (${dateFrom || '—'} إلى ${dateTo || '—'})` : ''}
                      </div>
                      <div className="flex items-center justify-center gap-2">
                        {datePreset !== 'all' && (
                          <button
                            type="button"
                            onClick={() => applyPreset('all')}
                            className="px-3 py-1.5 rounded-lg bg-sky-600 text-white font-bold text-[11px]"
                          >
                            عرض كل الفترات
                          </button>
                        )}
                        {activeChips.length > 0 && (
                          <button
                            type="button"
                            onClick={clearAllFilters}
                            className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 font-bold text-[11px]"
                          >
                            مسح الفلاتر
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row, idx) => {
                    const isSel = selectedRow?.id === row.id;
                    const meta = KIND_META[row.kind];
                    const rowBg = isSel
                      ? 'bg-sky-500/10 dark:bg-sky-500/15 ring-1 ring-inset ring-sky-500/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40';
                    const stickyBg = isSel
                      ? 'bg-sky-50 dark:bg-[#102642]'
                      : 'bg-white dark:bg-[#0c1a2e]';

                    return (
                      <tr
                        key={row.id}
                        title="نقر مزدوج لفتح المستند في شاشته"
                        onClick={() => {
                          setSelectedRowId(row.id);
                          setDetailExpanded(true);
                          setOpenRowMenuId(null);
                        }}
                        onDoubleClick={() => {
                          if (onOpenDocument) onOpenDocument(row.kind);
                        }}
                        className={`cursor-pointer transition ${rowBg} ${row.voided ? 'opacity-55 line-through' : ''}`}
                      >
                        <td className={`py-1.5 px-2 font-mono text-slate-400 border-b border-slate-100 dark:border-slate-800/70 sticky right-0 z-10 ${stickyBg}`}>
                          {idx + 1}
                        </td>
                        {show('date') && (
                          <td className={`py-1.5 px-2 font-mono whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70 sticky right-9 z-10 ${stickyBg}`}>
                            {row.dateStr}
                          </td>
                        )}
                        {show('time') && <td className="py-1.5 px-2 font-mono whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.timeStr}</td>}
                        {show('refNo') && <td className="py-1.5 px-2 font-mono font-bold whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70 text-sky-600 dark:text-sky-400">{row.refNo}</td>}
                        {show('originalRefNo') && <td className="py-1.5 px-2 font-mono whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.originalRefNo || '—'}</td>}
                        {show('kind') && (
                          <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">
                            <span className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-bold ${meta.badgeClass}`}>
                              {meta.label}
                            </span>
                          </td>
                        )}
                        {show('party') && <td className="py-1.5 px-2 font-bold whitespace-nowrap max-w-[180px] truncate border-b border-slate-100 dark:border-slate-800/70">{row.partyName}</td>}
                        {show('salesperson') && (
                          <td className={`py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70 ${row.salespersonName ? 'font-bold text-slate-700 dark:text-slate-200' : 'text-slate-400'}`}>
                            {row.salespersonName || 'غير محدد'}
                          </td>
                        )}
                        {show('phone') && <td className="py-1.5 px-2 font-mono whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.partyPhone || '—'}</td>}
                        {show('taxNumber') && <td className="py-1.5 px-2 font-mono whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.partyTax || '—'}</td>}
                        {show('address') && <td className="py-1.5 px-2 whitespace-nowrap max-w-[160px] truncate border-b border-slate-100 dark:border-slate-800/70">{row.partyAddress || '—'}</td>}
                        {show('paymentMethod') && <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.paymentMethod}</td>}
                        {show('wallet') && <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.walletName}</td>}
                        {show('warehouse') && <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{WH_LABELS[row.warehouse] || '—'}</td>}
                        {show('category') && <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.category || '—'}</td>}
                        {show('itemsCount') && <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{row.lines.length || '—'}</td>}
                        {show('qty') && <td className="py-1.5 px-2 font-mono font-bold border-b border-slate-100 dark:border-slate-800/70">{row.qtyTotal || '—'}</td>}
                        {show('subtotal') && <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{formatEGP(row.subtotal)}</td>}
                        {show('discount') && <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{row.discount > 0 ? formatEGP(row.discount) : '—'}</td>}
                        {show('tax') && <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{row.taxAmount > 0 ? formatEGP(row.taxAmount) : '—'}</td>}
                        {show('extra') && <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{row.extraTotal > 0 ? formatEGP(row.extraTotal) : '—'}</td>}
                        {show('final') && <td className="py-1.5 px-2 font-mono font-black border-b border-slate-100 dark:border-slate-800/70">{formatEGP(row.amount)}</td>}
                        {show('paid') && <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{formatEGP(row.paidAmount)}</td>}
                        {show('credit') && (
                          <td className={`py-1.5 px-2 font-mono font-bold border-b border-slate-100 dark:border-slate-800/70 ${row.creditAmount > 0 ? 'text-rose-500' : 'text-slate-400'}`}>
                            {row.creditAmount > 0 ? formatEGP(row.creditAmount) : '0'}
                          </td>
                        )}
                        {show('cost') && (
                          <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70 text-slate-600 dark:text-slate-300">
                            {row.costTotal === null ? <span className="text-slate-400 font-sans text-[10px]">غير منطبق</span> : formatEGP(row.costTotal)}
                          </td>
                        )}
                        {show('profit') && (
                          <td
                            className={`py-1.5 px-2 font-mono font-bold border-b border-slate-100 dark:border-slate-800/70 ${
                              row.profit === null
                                ? 'text-slate-400 font-sans font-normal text-[10px]'
                                : row.profit >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-500'
                            }`}
                          >
                            {row.profit === null ? 'غير منطبق' : formatEGP(row.profit)}
                          </td>
                        )}
                        {show('status') && (
                          <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                row.statusKey === 'paid'
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                  : row.statusKey === 'voided' || row.statusKey === 'returned'
                                  ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                  : row.statusKey === 'credit' || row.statusKey === 'partial'
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                              }`}
                            >
                              {row.statusLabel}
                            </span>
                          </td>
                        )}
                        {show('notes') && <td className="py-1.5 px-2 max-w-[160px] truncate border-b border-slate-100 dark:border-slate-800/70">{row.notes || '—'}</td>}
                        {show('internalNote') && (
                          <td className="print:hidden py-1.5 px-2 max-w-[160px] truncate text-amber-600 dark:text-amber-400 border-b border-slate-100 dark:border-slate-800/70">
                            {isOwner || currentAppUser?.role === 'manager' ? (row.internalNote || '—') : 'محجوب'}
                          </td>
                        )}
                        {show('createdBy') && <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{row.createdBy || '—'}</td>}
                        <td
                          className="py-1 px-2 text-center border-b border-slate-100 dark:border-slate-800/70 relative"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => setOpenRowMenuId(openRowMenuId === row.id ? null : row.id)}
                            className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500"
                            title="إجراءات"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                          {openRowMenuId === row.id && (
                            <div className="absolute left-2 top-7 w-40 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl z-40 p-1 space-y-0.5 text-right font-bold text-[11px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedRowId(row.id);
                                  setDetailExpanded(true);
                                  setOpenRowMenuId(null);
                                }}
                                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Eye className="w-3.5 h-3.5 text-sky-500" /> عرض التفاصيل
                              </button>
                              {onOpenDocument && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    onOpenDocument(row.kind);
                                  }}
                                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <ArrowLeftRight className="w-3.5 h-3.5 text-emerald-500" /> فتح في شاشته
                                </button>
                              )}
                              {(row.sale || row.tx) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenRowMenuId(null);
                                    if (row.sale) onShareSale(row.sale);
                                    else if (row.tx) onShareTransaction(row.tx);
                                  }}
                                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Printer className="w-3.5 h-3.5 text-cyan-500" /> طباعة / مشاركة
                                </button>
                              )}
                              {!row.voided &&
                                ((row.sale && row.sale.status === 'completed' && canDeleteInvoices) ||
                                  (row.tx && row.kind === 'purchase' && canVoidPurchase) ||
                                  (row.tx &&
                                    canDeleteInvoices &&
                                    ['transfer', 'expense', 'salary', 'debt_payment', 'repair'].includes(row.tx.type))) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId(null);
                                      setConfirmDeleteRow(row);
                                      setDeleteReason('');
                                    }}
                                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/10 text-rose-600 dark:text-rose-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" /> {row.sale ? 'مرتجع / إلغاء' : row.kind === 'purchase' ? 'إلغاء شراء كامل' : 'إلغاء بقيد عكسي'}
                                  </button>
                                )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          /* Itemized View (عرض البنود) */
          <div
            ref={itemsDrag.ref}
            {...itemsDrag.dragScrollProps}
            className={`overflow-x-auto overflow-y-auto flex-1 max-h-[60vh] ${itemsDrag.dragScrollClassName}`}
          >
            <table className="w-full text-[11px] text-right border-separate border-spacing-0">
              <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 w-9">#</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">التاريخ</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الوقت</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">النوع</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">رقم المستند</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الحساب</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">المندوب</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">طريقة السداد</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">كود الصنف</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">اسم الصنف</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">المخزن</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الكمية</th>
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">السعر</th>
                  {canViewInvoiceFinancials && <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الربح</th>}
                  <th className="py-2 px-2 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {flatItemRows.length === 0 ? (
                  <tr>
                    <td colSpan={15} className="py-12 text-center text-slate-400 font-bold">
                      لا توجد بنود مطابقة للفترة والفلاتر الحالية
                    </td>
                  </tr>
                ) : (
                  flatItemRows.map(({ rowKey, parent, line }, idx) => {
                    const meta = KIND_META[parent.kind];
                    return (
                      <tr
                        key={rowKey}
                        title="نقر مزدوج لفتح المستند في شاشته"
                        onDoubleClick={() => {
                          if (onOpenDocument) onOpenDocument(parent.kind);
                        }}
                        className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-1.5 px-2 font-mono text-slate-400 border-b border-slate-100 dark:border-slate-800/70">{idx + 1}</td>
                        <td className="py-1.5 px-2 font-mono whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{parent.dateStr}</td>
                        <td className="py-1.5 px-2 font-mono whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{parent.timeStr}</td>
                        <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">
                          <span className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-bold ${meta.badgeClass}`}>{meta.label}</span>
                        </td>
                        <td className="py-1.5 px-2 font-mono font-bold text-sky-600 dark:text-sky-400 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{parent.refNo}</td>
                        <td className="py-1.5 px-2 font-bold whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{parent.partyName}</td>
                        <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70 text-slate-400">{parent.salespersonName || 'غير محدد'}</td>
                        <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{parent.paymentMethod}</td>
                        <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{line.sku || '—'}</td>
                        <td className="py-1.5 px-2 font-bold max-w-[220px] truncate border-b border-slate-100 dark:border-slate-800/70">{line.name}</td>
                        <td className="py-1.5 px-2 whitespace-nowrap border-b border-slate-100 dark:border-slate-800/70">{WH_LABELS[line.warehouse || ''] || '—'}</td>
                        <td className="py-1.5 px-2 font-mono font-bold border-b border-slate-100 dark:border-slate-800/70">{line.qty}</td>
                        <td className="py-1.5 px-2 font-mono border-b border-slate-100 dark:border-slate-800/70">{formatEGP(line.unitPrice)}</td>
                        {canViewInvoiceFinancials && (
                          <td className={`py-1.5 px-2 font-mono font-bold tabular-nums border-b border-slate-100 dark:border-slate-800/70 ${line.profit !== null && line.profit < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                            {line.profit === null ? <span className="text-slate-400 font-sans font-normal text-[11px]">غير منطبق</span> : formatEGP(line.profit)}
                          </td>
                        )}
                        <td className="py-1.5 px-2 font-mono font-black border-b border-slate-100 dark:border-slate-800/70">{formatEGP(line.total)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* 4. Fixed Named Totals Strip (computed over ALL filtered non-voided results) */}
        <div className="px-3 py-2 bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] font-bold">
          <span>
            {viewMode === 'invoices' ? 'عدد المستندات:' : 'عدد البنود:'}{' '}
            <strong className="font-mono text-slate-900 dark:text-white">
              {viewMode === 'invoices' ? filteredRows.length : flatItemRows.length}
            </strong>
          </span>
          {totals.voidedCount > 0 && (
            <span className="text-rose-500">
              ملغى (مستبعد من الإجماليات): <strong className="font-mono">{totals.voidedCount}</strong>
            </span>
          )}
          <span>
            إجمالي الكمية: <strong className="font-mono text-slate-900 dark:text-white">{totals.qty}</strong>
          </span>
          <span>
            إجمالي القيمة: <strong className="font-mono text-sky-600 dark:text-sky-400">{formatEGP(totals.finalAmt)}</strong>
          </span>
          <span>
            نقدي: <strong className="font-mono text-emerald-600 dark:text-emerald-400">{formatEGP(totals.cashTotal)}</strong>
          </span>
          <span>
            آجل: <strong className="font-mono text-amber-600 dark:text-amber-400">{formatEGP(totals.creditTotal)}</strong>
          </span>
          {viewMode === 'invoices' && (
            <>
              <span>
                المدفوع: <strong className="font-mono">{formatEGP(totals.paid)}</strong>
              </span>
              <span>
                المتبقي: <strong className="font-mono text-rose-500">{formatEGP(totals.creditTotal)}</strong>
              </span>
            </>
          )}
          {canViewInvoiceFinancials && (
            <div className="mr-auto flex flex-wrap items-center gap-4">
              {totals.purchaseCost !== 0 && (
                <span className="text-teal-600 dark:text-teal-400">
                  تكلفة الشراء: <strong className="font-mono">{formatEGP(totals.purchaseCost)}</strong>
                </span>
              )}
              <span>
                تكلفة البيع: <strong className="font-mono text-slate-700 dark:text-slate-200">{formatEGP(totals.saleCost)}</strong>
              </span>
              <span>
                صافي ربح البيع:{' '}
                <strong
                  className={`font-mono tabular-nums ${
                    totals.saleProfit < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {formatEGP(totals.saleProfit)}
                </strong>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 5. Compact Selected Invoice Details Panel */}
      {viewMode === 'invoices' && selectedRow && detailExpanded && (
        <div className="bg-white dark:bg-[#0c1a2e] rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
            <div className="font-bold flex flex-wrap items-center gap-3">
              <span>
                بنود المستند: <span className="font-mono text-sky-600 dark:text-sky-400">{selectedRow.refNo}</span> — {selectedRow.partyName}
              </span>
              <span className="text-slate-500">المندوب: <strong className="text-slate-700 dark:text-slate-200">{selectedRow.salespersonName || 'غير محدد'}</strong></span>
              {selectedRow.discount > 0 && <span className="text-amber-600">خصم: {formatEGP(selectedRow.discount)}</span>}
              {selectedRow.taxAmount > 0 && <span className="text-cyan-600">ضريبة: {formatEGP(selectedRow.taxAmount)}</span>}
              <span>الإجمالي: <strong className="font-mono">{formatEGP(selectedRow.amount)}</strong></span>
              <span>المدفوع: <strong className="font-mono text-emerald-600">{formatEGP(selectedRow.paidAmount)}</strong></span>
              <span>المتبقي: <strong className="font-mono text-rose-500">{formatEGP(selectedRow.creditAmount)}</strong></span>
            </div>
            <button type="button" onClick={() => setDetailExpanded(false)} className="text-slate-400 hover:text-slate-600">
              <X className="w-4 h-4" />
            </button>
          </div>
          {selectedRow.lines.length > 0 ? (
            <div className="overflow-x-auto max-h-40 overflow-y-auto">
              <table className="w-full text-[11px] text-right">
                <thead className="bg-slate-100/70 dark:bg-slate-900 text-slate-500">
                  <tr>
                    <th className="py-1 px-2.5">#</th>
                    <th className="py-1 px-2.5">كود</th>
                    <th className="py-1 px-2.5">اسم الصنف</th>
                    <th className="py-1 px-2.5">كمية</th>
                    <th className="py-1 px-2.5">السعر</th>
                    {canViewInvoiceFinancials && <th className="py-1 px-2.5">الربح</th>}
                    <th className="py-1 px-2.5">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {selectedRow.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="py-1 px-2.5 font-mono text-slate-400">{i + 1}</td>
                      <td className="py-1 px-2.5 font-mono">{l.sku || '—'}</td>
                      <td className="py-1 px-2.5 font-bold">{l.name}</td>
                      <td className="py-1 px-2.5 font-mono font-bold">{l.qty}</td>
                      <td className="py-1 px-2.5 font-mono">{formatEGP(l.unitPrice)}</td>
                      {canViewInvoiceFinancials && (
                        <td className={`py-1 px-2.5 font-mono tabular-nums ${l.profit !== null && l.profit < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {l.profit === null ? <span className="text-slate-400 font-sans">غير منطبق</span> : formatEGP(l.profit)}
                        </td>
                      )}
                      <td className="py-1 px-2.5 font-mono font-black tabular-nums">{formatEGP(l.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-3 py-2 text-[11px] text-slate-500 font-bold">
              {selectedRow.summary}
              {(isOwner || currentAppUser?.role === 'manager') && selectedRow.internalNote && (
                <span className="print:hidden mr-3 text-amber-600 dark:text-amber-400">
                  (ملاحظة داخلية لا تُطبع: {selectedRow.internalNote})
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal requiring mandatory reason before void / return */}
      {confirmDeleteRow && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !deletingRow && setConfirmDeleteRow(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-rose-500/40 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black">تأكيد إلغاء / مرتجع المستند</h3>
                <p className="text-[11px] text-slate-500 font-bold">
                  {KIND_META[confirmDeleteRow.kind].label} رقم <span className="font-mono">{confirmDeleteRow.refNo}</span>
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 space-y-1 text-xs font-bold">
              <div>الحساب: {confirmDeleteRow.partyName}</div>
              <div>الإجمالي: {formatEGP(confirmDeleteRow.amount)}</div>
              {confirmDeleteRow.kind === 'purchase' && (
                <>
                  <div>المدفوع (يُعكس في الخزينة): {formatEGP(confirmDeleteRow.paidAmount)}</div>
                  <div>المتبقي (يُعاد لرصيد المورد): {formatEGP(confirmDeleteRow.creditAmount)}</div>
                  <div>الكمية التي ستُخصم من المخزون: {confirmDeleteRow.qtyTotal}</div>
                </>
              )}
              <div className="text-rose-600 dark:text-rose-400 pt-1 leading-relaxed">
                {confirmDeleteRow.sale
                  ? 'سيتم تنفيذ مرتجع كامل للفاتورة وإرجاع الأصناف للمخزون وعكس أثر الخزينة ورصيد العميل.'
                  : confirmDeleteRow.kind === 'purchase'
                  ? 'سيتم إلغاء فاتورة الشراء بقيد عكسي كامل داخل معاملة ذرية: خصم الكمية من المخزون، إعادة المديونية غير المدفوعة لرصيد المورد، وعكس المدفوع فقط في الخزينة.'
                  : 'سيتم إلغاء الحركة المالية بقيد عكسي (VOID) مع تسجيل السبب واسم المستخدم.'}
              </div>
              {confirmDeleteRow.kind === 'purchase' &&
                (confirmDeleteRow.tx?.items || []).some((it) => it.priorCostPrice === undefined) && (
                  <div className="text-amber-600 dark:text-amber-400 text-[11px] pt-1">
                    تنبيه: هذه الفاتورة قديمة ولا تحمل لقطة تكلفة سابقة، لذا لن يُسترجع متوسط التكلفة السابق تلقائياً.
                  </div>
                )}
            </div>

            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                سبب الإلغاء (إلزامي) *
              </label>
              <input
                type="text"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="مثال: فاتورة مكررة أو خطأ في الإدخال..."
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 font-bold outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={deletingRow || !deleteReason.trim()}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-black transition"
              >
                {deletingRow ? 'جاري التنفيذ...' : 'تأكيد الإلغاء'}
              </button>
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => setConfirmDeleteRow(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold"
              >
                تراجع
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
