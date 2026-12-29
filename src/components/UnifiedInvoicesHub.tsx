import React, { useMemo, useState } from 'react';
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
  Wallet,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Sale, Transaction } from '../types';
import { formatDateTimeAr, formatEGP } from '../utils/format';

export type UnifiedMovementKind =
  | 'all'
  | 'sale'
  | 'sale_return'
  | 'purchase'
  | 'purchase_return'
  | 'receipt'
  | 'payment'
  | 'stocktake';

type DatePreset = 'all' | 'today' | 'yesterday' | 'last7' | 'this_week' | 'this_month' | 'last_month';

interface UnifiedRow {
  id: string;
  kind: Exclude<UnifiedMovementKind, 'all'>;
  refNo: string;
  dateIso: string;
  partyName: string;
  walletName: string;
  amount: number;
  direction: 'in' | 'out' | 'neutral';
  summary: string;
  statusLabel: string;
  sale?: Sale;
  tx?: Transaction;
}

interface UnifiedInvoicesHubProps {
  onShareSale: (sale: Sale) => void;
  onShareTransaction: (tx: Transaction) => void;
}

const KIND_META: Record<
  Exclude<UnifiedMovementKind, 'all'>,
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  sale: {
    label: 'فاتورة بيع',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
    icon: FileText,
  },
  sale_return: {
    label: 'مرتجع بيع',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    icon: RotateCcw,
  },
  purchase: {
    label: 'فاتورة شراء',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    icon: ShoppingBag,
  },
  purchase_return: {
    label: 'مرتجع شراء',
    badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
    icon: RotateCcw,
  },
  receipt: {
    label: 'سند قبض',
    badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
    icon: ArrowDownLeft,
  },
  payment: {
    label: 'سند صرف',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    icon: ArrowUpRight,
  },
  stocktake: {
    label: 'جرد وتسوية',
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
    // Egypt week starts Saturday (6)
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

export function UnifiedInvoicesHub({ onShareSale, onShareTransaction }: UnifiedInvoicesHubProps) {
  const { sales, transactions, auditLogs, activeWallets } = useStore();

  const [kindFilter, setKindFilter] = useState<UnifiedMovementKind>('all');
  const [search, setSearch] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [walletFilter, setWalletFilter] = useState('all');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');

  const allRows = useMemo<UnifiedRow[]>(() => {
    const rows: UnifiedRow[] = [];

    // 1. Sales invoices
    for (const s of sales) {
      if (s.status === 'quote' || s.status === 'held') continue;
      rows.push({
        id: `sale-${s.id}`,
        kind: 'sale',
        refNo: s.invoiceNo,
        dateIso: s.createdAt,
        partyName: s.customerName || 'عميل نقدي',
        walletName: s.walletName || 'خزينة المحل',
        amount: s.total,
        direction: 'in',
        summary: s.itemsSummary || `${s.items?.length ?? 0} صنف`,
        statusLabel:
          s.status === 'returned'
            ? 'مرتجعة بالكامل'
            : s.status === 'partial_returned'
            ? 'مرتجعة جزئياً'
            : Math.max(0, s.total - (s.paidAmount || 0)) > 0
            ? `متبقي ${formatEGP(Math.max(0, s.total - (s.paidAmount || 0)))}`
            : 'مسددة',
        sale: s,
      });
    }

    // 2. Transactions (sales return, purchase, purchase return, receipt, payment)
    for (const tx of transactions) {
      // Skip regular sale cash-in rows (already represented by sales invoices above)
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

      rows.push({
        id: `tx-${tx.id}`,
        kind,
        refNo: tx.refNo || tx.id.slice(0, 8),
        dateIso: tx.createdAt,
        partyName: tx.partyName || tx.category || '-',
        walletName: tx.walletName || 'خزينة المحل',
        amount: tx.amount,
        direction: tx.direction,
        summary: [tx.category, tx.note].filter(Boolean).join(' • ') || '-',
        statusLabel: tx.voided ? 'ملغى' : tx.direction === 'in' ? 'وارد' : 'صادر',
        tx,
      });
    }

    // 3. Stocktake / Inventory adjustments from auditLogs
    for (const log of auditLogs) {
      if (log.entityType !== 'product' && !log.action.includes('stock') && !log.action.includes('جرد')) continue;
      rows.push({
        id: `audit-${log.id}`,
        kind: 'stocktake',
        refNo: `STK-${log.id.slice(0, 6).toUpperCase()}`,
        dateIso: log.createdAt,
        partyName: log.actorName || 'النظام',
        walletName: 'المخزون',
        amount: 0,
        direction: 'neutral',
        summary: log.action,
        statusLabel: 'حركة مخزون/جرد',
      });
    }

    return rows.sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''));
  }, [sales, transactions, auditLogs]);

  const counts = useMemo(() => {
    const map: Record<UnifiedMovementKind, number> = {
      all: allRows.length,
      sale: 0,
      sale_return: 0,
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
      if (effectiveFrom || effectiveTo) {
        const dt = new Date(r.dateIso);
        if (effectiveFrom && dt < effectiveFrom) return false;
        if (effectiveTo && dt > effectiveTo) return false;
      }
      if (minVal !== null && !Number.isNaN(minVal) && r.amount < minVal) return false;
      if (maxVal !== null && !Number.isNaN(maxVal) && r.amount > maxVal) return false;
      if (q) {
        const hay = `${r.refNo} ${r.partyName} ${r.walletName} ${r.summary} ${r.statusLabel} ${KIND_META[r.kind].label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, kindFilter, walletFilter, datePreset, dateFrom, dateTo, minAmount, maxAmount, search]);

  const totals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const r of filteredRows) {
      if (r.direction === 'in') totalIn += r.amount;
      else if (r.direction === 'out') totalOut += r.amount;
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [filteredRows]);

  const hasAdvancedActive =
    datePreset !== 'all' || Boolean(dateFrom) || Boolean(dateTo) || walletFilter !== 'all' || Boolean(minAmount) || Boolean(maxAmount);

  const resetAdvanced = () => {
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setWalletFilter('all');
    setMinAmount('');
    setMaxAmount('');
  };

  return (
    <div className="space-y-4">
      {/* Kind Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-[#0f172a] p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800">
        {(
          [
            ['all', 'الكل'],
            ['sale', 'بيع'],
            ['sale_return', 'مرتجع بيع'],
            ['purchase', 'شراء'],
            ['purchase_return', 'مرتجع شراء'],
            ['receipt', 'سند قبض'],
            ['payment', 'سند صرف'],
            ['stocktake', 'جرد'],
          ] as [UnifiedMovementKind, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setKindFilter(k)}
            className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition ${
              kindFilter === k
                ? 'bg-slate-900 dark:bg-cyan-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {label} <span className="opacity-75 font-mono">({counts[k]})</span>
          </button>
        ))}
      </div>

      {/* Normal Search + Advanced Search Toggle */}
      <div className="bg-white dark:bg-[#0f172a] p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث عادي: رقم الفاتورة / السند، اسم العميل أو المورد، الخزنة، الصنف أو الملاحظة..."
              className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold outline-none focus:border-cyan-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold border transition ${
              advancedOpen || hasAdvancedActive
                ? 'bg-cyan-600 text-white border-cyan-600'
                : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>بحث متقدم</span>
            {hasAdvancedActive && <span className="w-2 h-2 rounded-full bg-amber-300" />}
          </button>

          {hasAdvancedActive && (
            <button
              type="button"
              onClick={resetAdvanced}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20"
            >
              <X className="w-3.5 h-3.5" /> مسح الفلاتر
            </button>
          )}
        </div>

        {/* Quick Date Presets (Always 1 click away when Advanced is open) */}
        {advancedOpen && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-extrabold text-slate-500 ml-1">
                <Calendar className="w-3.5 h-3.5" /> الفترة:
              </span>
              {(
                [
                  ['all', 'الكل'],
                  ['today', 'اليوم'],
                  ['yesterday', 'أمس'],
                  ['last7', 'آخر 7 أيام'],
                  ['this_week', 'هذا الأسبوع'],
                  ['this_month', 'هذا الشهر'],
                  ['last_month', 'الشهر الماضي'],
                ] as [DatePreset, string][]
              ).map(([p, lbl]) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setDatePreset(p);
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className={`px-2.5 py-1 rounded-lg font-bold transition ${
                    datePreset === p && !dateFrom && !dateTo
                      ? 'bg-cyan-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div>
                <label className="block font-bold text-slate-500 mb-1">من تاريخ</label>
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
                <label className="block font-bold text-slate-500 mb-1">الخزنة / المحفظة</label>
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
          </div>
        )}

        {/* Live Totals Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="font-bold text-slate-500">
            نتائج البحث: <span className="font-black text-slate-900 dark:text-white">{filteredRows.length}</span> حركة
          </div>
          <div className="flex flex-wrap items-center gap-3 font-extrabold">
            <span className="text-emerald-600 dark:text-emerald-400">وارد: {formatEGP(totals.totalIn)}</span>
            <span className="text-rose-600 dark:text-rose-400">صادر: {formatEGP(totals.totalOut)}</span>
            <span className="text-cyan-700 dark:text-cyan-300">الصافي: {formatEGP(totals.net)}</span>
          </div>
        </div>
      </div>

      {/* Unified Movements Table */}
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-900/80 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3 font-extrabold">النوع</th>
                <th className="py-2.5 px-3 font-extrabold">الرقم</th>
                <th className="py-2.5 px-3 font-extrabold">التاريخ</th>
                <th className="py-2.5 px-3 font-extrabold">الطرف / العميل / المورد</th>
                <th className="py-2.5 px-3 font-extrabold">الخزنة</th>
                <th className="py-2.5 px-3 font-extrabold">البيان</th>
                <th className="py-2.5 px-3 font-extrabold">المبلغ</th>
                <th className="py-2.5 px-3 font-extrabold text-center">مشاركة وطباعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400 font-bold">
                    لا توجد فواتير أو حركات مطابقة لخيارات البحث الحالية
                  </td>
                </tr>
              ) : (
                filteredRows.slice(0, 250).map((row) => {
                  const meta = KIND_META[row.kind];
                  const Icon = meta.icon;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-extrabold ${meta.badgeClass}`}
                        >
                          <Icon className="w-3 h-3" />
                          {meta.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-black text-slate-800 dark:text-slate-100 whitespace-nowrap">
                        {row.refNo}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap font-mono text-[11px]">
                        {formatDateTimeAr(row.dateIso)}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-200">
                        {row.partyName}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-bold">
                          <Wallet className="w-3 h-3 text-slate-400" />
                          {row.walletName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 max-w-[260px] truncate" title={row.summary}>
                        {row.summary}
                      </td>
                      <td className="py-2.5 px-3 font-black whitespace-nowrap">
                        {row.kind === 'stocktake' ? (
                          <span className="text-violet-600 dark:text-violet-400">{row.statusLabel}</span>
                        ) : (
                          <span
                            className={
                              row.direction === 'in'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }
                          >
                            {row.direction === 'in' ? '+' : '-'} {formatEGP(row.amount)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {row.sale ? (
                          <button
                            type="button"
                            onClick={() => onShareSale(row.sale!)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[11px] shadow-sm"
                            title="مشاركة (صورة / PDF / Excel / واتساب) أو طباعة"
                          >
                            <Share2 className="w-3 h-3" />
                            <span>مشاركة / طباعة</span>
                          </button>
                        ) : row.tx ? (
                          <button
                            type="button"
                            onClick={() => onShareTransaction(row.tx!)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-bold text-[11px] shadow-sm"
                            title="مشاركة (صورة / PDF / Excel / واتساب) أو طباعة"
                          >
                            <Share2 className="w-3 h-3" />
                            <span>مشاركة / طباعة</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 text-[11px]">
                            <Printer className="w-3 h-3" /> سجل جرد
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
