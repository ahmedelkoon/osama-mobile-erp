import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Ban,
  BarChart3,
  BookOpen,
  CalendarClock,
  Clock,
  ExternalLink,
  Grid2X2,
  LayoutDashboard,
  Lock,
  LogOut,
  MessageSquare,
  Moon,
  Package,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Store,
  Sun,
  UserCog,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { APP_VERSION } from '../utils/format';
import type { NavSection } from '../types';
import type { SalesSubTab } from '../pages/SalesAndTreasuryPage';

interface LayoutProps {
  active: NavSection;
  openTabs: NavSection[];
  posTabs?: { id: string; label: string }[];
  activePosTabId?: string;
  onSelectPosTab?: (id: string) => void;
  onOpenNewPosTab?: () => void;
  onClosePosTab?: (id: string) => void;
  voucherDir?: 'in' | 'out';
  onNavigate: (s: NavSection) => void;
  onOpenSalesTab?: (sub: SalesSubTab) => void;
  onOpenVoucher?: (dir: 'in' | 'out') => void;
  onCloseTab: (s: NavSection) => void;
  onOpenSearch: () => void;
  onOpenBlacklist: () => void;
  onLockScreen?: () => void;
  darkMode: boolean;
  onToggleDark: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: {
  id: NavSection;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}[] = [
  { id: 'dashboard', label: 'الرئيسية', shortLabel: 'الرئيسية', icon: LayoutDashboard, accent: 'text-blue-600 bg-blue-500/15' },
  { id: 'pos', label: 'بيع', shortLabel: 'بيع', icon: ShoppingCart, accent: 'text-emerald-600 bg-emerald-500/15' },
  { id: 'sale_return', label: 'مرتجع البيع', shortLabel: 'مرتجع بيع', icon: Receipt, accent: 'text-rose-600 bg-rose-500/15' },
  { id: 'purchase', label: 'فاتورة الشراء', shortLabel: 'شراء', icon: Package, accent: 'text-teal-600 bg-teal-500/15' },
  { id: 'purchase_return', label: 'مرتجع الشراء', shortLabel: 'مرتجع شراء', icon: Receipt, accent: 'text-orange-600 bg-orange-500/15' },
  { id: 'repairs', label: 'مركز الصيانة', shortLabel: 'الصيانة', icon: Wrench, accent: 'text-sky-600 bg-sky-500/15' },
  { id: 'transfers', label: 'التحويلات والخزينة', shortLabel: 'الخزينة', icon: ArrowLeftRight, accent: 'text-emerald-600 bg-emerald-500/15' },
  { id: 'installments', label: 'الأقساط والعقود', shortLabel: 'الأقساط', icon: CalendarClock, accent: 'text-violet-600 bg-violet-500/15' },
  { id: 'inventory', label: 'المخازن والنواقص', shortLabel: 'المخزون', icon: Package, accent: 'text-amber-600 bg-amber-500/15' },
  { id: 'sales', label: 'المبيعات والمشتريات', shortLabel: 'الفواتير', icon: Receipt, accent: 'text-indigo-600 bg-indigo-500/15' },
  { id: 'customers', label: 'العملاء والموردين', shortLabel: 'الحسابات', icon: Users, accent: 'text-blue-600 bg-blue-500/15' },
  { id: 'storefront', label: 'ستور المحل أونلاين', shortLabel: 'الستور', icon: Store, accent: 'text-teal-600 bg-teal-500/15' },
  { id: 'staff', label: 'الموظفين والعمولات', shortLabel: 'الموظفين', icon: UserCog, accent: 'text-purple-600 bg-purple-500/15' },
  { id: 'reports', label: 'التقارير والتحليلات', shortLabel: 'التقارير', icon: BarChart3, accent: 'text-cyan-600 bg-cyan-500/15' },
  { id: 'whatsapp_inbox', label: 'صندوق وارد واتساب', shortLabel: 'واتساب', icon: MessageSquare, accent: 'text-emerald-600 bg-emerald-500/15' },
  { id: 'adhkar', label: 'الأذكار اليومية', shortLabel: 'الأذكار', icon: BookOpen, accent: 'text-emerald-700 bg-emerald-500/15' },
  { id: 'settings', label: 'الإعدادات والسياسات', shortLabel: 'الإدارة', icon: Settings, accent: 'text-slate-500 bg-slate-500/15' },
];

const MOBILE_PRIMARY_TABS: NavSection[] = ['dashboard', 'pos', 'repairs', 'inventory'];

function formatLiveClock(d: Date) {
  try {
    const time = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d);
    const date = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(d);
    const hour = d.getHours();
    const greeting = hour < 12 ? 'صباح الخير' : hour < 17 ? 'مساء الخير' : 'مساء الخير';
    return { time, date, greeting };
  } catch {
    return { time: d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }), date: d.toISOString().slice(0, 10), greeting: 'أهلاً بك' };
  }
}

export function Layout({
  active,
  openTabs,
  posTabs = [],
  activePosTabId = 'pos-1',
  onSelectPosTab,
  onOpenNewPosTab,
  onClosePosTab,
  voucherDir,
  onNavigate,
  onOpenSalesTab,
  onOpenVoucher,
  onCloseTab,
  onOpenSearch,
  onOpenBlacklist,
  onLockScreen,
  darkMode,
  onToggleDark,
  children,
}: LayoutProps) {
  const {
    user,
    isOwner,
    workspaceOwnerId,
    currentAppUser,
    allowedTabs,
    authNotice,
    clearAuthNotice,
    signOut,
    pushToast,
    products,
    repairs,
    customers,
    settings,
    toasts,
  } = useStore();

  const safeSignOut = () => {
    try {
      const draftKey = workspaceOwnerId ? `osama_pos_open_draft_v1_${workspaceOwnerId}` : '';
      if (draftKey) {
        const raw = localStorage.getItem(draftKey);
        if (raw) {
          const parsed = JSON.parse(raw) as { cart?: unknown[]; note?: string };
          if (Array.isArray(parsed.cart) && parsed.cart.length > 0) {
            pushToast(
              'لا يمكن تسجيل الخروج وهناك فاتورة مفتوحة غير محفوظة في شاشة البيع! احفظ الفاتورة أو احذفها أولاً.',
              'warning'
            );
            return;
          }
        }
      }
    } catch {
      // ignore parse errors
    }
    void signOut();
  };

  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  const clock = formatLiveClock(now);

  const blacklistCount = customers.filter((c) => c.blacklisted).length;
  const lowStockCount = products.filter((p) => p.qty <= p.minQty).length;
  const openRepairsCount = repairs.filter((r) => !['delivered', 'cancelled', 'cannot_repair'].includes(r.status)).length;

  const repairsEnabled = settings.businessModules?.repairs ?? true;
  const visibleNavItems = NAV_ITEMS.filter((i) => (allowedTabs.includes(i.id) || i.id === 'adhkar') && (i.id !== 'repairs' || repairsEnabled));
  const visibleMobilePrimary = MOBILE_PRIMARY_TABS.filter((id) => allowedTabs.includes(id) && (id !== 'repairs' || repairsEnabled));
  const isSecondaryActive = !visibleMobilePrimary.includes(active);

  const displayName = currentAppUser
    ? currentAppUser.displayName
    : user?.displayName || 'مدير المؤسسة';
  const roleSubtitle = isOwner
    ? 'مالك ومدير النظام'
    : currentAppUser
    ? `${
        currentAppUser.role === 'manager'
          ? 'مشرف'
          : currentAppUser.role === 'cashier'
          ? 'كاشير'
          : currentAppUser.role === 'technician'
          ? 'فني صيانة'
          : 'مشاهد'
      } • @${currentAppUser.username}`
    : 'متصل';

  const storeHref = workspaceOwnerId
    ? `/store?shop=${encodeURIComponent(workspaceOwnerId)}`
    : '/store';

  const activeMeta = NAV_ITEMS.find((i) => i.id === active && (i.id !== 'repairs' || repairsEnabled));

  return (
    <div className="min-h-[100dvh] w-full flex flex-col overflow-x-clip bg-[#f4f7fb] dark:bg-[#070d19] text-slate-900 dark:text-slate-100">
      {/* ===================================================================== */}
      {/* UNIFIED MODERN TOP BAR                                                */}
      {/* ===================================================================== */}
      <header className="no-print sticky top-0 z-30 bg-white/95 dark:bg-[#0b1324]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 lg:px-5 h-14 lg:h-[60px] flex items-center justify-between gap-2 shadow-[0_1px_8px_rgba(15,23,42,0.04)]">
        {/* Right: Brand + Greeting + Active Page */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onNavigate(allowedTabs[0] || 'dashboard')}
            className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center shadow-md shadow-blue-600/25 shrink-0"
            title={settings.shopName}
          >
            <Smartphone className="w-4 h-4 text-white" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="font-black text-sm lg:text-base text-slate-900 dark:text-white truncate leading-tight">
                {activeMeta?.shortLabel || settings.shopName}
              </h1>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 text-[11px] font-extrabold border border-blue-200/70 dark:border-blue-800/60 shrink-0 max-w-[160px] truncate">
                {settings.shopName}
              </span>
            </div>
            <p className="hidden sm:block text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {clock.greeting}، {displayName} • {roleSubtitle}
            </p>
          </div>
        </div>

        {/* Center/Left: Quick Shortcuts + Search + Live Clock + Controls */}
        <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
          {allowedTabs.includes('sales') && onOpenSalesTab && (
            <div className="hidden md:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onOpenSalesTab('sales_return')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-200/80 dark:border-rose-500/25 text-xs font-extrabold transition"
                title="مرتجع مبيعات"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>مرتجع</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenSalesTab('purchases')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-200/80 dark:border-amber-500/25 text-xs font-extrabold transition"
                title="فواتير المشتريات"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>مشتريات</span>
              </button>
            </div>
          )}

          {/* Global Search */}
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex items-center gap-2 p-2 lg:px-3 lg:py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold border border-slate-200 dark:border-slate-700 transition"
            title="بحث شامل أو IMEI (Ctrl+K)"
            aria-label="بحث شامل"
          >
            <Search className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span className="hidden lg:inline">بحث</span>
            <kbd className="hidden xl:inline px-1.5 py-0.5 text-[10px] rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono">
              Ctrl+K
            </kbd>
          </button>

          {/* Live Clock Pill (xl+) */}
          <div className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 text-[11px] font-bold text-slate-600 dark:text-slate-300">
            <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="font-mono tabular-nums">{clock.time}</span>
            <span className="text-slate-300 dark:text-slate-600">|</span>
            <span>{clock.date}</span>
          </div>

          {/* Public Store Link (sm+) */}
          <a
            href={storeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:flex items-center gap-1.5 p-2 lg:px-2.5 lg:py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs font-extrabold border border-emerald-200 dark:border-emerald-500/25 transition"
            title="فتح رابط المتجر العام للعملاء"
          >
            <Store className="w-4 h-4" />
            <span className="hidden 2xl:inline">المتجر</span>
          </a>

          {/* Blacklist */}
          {allowedTabs.includes('customers') && (
            <button
              type="button"
              onClick={onOpenBlacklist}
              className="relative flex items-center gap-1.5 p-2 lg:px-2.5 lg:py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-extrabold border border-rose-200 dark:border-rose-500/25 transition"
              title="قائمة البلاك ليست"
              aria-label="قائمة البلاك ليست"
            >
              <Ban className="w-4 h-4" />
              {blacklistCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] leading-none tabular-nums">
                  {blacklistCount}
                </span>
              )}
            </button>
          )}

          {/* Dark Mode Toggle */}
          <button
            type="button"
            onClick={onToggleDark}
            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 border border-slate-200 dark:border-slate-700/70 transition"
            title={darkMode ? 'تبديل للوضع الفاتح' : 'تبديل للوضع الداكن'}
            aria-label={darkMode ? 'تبديل للوضع الفاتح' : 'تبديل للوضع الداكن'}
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Slim Open-Tabs Bar (responsive mobile & desktop, shown only when >1 tab is open) */}
      {(openTabs.length > 1 || (active === 'pos' && Boolean(posTabs?.length))) && (
        <div className="no-print flex items-center gap-1 px-2.5 lg:px-4 py-1 bg-slate-100/90 dark:bg-[#091122] border-b border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar">
          {openTabs.map((tabId) => {
            const meta = NAV_ITEMS.find((i) => i.id === tabId);
            if (!meta) return null;
            const Icon = meta.icon;
            const isCurrent = active === tabId;
            if (tabId === 'pos') {
              return (
                <React.Fragment key="pos-tabs">
                  {(posTabs || [{ id: 'pos-1', label: 'فاتورة جديدة' }]).map((posTab) => (
                    <div
                      key={posTab.id}
                      onClick={() => onSelectPosTab?.(posTab.id)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer select-none transition shrink-0 max-w-48 ${
                        isCurrent && activePosTabId === posTab.id
                          ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-700/60 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-slate-800/60 border border-transparent'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{posTab.label}</span>
                      <button type="button" onClick={(e) => { e.stopPropagation(); onClosePosTab?.(posTab.id); }} className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-rose-500 transition" title="إغلاق الفاتورة" aria-label="إغلاق الفاتورة"><X className="w-3 h-3" /></button>
                    </div>
                  ))}
                  <button type="button" onClick={onOpenNewPosTab} className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shrink-0" title="فتح فاتورة بيع جديدة" aria-label="فتح فاتورة بيع جديدة"><Plus className="w-4 h-4" /></button>
                </React.Fragment>
              );
            }
            return (
              <div
                key={tabId}
                onClick={() => onNavigate(tabId)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer select-none transition shrink-0 ${
                  isCurrent
                    ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-700/60 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-slate-800/60 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{meta.shortLabel}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tabId);
                  }}
                  className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-rose-500 transition"
                  title={`إغلاق ${meta.shortLabel}`}
                  aria-label={`إغلاق ${meta.shortLabel}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* ================= NOTICES & NEW SHOP BANNER ================= */}
      {(authNotice || (isOwner && products.length === 0)) && (
        <div className="no-print px-2.5 sm:px-3.5 lg:px-5 pt-2.5 space-y-2 w-full">
          {authNotice && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-semibold"
            >
              <span>{authNotice.message}</span>
              <div className="flex items-center gap-2">
                {authNotice.needsExternalBrowser && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in Browser to Sign In
                  </a>
                )}
                <button onClick={clearAuthNotice} className="p-1 hover:opacity-75">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {isOwner && products.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs">
              <span className="font-semibold text-blue-700 dark:text-blue-300">
                مرحباً بك! حساب المحل الجديد جاهز وفارغ تماماً — ابدأ بضبط اسم المحل وأرقامك من الإعدادات ثم أضف أصنافك أو استوردها من Excel.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold transition"
                >
                  بيانات المحل
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition"
                >
                  إضافة / استيراد الأصناف
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= MAIN WORKSPACE ================= */}
      <main className="flex-1 w-full min-w-0 p-2 sm:p-3 lg:p-4 pb-[calc(5.2rem+env(safe-area-inset-bottom))] lg:pb-28">
        {children}
      </main>

      {/* ===================================================================== */}
      {/* UNIFIED DESKTOP BOTTOM ICON DOCK + STATUS FOOTER (lg+)                */}
      {/* ===================================================================== */}
      <footer className="no-print hidden lg:block fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#0b1324]/95 backdrop-blur-lg border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_20px_rgba(15,23,42,0.06)]">
        {/* Icon Dock Strip — justify-start avoids clipping right-side RTL items on overflow */}
        <div className="w-full px-3 py-1.5 flex items-center justify-start gap-1 overflow-x-auto no-scrollbar">
          {visibleNavItems
            .filter((it) => it.id !== 'voucher')
            .map((item) => {
              const Icon = item.icon;
              const isCurrent = active === item.id;
              const badge =
                item.id === 'inventory' && lowStockCount > 0
                  ? lowStockCount
                  : item.id === 'repairs' && openRepairsCount > 0
                  ? openRepairsCount
                  : null;
              return (
                <React.Fragment key={item.id}>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`relative flex flex-col items-center justify-center min-w-[68px] px-2 py-1.5 rounded-xl transition-all shrink-0 ${
                      isCurrent
                        ? 'bg-blue-600 text-white shadow-md shadow-blue-600/25 -translate-y-0.5'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-blue-600 dark:hover:text-blue-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="text-[11px] font-extrabold mt-0.5 whitespace-nowrap">
                      {item.shortLabel}
                    </span>
                    {badge !== null && (
                      <span
                        className={`absolute top-0.5 left-1.5 min-w-[15px] h-[15px] px-1 rounded-full text-[10px] font-black flex items-center justify-center tabular-nums ${
                          isCurrent
                            ? 'bg-white text-blue-700'
                            : item.id === 'inventory'
                            ? 'bg-rose-500 text-white'
                            : 'bg-blue-600 text-white'
                        }`}
                      >
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </button>
                  {item.id === 'pos' && onOpenVoucher && (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenVoucher('in')}
                        className={`relative flex flex-col items-center justify-center min-w-[64px] px-2 py-1.5 rounded-xl transition-all shrink-0 ${
                          active === 'voucher' && voucherDir !== 'out'
                            ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/25 -translate-y-0.5'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:text-emerald-600 dark:hover:text-emerald-400'
                        }`}
                      >
                        <ArrowLeftRight className="w-4 h-4" />
                        <span className="text-[11px] font-extrabold mt-0.5 whitespace-nowrap">قبض</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenVoucher('out')}
                        className={`relative flex flex-col items-center justify-center min-w-[64px] px-2 py-1.5 rounded-xl transition-all shrink-0 ${
                          active === 'voucher' && voucherDir === 'out'
                            ? 'bg-rose-600 text-white shadow-md shadow-rose-600/25 -translate-y-0.5'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-400'
                        }`}
                      >
                        <ArrowLeftRight className="w-4 h-4" />
                        <span className="text-[11px] font-extrabold mt-0.5 whitespace-nowrap">صرف</span>
                      </button>
                    </>
                  )}
                </React.Fragment>
              );
            })}

          <div className="h-8 w-px bg-slate-200 dark:bg-slate-800 mx-1 shrink-0" />

          {onLockScreen && (
            <button
              type="button"
              onClick={onLockScreen}
              className="flex flex-col items-center justify-center min-w-[58px] px-2 py-1.5 rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/15 transition shrink-0"
              title="قفل الشاشة السريع (Ctrl+L)"
            >
              <Lock className="w-4 h-4" />
              <span className="text-[11px] font-extrabold mt-0.5 whitespace-nowrap">قفل</span>
            </button>
          )}

          <button
            type="button"
            onClick={safeSignOut}
            className="flex flex-col items-center justify-center min-w-[60px] px-2 py-1.5 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition shrink-0"
            title="تسجيل الخروج"
          >
            <LogOut className="w-4 h-4" />
            <span className="text-[11px] font-extrabold mt-0.5 whitespace-nowrap">خروج</span>
          </button>
        </div>

        {/* Slim Status Bar */}
        <div className="bg-slate-50 dark:bg-[#070d19] border-t border-slate-200/80 dark:border-slate-800/80 px-4 py-1 flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              متصل • قاعدة البيانات: نشطة
            </span>
            <span>•</span>
            <span>Ctrl+K بحث سريع</span>
            <span>•</span>
            <span>F4–F12 اختصارات الكاشير</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[11px] font-black text-slate-600 dark:text-slate-300 font-mono">
              {APP_VERSION}
            </span>
            <span>•</span>
            <span>{displayName} ({roleSubtitle})</span>
            <span>•</span>
            <span>{clock.date}</span>
          </div>
        </div>
      </footer>

      {/* ================= MOBILE BOTTOM NAVIGATION BAR (< lg) ================= */}
      <nav
        aria-label="التنقل السريع للموبايل"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 backdrop-blur-lg px-2 pt-1 pb-[max(0.45rem,env(safe-area-inset-bottom))] shadow-[0_-4px_24px_rgba(0,0,0,0.16)] bg-white/95 dark:bg-[#0b1324]/95 border-t border-slate-200 dark:border-slate-800"
      >
        <div
          className="grid gap-1 w-full"
          style={{ gridTemplateColumns: `repeat(${visibleMobilePrimary.length + 1}, minmax(0, 1fr))` }}
        >
          {visibleMobilePrimary.map((id) => {
            const item = NAV_ITEMS.find((n) => n.id === id)!;
            const Icon = item.icon;
            const isCurrent = active === id && !mobileMoreOpen;
            const badge =
              id === 'repairs' && openRepairsCount > 0
                ? openRepairsCount
                : id === 'inventory' && lowStockCount > 0
                ? lowStockCount
                : null;
            return (
              <button
                key={id}
                onClick={() => {
                  setMobileMoreOpen(false);
                  onNavigate(id);
                }}
                className={`relative flex flex-col items-center justify-center py-1.5 rounded-xl transition ${
                  isCurrent
                    ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
                <span className="text-[11px] font-extrabold mt-0.5 leading-tight">
                  {item.shortLabel}
                </span>
                {badge !== null && (
                  <span
                    className={`absolute top-0.5 left-2 min-w-[15px] h-[15px] px-1 rounded-full text-[10px] font-black flex items-center justify-center tabular-nums ${
                      isCurrent
                        ? 'bg-white text-blue-700'
                        : id === 'inventory'
                        ? 'bg-rose-500 text-white'
                        : 'bg-blue-600 text-white'
                    }`}
                  >
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </button>
            );
          })}

          <button
            onClick={() => setMobileMoreOpen((v) => !v)}
            className={`relative flex flex-col items-center justify-center py-1.5 rounded-xl transition ${
              mobileMoreOpen || isSecondaryActive
                ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Grid2X2 className="w-[18px] h-[18px]" />
            <span className="text-[11px] font-extrabold mt-0.5 leading-tight">المزيد</span>
          </button>
        </div>
      </nav>

      {/* ================= MOBILE "MORE" BOTTOM SHEET APP LAUNCHER ================= */}
      {mobileMoreOpen && (
        <div className="no-print lg:hidden fixed inset-0 z-50 flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm"
            onClick={() => setMobileMoreOpen(false)}
          />
          <div className="relative z-10 bg-white dark:bg-[#0e172a] rounded-t-3xl border-t border-slate-200 dark:border-slate-700 p-5 pb-8 max-h-[84vh] overflow-y-auto shadow-2xl space-y-4">
            <div className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto" />
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-black text-base">كل أقسام {settings.shopName}</h2>
                <p className="text-[11px] text-slate-500">اختر القسم المطلوب</p>
              </div>
              <button
                onClick={() => setMobileMoreOpen(false)}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {onOpenVoucher && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenVoucher('in');
                      setMobileMoreOpen(false);
                    }}
                    className="p-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 flex flex-col items-center text-center gap-2 transition"
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center text-white bg-emerald-600">
                      <ArrowLeftRight className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-extrabold leading-tight">سند قبض</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenVoucher('out');
                      setMobileMoreOpen(false);
                    }}
                    className="p-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 flex flex-col items-center text-center gap-2 transition"
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center text-white bg-rose-600">
                      <ArrowLeftRight className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-extrabold leading-tight">سند صرف</span>
                  </button>
                </>
              )}
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isCurrent = active === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      onNavigate(item.id);
                      setMobileMoreOpen(false);
                    }}
                    className={`p-3 rounded-2xl border flex flex-col items-center text-center gap-2 transition ${
                      isCurrent
                        ? 'border-blue-500 bg-blue-500/10 shadow-sm'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${item.accent}`}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-extrabold leading-tight">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Mobile Account Box inside Sheet */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-100 dark:bg-slate-800/80">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-blue-600 text-white font-bold flex items-center justify-center text-xs shrink-0">
                    {displayName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{displayName}</div>
                    <div className="text-[10px] text-emerald-500 font-semibold truncate">{roleSubtitle}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onLockScreen && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        onLockScreen();
                      }}
                      className="px-2.5 py-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 text-xs font-bold flex items-center gap-1 shrink-0"
                    >
                      <Lock className="w-4 h-4" /> قفل
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setMobileMoreOpen(false);
                      safeSignOut();
                    }}
                    className="px-3 py-2 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-bold flex items-center gap-1 shrink-0"
                  >
                    <LogOut className="w-4 h-4" /> خروج
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= FLOATING TOASTS ================= */}
      <div className="no-print fixed left-3 right-3 lg:right-auto lg:left-4 z-50 space-y-2 lg:max-w-sm bottom-20 lg:bottom-24">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-xl shadow-xl text-xs font-bold border backdrop-blur-md ${
              t.tone === 'success'
                ? 'bg-emerald-950/95 text-emerald-200 border-emerald-500/40'
                : t.tone === 'error'
                ? 'bg-rose-950/95 text-rose-200 border-rose-500/40'
                : t.tone === 'warning'
                ? 'bg-amber-950/95 text-amber-200 border-amber-500/40'
                : 'bg-slate-900/95 text-slate-100 border-slate-700'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
