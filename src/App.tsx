import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Lock, Smartphone } from 'lucide-react';
import { StoreProvider, useStore } from './context/StoreContext';
import { Layout } from './components/Layout';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { ScreenLockOverlay } from './components/ScreenLockOverlay';
import { LoginPage } from './pages/LoginPage';
import { PublicStorePage } from './pages/PublicStorePage';
import { DashboardPage } from './pages/DashboardPage';
import { PosPage } from './pages/PosPage';
import { RepairsPage } from './pages/RepairsPage';
import { AdhkarPage } from './pages/AdhkarPage';
import { InstallmentsPage } from './pages/InstallmentsPage';
import { InventoryAndStorePage } from './pages/InventoryAndStorePage';
import { SalesAndTreasuryPage, type SalesSubTab } from './pages/SalesAndTreasuryPage';
import { CustomersAndStaffPage } from './pages/CustomersAndStaffPage';
import { ReportsAndSettingsPage } from './pages/ReportsAndSettingsPage';
import { VoucherPage, type VoucherDirection } from './pages/VoucherPage';
import { TradePosPage } from './pages/TradePosPage';
import { WhatsAppInboxPage } from './pages/WhatsAppInboxPage';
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
  const [active, setActive] = useState<NavSection>('dashboard');
  const [openTabs, setOpenTabs] = useState<NavSection[]>(['dashboard']);
  const posTabsStorageKey = workspaceOwnerId ? `osama_pos_tabs_v1_${workspaceOwnerId}` : '';
  const [posTabs, setPosTabs] = useState<{ id: string; label: string }[]>(() => {
    try {
      const raw = workspaceOwnerId ? localStorage.getItem(`osama_pos_tabs_v1_${workspaceOwnerId}`) : null;
      const parsed = raw ? JSON.parse(raw) as unknown : null;
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((tab): tab is { id: string; label: string } =>
          Boolean(tab && typeof tab.id === 'string' && typeof tab.label === 'string')
        ).slice(0, 12);
        if (valid.length) return valid;
      }
    } catch { /* ignore invalid saved tabs */ }
    return [{ id: 'pos-1', label: 'فاتورة جديدة' }];
  });
  const [activePosTabId, setActivePosTabId] = useState('pos-1');
  const posTabSequenceRef = useRef(1);

  useEffect(() => {
    if (!posTabsStorageKey) return;
    try {
      const raw = localStorage.getItem(posTabsStorageKey);
      const parsed = raw ? JSON.parse(raw) as unknown : null;
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((tab): tab is { id: string; label: string } =>
          Boolean(tab && typeof tab.id === 'string' && typeof tab.label === 'string')
        ).slice(0, 12);
        if (valid.length) {
          setPosTabs(valid);
          setActivePosTabId((current) => valid.some((tab) => tab.id === current) ? current : valid[0].id);
          const maxSequence = valid.reduce((max, tab) => {
            const match = /^pos-(\\d+)$/.exec(tab.id);
            return match ? Math.max(max, Number(match[1])) : max;
          }, 1);
          posTabSequenceRef.current = maxSequence;
        }
      }
    } catch { /* ignore invalid saved tabs */ }
  }, [posTabsStorageKey]);

  useEffect(() => {
    if (!posTabsStorageKey) return;
    try { localStorage.setItem(posTabsStorageKey, JSON.stringify(posTabs)); } catch { /* ignore quota errors */ }
  }, [posTabsStorageKey, posTabs]);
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
    if (user && !canAccessTab(active)) {
      const fallback = allowedTabs.find((tab) => tab !== 'repairs' || (settings.businessModules?.repairs ?? true)) || 'dashboard';
      setActive(fallback);
      setOpenTabs([fallback]);
    } else if (user) {
      setOpenTabs((prev) => {
        const filtered = prev.filter((t) => canAccessTab(t));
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

  // Dedicated public customer storefront route (no login required, shows only customer-safe catalog)
  if (routeMode === 'store') {
    return <PublicStorePage onGoToLogin={openErpLogin} />;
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

  const openNewPosTab = () => {
    if (!canAccessTab('pos')) return;
    posTabSequenceRef.current += 1;
    const id = `pos-${posTabSequenceRef.current}`;
    setPosTabs((prev) => [...prev, { id, label: 'فاتورة جديدة' }]);
    setActivePosTabId(id);
    setOpenTabs((prev) => (prev.includes('pos') ? prev : [...prev, 'pos']));
    setActive('pos');
  };

  const selectPosTab = (id: string) => {
    setActivePosTabId(id);
    setOpenTabs((prev) => (prev.includes('pos') ? prev : [...prev, 'pos']));
    setActive('pos');
  };

  const updatePosTabTitle = useCallback((id: string, label: string) => {
    setPosTabs((prev) => prev.map((tab) => tab.id === id && tab.label !== label ? { ...tab, label } : tab));
  }, []);

  const closePosTab = (id: string) => {
    if (posTabs.length <= 1) {
      closeTab('pos');
      return;
    }
    const index = posTabs.findIndex((tab) => tab.id === id);
    const next = posTabs.filter((tab) => tab.id !== id);
    setPosTabs(next);
    if (active === 'pos' && activePosTabId === id) {
      setActivePosTabId(next[Math.max(0, index - 1)]?.id || next[0].id);
    }
  };

  const closeTab = (s: NavSection) => {
    setOpenTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.indexOf(s);
      const next = prev.filter((t) => t !== s);
      if (active === s) {
        setActive(next[Math.max(0, idx - 1)] || next[0]);
      }
      return next;
    });
  };

  // Escape closes the active workspace tab, but never steals Escape from form controls.
  useEffect(() => {
    const handleWorkspaceEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName))
      ) return;
      if (active === 'pos' && posTabs.length > 1) {
        closePosTab(activePosTabId);
        return;
      }
      setOpenTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.indexOf(active);
        const next = prev.filter((tab) => tab !== active);
        setActive(next[Math.max(0, idx - 1)] || next[0]);
        return next;
      });
    };
    window.addEventListener('keydown', handleWorkspaceEscape);
    return () => window.removeEventListener('keydown', handleWorkspaceEscape);
  }, [active, posTabs, activePosTabId]);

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

  const renderTabContent = (tab: NavSection) => {
    switch (tab) {
      case 'dashboard':
        return (
          <DashboardPage
            onNavigate={navigate}
            onOpenSalesTab={openSalesTab}
            onOpenVoucher={openVoucher}
          />
        );
      case 'pos':
        return null;
      case 'repairs':
        return <RepairsPage />;
      case 'adhkar':
        return <AdhkarPage />;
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
      case 'settings':
        return <ReportsAndSettingsPage mode="settings" />;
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
      posTabs={posTabs}
      activePosTabId={activePosTabId}
      onSelectPosTab={selectPosTab}
      onOpenNewPosTab={openNewPosTab}
      onClosePosTab={closePosTab}
      voucherDir={voucherDir}
      onNavigate={navigate}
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
        tab === 'pos' ? (
          <React.Fragment key="pos-workspace">
            {posTabs.map((posTab) => (
              <div key={posTab.id} className={active === 'pos' && activePosTabId === posTab.id ? 'block' : 'hidden'}>
                <PosPage
                  draftId={posTab.id}
                  isActive={active === 'pos' && activePosTabId === posTab.id && !screenLocked}
                  onTitleChange={updatePosTabTitle}
                  onNavigate={navigate}
                  onOpenSalesTab={openSalesTab}
                />
              </div>
            ))}
          </React.Fragment>
        ) : (
          <div key={tab} className={active === tab ? 'block' : 'hidden'}>
            {renderTabContent(tab)}
          </div>
        )
      ))}

      <GlobalSearchModal open={searchOpen && !screenLocked} onClose={() => setSearchOpen(false)} onNavigate={navigate} />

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
