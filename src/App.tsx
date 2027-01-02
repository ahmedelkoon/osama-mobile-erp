import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Lock, Smartphone } from 'lucide-react';
import { StoreProvider, useStore } from './context/StoreContext';
import { Layout } from './components/Layout';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { ScreenLockOverlay } from './components/ScreenLockOverlay';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import type { SalesSubTab } from './pages/SalesAndTreasuryPage';
import type { VoucherDirection } from './pages/VoucherPage';
import { AdhkarReminderToast } from './components/AdhkarReminderToast';

const PublicStorePage = lazy(() =>
  import('./pages/PublicStorePage').then((m) => ({ default: m.PublicStorePage }))
);
const PosPage = lazy(() => import('./pages/PosPage').then((m) => ({ default: m.PosPage })));
const RepairsPage = lazy(() =>
  import('./pages/RepairsPage').then((m) => ({ default: m.RepairsPage }))
);
const InstallmentsPage = lazy(() =>
  import('./pages/InstallmentsPage').then((m) => ({ default: m.InstallmentsPage }))
);
const InventoryAndStorePage = lazy(() =>
  import('./pages/InventoryAndStorePage').then((m) => ({ default: m.InventoryAndStorePage }))
);
const SalesAndTreasuryPage = lazy(() =>
  import('./pages/SalesAndTreasuryPage').then((m) => ({ default: m.SalesAndTreasuryPage }))
);
const CustomersAndStaffPage = lazy(() =>
  import('./pages/CustomersAndStaffPage').then((m) => ({ default: m.CustomersAndStaffPage }))
);
const ReportsAndSettingsPage = lazy(() =>
  import('./pages/ReportsAndSettingsPage').then((m) => ({ default: m.ReportsAndSettingsPage }))
);
const VoucherPage = lazy(() =>
  import('./pages/VoucherPage').then((m) => ({ default: m.VoucherPage }))
);
const TradePosPage = lazy(() =>
  import('./pages/TradePosPage').then((m) => ({ default: m.TradePosPage }))
);
const WhatsAppInboxPage = lazy(() =>
  import('./pages/WhatsAppInboxPage').then((m) => ({ default: m.WhatsAppInboxPage }))
);
const AdhkarPage = lazy(() =>
  import('./pages/AdhkarPage').then((m) => ({ default: m.AdhkarPage }))
);

function LazyPageFallback() {
  return (
    <div className="min-h-[240px] flex items-center justify-center text-xs font-extrabold text-slate-400">
      جاري تحميل الشاشة...
    </div>
  );
}
import {
  DEFAULT_ADHKAR_CONFIG,
  getAdhkarStorageKey,
  normalizeAdhkarConfig,
  pickNextDhikr,
  type AdhkarConfig,
  type AdhkarItemWithGroup,
} from './utils/adhkar';
import {
  getNextPosTabKey,
  getPosDraftStorageKey,
  getPosTabLabel,
  insertNextPosTab,
  isPosTabKey,
  type PosTabSummary,
} from './utils/posTabs';
import type { NavSection } from './types';

function isPublicStoreRoute(): boolean {
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  return path === '/store' || path.startsWith('/store/') || hash === '#/store';
}

function loadInitialDarkMode(): boolean {
  try {
    const saved = localStorage.getItem('erp_dark_mode_v1');
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // ignore
  }
  return false;
}

function AppShell() {
  const { user, workspaceOwnerId, isOwner, currentAppUser, authLoading, settings, ownerPinHash, ownerPinSalt, allowedTabs, signOut } = useStore();
  const [routeMode, setRouteMode] = useState<'erp' | 'store'>(() =>
    isPublicStoreRoute() ? 'store' : 'erp'
  );
  const [active, setActive] = useState<string>('dashboard');
  const [openTabs, setOpenTabs] = useState<string[]>(['dashboard']);
  const [posTabSummaries, setPosTabSummaries] = useState<Record<string, PosTabSummary>>({});
  const handlePosDraftSummaryChange = useCallback((tabKey: string, summary: PosTabSummary) => {
    setPosTabSummaries((prev) => {
      const cur = prev[tabKey];
      if (
        cur &&
        cur.customerName === summary.customerName &&
        cur.itemCount === summary.itemCount &&
        cur.hasContent === summary.hasContent
      ) {
        return prev;
      }
      return { ...prev, [tabKey]: summary };
    });
  }, []);
  const [salesSubTab, setSalesSubTab] = useState<SalesSubTab>('sales');
  const [voucherDir, setVoucherDir] = useState<VoucherDirection>('in');
  const [searchOpen, setSearchOpen] = useState(false);
  const [blacklistJump, setBlacklistJump] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(loadInitialDarkMode);

  // Auto-Lock on Inactivity + Quick PIN Lock Screen state
  const [screenLocked, setScreenLocked] = useState(false);
  const [lockedAtIso, setLockedAtIso] = useState<string>('');
  const [idleWarnSecondsLeft, setIdleWarnSecondsLeft] = useState<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const lockSessionKey = user ? `erp_screen_locked_${user.uid}` : '';

  const lockScreenNow = useCallback(() => {
    const now = new Date().toISOString();
    setLockedAtIso(now);
    setIdleWarnSecondsLeft(null);
    setScreenLocked(true);
    if (lockSessionKey) {
      try {
        localStorage.setItem(lockSessionKey, now);
      } catch {
        // ignore
      }
    }
  }, [lockSessionKey]);

  const unlockScreenNow = useCallback(() => {
    lastActivityRef.current = Date.now();
    setScreenLocked(false);
    setIdleWarnSecondsLeft(null);
    if (lockSessionKey) {
      try {
        localStorage.removeItem(lockSessionKey);
        localStorage.removeItem(`erp_pin_attempts_${user?.uid || ''}`);
      } catch {
        // ignore
      }
    }
  }, [lockSessionKey, user?.uid]);

  const handleSwitchUserFromLock = useCallback(() => {
    try {
      const ownerKey = workspaceOwnerId || user?.uid || '';
      const rawDraft = ownerKey ? localStorage.getItem(`osama_pos_open_draft_v1_${ownerKey}`) : null;
      if (rawDraft) {
        const parsed = JSON.parse(rawDraft);
        if (parsed && Array.isArray(parsed.cart) && parsed.cart.length > 0) {
          const ok = window.confirm(
            'توجد فاتورة مفتوحة غير محفوظة في شاشة البيع. سيتم الاحتفاظ بمسودتها محلياً، هل تريد تبديل المستخدم الآن؟'
          );
          if (!ok) return;
        }
      }
    } catch {
      // ignore parse errors
    }
    if (lockSessionKey) {
      try {
        localStorage.removeItem(lockSessionKey);
      } catch {
        // ignore
      }
    }
    setScreenLocked(false);
    setIdleWarnSecondsLeft(null);
    void signOut();
  }, [lockSessionKey, signOut, workspaceOwnerId, user?.uid]);

  // Restore lock state across browser refreshes and new tabs (synced via localStorage)
  useEffect(() => {
    if (!user || routeMode === 'store') {
      setScreenLocked(false);
      setIdleWarnSecondsLeft(null);
      return;
    }
    const key = `erp_screen_locked_${user.uid}`;
    lastActivityRef.current = Date.now();
    const syncFromStorage = () => {
      try {
        const savedLock = localStorage.getItem(key);
        if (savedLock) {
          setLockedAtIso(savedLock);
          setScreenLocked(true);
        } else {
          setScreenLocked(false);
        }
      } catch {
        setScreenLocked(false);
      }
    };
    syncFromStorage();
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) syncFromStorage();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [user?.uid, routeMode]);

  // Idle Detection (mouse, keyboard, touch, scroll, visibility wake)
  const autoLockMinutes = settings.autoLockEnabled ? Number(settings.autoLockMinutes ?? 0) : 0;
  const autoLockWarnSec = Math.max(15, Math.min(120, Number(settings.autoLockWarnSeconds ?? 60) || 60));

  useEffect(() => {
    if (!user || routeMode === 'store' || autoLockMinutes <= 0 || screenLocked) {
      setIdleWarnSecondsLeft(null);
      return;
    }

    lastActivityRef.current = Date.now();
    const timeoutMs = autoLockMinutes * 60 * 1000;
    const warnThresholdSec = Math.min(
      autoLockWarnSec,
      Math.max(15, Math.floor((autoLockMinutes * 60) / 2))
    );

    let lastRecorded = Date.now();
    const markActivity = () => {
      const now = Date.now();
      if (now - lastRecorded >= 800) {
        lastRecorded = now;
        lastActivityRef.current = now;
        setIdleWarnSecondsLeft((prev) => (prev !== null ? null : prev));
      }
    };

    const checkIdle = () => {
      const elapsedMs = Date.now() - lastActivityRef.current;
      const remainingMs = timeoutMs - elapsedMs;
      if (remainingMs <= 0) {
        lockScreenNow();
        return;
      }
      const remainingSec = Math.ceil(remainingMs / 1000);
      if (remainingSec <= warnThresholdSec) {
        setIdleWarnSecondsLeft(remainingSec);
      } else {
        setIdleWarnSecondsLeft((prev) => (prev !== null ? null : prev));
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };

    const activityEvents: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'pointerdown',
      'wheel',
    ];
    activityEvents.forEach((ev) => window.addEventListener(ev, markActivity, { passive: true }));
    window.addEventListener('scroll', markActivity, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onVisibility);

    const timer = window.setInterval(checkIdle, 1000);

    return () => {
      window.clearInterval(timer);
      activityEvents.forEach((ev) => window.removeEventListener(ev, markActivity));
      window.removeEventListener('scroll', markActivity, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [user, routeMode, autoLockMinutes, autoLockWarnSec, screenLocked, lockScreenNow]);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('erp_dark_mode_v1', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    const onPop = () => {
      setRouteMode(isPublicStoreRoute() ? 'store' : 'erp');
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onPop);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    const scale = settings.fontScale || 100;
    document.documentElement.style.fontSize = `${Math.min(125, Math.max(85, scale))}%`;
  }, [settings.fontScale]);

  useEffect(() => {
    if (user && settings.shopName) {
      document.title = `${settings.shopName} | نظام الإدارة ونقاط البيع`;
    } else {
      document.title = 'نظام إدارة محلات الهاتف المحمول | المحاسبة ونقاط البيع والصيانة';
    }
  }, [user, settings.shopName]);

  const adhkarStorageKey = getAdhkarStorageKey(workspaceOwnerId || '');
  const [adhkarConfig, setAdhkarConfig] = useState<AdhkarConfig>(DEFAULT_ADHKAR_CONFIG);
  const adhkarHydratedRef = useRef<string>('');
  const lastDhikrIdRef = useRef<string>('');
  const [activeDhikr, setActiveDhikr] = useState<AdhkarItemWithGroup | null>(null);
  const [dhikrShownKey, setDhikrShownKey] = useState<number>(0);
  const dhikrDismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!adhkarStorageKey || adhkarHydratedRef.current === adhkarStorageKey) return;
    adhkarHydratedRef.current = adhkarStorageKey;
    try {
      const raw = localStorage.getItem(adhkarStorageKey);
      if (raw) {
        setAdhkarConfig(normalizeAdhkarConfig(JSON.parse(raw)));
      } else {
        setAdhkarConfig(DEFAULT_ADHKAR_CONFIG);
      }
    } catch {
      setAdhkarConfig(DEFAULT_ADHKAR_CONFIG);
    }
  }, [adhkarStorageKey]);

  const updateAdhkarConfig = useCallback(
    (next: AdhkarConfig) => {
      const normalized = normalizeAdhkarConfig(next);
      setAdhkarConfig(normalized);
      try {
        localStorage.setItem(adhkarStorageKey, JSON.stringify(normalized));
      } catch {
        // ignore storage quota errors
      }
    },
    [adhkarStorageKey]
  );

  const showNextDhikr = useCallback(() => {
    const picked = pickNextDhikr(adhkarConfig, lastDhikrIdRef.current);
    if (!picked) return;
    lastDhikrIdRef.current = picked.id;
    setActiveDhikr(picked);
    setDhikrShownKey((k) => k + 1);
    if (dhikrDismissTimerRef.current) {
      window.clearTimeout(dhikrDismissTimerRef.current);
    }
    dhikrDismissTimerRef.current = window.setTimeout(() => {
      setActiveDhikr(null);
      dhikrDismissTimerRef.current = null;
    }, Math.max(3, adhkarConfig.displayDurationSeconds) * 1000);
  }, [adhkarConfig]);

  useEffect(() => {
    return () => {
      if (dhikrDismissTimerRef.current) {
        window.clearTimeout(dhikrDismissTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!user || routeMode === 'store' || screenLocked) return;
    if (!adhkarConfig.enabled || adhkarConfig.enabledIds.length === 0) return;
    const ms = Math.max(1, adhkarConfig.intervalMinutes) * 60 * 1000;
    const id = window.setInterval(() => {
      showNextDhikr();
    }, ms);
    return () => window.clearInterval(id);
  }, [user, routeMode, screenLocked, adhkarConfig.enabled, adhkarConfig.enabledIds.length, adhkarConfig.intervalMinutes, showNextDhikr]);

  const canAccessTab = (t: NavSection) =>
    t === 'adhkar' ||
    (t !== 'repairs' || (settings.businessModules?.repairs ?? true)) &&
    (allowedTabs.includes(t) ||
    (t === 'voucher' &&
      (isOwner ||
        allowedTabs.includes('transfers') ||
        allowedTabs.includes('sales') ||
        allowedTabs.includes('customers'))) ||
    ((t === 'sale_return' || t === 'purchase' || t === 'purchase_return') &&
      (isOwner ||
        allowedTabs.includes('sales') ||
        allowedTabs.includes('pos') ||
        allowedTabs.includes('inventory'))));

  useEffect(() => {
    const canAccessKey = (key: string) => canAccessTab(isPosTabKey(key) ? 'pos' : (key as NavSection));
    if (user && !canAccessKey(active)) {
      const fallback = allowedTabs.find((tab) => tab !== 'repairs' || (settings.businessModules?.repairs ?? true)) || 'dashboard';
      setActive(fallback);
      setOpenTabs([fallback]);
    } else if (user) {
      setOpenTabs((prev) => {
        const filtered = prev.filter((t) => canAccessKey(t));
        if (!filtered.includes(active)) filtered.push(active);
        return filtered.length ? filtered : [active];
      });
    }
  }, [user, allowedTabs, active, isOwner, settings.businessModules?.repairs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!user || routeMode === 'store' || screenLocked) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        lockScreenNow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user, routeMode, screenLocked, lockScreenNow]);

  const openPublicStore = () => {
    window.history.pushState({}, '', '/store');
    setRouteMode('store');
  };

  const openErpLogin = () => {
    window.history.pushState({}, '', '/');
    setRouteMode('erp');
  };

  const navigate = (s: NavSection) => {
    if (!canAccessTab(s)) {
      // Never fail silently (dead repair/settings shortcuts): tell the
      // user this section is not enabled for their account.
      window.alert('هذا القسم غير متاح لحسابك. اطلب تفعيله من مدير المؤسسة.');
      return;
    }
    setBlacklistJump(false);
    setOpenTabs((prev) => (prev.includes(s) ? prev : [...prev, s]));
    setActive(s);
  };

  const posTabsStorageKey = workspaceOwnerId ? `osama_open_pos_tabs_v1_${workspaceOwnerId}` : '';
  const posTabsHydratedRef = useRef<string>('');

  useEffect(() => {
    if (!user || routeMode === 'store') return;
    if (!posTabsStorageKey || posTabsHydratedRef.current === posTabsStorageKey) return;
    posTabsHydratedRef.current = posTabsStorageKey;
    if (!canAccessTab('pos')) return;
    try {
      const raw = localStorage.getItem(posTabsStorageKey);
      if (!raw) return;
      const savedTabs = JSON.parse(raw);
      if (!Array.isArray(savedTabs) || savedTabs.length === 0) return;
      const validExtra = savedTabs.filter(
        (t): t is string => typeof t === 'string' && /^pos:\d+$/.test(t)
      );
      if (validExtra.length > 0) {
        setOpenTabs((prev) => {
          const next = [...prev];
          if (!next.includes('pos')) next.push('pos');
          for (const extra of validExtra) {
            if (!next.includes(extra)) next.push(extra);
          }
          return next;
        });
      }
    } catch {
      // ignore corrupted saved tab list
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, routeMode, posTabsStorageKey, allowedTabs]);

  useEffect(() => {
    if (!posTabsStorageKey || posTabsHydratedRef.current !== posTabsStorageKey) return;
    try {
      const extraPosTabs = openTabs.filter((t) => /^pos:\d+$/.test(t));
      if (extraPosTabs.length === 0) {
        localStorage.removeItem(posTabsStorageKey);
      } else {
        localStorage.setItem(posTabsStorageKey, JSON.stringify(extraPosTabs));
      }
    } catch {
      // ignore storage quota errors
    }
  }, [posTabsStorageKey, openTabs]);

  const posTabCount = useMemo(() => openTabs.filter((t) => isPosTabKey(t)).length, [openTabs]);
  const tabLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const tabKey of openTabs) {
      if (isPosTabKey(tabKey)) {
        labels[tabKey] = getPosTabLabel(tabKey, posTabSummaries[tabKey], posTabCount);
      }
    }
    return labels;
  }, [openTabs, posTabSummaries, posTabCount]);

  const selectTab = (tabKey: string) => {
    if (isPosTabKey(tabKey)) {
      if (!canAccessTab('pos')) {
        window.alert('هذا القسم غير متاح لحسابك. اطلب تفعيله من مدير المؤسسة.');
        return;
      }
      setBlacklistJump(false);
      setOpenTabs((prev) => (prev.includes(tabKey) ? prev : [...prev, tabKey]));
      setActive(tabKey);
      return;
    }
    navigate(tabKey as NavSection);
  };

  const addNewPosTab = () => {
    if (!canAccessTab('pos')) {
      window.alert('هذا القسم غير متاح لحسابك. اطلب تفعيله من مدير المؤسسة.');
      return;
    }
    setBlacklistJump(false);
    setOpenTabs((prev) => {
      const nextKey = getNextPosTabKey(prev);
      setActive(nextKey);
      return insertNextPosTab(prev, nextKey);
    });
  };

  const closeTab = useCallback(
    (s: string) => {
      const isPos = isPosTabKey(s);
      if (openTabs.length <= 1 && !isPos) return;
      if (isPos && posTabSummaries[s]?.hasContent) {
        const ok = window.confirm('سيتم إلغاء الفاتورة غير المحفوظة نهائياً. متابعة؟');
        if (!ok) return;
        const draftStorageKey = getPosDraftStorageKey(workspaceOwnerId || '', s);
        if (draftStorageKey) {
          try {
            localStorage.removeItem(draftStorageKey);
          } catch {
            // ignore storage errors
          }
        }
        setPosTabSummaries((prev) => {
          if (!(s in prev)) return prev;
          const next = { ...prev };
          delete next[s];
          return next;
        });
      }
      setOpenTabs((prev) => {
        if (prev.length <= 1) {
          if (isPos) {
            const replacement = getNextPosTabKey(prev);
            setActive(replacement);
            return [replacement];
          }
          return prev;
        }
        const idx = prev.indexOf(s);
        const next = prev.filter((t) => t !== s);
        if (active === s) {
          setActive(next[Math.max(0, idx - 1)] || next[0]);
        }
        return next;
      });
    },
    [active, openTabs.length, posTabSummaries, workspaceOwnerId]
  );

  // Escape closes the active workspace tab, but never steals Escape from form controls.
  useEffect(() => {
    if (!user || routeMode === 'store' || screenLocked) return;
    const handleWorkspaceEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName))
      ) return;
      closeTab(active);
    };
    window.addEventListener('keydown', handleWorkspaceEscape);
    return () => window.removeEventListener('keydown', handleWorkspaceEscape);
  }, [user, routeMode, screenLocked, active, closeTab]);

  // Dedicated public customer storefront route (no login required, shows only customer-safe catalog)
  if (routeMode === 'store') {
    return (
      <Suspense fallback={<LazyPageFallback />}>
        <PublicStorePage onGoToLogin={openErpLogin} />
      </Suspense>
    );
  }

  // Strict authentication gate: show ONLY loading or LoginPage until authenticated
  if (authLoading) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#060b16] text-slate-200 gap-4">
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-cyan-500 via-sky-500 to-emerald-500 flex items-center justify-center shadow-2xl shadow-cyan-500/30 animate-pulse">
          <Smartphone className="w-7 h-7 text-white" />
        </div>
        <div className="text-sm font-extrabold">جاري التحقق من جلسة الدخول...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onOpenPublicStore={openPublicStore} />;
  }

  const openSalesTab = (sub: SalesSubTab) => {
    if (sub === 'purchases') {
      navigate('purchase');
      return;
    }
    if (sub === 'sales_return') {
      navigate('sale_return');
      return;
    }
    if (sub === 'purchase_return') {
      navigate('purchase_return');
      return;
    }
    if (!canAccessTab('sales')) {
      window.alert('هذا القسم غير متاح لحسابك. اطلب تفعيله من مدير المؤسسة.');
      return;
    }
    setSalesSubTab(sub);
    setBlacklistJump(false);
    setOpenTabs((prev) => (prev.includes('sales') ? prev : [...prev, 'sales']));
    setActive('sales');
  };

  const openVoucher = (dir: VoucherDirection) => {
    if (!canAccessTab('voucher')) {
      window.alert('شاشة السندات غير متاحة لحسابك. اطلب تفعيلها من مدير المؤسسة.');
      return;
    }
    setVoucherDir(dir);
    setOpenTabs((prev) => (prev.includes('voucher') ? prev : [...prev, 'voucher']));
    setActive('voucher');
  };

  const renderTabContent = (tab: string) => {
    if (isPosTabKey(tab)) {
      return (
        <PosPage
          tabKey={tab}
          isActive={active === tab && !screenLocked}
          onDraftSummaryChange={handlePosDraftSummaryChange}
          onNavigate={navigate}
          onOpenSalesTab={openSalesTab}
        />
      );
    }
    switch (tab as NavSection) {
      case 'dashboard':
        return (
          <DashboardPage
            onNavigate={navigate}
            onOpenSalesTab={openSalesTab}
            onOpenVoucher={openVoucher}
          />
        );
      case 'pos':
        return (
          <PosPage
            tabKey="pos"
            isActive={active === 'pos' && !screenLocked}
            onDraftSummaryChange={handlePosDraftSummaryChange}
            onNavigate={navigate}
            onOpenSalesTab={openSalesTab}
          />
        );
      case 'repairs':
        return <RepairsPage />;
      case 'installments':
        return <InstallmentsPage />;
      case 'inventory':
        return <InventoryAndStorePage mode="inventory" />;
      case 'storefront':
        return <InventoryAndStorePage mode="storefront" />;
      case 'sales':
        return (
          <SalesAndTreasuryPage
            mode="sales"
            initialSubTab={salesSubTab}
            onNavigate={navigate}
            onOpenVoucher={openVoucher}
          />
        );
      case 'transfers':
        return <SalesAndTreasuryPage mode="transfers" />;
      case 'sale_return':
        return <TradePosPage mode="sale_return" />;
      case 'purchase':
        return <TradePosPage mode="purchase" />;
      case 'purchase_return':
        return <TradePosPage mode="purchase_return" />;
      case 'voucher':
        return <VoucherPage initialDirection={voucherDir} />;
      case 'customers':
        return (
          <CustomersAndStaffPage
            key={blacklistJump ? 'bl' : 'all'}
            mode="customers"
            initialBlacklistOnly={blacklistJump}
          />
        );
      case 'staff':
        return <CustomersAndStaffPage mode="staff" />;
      case 'reports':
        return <ReportsAndSettingsPage mode="reports" />;
      case 'whatsapp_inbox':
        return <WhatsAppInboxPage />;
      case 'adhkar':
        return (
          <AdhkarPage
            config={adhkarConfig}
            onChangeConfig={updateAdhkarConfig}
            onShowNow={showNextDhikr}
          />
        );
      case 'settings':
        return (
          <ReportsAndSettingsPage
            mode="settings"
            adhkarConfig={adhkarConfig}
            onChangeAdhkarConfig={updateAdhkarConfig}
            onShowDhikrNow={showNextDhikr}
          />
        );
    }
  };

  const activeUserName = isOwner
    ? user.displayName || 'مدير النظام'
    : currentAppUser?.displayName || currentAppUser?.username || user.email?.split('@')[0] || 'مستخدم';
  const activeUserSubtitle = isOwner
    ? 'المدير الرئيسي للنظام'
    : currentAppUser
    ? `@${currentAppUser.username}`
    : 'حساب موظف';
  const activePinHash = isOwner ? ownerPinHash : currentAppUser?.pinHash;
  const activePinSalt = isOwner ? ownerPinSalt : currentAppUser?.pinSalt;

  return (
    <Layout
      active={active}
      openTabs={openTabs}
      tabLabels={tabLabels}
      voucherDir={voucherDir}
      onNavigate={navigate}
      onSelectTab={selectTab}
      onAddPosTab={canAccessTab('pos') ? addNewPosTab : undefined}
      onOpenSalesTab={openSalesTab}
      onOpenVoucher={openVoucher}
      onCloseTab={closeTab}
      onOpenSearch={() => setSearchOpen(true)}
      onOpenBlacklist={() => {
        if (!allowedTabs.includes('customers')) return;
        setBlacklistJump(true);
        setOpenTabs((prev) => (prev.includes('customers') ? prev : [...prev, 'customers']));
        setActive('customers');
      }}
      onLockScreen={lockScreenNow}
      darkMode={darkMode}
      onToggleDark={toggleDarkMode}
    >
      {openTabs.map((tab) => (
        <div key={tab} className={active === tab ? 'block' : 'hidden'}>
          <Suspense fallback={<LazyPageFallback />}>{renderTabContent(tab)}</Suspense>
        </div>
      ))}

      <GlobalSearchModal open={searchOpen && !screenLocked} onClose={() => setSearchOpen(false)} onNavigate={navigate} />
      <AdhkarReminderToast
        item={!screenLocked ? activeDhikr : null}
        durationSeconds={adhkarConfig.displayDurationSeconds}
        shownKey={dhikrShownKey}
        onClose={() => setActiveDhikr(null)}
      />

      {/* Pre-Lock Inactivity Warning Banner */}
      {idleWarnSecondsLeft !== null && !screenLocked && (
        <div
          dir="rtl"
          className="no-print fixed top-4 left-1/2 -translate-x-1/2 z-[90] w-[94vw] max-w-lg rounded-2xl bg-amber-950/95 text-amber-50 border-2 border-amber-400/70 shadow-2xl backdrop-blur-md px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/25 border border-amber-400/40 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-amber-300 animate-pulse" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black text-amber-200">
                سيتم قفل الشاشة تلقائياً لعدم النشاط خلال{' '}
                <span className="inline-block px-1.5 py-0.5 rounded bg-amber-500/30 font-mono text-white">
                  {idleWarnSecondsLeft}
                </span>{' '}
                ثانية
              </div>
              <div className="text-[11px] text-amber-200/80 font-bold">
                اضغط «متابعة العمل» للبقاء — الفواتير المفتوحة لن تُحذف عند القفل.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={() => {
                lastActivityRef.current = Date.now();
                setIdleWarnSecondsLeft(null);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs shadow transition"
            >
              متابعة العمل
            </button>
            <button
              type="button"
              onClick={lockScreenNow}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-amber-100 font-bold text-xs inline-flex items-center gap-1 transition"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>قفل الآن</span>
            </button>
          </div>
        </div>
      )}

      {/* Full-Screen Lock Overlay (preserves all mounted state & open POS cart) */}
      {screenLocked && (
        <ScreenLockOverlay
          shopName={settings.shopName || 'نظام إدارة المبيعات'}
          userName={activeUserName}
          userSubtitle={activeUserSubtitle}
          lockedAtIso={lockedAtIso}
          pinHash={activePinHash}
          pinSalt={activePinSalt}
          onUnlock={unlockScreenNow}
          onSwitchUser={handleSwitchUserFromLock}
        />
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <AppShell />
    </StoreProvider>
  );
}
