import React, { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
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
  | 'stocktake';

type DatePreset = 'all' | 'today' | 'yesterday' | 'last7' | 'this_week' | 'this_month' | 'last_month';
type ViewMode = 'invoices' | 'items';

interface LineDetail {
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  discount: number;
  profit: number;
  total: number;
}

interface UnifiedRow {
  id: string;
  kind: Exclude<UnifiedMovementKind, 'all'>;
  refNo: string;
  dateIso: string;
  dateStr: string;
  timeStr: string;
  partyName: string;
  partyPhone: string;
  paymentMethod: string;
  walletName: string;
  qtyTotal: number;
  subtotal: number;
  discount: number;
  amount: number;
  paidAmount: number;
  creditAmount: number;
  profit: number;
  direction: 'in' | 'out' | 'neutral';
  summary: string;
  statusLabel: string;
  lines: LineDetail[];
  sale?: Sale;
  tx?: Transaction;
}

interface UnifiedInvoicesHubProps {
  onShareSale: (sale: Sale) => void;
  onShareTransaction: (tx: Transaction) => void;
}

type ColKey =
  | 'date'
  | 'time'
  | 'refNo'
  | 'kind'
  | 'party'
  | 'phone'
  | 'paymentMethod'
  | 'wallet'
  | 'qty'
  | 'subtotal'
  | 'discount'
  | 'final'
  | 'paid'
  | 'credit'
  | 'profit'
  | 'notes';

const ALL_COLUMNS: { key: ColKey; label: string; defaultVisible: boolean }[] = [
  { key: 'date', label: 'التاريخ', defaultVisible: true },
  { key: 'time', label: 'الوقت', defaultVisible: true },
  { key: 'refNo', label: 'رقم الفاتورة', defaultVisible: true },
  { key: 'kind', label: 'النوع', defaultVisible: true },
  { key: 'party', label: 'الحساب', defaultVisible: true },
  { key: 'phone', label: 'موبايل', defaultVisible: false },
  { key: 'paymentMethod', label: 'طريقة السداد', defaultVisible: true },
  { key: 'wallet', label: 'الخزينة', defaultVisible: true },
  { key: 'qty', label: 'كمية', defaultVisible: true },
  { key: 'subtotal', label: 'الإجمالي', defaultVisible: false },
  { key: 'discount', label: 'خصم', defaultVisible: false },
  { key: 'final', label: 'النهائي', defaultVisible: true },
  { key: 'paid', label: 'مسدد نقداً', defaultVisible: true },
  { key: 'credit', label: 'الآجل', defaultVisible: true },
  { key: 'profit', label: 'ربح', defaultVisible: true },
  { key: 'notes', label: 'ملاحظات الفاتورة', defaultVisible: false },
];

const COL_STORAGE_KEY = 'osama_erp_invoices_hub_cols_v1';

const KIND_META: Record<
  Exclude<UnifiedMovementKind, 'all'>,
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  sale: {
    label: 'بيع',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    icon: FileText,
  },
  sale_return: {
    label: 'مرتجع بيع',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    icon: RotateCcw,
  },
  quote: {
    label: 'عرض أسعار',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    icon: FileText,
  },
  purchase: {
    label: 'شراء',
    badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
    icon: ShoppingBag,
  },
  purchase_return: {
    label: 'مرتجع شراء',
    badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
    icon: RotateCcw,
  },
  receipt: {
    label: 'قبض',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
    icon: ArrowDownLeft,
  },
  payment: {
    label: 'صرف',
    badgeClass: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30',
    icon: ArrowUpRight,
  },
  stocktake: {
    label: 'جرد مخزن',
    badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
    icon: ClipboardCheck,
  },
};

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function getPresetRange(preset: DatePreset): { from: Date | null; to: Date | null } {
  const now = new Date();
  if (preset === 'all') return { from: null, to: null };
  if (preset === 'today') return { from: startOfDay(now), to: endOfDay(now) };
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { from: startOfDay(y), to: endOfDay(y) };
  }
  if (preset === 'last7') {
    const f = new Date(now);
    f.setDate(f.getDate() - 6);
    return { from: startOfDay(f), to: endOfDay(now) };
  }
  if (preset === 'this_week') {
    const day = now.getDay();
    const diff = (day + 1) % 7;
    const f = new Date(now);
    f.setDate(f.getDate() - diff);
    return { from: startOfDay(f), to: endOfDay(now) };
  }
  if (preset === 'this_month') {
    return { from: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0), to: endOfDay(now) };
  }
  if (preset === 'last_month') {
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const last = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return { from: first, to: last };
  }
  return { from: null, to: null };
}

function formatDateOnly(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
    return d.toLocaleDateString('en-GB');
  } catch {
    return iso.slice(0, 10);
  }
}

function formatTimeOnly(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  } catch {
    return '';
  }
}

export function UnifiedInvoicesHub({ onShareSale, onShareTransaction }: UnifiedInvoicesHubProps) {
  const { sales, transactions, customers, auditLogs, activeWallets, isOwner, currentAppUser, voidTransaction, returnSale } = useStore();
  const canDeleteInvoices = isOwner || currentAppUser?.role === 'manager';

  const [confirmDeleteRow, setConfirmDeleteRow] = useState<UnifiedRow | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingRow, setDeletingRow] = useState(false);

  const handleConfirmDelete = async () => {
    if (!confirmDeleteRow || deletingRow) return;
    setDeletingRow(true);
    try {
      const reason = deleteReason.trim() || 'حذف / إلغاء من شاشة مراجعة الفواتير';
      if (confirmDeleteRow.sale) {
        await returnSale(confirmDeleteRow.sale);
      } else if (confirmDeleteRow.tx) {
        await voidTransaction(confirmDeleteRow.tx.id, reason);
      }
      setConfirmDeleteRow(null);
      setDeleteReason('');
    } finally {
      setDeletingRow(false);
    }
  };

  const [kindFilter, setKindFilter] = useState<UnifiedMovementKind>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('invoices');
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [payModeFilter, setPayModeFilter] = useState<'all' | 'cash' | 'credit'>('all');
  const [walletFilter, setWalletFilter] = useState('all');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [colMenuOpen, setColMenuOpen] = useState(false);

  const [visibleCols, setVisibleCols] = useState<Record<ColKey, boolean>>(() => {
    const defaults = Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.defaultVisible])) as Record<ColKey, boolean>;
    try {
      const saved = localStorage.getItem(COL_STORAGE_KEY);
      if (saved) return { ...defaults, ...JSON.parse(saved) };
    } catch {
      // ignore
    }
    return defaults;
  });

  useEffect(() => {
    try {
      localStorage.setItem(COL_STORAGE_KEY, JSON.stringify(visibleCols));
    } catch {
      // ignore
    }
  }, [visibleCols]);

  const toggleCol = (key: ColKey) => {
    setVisibleCols((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const customerPhoneMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers) {
      map.set(c.name.trim().toLowerCase(), c.phone || '');
    }
    return map;
  }, [customers]);

  const allRows = useMemo<UnifiedRow[]>(() => {
    const rows: UnifiedRow[] = [];

    // 1. Sales & Quotes
    for (const s of sales) {
      const isQuote = s.status === 'quote' || s.status === 'held';
      const lines: LineDetail[] = (s.items || []).map((it) => {
        const lineTotal = (it.unitPrice || 0) * (it.qty || 0);
        const lineProfit = ((it.unitPrice || 0) - (it.costPrice || 0)) * (it.qty || 0);
        return {
          sku: it.sku || '',
          name: it.name || '',
          qty: it.qty || 0,
          unitPrice: it.unitPrice || 0,
          discount: 0,
          profit: lineProfit,
          total: lineTotal,
        };
      });
      const qtyTotal = lines.reduce((sum, l) => sum + l.qty, 0);
      const paid = s.paidAmount || 0;
      const credit = Math.max(0, (s.total || 0) - paid);
      rows.push({
        id: `sale-${s.id}`,
        kind: isQuote ? 'quote' : 'sale',
        refNo: s.invoiceNo,
        dateIso: s.createdAt,
        dateStr: formatDateOnly(s.createdAt),
        timeStr: formatTimeOnly(s.createdAt),
        partyName: s.customerName || 'عميل نقدي',
        partyPhone: customerPhoneMap.get((s.customerName || '').trim().toLowerCase()) || '',
        paymentMethod: s.paymentMethod || (credit > 0 ? 'آجل' : 'نقدي'),
        walletName: s.walletName || 'خزينة المحل',
        qtyTotal,
        subtotal: s.subtotal ?? s.total,
        discount: s.discount || 0,
        amount: s.total,
        paidAmount: paid,
        creditAmount: credit,
        profit: s.profit || 0,
        direction: 'in',
        summary: s.itemsSummary || `${lines.length} صنف`,
        statusLabel:
          s.status === 'returned'
            ? 'مرتجعة بالكامل'
            : s.status === 'partial_returned'
            ? 'مرتجعة جزئياً'
            : isQuote
            ? 'عرض / معلقة'
            : credit > 0
            ? 'آجل / جزئي'
            : 'مسددة',
        lines,
        sale: s,
      });
    }

    // 2. Transactions (returns, purchases, receipts, payments)
    for (const tx of transactions) {
      if (tx.type === 'sale' && tx.direction === 'in' && !tx.refNo.startsWith('VOID-')) continue;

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
        discount: 0,
        profit: 0,
        total: (it.unitPrice || 0) * (it.qty || 0),
      }));
      const qtyTotal = lines.reduce((sum, l) => sum + l.qty, 0);

      rows.push({
        id: `tx-${tx.id}`,
        kind,
        refNo: tx.refNo || tx.id.slice(0, 8),
        dateIso: tx.createdAt,
        dateStr: formatDateOnly(tx.createdAt),
        timeStr: formatTimeOnly(tx.createdAt),
        partyName: tx.partyName || tx.category || '-',
        partyPhone: customerPhoneMap.get((tx.partyName || '').trim().toLowerCase()) || '',
        paymentMethod: tx.walletName || 'نقدي',
        walletName: tx.walletName || 'خزينة المحل',
        qtyTotal,
        subtotal: tx.amount,
        discount: 0,
        amount: tx.amount,
        paidAmount: tx.amount,
        creditAmount: 0,
        profit: 0,
        direction: tx.direction,
        summary: [tx.category, tx.note].filter(Boolean).join(' • ') || '-',
        statusLabel: tx.voided ? 'ملغى' : tx.direction === 'in' ? 'وارد' : 'صادر',
        lines,
        tx,
      });
    }

    // 3. Stocktake / Inventory adjustments
    for (const log of auditLogs) {
      if (log.entityType !== 'product' && !log.action.includes('stock') && !log.action.includes('جرد')) continue;
      rows.push({
        id: `audit-${log.id}`,
        kind: 'stocktake',
        refNo: `STK-${log.id.slice(0, 6).toUpperCase()}`,
        dateIso: log.createdAt,
        dateStr: formatDateOnly(log.createdAt),
        timeStr: formatTimeOnly(log.createdAt),
        partyName: log.actorName || 'النظام',
        partyPhone: '',
        paymentMethod: '-',
        walletName: 'المخزون',
        qtyTotal: 0,
        subtotal: 0,
        discount: 0,
        amount: 0,
        paidAmount: 0,
        creditAmount: 0,
        profit: 0,
        direction: 'neutral',
        summary: log.action,
        statusLabel: 'جرد / تسوية',
        lines: [],
      });
    }

    return rows.sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''));
  }, [sales, transactions, auditLogs, customerPhoneMap]);

  const counts = useMemo(() => {
    const map: Record<UnifiedMovementKind, number> = {
      all: allRows.length,
      sale: 0,
      sale_return: 0,
      quote: 0,
      purchase: 0,
      purchase_return: 0,
      receipt: 0,
      payment: 0,
      stocktake: 0,
    };
    for (const r of allRows) map[r.kind] += 1;
    return map;
  }, [allRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const presetRange = getPresetRange(datePreset);
    const customFrom = dateFrom ? new Date(`${dateFrom}T00:00:00`) : null;
    const customTo = dateTo ? new Date(`${dateTo}T23:59:59.999`) : null;
    const effectiveFrom = customFrom || presetRange.from;
    const effectiveTo = customTo || presetRange.to;
    const minVal = minAmount.trim() !== '' ? Number(minAmount) : null;
    const maxVal = maxAmount.trim() !== '' ? Number(maxAmount) : null;

    return allRows.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (walletFilter !== 'all' && r.walletName !== walletFilter) return false;
      if (payModeFilter === 'cash' && r.creditAmount > 0) return false;
      if (payModeFilter === 'credit' && r.creditAmount <= 0) return false;
      if (effectiveFrom || effectiveTo) {
        const dt = new Date(r.dateIso);
        if (effectiveFrom && dt < effectiveFrom) return false;
        if (effectiveTo && dt > effectiveTo) return false;
      }
      if (minVal !== null && !Number.isNaN(minVal) && r.amount < minVal) return false;
      if (maxVal !== null && !Number.isNaN(maxVal) && r.amount > maxVal) return false;
      if (q) {
        const lineText = r.lines.map((l) => `${l.sku} ${l.name}`).join(' ');
        const hay = `${r.refNo} ${r.partyName} ${r.partyPhone} ${r.walletName} ${r.summary} ${lineText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, kindFilter, walletFilter, payModeFilter, datePreset, dateFrom, dateTo, minAmount, maxAmount, search]);

  const selectedRow = useMemo(
    () => filteredRows.find((r) => r.id === selectedRowId) || filteredRows[0] || null,
    [filteredRows, selectedRowId]
  );

  // Flattened itemized rows for «عرض الأصناف»
  const flatItemRows = useMemo(() => {
    const list: {
      rowKey: string;
      parent: UnifiedRow;
      line: LineDetail;
    }[] = [];
    for (const r of filteredRows) {
      for (let i = 0; i < r.lines.length; i++) {
        list.push({ rowKey: `${r.id}-${i}`, parent: r, line: r.lines[i] });
      }
    }
    return list;
  }, [filteredRows]);

  const totals = useMemo(() => {
    let qty = 0;
    let finalAmt = 0;
    let paid = 0;
    let credit = 0;
    let profit = 0;
    for (const r of filteredRows) {
      qty += r.qtyTotal;
      finalAmt += r.amount;
      paid += r.paidAmount;
      credit += r.creditAmount;
      profit += r.profit;
    }
    return { qty, finalAmt, paid, credit, profit };
  }, [filteredRows]);

  const hasAdvancedActive =
    datePreset !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    walletFilter !== 'all' ||
    payModeFilter !== 'all' ||
    Boolean(minAmount) ||
    Boolean(maxAmount);

  const resetAdvanced = () => {
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setWalletFilter('all');
    setPayModeFilter('all');
    setMinAmount('');
    setMaxAmount('');
  };

  const show = (k: ColKey) => visibleCols[k] && (k !== 'profit' || isOwner);

  return (
    <div className="space-y-3 text-xs">
      {/* 1. Sahl-style Top Document-Type Tabs */}
      <div className="flex flex-wrap items-center gap-1 bg-white dark:bg-[#0f172a] p-2 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        {(
          [
            ['all', 'الكل'],
            ['sale', 'بيع'],
            ['sale_return', 'مرتجع بيع'],
            ['quote', 'عرض أسعار'],
            ['purchase', 'شراء'],
            ['purchase_return', 'مرتجع شراء'],
            ['receipt', 'قبض'],
            ['payment', 'صرف'],
            ['stocktake', 'جرد مخزن'],
          ] as [UnifiedMovementKind, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setKindFilter(k)}
            className={`px-3 py-2 rounded-xl font-extrabold transition ${
              kindFilter === k
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {label} <span className="opacity-80 font-mono">({counts[k]})</span>
          </button>
        ))}
      </div>

      {/* 2. Search Bar + Advanced Search + View Mode Switcher (عرض الفواتير / عرض الأصناف) + Columns Picker */}
      <div className="bg-white dark:bg-[#0f172a] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث عام: رقم الفاتورة / المرجع، الحساب، الموبايل، الخزينة، أو اسم الصنف..."
              className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold outline-none focus:border-cyan-500"
            />
          </div>

          {/* Quick Period Dropdown */}
          <select
            value={datePreset}
            onChange={(e) => {
              setDatePreset(e.target.value as DatePreset);
              setDateFrom('');
              setDateTo('');
            }}
            className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-extrabold"
          >
            <option value="all">كل الفترات</option>
            <option value="today">اليوم</option>
            <option value="yesterday">أمس</option>
            <option value="last7">آخر 7 أيام</option>
            <option value="this_week">هذا الأسبوع</option>
            <option value="this_month">هذا الشهر</option>
            <option value="last_month">الشهر الماضي</option>
          </select>

          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-extrabold border transition ${
              advancedOpen || hasAdvancedActive
                ? 'bg-sky-600 text-white border-sky-600'
                : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>بحث متقدم</span>
          </button>

          {/* Column Visibility Dropdown (الأعمدة الظاهرة) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setColMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-extrabold border bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-cyan-500"
            >
              <Columns3 className="w-3.5 h-3.5 text-cyan-600" />
              <span>الأعمدة الظاهرة</span>
            </button>
            {colMenuOpen && (
              <div className="absolute left-0 mt-1.5 w-52 max-h-80 overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl z-30 p-1.5 space-y-0.5">
                <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="font-black text-slate-700 dark:text-slate-200">إظهار / إخفاء الأعمدة</span>
                  <button type="button" onClick={() => setColMenuOpen(false)} className="text-slate-400 hover:text-rose-500">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {ALL_COLUMNS.filter((c) => c.key !== 'profit' || isOwner).map((col) => (
                  <button
                    key={col.key}
                    type="button"
                    onClick={() => toggleCol(col.key)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 font-bold text-right"
                  >
                    <span>{col.label}</span>
                    {visibleCols[col.key] ? (
                      <Check className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <span className="w-4 h-4" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {hasAdvancedActive && (
            <button
              type="button"
              onClick={resetAdvanced}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl font-bold bg-rose-500/10 text-rose-600 hover:bg-rose-500/20"
            >
              <X className="w-3.5 h-3.5" /> مسح الفلاتر
            </button>
          )}
        </div>

        {/* Advanced Search Panel */}
        {advancedOpen && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div>
              <label className="block font-bold text-slate-500 mb-1">
                <Calendar className="w-3 h-3 inline ml-1" /> من تاريخ
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setDatePreset('all');
                }}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-500 mb-1">إلى تاريخ</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setDatePreset('all');
                }}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-500 mb-1">طريقة السداد</label>
              <select
                value={payModeFilter}
                onChange={(e) => setPayModeFilter(e.target.value as 'all' | 'cash' | 'credit')}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">الكل</option>
                <option value="cash">نقدي / مسدد</option>
                <option value="credit">آجل / متبقي</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-500 mb-1">الخزينة</label>
              <select
                value={walletFilter}
                onChange={(e) => setWalletFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="all">كل الخزائن</option>
                {activeWallets.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-500 mb-1">المبلغ من</label>
              <input
                type="number"
                min={0}
                value={minAmount}
                onChange={(e) => setMinAmount(e.target.value)}
                placeholder="0"
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-500 mb-1">المبلغ إلى</label>
              <input
                type="number"
                min={0}
                value={maxAmount}
                onChange={(e) => setMaxAmount(e.target.value)}
                placeholder="الكل"
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
          </div>
        )}

        {/* Sahl-style Big View Mode Buttons: عرض الفواتير vs عرض الأصناف */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewMode('invoices')}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-black text-xs transition ${
                viewMode === 'invoices'
                  ? 'bg-amber-400 text-slate-950 shadow'
                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>عرض الفواتير ({filteredRows.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('items')}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-black text-xs transition ${
                viewMode === 'items'
                  ? 'bg-amber-400 text-slate-950 shadow'
                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-300'
              }`}
            >
              <List className="w-4 h-4" />
              <span>عرض الأصناف ({flatItemRows.length})</span>
            </button>
          </div>

          {selectedRow && (selectedRow.sale || selectedRow.tx) && (
            <button
              type="button"
              onClick={() =>
                selectedRow.sale
                  ? onShareSale(selectedRow.sale)
                  : selectedRow.tx && onShareTransaction(selectedRow.tx)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-black shadow-sm"
            >
              <Share2 className="w-4 h-4" />
              <span>طباعة / مشاركة المستند المحدد ({selectedRow.refNo})</span>
            </button>
          )}
        </div>
      </div>

      {/* 3A. SUMMARY INVOICES VIEW (عرض الفواتير) + BOTTOM LINE-ITEMS PANEL */}
      {viewMode === 'invoices' ? (
        <div className="space-y-3">
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-xs text-right">
                <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-2.5 font-extrabold w-8">#</th>
                    {show('date') && <th className="py-2 px-2.5 font-extrabold">التاريخ</th>}
                    {show('time') && <th className="py-2 px-2.5 font-extrabold">الوقت</th>}
                    {show('refNo') && <th className="py-2 px-2.5 font-extrabold">رقم الفاتورة</th>}
                    {show('kind') && <th className="py-2 px-2.5 font-extrabold">النوع</th>}
                    {show('party') && <th className="py-2 px-2.5 font-extrabold">الحساب</th>}
                    {show('phone') && <th className="py-2 px-2.5 font-extrabold">موبايل</th>}
                    {show('paymentMethod') && <th className="py-2 px-2.5 font-extrabold">طريقة السداد</th>}
                    {show('wallet') && <th className="py-2 px-2.5 font-extrabold">الخزينة</th>}
                    {show('qty') && <th className="py-2 px-2.5 font-extrabold">كمية</th>}
                    {show('subtotal') && <th className="py-2 px-2.5 font-extrabold">الإجمالي</th>}
                    {show('discount') && <th className="py-2 px-2.5 font-extrabold">خصم</th>}
                    {show('final') && <th className="py-2 px-2.5 font-extrabold">النهائي</th>}
                    {show('paid') && <th className="py-2 px-2.5 font-extrabold">مسدد نقداً</th>}
                    {show('credit') && <th className="py-2 px-2.5 font-extrabold">الآجل</th>}
                    {show('profit') && <th className="py-2 px-2.5 font-extrabold">ربح</th>}
                    {show('notes') && <th className="py-2 px-2.5 font-extrabold">ملاحظات</th>}
                    <th className="py-2 px-2.5 font-extrabold text-center">مشاركة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={18} className="py-10 text-center text-slate-400 font-bold">
                        لا توجد فواتير أو حركات مطابقة
                      </td>
                    </tr>
                  ) : (
                    filteredRows.slice(0, 300).map((row, idx) => {
                      const isSel = selectedRow?.id === row.id;
                      const meta = KIND_META[row.kind];
                      return (
                        <tr
                          key={row.id}
                          onClick={() => setSelectedRowId(row.id)}
                          className={`cursor-pointer transition ${
                            isSel
                              ? 'bg-emerald-500 text-white font-bold'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="py-2 px-2.5 font-mono opacity-75">{idx + 1}</td>
                          {show('date') && <td className="py-2 px-2.5 font-mono whitespace-nowrap">{row.dateStr}</td>}
                          {show('time') && <td className="py-2 px-2.5 font-mono whitespace-nowrap">{row.timeStr}</td>}
                          {show('refNo') && <td className="py-2 px-2.5 font-mono font-black whitespace-nowrap">{row.refNo}</td>}
                          {show('kind') && (
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${
                                  isSel ? 'bg-white/20 text-white border-white/30' : meta.badgeClass
                                }`}
                              >
                                {meta.label}
                              </span>
                            </td>
                          )}
                          {show('party') && <td className="py-2 px-2.5 font-bold whitespace-nowrap">{row.partyName}</td>}
                          {show('phone') && <td className="py-2 px-2.5 font-mono whitespace-nowrap">{row.partyPhone || '-'}</td>}
                          {show('paymentMethod') && <td className="py-2 px-2.5 whitespace-nowrap">{row.paymentMethod}</td>}
                          {show('wallet') && <td className="py-2 px-2.5 whitespace-nowrap">{row.walletName}</td>}
                          {show('qty') && <td className="py-2 px-2.5 font-mono font-black">{row.qtyTotal || '-'}</td>}
                          {show('subtotal') && <td className="py-2 px-2.5 font-mono">{formatEGP(row.subtotal)}</td>}
                          {show('discount') && <td className="py-2 px-2.5 font-mono">{row.discount > 0 ? formatEGP(row.discount) : '0'}</td>}
                          {show('final') && <td className="py-2 px-2.5 font-mono font-black">{formatEGP(row.amount)}</td>}
                          {show('paid') && <td className="py-2 px-2.5 font-mono">{formatEGP(row.paidAmount)}</td>}
                          {show('credit') && (
                            <td className={`py-2 px-2.5 font-mono font-bold ${!isSel && row.creditAmount > 0 ? 'text-rose-600' : ''}`}>
                              {row.creditAmount > 0 ? formatEGP(row.creditAmount) : '0'}
                            </td>
                          )}
                          {show('profit') && (
                            <td className={`py-2 px-2.5 font-mono font-bold ${!isSel && row.profit > 0 ? 'text-emerald-600' : ''}`}>
                              {row.profit !== 0 ? formatEGP(row.profit) : '0'}
                            </td>
                          )}
                          {show('notes') && <td className="py-2 px-2.5 max-w-[180px] truncate">{row.summary}</td>}
                          <td className="py-2 px-2.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1">
                              {row.sale ? (
                                <button
                                  type="button"
                                  onClick={() => onShareSale(row.sale!)}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg font-bold text-[11px] ${
                                    isSel ? 'bg-white text-emerald-700' : 'bg-cyan-600 text-white hover:bg-cyan-500'
                                  }`}
                                >
                                  <Share2 className="w-3 h-3" />
                                  <span>مشاركة</span>
                                </button>
                              ) : row.tx ? (
                                <button
                                  type="button"
                                  onClick={() => onShareTransaction(row.tx!)}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg font-bold text-[11px] ${
                                    isSel ? 'bg-white text-emerald-700' : 'bg-teal-600 text-white hover:bg-teal-500'
                                  }`}
                                >
                                  <Share2 className="w-3 h-3" />
                                  <span>مشاركة</span>
                                </button>
                              ) : (
                                <span className="opacity-50">-</span>
                              )}

                              {canDeleteInvoices && (row.sale || row.tx) && (
                                <button
                                  type="button"
                                  disabled={
                                    Boolean(row.tx?.voided) ||
                                    row.sale?.status === 'returned' ||
                                    (row.tx?.refNo || '').startsWith('VOID-')
                                  }
                                  onClick={() => {
                                    setConfirmDeleteRow(row);
                                    setDeleteReason('');
                                  }}
                                  className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
                                    isSel
                                      ? 'bg-white/20 hover:bg-rose-600 text-white'
                                      : 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400'
                                  }`}
                                  title={
                                    row.tx?.voided || row.sale?.status === 'returned'
                                      ? 'تم إلغاؤها بالفعل'
                                      : 'حذف / إلغاء المستند'
                                  }
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot className="sticky bottom-0 bg-slate-200 dark:bg-slate-800 font-black text-slate-900 dark:text-white border-t-2 border-slate-300 dark:border-slate-700">
                  <tr>
                    <td className="py-2 px-2.5">{filteredRows.length}</td>
                    {show('date') && <td className="py-2 px-2.5">الإجمالي</td>}
                    {show('time') && <td />}
                    {show('refNo') && <td />}
                    {show('kind') && <td />}
                    {show('party') && <td />}
                    {show('phone') && <td />}
                    {show('paymentMethod') && <td />}
                    {show('wallet') && <td />}
                    {show('qty') && <td className="py-2 px-2.5 font-mono">{totals.qty}</td>}
                    {show('subtotal') && <td />}
                    {show('discount') && <td />}
                    {show('final') && <td className="py-2 px-2.5 font-mono">{formatEGP(totals.finalAmt)}</td>}
                    {show('paid') && <td className="py-2 px-2.5 font-mono">{formatEGP(totals.paid)}</td>}
                    {show('credit') && <td className="py-2 px-2.5 font-mono text-rose-600 dark:text-rose-400">{formatEGP(totals.credit)}</td>}
                    {show('profit') && <td className="py-2 px-2.5 font-mono text-emerald-700 dark:text-emerald-400">{formatEGP(totals.profit)}</td>}
                    {show('notes') && <td />}
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Bottom Detail Panel: Line items of the selected invoice (just like Sahl image_2) */}
          {selectedRow && (
            <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
              <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="font-black text-slate-700 dark:text-slate-200">
                  تفاصيل أصناف المستند: <span className="font-mono text-emerald-600">{selectedRow.refNo}</span> — {selectedRow.partyName}
                </span>
                <span className="text-[11px] font-bold text-slate-500">
                  {selectedRow.lines.length > 0 ? `${selectedRow.lines.length} صنف` : selectedRow.summary}
                </span>
              </div>
              {selectedRow.lines.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-100/80 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-3 font-extrabold">#</th>
                        <th className="py-2 px-3 font-extrabold">رقم الصنف</th>
                        <th className="py-2 px-3 font-extrabold">اسم الصنف</th>
                        <th className="py-2 px-3 font-extrabold">كمية</th>
                        <th className="py-2 px-3 font-extrabold">السعر</th>
                        <th className="py-2 px-3 font-extrabold">الخصم</th>
                        {isOwner && <th className="py-2 px-3 font-extrabold">ربح</th>}
                        <th className="py-2 px-3 font-extrabold">النهائي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {selectedRow.lines.map((l, i) => (
                        <tr key={i} className="bg-emerald-50/40 dark:bg-emerald-950/15">
                          <td className="py-1.5 px-3 font-mono">{i + 1}</td>
                          <td className="py-1.5 px-3 font-mono font-bold">{l.sku || '-'}</td>
                          <td className="py-1.5 px-3 font-black">{l.name}</td>
                          <td className="py-1.5 px-3 font-mono font-bold">{l.qty}</td>
                          <td className="py-1.5 px-3 font-mono">{formatEGP(l.unitPrice)}</td>
                          <td className="py-1.5 px-3 font-mono">{l.discount}</td>
                          {isOwner && <td className="py-1.5 px-3 font-mono font-bold text-emerald-600">{formatEGP(l.profit)}</td>}
                          <td className="py-1.5 px-3 font-mono font-black">{formatEGP(l.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-3 text-slate-500 font-bold">
                  البيان: {selectedRow.summary} — المبلغ: {formatEGP(selectedRow.amount)} — الخزينة: {selectedRow.walletName}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* 3B. ITEMIZED VIEW (عرض الأصناف — just like Sahl image_3) */
        <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
          <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5 font-extrabold w-8">#</th>
                  <th className="py-2 px-2.5 font-extrabold">التاريخ</th>
                  <th className="py-2 px-2.5 font-extrabold">الوقت</th>
                  <th className="py-2 px-2.5 font-extrabold">رقم الفاتورة</th>
                  <th className="py-2 px-2.5 font-extrabold">الحساب</th>
                  <th className="py-2 px-2.5 font-extrabold">رقم الصنف</th>
                  <th className="py-2 px-2.5 font-extrabold">اسم الصنف</th>
                  <th className="py-2 px-2.5 font-extrabold">كمية</th>
                  <th className="py-2 px-2.5 font-extrabold">سعر</th>
                  {isOwner && <th className="py-2 px-2.5 font-extrabold">ربح</th>}
                  <th className="py-2 px-2.5 font-extrabold">الإجمالي</th>
                  <th className="py-2 px-2.5 font-extrabold text-center">مشاركة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {flatItemRows.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-10 text-center text-slate-400 font-bold">
                      لا توجد أصناف مطابقة لخيارات البحث الحالية
                    </td>
                  </tr>
                ) : (
                  flatItemRows.slice(0, 400).map(({ rowKey, parent, line }, idx) => (
                    <tr key={rowKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-2 px-2.5 font-mono text-slate-400">{idx + 1}</td>
                      <td className="py-2 px-2.5 font-mono whitespace-nowrap">{parent.dateStr}</td>
                      <td className="py-2 px-2.5 font-mono whitespace-nowrap">{parent.timeStr}</td>
                      <td className="py-2 px-2.5 font-mono font-black whitespace-nowrap">{parent.refNo}</td>
                      <td className="py-2 px-2.5 font-bold whitespace-nowrap">{parent.partyName}</td>
                      <td className="py-2 px-2.5 font-mono">{line.sku || '-'}</td>
                      <td className="py-2 px-2.5 font-black">{line.name}</td>
                      <td className="py-2 px-2.5 font-mono font-bold">{line.qty}</td>
                      <td className="py-2 px-2.5 font-mono">{formatEGP(line.unitPrice)}</td>
                      {isOwner && <td className="py-2 px-2.5 font-mono font-bold text-emerald-600">{formatEGP(line.profit)}</td>}
                      <td className="py-2 px-2.5 font-mono font-black">{formatEGP(line.total)}</td>
                      <td className="py-2 px-2.5 text-center whitespace-nowrap">
                        {parent.sale ? (
                          <button
                            type="button"
                            onClick={() => onShareSale(parent.sale!)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-600 text-white font-bold text-[11px]"
                          >
                            <Printer className="w-3 h-3" />
                          </button>
                        ) : parent.tx ? (
                          <button
                            type="button"
                            onClick={() => onShareTransaction(parent.tx!)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-teal-600 text-white font-bold text-[11px]"
                          >
                            <Printer className="w-3 h-3" />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {/* Confirmation Warning Modal before Delete / Void */}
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
                <h3 className="text-sm font-black">تنبيه: تأكيد حذف / إلغاء المستند</h3>
                <p className="text-[11px] text-slate-500 font-bold">
                  {KIND_META[confirmDeleteRow.kind].label} رقم <span className="font-mono">{confirmDeleteRow.refNo}</span>
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 space-y-1 text-xs font-bold">
              <div>الحساب: {confirmDeleteRow.partyName}</div>
              <div>المبلغ: {formatEGP(confirmDeleteRow.amount)}</div>
              <div className="text-rose-600 dark:text-rose-400 pt-1 leading-relaxed">
                {confirmDeleteRow.sale
                  ? 'سيتم إلغاء فاتورة البيع بالكامل وإرجاع الأصناف للمخزون وعكس أثر الخزينة ورصيد العميل مع تسجيل العملية في سجل التدقيق.'
                  : 'سيتم إلغاء الحركة المالية بقيد عكسي (VOID) وعكس أثرها على الخزينة مع تسجيل السبب في سجل التدقيق.'}
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-600 dark:text-slate-300 mb-1">
                سبب الحذف / الإلغاء (اختياري)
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
                disabled={deletingRow}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-black transition"
              >
                {deletingRow ? 'جاري الإلغاء...' : 'تأكيد الحذف / الإلغاء'}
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
