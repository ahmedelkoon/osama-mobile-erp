import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Package,
  Plus,
  Receipt,
  RotateCcw,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useStore } from '../context/StoreContext';
import { formatEGP } from '../utils/format';
import type { NavSection } from '../types';
import type { SalesSubTab } from './SalesAndTreasuryPage';

export function DashboardPage({
  onNavigate,
  onOpenSalesTab,
  onOpenVoucher,
}: {
  onNavigate: (s: NavSection) => void;
  onOpenSalesTab?: (sub: SalesSubTab) => void;
  onOpenVoucher?: (dir: 'in' | 'out') => void;
}) {
  const { products, sales, repairs, customers, transactions, installments, isOwner, currentAppUser, allowedTabs } = useStore();
  const canViewCosts = isOwner || currentAppUser?.role === 'manager' || currentAppUser?.canViewCosts === true;
  const [period, setPeriod] = useState<'today' | 'week' | 'month' | 'all'>('month');
  const [showCharts, setShowCharts] = useState(false);
  const [showMoreCards, setShowMoreCards] = useState(false);

  const filteredSales = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfWeek = startOfToday - 6 * 24 * 3600 * 1000;
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return sales.filter((s) => {
      if (s.status !== 'completed' && s.status !== 'partial_returned') return false;
      if (period === 'all') return true;
      const t = new Date(s.createdAt).getTime();
      if (Number.isNaN(t)) return false;
      if (period === 'today') return t >= startOfToday;
      if (period === 'week') return t >= startOfWeek;
      return t >= startOfMonth;
    });
  }, [sales, period]);

  const effectiveSaleTotals = (s: (typeof sales)[number]) => {
    if (s.status !== 'partial_returned' || !Array.isArray(s.items) || s.items.length === 0) {
      return { total: s.total, profit: s.profit };
    }
    const origSub = s.items.reduce((sum, it) => sum + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0), 0);
    if (origSub <= 0) return { total: s.total, profit: s.profit };
    const returnedSub = s.items.reduce(
      (sum, it) => sum + Math.max(0, Number(it.returnedQty) || 0) * (Number(it.unitPrice) || 0),
      0
    );
    const keepRatio = Math.max(0, Math.min(1, (origSub - returnedSub) / origSub));
    return {
      total: Math.round(s.total * keepRatio * 100) / 100,
      profit: Math.round(s.profit * keepRatio * 100) / 100,
    };
  };

  const periodLabel =
    period === 'today'
      ? 'اليوم'
      : period === 'week'
      ? 'آخر 7 أيام'
      : period === 'month'
      ? 'هذا الشهر'
      : 'الكل';

  const totalSales = filteredSales.reduce((s, x) => s + effectiveSaleTotals(x).total, 0);
  const totalProfit = filteredSales.reduce((s, x) => s + effectiveSaleTotals(x).profit, 0);
  const marginPct = totalSales > 0 ? Math.round((totalProfit / totalSales) * 1000) / 10 : 0;

  const treasuryIn = transactions
    .filter((t) => t.direction === 'in')
    .reduce((s, t) => s + t.amount + (t.fee || 0), 0);
  const treasuryOut = transactions
    .filter((t) => t.direction === 'out')
    .reduce((s, t) => s + t.amount + (t.fee || 0), 0);
  const treasuryBalance = Math.round((treasuryIn - treasuryOut) * 100) / 100;

  const debtors = customers.filter((c) => c.kind === 'customer' && c.balance > 0);
  const totalDebts = debtors.reduce((s, c) => s + c.balance, 0);
  const highDebtors = debtors.filter((c) => c.balance >= 5000);

  const outOfStock = products.filter((p) => !p.isService && !p.inactive && p.qty === 0);
  const lowStock = products.filter((p) => !p.isService && !p.inactive && p.qty > 0 && p.qty <= p.minQty);
  const stockCapital = products
    .filter((p) => !p.isService && !p.inactive)
    .reduce((s, p) => s + Math.max(0, p.qty) * p.costPrice, 0);

  const repairsReceived = repairs.filter((r) => r.status === 'received' || r.status === 'diagnosing').length;
  const repairsReady = repairs.filter((r) => r.status === 'ready').length;
  const repairsInProgress = repairs.filter((r) => r.status === 'repairing' || r.status === 'waiting_approval').length;

  const activeInstallments = installments.filter((i) => i.status !== 'completed');

  const chartSeries = useMemo(() => {
    const dayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const buckets: { key: string; name: string; مبيعات: number; أرباح: number }[] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      buckets.push({
        key,
        name: i === 0 ? 'اليوم' : dayNames[d.getDay()],
        مبيعات: 0,
        أرباح: 0,
      });
    }
    const map = new Map(buckets.map((b) => [b.key, b]));
    sales
      .filter((s) => s.status === 'completed')
      .forEach((s) => {
        const dt = new Date(s.createdAt);
        if (Number.isNaN(dt.getTime())) return;
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        const bucket = map.get(key);
        if (bucket) {
          bucket.مبيعات += Math.round(s.total || 0);
          bucket.أرباح += Math.round(s.profit || 0);
        }
      });
    return buckets.map(({ name, مبيعات, أرباح }) => ({ name, مبيعات, أرباح }));
  }, [sales]);

  const warehouseMix = useMemo(() => {
    const map = [
      {
        name: 'الأجهزة',
        value: products.filter((p) => p.warehouse === 'devices').reduce((s, p) => s + p.qty * p.costPrice, 0),
        color: '#06b6d4',
      },
      {
        name: 'قطع الغيار',
        value: products.filter((p) => p.warehouse === 'parts').reduce((s, p) => s + p.qty * p.costPrice, 0),
        color: '#8b5cf6',
      },
      {
        name: 'الإكسسوارات',
        value: products.filter((p) => p.warehouse === 'accessories').reduce((s, p) => s + p.qty * p.costPrice, 0),
        color: '#10b981',
      },
    ].filter((x) => x.value > 0);
    return map.length ? map : [{ name: 'المخزون', value: 1, color: '#06b6d4' }];
  }, [products]);

  const canSee = (tab: NavSection) =>
    isOwner ||
    allowedTabs.includes(tab) ||
    (tab === 'voucher' && (allowedTabs.includes('transfers') || allowedTabs.includes('sales') || allowedTabs.includes('customers'))) ||
    ((tab === 'sale_return' || tab === 'purchase' || tab === 'purchase_return') &&
      (allowedTabs.includes('sales') || allowedTabs.includes('pos') || allowedTabs.includes('inventory')));

  const sahlCardsAll: {
    key: string;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    gradient: string;
    tab: NavSection;
    onClick: () => void;
  }[] = [
    { key: 'pos', title: 'نقطة البيع (POS)', subtitle: 'فاتورة بيع سريعة', icon: ShoppingCart, gradient: 'from-emerald-600 to-emerald-500 shadow-emerald-500/25', tab: 'pos', onClick: () => onNavigate('pos') },
    { key: 'sale_return', title: 'مرتجع البيع', subtitle: 'استرجاع من عميل', icon: RotateCcw, gradient: 'from-rose-600 to-pink-500 shadow-rose-500/25', tab: 'sale_return', onClick: () => onNavigate('sale_return') },
    { key: 'purchase', title: 'فاتورة الشراء', subtitle: 'توريد بضاعة ومخزون', icon: ShoppingBag, gradient: 'from-teal-600 to-cyan-600 shadow-teal-500/25', tab: 'purchase', onClick: () => onNavigate('purchase') },
    { key: 'purchase_return', title: 'مرتجع الشراء', subtitle: 'إرجاع بضاعة لمورد', icon: RotateCcw, gradient: 'from-orange-600 to-amber-500 shadow-orange-500/25', tab: 'purchase_return', onClick: () => onNavigate('purchase_return') },
    { key: 'voucher_in', title: 'سند قبض', subtitle: 'تحصيل نقدي للخزينة', icon: ArrowDownLeft, gradient: 'from-green-600 to-lime-600 shadow-green-500/25', tab: 'voucher', onClick: () => (onOpenVoucher ? onOpenVoucher('in') : onNavigate('voucher')) },
    { key: 'voucher_out', title: 'سند صرف', subtitle: 'سداد مورد أو مصروف', icon: ArrowUpRight, gradient: 'from-red-600 to-rose-500 shadow-red-500/25', tab: 'voucher', onClick: () => (onOpenVoucher ? onOpenVoucher('out') : onNavigate('voucher')) },
    { key: 'sales', title: 'كل الفواتير والحركات', subtitle: 'متابعة وبحث متقدم', icon: Receipt, gradient: 'from-indigo-600 to-blue-600 shadow-indigo-500/25', tab: 'sales', onClick: () => onNavigate('sales') },
    { key: 'inventory', title: 'المخزون والبضاعة', subtitle: `${products.length} صنف بالمخزن`, icon: Package, gradient: 'from-amber-600 to-yellow-500 shadow-amber-500/25', tab: 'inventory', onClick: () => onNavigate('inventory') },
    { key: 'customers', title: 'العملاء والموردين', subtitle: `${customers.length} حساب`, icon: Users, gradient: 'from-blue-600 to-sky-500 shadow-blue-500/25', tab: 'customers', onClick: () => onNavigate('customers') },
    { key: 'repairs', title: 'مركز الصيانة', subtitle: `${repairsReady} جهاز جاهز`, icon: Wrench, gradient: 'from-sky-600 to-cyan-500 shadow-sky-500/25', tab: 'repairs', onClick: () => onNavigate('repairs') },
    { key: 'transfers', title: 'الخزينة والتحويلات', subtitle: 'أرصدة الخزائن والمحافظ', icon: ArrowLeftRight, gradient: 'from-cyan-700 to-teal-600 shadow-cyan-500/25', tab: 'transfers', onClick: () => onNavigate('transfers') },
    { key: 'installments', title: 'الأقساط والعقود', subtitle: 'متابعة وتحصيل الأقساط', icon: CalendarClock, gradient: 'from-violet-600 to-purple-500 shadow-violet-500/25', tab: 'installments', onClick: () => onNavigate('installments') },
    { key: 'storefront', title: 'المتجر أونلاين', subtitle: 'إدارة الستور العام', icon: Store, gradient: 'from-fuchsia-600 to-pink-600 shadow-fuchsia-500/25', tab: 'storefront', onClick: () => onNavigate('storefront') },
    { key: 'staff', title: 'الموظفين والعمولات', subtitle: 'الرواتب والصلاحيات', icon: UserCog, gradient: 'from-purple-700 to-indigo-600 shadow-purple-500/25', tab: 'staff', onClick: () => onNavigate('staff') },
    { key: 'reports', title: 'التقارير والتحليلات', subtitle: 'الورديات والديون والراكد', icon: BarChart3, gradient: 'from-slate-700 to-cyan-700 shadow-slate-500/25', tab: 'reports', onClick: () => onNavigate('reports') },
    { key: 'settings', title: 'الإعدادات والسياسات', subtitle: 'الخزائن والطباعة والنسخ', icon: Settings, gradient: 'from-slate-800 to-slate-600 shadow-slate-600/25', tab: 'settings', onClick: () => onNavigate('settings') },
  ];
  const sahlCards = sahlCardsAll.filter((c) => canSee(c.tab));
  const primaryKeys = isOwner
    ? new Set(['pos', 'sale_return', 'sales', 'inventory', 'customers', 'repairs', 'voucher_in', 'voucher_out'])
    : new Set(['pos', 'sale_return', 'repairs', 'inventory', 'customers']);
  const primaryCards = sahlCards.filter((c) => primaryKeys.has(c.key));
  const secondaryCards = sahlCards.filter((c) => !primaryKeys.has(c.key));

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* ================= SAHL-STYLE CLEAN LAUNCHER (Essential + Collapsible More) ================= */}
      <div className="bg-white dark:bg-[#0f172a] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black text-slate-800 dark:text-white">
            {isOwner ? 'الأقسام الأساسية للتشغيل' : 'الوصول السريع'}
          </h2>
          {secondaryCards.length > 0 && (
            <button
              type="button"
              onClick={() => setShowMoreCards((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-black text-slate-700 dark:text-slate-200 transition"
            >
              <span>{showMoreCards ? 'إخفاء الأقسام الإضافية' : `المزيد من الأقسام (${secondaryCards.length})`}</span>
              {showMoreCards ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4 gap-2.5">
          {primaryCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.key}
                type="button"
                onClick={card.onClick}
                className={`group relative overflow-hidden p-3.5 rounded-2xl bg-gradient-to-l ${card.gradient} text-white shadow-md hover:shadow-lg hover:-translate-y-0.5 active:scale-[0.98] transition-all text-right flex items-center gap-3`}
              >
                <div className="w-11 h-11 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center shrink-0 group-hover:scale-105 transition">
                  <Icon className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-black leading-tight truncate">{card.title}</div>
                  <div className="text-[10px] sm:text-[11px] text-white/85 font-semibold truncate mt-0.5">
                    {card.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {showMoreCards && secondaryCards.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4 gap-2.5">
            {secondaryCards.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={card.onClick}
                  className={`group relative overflow-hidden p-3.5 rounded-2xl bg-gradient-to-l ${card.gradient} text-white shadow-sm hover:shadow-md hover:-translate-y-0.5 active:scale-[0.98] transition-all text-right flex items-center gap-3`}
                >
                  <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-white" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-black leading-tight truncate">{card.title}</div>
                    <div className="text-[10px] text-white/85 font-semibold truncate mt-0.5">
                      {card.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ================= MOBILE QUICK-ACTION LAUNCHER (< md) ================= */}
      <div className="md:hidden space-y-3">
        {/* Compact Period Strip */}
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
          {(
            [
              ['today', 'اليوم'],
              ['week', 'الأسبوع'],
              ['month', 'الشهر'],
              ['all', 'الكل'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setPeriod(id)}
              className={`py-1.5 rounded-lg text-[11px] font-bold transition ${
                period === id ? 'bg-cyan-600 text-white' : 'text-slate-500'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Big Thumb-Friendly 2x2 Action Tiles */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            onClick={() => onNavigate('pos')}
            className="p-3.5 rounded-2xl bg-gradient-to-l from-emerald-600 to-teal-600 text-white flex items-center gap-3 shadow-lg shadow-emerald-500/20 active:scale-[0.98] transition"
          >
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div className="text-right">
              <div className="text-xs font-black">بيع سريع</div>
              <div className="text-[10px] text-emerald-100">نقطة البيع POS</div>
            </div>
          </button>

          <button
            onClick={() => onNavigate('repairs')}
            className="p-3.5 rounded-2xl bg-gradient-to-l from-cyan-600 to-sky-600 text-white flex items-center gap-3 shadow-lg shadow-cyan-500/20 active:scale-[0.98] transition"
          >
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div className="text-right">
              <div className="text-xs font-black">استلام صيانة</div>
              <div className="text-[10px] text-cyan-100">{repairsReady} جاهز للتسليم</div>
            </div>
          </button>

          <button
            onClick={() => onNavigate('transfers')}
            className="p-3 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 active:scale-[0.98] transition"
          >
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
            <div className="text-right">
              <div className="text-xs font-extrabold">التحويلات والخزينة</div>
              <div className="text-[10px] text-slate-500">فودافون كاش ومصروف</div>
            </div>
          </button>

          <button
            onClick={() => onNavigate('storefront')}
            className="p-3 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 active:scale-[0.98] transition"
          >
            <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <div className="text-right">
              <div className="text-xs font-extrabold">ستور المحل</div>
              <div className="text-[10px] text-slate-500">عرض للزبائن أونلاين</div>
            </div>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            onClick={() => (onOpenSalesTab ? onOpenSalesTab('sales_return') : onNavigate('sales'))}
            className="py-2.5 px-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[11px] font-extrabold text-center active:scale-[0.98]"
          >
            مرتجع بيع
          </button>
          <button
            onClick={() => (onOpenSalesTab ? onOpenSalesTab('purchases') : onNavigate('sales'))}
            className="py-2.5 px-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[11px] font-extrabold text-center active:scale-[0.98]"
          >
            شراء وتوريد
          </button>
          <button
            onClick={() => (onOpenSalesTab ? onOpenSalesTab('purchase_return') : onNavigate('sales'))}
            className="py-2.5 px-2 rounded-xl bg-orange-500/15 border border-orange-500/30 text-orange-600 dark:text-orange-400 text-[11px] font-extrabold text-center active:scale-[0.98]"
          >
            مرتجع شراء
          </button>
        </div>
      </div>

      {/* ================= DESKTOP HEADER ROW (md+) ================= */}
      <div className="hidden md:flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
          {(
            [
              ['today', 'اليوم'],
              ['week', 'الأسبوع'],
              ['month', 'الشهر'],
              ['all', 'الكل'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setPeriod(id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                period === id
                  ? 'bg-cyan-600 text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onNavigate('pos')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold shadow-lg shadow-emerald-500/20"
          >
            <ShoppingCart className="w-4 h-4" /> بيع جديد (POS)
          </button>
          <button
            onClick={() => (onOpenSalesTab ? onOpenSalesTab('sales_return') : onNavigate('sales'))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-extrabold"
          >
            مرتجع بيع
          </button>
          <button
            onClick={() => (onOpenSalesTab ? onOpenSalesTab('purchases') : onNavigate('sales'))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-extrabold"
          >
            شراء وتوريد
          </button>
          <button
            onClick={() => (onOpenSalesTab ? onOpenSalesTab('purchase_return') : onNavigate('sales'))}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-600 dark:text-orange-400 text-xs font-extrabold"
          >
            مرتجع شراء
          </button>
          <button
            onClick={() => onNavigate('repairs')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-lg shadow-cyan-500/20"
          >
            <Wrench className="w-4 h-4" /> استلام صيانة
          </button>
          <button
            onClick={() => onNavigate('installments')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-[#0f172a] hover:border-cyan-500/50 border border-slate-200 dark:border-slate-800 text-xs font-bold"
          >
            <CalendarClock className="w-4 h-4 text-violet-500" /> عقد تقسيط
          </button>
          <button
            onClick={() => onNavigate('inventory')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-[#0f172a] hover:border-cyan-500/50 border border-slate-200 dark:border-slate-800 text-xs font-bold"
          >
            <Plus className="w-4 h-4 text-cyan-500" /> إضافة / استيراد Excel
          </button>
        </div>
      </div>

      {/* ================= KPI GRID (2x2 compact on Mobile, 4 cols on Desktop) ================= */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 lg:gap-4">
        <div className="p-3.5 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90 shadow-sm">
          <div className="flex items-center justify-between mb-2 lg:mb-3">
            <span className="text-[11px] lg:text-xs font-bold text-slate-500">المبيعات ({periodLabel})</span>
            <div className="p-1.5 lg:p-2 rounded-xl bg-cyan-500/10 text-cyan-500">
              <ShoppingCart className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
            </div>
          </div>
          <div className="text-base lg:text-2xl font-black text-slate-900 dark:text-white truncate">
            {formatEGP(totalSales)}
          </div>
          <div className="mt-1.5 text-[10px] lg:text-[11px] text-slate-500 flex items-center gap-1.5">
            <span>{filteredSales.length} فاتورة</span>
            {canViewCosts && (
              <>
                <span>•</span>
                <span className="text-emerald-500 font-bold">{marginPct}%</span>
              </>
            )}
          </div>
        </div>

        {canViewCosts && (
          <div className="p-3.5 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90 shadow-sm">
            <div className="flex items-center justify-between mb-2 lg:mb-3">
              <span className="text-[11px] lg:text-xs font-bold text-slate-500">صافي الربح ({periodLabel})</span>
              <div className="p-1.5 lg:p-2 rounded-xl bg-emerald-500/10 text-emerald-500">
                <TrendingUp className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
              </div>
            </div>
            <div className="text-base lg:text-2xl font-black text-emerald-600 dark:text-emerald-400 truncate">
              {formatEGP(totalProfit)}
            </div>
            <div className="mt-1.5 text-[10px] lg:text-[11px] text-slate-500 truncate">
              مخزون: <strong className="text-slate-700 dark:text-slate-300">{formatEGP(stockCapital)}</strong>
            </div>
          </div>
        )}

        <div className="p-3.5 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90 shadow-sm">
          <div className="flex items-center justify-between mb-2 lg:mb-3">
            <span className="text-[11px] lg:text-xs font-bold text-slate-500">الخزينة والمحافظ</span>
            <div className="p-1.5 lg:p-2 rounded-xl bg-sky-500/10 text-sky-500">
              <Wallet className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
            </div>
          </div>
          <div className="text-base lg:text-2xl font-black text-slate-900 dark:text-white truncate">
            {formatEGP(treasuryBalance)}
          </div>
          <div className="mt-1.5 text-[10px] lg:text-[11px] flex items-center gap-2 truncate">
            <span className="inline-flex items-center text-emerald-500 font-bold">
              <ArrowDownLeft className="w-3 h-3" /> {formatEGP(treasuryIn)}
            </span>
            <span className="hidden sm:inline-flex items-center text-rose-500 font-bold">
              <ArrowUpRight className="w-3 h-3" /> {formatEGP(treasuryOut)}
            </span>
          </div>
        </div>

        <div className="p-3.5 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90 shadow-sm">
          <div className="flex items-center justify-between mb-2 lg:mb-3">
            <span className="text-[11px] lg:text-xs font-bold text-slate-500">المديونيات</span>
            <div className="p-1.5 lg:p-2 rounded-xl bg-amber-500/10 text-amber-500">
              <CreditCard className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
            </div>
          </div>
          <div className="text-base lg:text-2xl font-black text-amber-600 dark:text-amber-400 truncate">
            {formatEGP(totalDebts)}
          </div>
          <div className="mt-1.5 text-[10px] lg:text-[11px] text-slate-500 truncate">
            {debtors.length} عميل • {activeInstallments.length} قسط
          </div>
        </div>
      </div>

      {/* Smart Alerts Panel */}
      <div className="p-4 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90 space-y-2.5 lg:space-y-3">
        <div className="flex items-center gap-2 font-extrabold text-xs lg:text-sm">
          <AlertTriangle className="w-4 h-4 text-amber-500" />
          <span>التنبيهات السريعة</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 lg:gap-3">
          <button
            onClick={() => onNavigate('customers')}
            className="text-right flex items-center justify-between gap-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 hover:bg-rose-500/15 transition"
          >
            <div>
              <div className="text-xs font-extrabold text-rose-600 dark:text-rose-400">
                مديونيات عالية ({highDebtors.length})
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                عملاء بمديونية 5,000 ج.م فأكثر
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold shrink-0">
              عرض
            </span>
          </button>

          <button
            onClick={() => onNavigate('inventory')}
            className="text-right flex items-center justify-between gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 hover:bg-amber-500/15 transition"
          >
            <div>
              <div className="text-xs font-extrabold text-amber-600 dark:text-amber-400">
                نواقص المخزون ({outOfStock.length + lowStock.length})
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                {outOfStock.length} نفد • {lowStock.length} كمية قليلة
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-amber-600 text-white text-[10px] font-bold shrink-0">
              توريد
            </span>
          </button>

          <button
            onClick={() => onNavigate('repairs')}
            className="text-right flex items-center justify-between gap-3 p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/25 hover:bg-cyan-500/15 transition"
          >
            <div>
              <div className="text-xs font-extrabold text-cyan-600 dark:text-cyan-400">
                مركز الصيانة ({repairs.length})
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                {repairsReceived} وارد • {repairsInProgress} قيد العمل • {repairsReady} جاهز
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-cyan-600 text-white text-[10px] font-bold shrink-0">
              إدارة
            </span>
          </button>
        </div>
      </div>

      {/* Owner-Only Collapsible Charts Dropdown */}
      {isOwner && (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setShowCharts((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 hover:border-cyan-500 shadow-sm transition"
          >
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 flex items-center justify-center">
                <BarChart3 className="w-5 h-5" />
              </div>
              <div className="text-right">
                <div className="text-xs sm:text-sm font-black text-slate-800 dark:text-white">
                  التقارير والرسوم البيانية (للمالك فقط)
                </div>
                <div className="text-[11px] text-slate-500 font-bold">
                  {showCharts ? 'اضغط لإخفاء الرسوم البيانية' : 'اضغط لفتح اتجاه المبيعات والأرباح وتوزيع قيمة المخزون'}
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-cyan-600/10 text-cyan-700 dark:text-cyan-300 text-xs font-extrabold">
              {showCharts ? (
                <>
                  <span>إخفاء</span>
                  <ChevronUp className="w-4 h-4" />
                </>
              ) : (
                <>
                  <span>عرض الرسوم</span>
                  <ChevronDown className="w-4 h-4" />
                </>
              )}
            </span>
          </button>

          {showCharts && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 p-4 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90">
                <div className="flex items-center justify-between mb-3 lg:mb-4">
                  <h2 className="font-extrabold text-xs lg:text-sm">اتجاه المبيعات والأرباح</h2>
                  <span className="text-[11px] text-slate-500">الأداء الأسبوعي</span>
                </div>
                <div className="h-48 lg:h-64" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartSeries}>
                      <defs>
                        <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#06b6d4" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="name" stroke="#64748b" fontSize={10} />
                      <YAxis stroke="#64748b" fontSize={10} width={42} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#1e293b',
                          borderRadius: '12px',
                          color: '#f8fafc',
                          fontSize: '12px',
                        }}
                      />
                      <Area type="monotone" dataKey="مبيعات" stroke="#06b6d4" strokeWidth={2.5} fill="url(#salesGrad)" />
                      <Area type="monotone" dataKey="أرباح" stroke="#10b981" strokeWidth={2.5} fill="url(#profitGrad)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="hidden md:flex p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90 flex-col">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="font-extrabold text-sm">توزيع قيمة المخزون</h2>
                  <Package className="w-4 h-4 text-cyan-500" />
                </div>
                <div className="h-52 flex-1" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={warehouseMix}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={52}
                        outerRadius={78}
                        paddingAngle={4}
                      >
                        {warehouseMix.map((entry, idx) => (
                          <Cell key={idx} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(v: number) => formatEGP(v)}
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#1e293b',
                          borderRadius: '12px',
                          color: '#f8fafc',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-1.5 mt-2">
                  {warehouseMix.map((w) => (
                    <div key={w.name} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 font-semibold">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: w.color }} />
                        {w.name}
                      </span>
                      <span className="font-bold text-slate-600 dark:text-slate-300">{formatEGP(w.value)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-extrabold text-xs lg:text-sm flex items-center gap-2">
              <Wrench className="w-4 h-4 text-cyan-500" /> أحدث تذاكر الصيانة
            </h3>
            <button onClick={() => onNavigate('repairs')} className="text-xs font-bold text-cyan-500">
              عرض الكل
            </button>
          </div>
          <div className="space-y-2">
            {repairs.slice(0, 4).map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold truncate">
                    {r.deviceBrand} {r.deviceModel} <span className="text-slate-400 font-mono">({r.ticketNo})</span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {r.customerName} • {r.technician || 'غير محدد'}
                  </div>
                </div>
                <span className="font-extrabold text-cyan-600 dark:text-cyan-400 shrink-0 mr-2">
                  {formatEGP(r.finalCost || r.estimatedCost)}
                </span>
              </div>
            ))}
            {repairs.length === 0 && (
              <div className="text-center py-6 text-xs text-slate-400">لا توجد تذاكر صيانة حالياً</div>
            )}
          </div>
        </div>

        <div className="p-4 lg:p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800/90">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-extrabold text-xs lg:text-sm flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-500" /> أكبر المديونيات
            </h3>
            <button onClick={() => onNavigate('customers')} className="text-xs font-bold text-cyan-500">
              إدارة العملاء
            </button>
          </div>
          <div className="space-y-2">
            {debtors
              .slice()
              .sort((a, b) => b.balance - a.balance)
              .slice(0, 4)
              .map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold flex items-center gap-1.5 truncate">
                      <span className="truncate">{c.name}</span>
                      {c.blacklisted && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-500 text-[10px] shrink-0">
                          بلاك ليست
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{c.phone || 'بدون رقم'}</div>
                  </div>
                  <span className="font-extrabold text-rose-500 shrink-0 mr-2">{formatEGP(c.balance)}</span>
                </div>
              ))}
            {debtors.length === 0 && (
              <div className="text-center py-6 text-xs text-slate-400">لا توجد مديونيات مستحقة</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
