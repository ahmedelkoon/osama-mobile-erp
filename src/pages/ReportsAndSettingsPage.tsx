import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  LayoutTemplate,
  ListPlus,
  Lock,
  MessageCircle,
  Minus,
  Pencil,
  Plus,
  Printer,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { UserPermissionsModal } from '../components/UserPermissionsModal';
import { EnterpriseReportsPanel } from '../components/EnterpriseReportsPanel';
import { AdhkarPage } from './AdhkarPage';
import { WhatsAppInboxPage } from './WhatsAppInboxPage';
import type { AdhkarConfig } from '../utils/adhkar';
import {
  findCustomFieldUsage,
  formatCustomFieldUsageMessage,
  validateCustomFieldsConfigChange,
} from '../utils/customFieldPolicy';
import {
  APP_VERSION,
  DEFAULT_BRANCHES,
  DEFAULT_CUSTOM_FIELDS,
  DEFAULT_WALLETS_LIST,
  formatEGP,
  OSAMA_PROJECT_PRESET,
  toLocalDateKey,
} from '../utils/format';
import { hashQuickPin, isValidFourDigitPin, normalizePinDigits, verifyQuickPin } from '../utils/pinHash';
import { isSoundsEnabled, playSuccessSound, playWarningSound, setSoundsEnabled } from '../utils/sounds';
import { DATA_RESET_CONFIRMATIONS, type DataResetScope } from '../utils/resetStocktakePolicy';
import { expenseBreakdownByCategory } from '../utils/accounting';
import { decryptBackupJson, encryptBackupJson, isEncryptedBackup } from '../utils/backupCrypto';
import type {
  AppUser,
  CustomFieldsConfig,
  ManagedListItem,
  ShopSettings,
} from '../types';

const WHATSAPP_VARS = [
  '{customer_name}',
  '{company_name}',
  '{device}',
  '{ticket_no}',
  '{status}',
  '{total_cost}',
  '{paid}',
  '{remaining}',
  '{warranty}',
  '{tech_name}',
];

function hydrateBranches(s: ShopSettings): ManagedListItem[] {
  if (Array.isArray(s.branches) && s.branches.length > 0) return s.branches;
  return DEFAULT_BRANCHES;
}

function hydrateWallets(s: ShopSettings): ManagedListItem[] {
  if (Array.isArray(s.wallets) && s.wallets.length > 0) return s.wallets;
  const parsed = (s.customWalletsCsv || '')
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (parsed.length > 0) {
    return Array.from(new Set(parsed)).map((name, idx) => ({
      id: `wl-${idx + 1}`,
      name,
      active: true,
    }));
  }
  return DEFAULT_WALLETS_LIST;
}

function padStrArray(arr: unknown, len: number, fallback: string[]): string[] {
  const src = Array.isArray(arr) ? arr.map((x) => String(x ?? '')) : fallback;
  return Array.from({ length: len }, (_, i) => src[i] ?? fallback[i] ?? '');
}

function hydrateCustomFields(s: ShopSettings): CustomFieldsConfig {
  const cf = s.customFields;
  const sc0 = cf?.saleCalcFields?.[0];
  const sc1 = cf?.saleCalcFields?.[1];
  return {
    productFields: (Array.isArray(cf?.productFields) ? cf.productFields : DEFAULT_CUSTOM_FIELDS.productFields).map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 5),
    customerFields: padStrArray(cf?.customerFields, 5, DEFAULT_CUSTOM_FIELDS.customerFields),
    invoiceFields: padStrArray(cf?.invoiceFields, 5, DEFAULT_CUSTOM_FIELDS.invoiceFields),
    saleCalcFields: [
      {
        label: String(sc0?.label ?? ''),
        defaultPercent: Math.max(0, Number(sc0?.defaultPercent) || 0),
        defaultAmount: Math.max(0, Number(sc0?.defaultAmount) || 0),
      },
      {
        label: String(sc1?.label ?? ''),
        defaultPercent: Math.max(0, Number(sc1?.defaultPercent) || 0),
        defaultAmount: Math.max(0, Number(sc1?.defaultAmount) || 0),
      },
    ],
    purchaseCalcFields: [
      String(cf?.purchaseCalcFields?.[0] ?? ''),
      String(cf?.purchaseCalcFields?.[1] ?? ''),
    ],
    invoiceItemFields: padStrArray(cf?.invoiceItemFields, 3, DEFAULT_CUSTOM_FIELDS.invoiceItemFields),
  };
}

export function ReportsAndSettingsPage({
  mode,
  adhkarConfig,
  onChangeAdhkarConfig,
  onShowDhikrNow,
}: {
  mode: 'reports' | 'settings';
  adhkarConfig?: AdhkarConfig;
  onChangeAdhkarConfig?: (next: AdhkarConfig) => void;
  onShowDhikrNow?: () => void;
}) {
  const {
    user,
    isOwner,
    currentAppUser,
    products,
    sales,
    repairs,
    installments,
    transactions,
    customers,
    staff,
    staffMovements,
    appUsers,
    settings,
    ownerPinHash,
    ownerPinSalt,
    saveOwnerPin,
    allActiveWallets,
    saveSettings,
    updateAppUser,
    deleteAppUser,
    restoreBackupJson,
    resetBusinessData,
    logAudit,
    shifts,
    stocktakes,
    pushToast,
  } = useStore();

  const [reportTab, setReportTab] = useState<
    'daily' | 'pnl' | 'analysis' | 'purchases' | 'vat' | 'reorder' | 'shifts' | 'aging' | 'dead_stock' | 'audit'
  >('daily');
  const [dailySubTab, setDailySubTab] = useState<'summary' | 'sales' | 'returns' | 'purchases' | 'receipts' | 'disbursements'>('summary');
  const [reportDate, setReportDate] = useState(() => toLocalDateKey(new Date()));
  const [settingsTab, setSettingsTab] = useState<
    'general' | 'business' | 'policies' | 'security' | 'customFields' | 'printing' | 'storefront' | 'whatsapp' | 'adhkar' | 'backup'
  >('general');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [soundsEnabled, setSoundsEnabledState] = useState<boolean>(() => isSoundsEnabled());
  const [lastSaveError, setLastSaveError] = useState<string | null>(null);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [pendingEncryptedRestore, setPendingEncryptedRestore] = useState<{ fileName: string; envelope: unknown } | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [resetScope, setResetScope] = useState<DataResetScope>('goods');
  const [resetReason, setResetReason] = useState('');
  const [resetConfirmation, setResetConfirmation] = useState('');
  const [resetBackupSaved, setResetBackupSaved] = useState(false);
  const [resetBackup, setResetBackup] = useState<{ fileName: string; checksum: string; counts: Record<string, number> } | null>(null);
  const [resettingData, setResettingData] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    fileName: string;
    data: Record<string, unknown>;
    exportedAt?: string;
    counts: {
      products: number;
      sales: number;
      customers: number;
      transactions: number;
      repairs: number;
      installments: number;
      staff: number;
    };
  } | null>(null);

  const hydratedSettings = useMemo<ShopSettings>(
    () => ({
      ...settings,
      branches: hydrateBranches(settings),
      wallets: hydrateWallets(settings),
      customFields: hydrateCustomFields(settings),
    }),
    [settings]
  );

  const [form, setForm] = useState<ShopSettings>(() => hydratedSettings);
  const backupFileRef = useRef<HTMLInputElement>(null);

  // Dynamic list selection & inline editor state (Sahl General Settings)
  const [selBranchId, setSelBranchId] = useState<string>('');
  const [branchEditorMode, setBranchEditorMode] = useState<'none' | 'add' | 'edit'>('none');
  const [branchDraft, setBranchDraft] = useState('');

  const [selWalletId, setSelWalletId] = useState<string>('');
  const [walletEditorMode, setWalletEditorMode] = useState<'none' | 'add' | 'edit'>('none');
  const [walletDraft, setWalletDraft] = useState('');

  const [selUserId, setSelUserId] = useState<string>('owner-admin');
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [viewingAdminModal, setViewingAdminModal] = useState(false);

  // Auto-Lock & Owner Quick PIN state
  const [ownerPinDraft, setOwnerPinDraft] = useState('');
  const [ownerPinCurrent, setOwnerPinCurrent] = useState('');
  const [ownerPinConfirm, setOwnerPinConfirm] = useState('');
  const [showOwnerPin, setShowOwnerPin] = useState(false);
  const [savingOwnerPin, setSavingOwnerPin] = useState(false);
  const [customTimeoutMode, setCustomTimeoutMode] = useState<boolean>(() => {
    const m = settings.autoLockMinutes ?? 30;
    return ![0, 15, 30, 60, 120].includes(m);
  });

  useEffect(() => {
    const nextBranches = hydratedSettings.branches || DEFAULT_BRANCHES;
    const nextWallets = hydratedSettings.wallets || DEFAULT_WALLETS_LIST;
    setForm(hydratedSettings);
    setSelBranchId((prev) => (prev && nextBranches.some((b) => b.id === prev) ? prev : nextBranches[0]?.id || ''));
    setSelWalletId((prev) => (prev && nextWallets.some((w) => w.id === prev) ? prev : nextWallets[0]?.id || ''));
  }, [hydratedSettings]);

  const hasUnsavedChanges = useMemo(() => {
    const normalizeForDiff = (s: ShopSettings) => {
      const { updatedAt: _u, ...rest } = s;
      return JSON.stringify(rest);
    };
    return normalizeForDiff(form) !== normalizeForDiff(hydratedSettings);
  }, [form, hydratedSettings]);

  const branchesList = form.branches || DEFAULT_BRANCHES;
  const walletsList = form.wallets || DEFAULT_WALLETS_LIST;
  const cfState = form.customFields || DEFAULT_CUSTOM_FIELDS;
  const updateCustomFields = (patch: Partial<CustomFieldsConfig>) => {
    setForm((prev) => ({
      ...prev,
      customFields: { ...(prev.customFields || DEFAULT_CUSTOM_FIELDS), ...patch },
    }));
  };

  const orderedAppUsers = useMemo(() => {
    const order = form.userOrder || [];
    const rank = (id: string) => {
      const idx = order.indexOf(id);
      return idx >= 0 ? idx : 9999;
    };
    return [...appUsers].sort((a, b) => rank(a.id) - rank(b.id));
  }, [appUsers, form.userOrder]);

  // Auto-save branches immediately so enable/disable/add/rename/delete/reorder take effect right away
  const setBranchesList = async (next: ManagedListItem[]) => {
    const prevBranches = form.branches;
    setForm((prev) => ({ ...prev, branches: next }));
    const ok = await saveSettings({ branches: next });
    if (!ok) {
      setForm((prev) => ({ ...prev, branches: prevBranches }));
      setLastSaveError('تعذر حفظ تعديل الفروع/المخازن — تحقق من الصلاحيات أو الاتصال');
    } else {
      setLastSaveError(null);
    }
  };

  // Auto-save wallets immediately so unchecking/editing/reordering a wallet reflects instantly across POS, Treasury, Purchases & Installments
  const setWalletsList = async (next: ManagedListItem[]) => {
    const prevWallets = form.wallets;
    const prevCsv = form.customWalletsCsv;
    const csv = next
      .filter((w) => w.active && w.name.trim())
      .map((w) => w.name.trim())
      .join('\n');
    setForm((prev) => ({ ...prev, wallets: next, customWalletsCsv: csv }));
    const ok = await saveSettings({ wallets: next, customWalletsCsv: csv });
    if (!ok) {
      setForm((prev) => ({ ...prev, wallets: prevWallets, customWalletsCsv: prevCsv }));
      setLastSaveError('تعذر حفظ تعديل الخزائن — تحقق من الصلاحيات أو الاتصال');
    } else {
      setLastSaveError(null);
    }
  };

  const moveItem = (list: ManagedListItem[], id: string, dir: -1 | 1): ManagedListItem[] => {
    const idx = list.findIndex((x) => x.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return list;
    const copy = [...list];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    return copy;
  };

  const moveAppUserOrder = async (userId: string, dir: -1 | 1) => {
    if (userId === 'owner-admin') return;
    const ids = orderedAppUsers.map((u) => u.id);
    const idx = ids.indexOf(userId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= ids.length) return;
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    const prevOrder = form.userOrder;
    setForm((prev) => ({ ...prev, userOrder: ids }));
    const ok = await saveSettings({ userOrder: ids });
    if (!ok) {
      setForm((prev) => ({ ...prev, userOrder: prevOrder }));
      setLastSaveError('تعذر حفظ ترتيب المستخدمين');
    } else {
      setLastSaveError(null);
    }
  };

  // Daily Movement Z-Report (matches Sahl's Daily Movement Report with inner sub-tabs)
  const dailySummary = useMemo(() => {
    const isSameDay = (iso: string) => Boolean(iso) && toLocalDateKey(iso) === reportDate;
    const isActiveTx = (t: (typeof transactions)[number]) =>
      !t.voided && !t.reversesRefNo && !(t.refNo || '').startsWith('VOID-');
    const daySales = sales.filter(
      (s) => (s.status === 'completed' || s.status === 'partial_returned') && isSameDay(s.createdAt)
    );
    const dayTxAll = transactions.filter((t) => isSameDay(t.createdAt));
    const dayTx = dayTxAll.filter(isActiveTx);
    const dayReturnTx = dayTx.filter((t) => t.type === 'sale' && t.direction === 'out');
    const dayReturns = dayReturnTx.length > 0
      ? sales.filter((s) => (s.status === 'returned' || s.status === 'partial_returned') && isSameDay(s.createdAt))
      : sales.filter((s) => s.status === 'returned' && isSameDay(s.createdAt));

    const cashSales = daySales.reduce((s, x) => s + x.paidAmount, 0);
    const creditSales = daySales.reduce((s, x) => s + Math.max(0, x.total - x.paidAmount), 0);
    const totalSalesDay = daySales.reduce((s, x) => s + x.total, 0);

    const returnsTotal = dayReturnTx.reduce((s, t) => s + Number(t.invoiceTotal ?? t.amount), 0);
    const purchasesDay = dayTx.filter((t) => t.type === 'purchase' && t.direction === 'out');
    const purchasesTotal = purchasesDay.reduce((s, t) => s + Number(t.invoiceTotal ?? t.amount), 0);
    const purchaseCashOut = purchasesDay.reduce((s, t) => s + t.amount, 0);
    const purchaseReturnsDay = dayTx.filter((t) => t.type === 'purchase' && t.direction === 'in');
    const purchaseReturnsTotal = purchaseReturnsDay.reduce((s, t) => s + Number(t.invoiceTotal ?? t.amount), 0);

    const receiptsDay = dayTx.filter((t) => t.direction === 'in' && t.type !== 'sale' && t.type !== 'purchase');
    const receiptsTotal = receiptsDay.reduce((s, t) => s + t.amount + (t.fee || 0), 0);

    const disbursementsDay = dayTx.filter((t) => t.direction === 'out' && t.type !== 'purchase');
    const disbursementsTotal = disbursementsDay.reduce((s, t) => s + t.amount + (t.fee || 0), 0);

    // Net cash = signed treasury movement only (void/reversal pairs cancel);
    // document totals (credit returns, later collections) must not invent cash.
    const netCashDay = Math.round(dayTxAll.reduce(
      (sum, t) => sum + (t.direction === 'in' ? 1 : -1) * (Math.max(0, t.amount) + Math.max(0, t.fee || 0)), 0
    ) * 100) / 100;

    // Sahl Treasury Reconciliation Table: Opening + Today In - Today Out = Closing per enabled wallet
    // Uses ALL transactions (including paired voided + reversal) so voided entries cancel cleanly.
    const walletNames = Array.from(
      new Set([
        ...allActiveWallets,
        ...dayTxAll.map((t) => t.walletName).filter(Boolean),
      ])
    );
    const walletReconciliation = walletNames.map((name) => {
      const priorTx = transactions.filter(
        (t) => t.walletName === name && t.createdAt && toLocalDateKey(t.createdAt) < reportDate
      );
      const todayTxW = dayTxAll.filter((t) => t.walletName === name);
      const opening =
        priorTx.filter((t) => t.direction === 'in').reduce((s, t) => s + t.amount + (t.fee || 0), 0) -
        priorTx.filter((t) => t.direction === 'out').reduce((s, t) => s + t.amount + (t.fee || 0), 0);
      const todayIn = todayTxW
        .filter((t) => t.direction === 'in')
        .reduce((s, t) => s + t.amount + (t.fee || 0), 0);
      const todayOut = todayTxW
        .filter((t) => t.direction === 'out')
        .reduce((s, t) => s + t.amount + (t.fee || 0), 0);
      const todayNet = Math.round((todayIn - todayOut) * 100) / 100;
      return {
        name,
        opening: Math.round(opening * 100) / 100,
        todayIn: Math.round(todayIn * 100) / 100,
        todayOut: Math.round(todayOut * 100) / 100,
        todayNet,
        closing: Math.round((opening + todayNet) * 100) / 100,
      };
    });

    return {
      daySales,
      dayReturns,
      purchasesDay,
      purchaseReturnsDay,
      receiptsDay,
      disbursementsDay,
      salesCount: daySales.length,
      cashSales,
      creditSales,
      totalSalesDay,
      returnsCount: dayReturnTx.length || dayReturns.length,
      returnsTotal,
      purchasesCount: purchasesDay.length,
      purchasesTotal,
      purchaseReturnsCount: purchaseReturnsDay.length,
      purchaseReturnsTotal,
      receiptsCount: receiptsDay.length,
      receiptsTotal,
      disbursementsCount: disbursementsDay.length,
      disbursementsTotal,
      netCashDay,
      walletReconciliation,
    };
  }, [sales, transactions, reportDate, allActiveWallets]);

  if (mode === 'reports') {
    const activeTxList = transactions.filter(
      (t) => !t.voided && !t.reversesRefNo && !(t.refNo || '').startsWith('VOID-')
    );
    const completedSales = sales.filter((s) => s.status === 'completed' || s.status === 'partial_returned');
    const salesRev = completedSales.reduce((s, x) => s + x.total, 0);
    const salesCost = completedSales.reduce((s, x) => s + x.costTotal, 0);
    const salesProfitTotal = completedSales.reduce((s, x) => s + (x.profit ?? (x.subtotal - x.discount + (x.deliveryFee || 0) + (x.extraChargesTotal || 0) - x.costTotal)), 0);
    const salesVatTotal = completedSales.reduce((s, x) => s + (x.taxAmount || 0), 0);
    const deliveredRepairs = repairs.filter((r) => r.status === 'delivered');
    const repairRev = deliveredRepairs.reduce((s, r) => s + (r.finalCost || r.estimatedCost), 0);
    const repairParts = deliveredRepairs.reduce((s, r) => s + r.partsCost, 0);
    const walletFees = activeTxList
      .filter((t) => t.direction === 'in')
      .reduce((s, t) => s + (t.fee || 0), 0);
    const transferFeesOut = activeTxList
      .filter((t) => t.direction === 'out')
      .reduce((s, t) => s + (t.fee || 0), 0);
    const expenses = activeTxList
      .filter((t) => (t.type === 'expense' || t.type === 'salary') && t.direction === 'out')
      .reduce((s, t) => s + t.amount, 0);
    const expenseBreakdown = expenseBreakdownByCategory(activeTxList);
    const netProfit = Math.round((salesProfitTotal + (repairRev - repairParts) + walletFees - transferFeesOut - expenses) * 100) / 100;

    const allPurchases = activeTxList.filter((t) => t.type === 'purchase' && t.direction === 'out');
    const purchasesTotalAll = allPurchases.reduce((s, t) => s + Number(t.invoiceTotal ?? t.amount), 0);

    const totalIn = transactions
      .filter((t) => t.direction === 'in')
      .reduce((s, t) => s + t.amount + (t.fee || 0), 0);
    const totalOut = transactions
      .filter((t) => t.direction === 'out')
      .reduce((s, t) => s + t.amount + (t.fee || 0), 0);
    const reconciledBalance = Math.round((totalIn - totalOut) * 100) / 100;

    const stockValue = products
      .filter((p) => !p.isService && !p.inactive)
      .reduce((s, p) => s + Math.max(0, p.qty) * p.costPrice, 0);
    const receivables = customers
      .filter((c) => c.kind === 'customer' && c.balance > 0)
      .reduce((s, c) => s + c.balance, 0);
    const payables = customers
      .filter((c) => c.kind === 'supplier' && c.balance < 0)
      .reduce((s, c) => s + Math.abs(c.balance), 0);

    const byPaymentMethod = ['كاش', 'فودافون كاش', 'إنستاباي', 'آجل'].map((m) => {
      const list = completedSales.filter((s) => s.paymentMethod === m);
      return {
        method: m,
        count: list.length,
        total: list.reduce((a, b) => a + b.total, 0),
        profit: list.reduce((a, b) => a + b.profit, 0),
      };
    });

    const reorderList = products
      .filter((p) => p.qty < (p.monthlyTarget ?? 4))
      .map((p) => {
        const needed = Math.max(0, (p.monthlyTarget ?? 4) - p.qty);
        return { ...p, needed, estCost: needed * p.costPrice };
      })
      .sort((a, b) => b.estCost - a.estCost);

    const canDaily = isOwner ? true : currentAppUser?.perms?.viewDailyReport !== false;
    const canPnl = isOwner ? true : currentAppUser?.perms?.viewPnlReport !== false;
    const canSalesAnalysis = isOwner
      ? true
      : currentAppUser?.perms?.report_salesAnalysis !== false &&
        currentAppUser?.perms?.viewAnalyticsReport !== false;
    const canPurchasesAnalysis = isOwner
      ? true
      : currentAppUser?.perms?.report_purchasesAnalysis !== false &&
        currentAppUser?.perms?.viewAnalyticsReport !== false;
    const canReorder = isOwner ? true : currentAppUser?.perms?.viewReorderReport !== false;
    const canPrintReport = isOwner ? true : currentAppUser?.perms?.exportReports !== false;

    const visibleReportTabs = (
      [
        ['daily', 'الحركة اليومية (Z-Report)', CalendarDays, canDaily],
        ['shifts', 'إقفال الوردية (م1)', Lock, true],
        ['aging', 'أعمار الديون (م2)', Users, true],
        ['dead_stock', 'الأصناف الراكدة (م12)', AlertTriangle, canReorder],
        ['audit', 'سجل التدقيق (م8)', ShieldCheck, isOwner || currentAppUser?.role === 'manager'],
        ['pnl', 'الأرباح والميزانية (P&L)', BarChart3, canPnl],
        ['analysis', 'تحليل المبيعات', FileSpreadsheet, canSalesAnalysis],
        ['purchases', `تحليل المشتريات (${allPurchases.length})`, FileSpreadsheet, canPurchasesAnalysis],
        ['vat', 'تقرير الضريبة (VAT)', BarChart3, true],
        ['reorder', `النواقص والطلب الشهري (${reorderList.length})`, AlertTriangle, canReorder],
      ] as const
    ).filter(([, , , ok]) => ok);

    const activeReportTab = visibleReportTabs.some(([id]) => id === reportTab)
      ? reportTab
      : visibleReportTabs[0]?.[0] || 'vat';

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {visibleReportTabs.map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setReportTab(id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold ${
                  activeReportTab === id
                    ? 'bg-[#0f766e] text-white shadow'
                    : 'bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>

          {canPrintReport && (
            <button
              onClick={() => window.print()}
              className="no-print inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
            >
              <Printer className="w-4 h-4" /> طباعة التقرير PDF
            </button>
          )}
        </div>

        {(activeReportTab === 'shifts' ||
          activeReportTab === 'aging' ||
          activeReportTab === 'dead_stock' ||
          activeReportTab === 'audit') && <EnterpriseReportsPanel kind={activeReportTab} />}

        {/* Tab 1: Daily Movement Z-Report with Sahl Sub-Tabs */}
        {activeReportTab === 'daily' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-extrabold text-sm">تقرير الحركة اليومية وتقفيل الشيفت</h3>
                <p className="text-[11px] text-slate-500">تفصيل المبيعات النقدية والآجلة والمرتجعات والمشتريات والقبض والصرف</p>
              </div>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
              />
            </div>

            {/* Sahl Z-Report Inner Sub-Tabs */}
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  ['summary', 'ملخص اليوم'],
                  ['sales', `بيع (${dailySummary.salesCount})`],
                  ['returns', `مرتجع (${dailySummary.returnsCount})`],
                  ['purchases', `شراء (${dailySummary.purchasesCount})`],
                  ['receipts', `قبض (${dailySummary.receiptsCount})`],
                  ['disbursements', `صرف (${dailySummary.disbursementsCount})`],
                ] as const
              ).map(([sid, lbl]) => (
                <button
                  key={sid}
                  type="button"
                  onClick={() => setDailySubTab(sid)}
                  className={`px-3 py-1.5 rounded-xl font-bold border ${
                    dailySubTab === sid
                      ? 'bg-emerald-600 text-white border-emerald-500'
                      : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {dailySubTab === 'summary' ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 font-bold">
                    <tr>
                      <th className="p-3">نوع الحركة</th>
                      <th className="p-3">العدد</th>
                      <th className="p-3">نقدي</th>
                      <th className="p-3">آجل</th>
                      <th className="p-3">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    <tr>
                      <td className="p-3 font-bold text-emerald-500">مبيعات</td>
                      <td className="p-3 font-bold">{dailySummary.salesCount}</td>
                      <td className="p-3 font-bold">{formatEGP(dailySummary.cashSales)}</td>
                      <td className="p-3 font-bold text-amber-500">{formatEGP(dailySummary.creditSales)}</td>
                      <td className="p-3 font-black">{formatEGP(dailySummary.totalSalesDay)}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-bold text-rose-500">مرتجع بيع</td>
                      <td className="p-3 font-bold">{dailySummary.returnsCount}</td>
                      <td className="p-3">—</td>
                      <td className="p-3">—</td>
                      <td className="p-3 font-bold text-rose-500">- {formatEGP(dailySummary.returnsTotal)}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-bold">مشتريات وتوريد</td>
                      <td className="p-3 font-bold">{dailySummary.purchasesCount}</td>
                      <td className="p-3">{formatEGP(dailySummary.purchasesTotal)}</td>
                      <td className="p-3">—</td>
                      <td className="p-3 font-bold">{formatEGP(dailySummary.purchasesTotal)}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-bold text-orange-500">مرتجع شراء</td>
                      <td className="p-3 font-bold">{dailySummary.purchaseReturnsCount}</td>
                      <td className="p-3 text-emerald-500">+{formatEGP(dailySummary.purchaseReturnsTotal)}</td>
                      <td className="p-3">—</td>
                      <td className="p-3 font-bold text-orange-500">{formatEGP(dailySummary.purchaseReturnsTotal)}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-bold text-cyan-500">سندات قبض / أقساط / صيانة</td>
                      <td className="p-3 font-bold">{dailySummary.receiptsCount}</td>
                      <td className="p-3">{formatEGP(dailySummary.receiptsTotal)}</td>
                      <td className="p-3">—</td>
                      <td className="p-3 font-bold text-cyan-500">{formatEGP(dailySummary.receiptsTotal)}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-bold text-rose-500">صرف ومصروفات</td>
                      <td className="p-3 font-bold">{dailySummary.disbursementsCount}</td>
                      <td className="p-3">{formatEGP(dailySummary.disbursementsTotal)}</td>
                      <td className="p-3">—</td>
                      <td className="p-3 font-bold text-rose-500">{formatEGP(dailySummary.disbursementsTotal)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <h4 className="font-extrabold text-sm pb-2 border-b border-slate-200 dark:border-slate-800">
                  ملخص حركة الخزينة اليوم
                </h4>
                <div className="flex justify-between">
                  <span>بيع نقدي</span>
                  <span className="font-bold text-emerald-500">+ {formatEGP(dailySummary.cashSales)}</span>
                </div>
                <div className="flex justify-between">
                  <span>قبض وتحصيلات</span>
                  <span className="font-bold text-emerald-500">+ {formatEGP(dailySummary.receiptsTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>شراء نقدي</span>
                  <span className="font-bold text-rose-500">- {formatEGP(dailySummary.purchasesTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>صرف ومصروفات</span>
                  <span className="font-bold text-rose-500">- {formatEGP(dailySummary.disbursementsTotal)}</span>
                </div>
                <div className="flex justify-between items-center pt-3 border-t border-slate-200 dark:border-slate-700 text-sm">
                  <span className="font-black">صافي حركة اليوم</span>
                  <span className="text-lg font-black text-cyan-500">{formatEGP(dailySummary.netCashDay)}</span>
                </div>
              </div>

              {/* Sahl Opening + Today Net = Closing Treasury Reconciliation Table */}
              <div className="lg:col-span-3 bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <h4 className="font-extrabold text-xs">
                    جدول مطابقة الخزائن والعُهد (الرصيد السابق + صافي حركة اليوم = الرصيد النهائي)
                  </h4>
                  <span className="text-[11px] font-bold text-slate-500">تاريخ التقفيل: {reportDate}</span>
                </div>
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 font-bold">
                    <tr>
                      <th className="p-3">الخزينة / العهدة</th>
                      <th className="p-3">الرصيد السابق</th>
                      <th className="p-3">وارد اليوم (+)</th>
                      <th className="p-3">منصرف اليوم (-)</th>
                      <th className="p-3">صافي حركة اليوم</th>
                      <th className="p-3">الرصيد النهائي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {dailySummary.walletReconciliation.map((w) => (
                      <tr key={w.name}>
                        <td className="p-3 font-bold">{w.name}</td>
                        <td className="p-3 font-semibold text-slate-500">{formatEGP(w.opening)}</td>
                        <td className="p-3 font-bold text-emerald-500">+{formatEGP(w.todayIn)}</td>
                        <td className="p-3 font-bold text-rose-500">-{formatEGP(w.todayOut)}</td>
                        <td
                          className={`p-3 font-extrabold ${
                            w.todayNet >= 0 ? 'text-cyan-600 dark:text-cyan-400' : 'text-rose-500'
                          }`}
                        >
                          {w.todayNet >= 0 ? '+' : ''}
                          {formatEGP(w.todayNet)}
                        </td>
                        <td className="p-3 font-black text-slate-900 dark:text-white">{formatEGP(w.closing)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            ) : (
              <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 font-bold">
                    <tr>
                      <th className="p-3">المرجع / الفاتورة</th>
                      <th className="p-3">العميل / الطرف</th>
                      <th className="p-3">التفاصيل</th>
                      <th className="p-3">الخزينة</th>
                      <th className="p-3">المبلغ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(dailySubTab === 'sales' || dailySubTab === 'returns') &&
                      (dailySubTab === 'sales' ? dailySummary.daySales : dailySummary.dayReturns).map((s) => (
                        <tr key={s.id}>
                          <td className="p-3 font-mono font-bold text-cyan-500">{s.invoiceNo}</td>
                          <td className="p-3 font-bold">{s.customerName}</td>
                          <td className="p-3 truncate max-w-xs">{s.itemsSummary}</td>
                          <td className="p-3">{s.walletName}</td>
                          <td className="p-3 font-black">{formatEGP(s.total)}</td>
                        </tr>
                      ))}
                    {(dailySubTab === 'purchases' || dailySubTab === 'receipts' || dailySubTab === 'disbursements') &&
                      (dailySubTab === 'purchases'
                        ? dailySummary.purchasesDay
                        : dailySubTab === 'receipts'
                        ? dailySummary.receiptsDay
                        : dailySummary.disbursementsDay
                      ).map((t) => (
                        <tr key={t.id}>
                          <td className="p-3 font-mono font-bold text-cyan-500">{t.refNo}</td>
                          <td className="p-3 font-bold">{t.partyName}</td>
                          <td className="p-3">{t.note || t.category}</td>
                          <td className="p-3">{t.walletName}</td>
                          <td className="p-3 font-black">{formatEGP(t.amount)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Purchases Analysis Report (from Sahl) */}
        {activeReportTab === 'purchases' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 font-bold">عدد عمليات التوريد والمشتريات</div>
                <div className="text-2xl font-black text-cyan-500 mt-1">{allPurchases.length}</div>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 font-bold">إجمالي قيمة المشتريات المسجلة</div>
                <div className="text-2xl font-black text-rose-500 mt-1">{formatEGP(purchasesTotalAll)}</div>
              </div>
            </div>
            <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 font-bold">
                  <tr>
                    <th className="p-3">المرجع</th>
                    <th className="p-3">المورد</th>
                    <th className="p-3">التصنيف / البيان</th>
                    <th className="p-3">الخزينة</th>
                    <th className="p-3">القيمة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {allPurchases.map((p) => (
                    <tr key={p.id}>
                      <td className="p-3 font-mono font-bold text-cyan-500">{p.refNo}</td>
                      <td className="p-3 font-bold">{p.partyName}</td>
                      <td className="p-3">{p.note || p.category}</td>
                      <td className="p-3">{p.walletName}</td>
                      <td className="p-3 font-black text-rose-500">{formatEGP(p.amount)}</td>
                    </tr>
                  ))}
                  {allPurchases.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        لا توجد مشتريات مسجلة بعد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* VAT Tax Report (تقرير الضريبة from Sahl) */}
        {activeReportTab === 'vat' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 font-bold">نسبة الضريبة المفعّلة حالياً</div>
                <div className="text-2xl font-black text-cyan-500 mt-1">{settings.vatRate || 0}%</div>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 font-bold">إجمالي المبيعات الخاضعة</div>
                <div className="text-2xl font-black mt-1">{formatEGP(salesRev - salesVatTotal)}</div>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 font-bold">إجمالي ضريبة القيمة المضافة المحصلة</div>
                <div className="text-2xl font-black text-emerald-500 mt-1">{formatEGP(salesVatTotal)}</div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: P&L & Balance Sheet */}
        {activeReportTab === 'pnl' && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-500 shrink-0" />
              <div>
                <div className="font-extrabold text-sm text-emerald-600 dark:text-emerald-400">
                  الأرقام متصالحة 100% — الميزان المالي متطابق
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  رصيد الخزينة والمحافظ ({formatEGP(reconciledBalance)}) = وارد ({formatEGP(totalIn)}) − منصرف ({formatEGP(totalOut)})
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
              <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5">
                <h3 className="font-extrabold text-sm pb-2 border-b border-slate-200 dark:border-slate-800">
                  قائمة الدخل والأرباح والخسائر (P&L)
                </h3>
                <div className="flex justify-between"><span>إيرادات المبيعات</span><span className="font-bold">{formatEGP(salesRev)}</span></div>
                <div className="flex justify-between text-rose-500"><span>تكلفة البضاعة المباعة</span><span>- {formatEGP(salesCost)}</span></div>
                <div className="flex justify-between"><span>إيرادات الصيانة</span><span className="font-bold">{formatEGP(repairRev)}</span></div>
                <div className="flex justify-between text-rose-500"><span>تكلفة قطع غيار الصيانة</span><span>- {formatEGP(repairParts)}</span></div>
                <div className="flex justify-between text-cyan-500"><span>عمولات المحافظ الإلكترونية</span><span className="font-bold">+ {formatEGP(walletFees)}</span></div>
                <div className="flex justify-between text-rose-500"><span>المصروفات والرواتب</span><span>- {formatEGP(expenses)}</span></div>
                {expenseBreakdown.map((row) => (
                  <div key={row.category} className="flex justify-between ps-4 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>↳ {row.category}</span><span>- {formatEGP(row.amount)}</span>
                  </div>
                ))}
                <div className="flex justify-between items-center pt-3 border-t border-slate-200 dark:border-slate-700 text-sm">
                  <span className="font-black">صافي الربح النهائي</span>
                  <span className={`text-lg font-black ${netProfit >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>{formatEGP(netProfit)}</span>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5">
                <h3 className="font-extrabold text-sm pb-2 border-b border-slate-200 dark:border-slate-800">
                  المركز المالي المختصر
                </h3>
                <div className="flex justify-between"><span>رأس المال المخزني</span><span className="font-bold">{formatEGP(stockValue)}</span></div>
                <div className="flex justify-between"><span>النقدية والمحافظ</span><span className="font-bold text-cyan-500">{formatEGP(reconciledBalance)}</span></div>
                <div className="flex justify-between"><span>مديونيات العملاء</span><span className="font-bold text-emerald-500">{formatEGP(receivables)}</span></div>
                <div className="flex justify-between text-rose-500"><span>مستحقات الموردين</span><span className="font-bold">- {formatEGP(payables)}</span></div>
                <div className="flex justify-between items-center pt-3 border-t border-slate-200 dark:border-slate-700 text-sm">
                  <span className="font-black">صافي حقوق الملكية</span>
                  <span className="text-lg font-black text-cyan-500">{formatEGP(stockValue + reconciledBalance + receivables - payables)}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Sales Analysis */}
        {activeReportTab === 'analysis' && (
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
            <h3 className="font-extrabold text-sm">تحليل المبيعات حسب طريقة الدفع</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {byPaymentMethod.map((row) => (
                <div key={row.method} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 space-y-1">
                  <div className="font-bold text-slate-500">{row.method}</div>
                  <div className="text-lg font-black text-cyan-500">{formatEGP(row.total)}</div>
                  <div className="text-[11px] text-slate-500">
                    {row.count} فاتورة • ربح: <strong className="text-emerald-500">{formatEGP(row.profit)}</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 4: Monthly Reorder & Shortage Report */}
        {activeReportTab === 'reorder' && (
          <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="font-extrabold">الأصناف التي تحتاج توريداً بناءً على «كمية تكفي شهر»</span>
              <span className="font-black text-amber-500">
                تكلفة التوريد التقديرية: {formatEGP(reorderList.reduce((s, r) => s + r.estCost, 0))}
              </span>
            </div>
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 font-bold">
                <tr>
                  <th className="p-3">الصنف</th>
                  <th className="p-3">التصنيف</th>
                  <th className="p-3">المتاح حالياً</th>
                  <th className="p-3">كمية تكفي شهر</th>
                  <th className="p-3">الكمية المطلوب شراؤها</th>
                  <th className="p-3">التكلفة المتوقعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {reorderList.slice(0, 80).map((r) => (
                  <tr key={r.id}>
                    <td className="p-3 font-bold">{r.name}</td>
                    <td className="p-3">{r.category}</td>
                    <td className="p-3 text-rose-500 font-bold">{r.qty}</td>
                    <td className="p-3">{r.monthlyTarget ?? 4}</td>
                    <td className="p-3 font-black text-cyan-500">+{r.needed}</td>
                    <td className="p-3 font-bold">{formatEGP(r.estCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  // ==================== 6-TAB COMPREHENSIVE SETTINGS (ELOS + SAHL) ====================
  const buildBackupPayload = () => {
    const { ownerPinHash: _pinHash, ownerPinSalt: _pinSalt, ...safeSettings } = settings as typeof settings & {
      ownerPinHash?: string;
      ownerPinSalt?: string;
    };
    const sensitiveIncluded = isOwner || currentAppUser?.canViewCosts === true;
    const counts = {
      products: products.length,
      sales: sales.length,
      repairs: repairs.length,
      installments: installments.length,
      customers: customers.length,
      transactions: transactions.length,
      staff: staff.length,
      staffMovements: staffMovements.length,
      shifts: shifts.length,
      stocktakes: stocktakes.length,
    };
    const payload = {
      schemaVersion: 2,
      costsIncluded: sensitiveIncluded,
      sensitiveIncluded,
      exportedAt: new Date().toISOString(),
      shopName: settings.shopName,
      counts,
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
      settings: safeSettings,
    };
    return { payload, counts };
  };

  const downloadBackupFile = async (
    encrypted: boolean
  ): Promise<{ fileName: string; checksum: string; counts: Record<string, number> } | null> => {
    const { payload, counts } = buildBackupPayload();
    setDownloadingBackup(true);
    try {
      const plainJson = JSON.stringify(payload, null, 2);
      const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(plainJson));
      const checksum = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      const filePayload = encrypted ? await encryptBackupJson(payload, backupPassword) : payload;
      const jsonStr = JSON.stringify(filePayload, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const sizeKb = Math.max(1, Math.round(blob.size / 1024));
      const fileName = `osama-erp-backup${encrypted ? '-encrypted' : ''}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      void logAudit(
        encrypted ? 'تصدير نسخة احتياطية مشفرة' : 'تصدير نسخة احتياطية',
        'backup',
        fileName,
        '',
        `بصمة المحتوى ${checksum.slice(0, 16)}… • ${sizeKb} KB`
      );
      pushToast(`تم تحميل النسخة الاحتياطية (${fileName} • ${sizeKb} KB) بنجاح`, 'success');
      return { fileName, checksum, counts };
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'تعذّر تجهيز النسخة الاحتياطية وبصمتها — لم يبدأ أي تصفير.', 'error');
      return null;
    } finally {
      setTimeout(() => setDownloadingBackup(false), 600);
    }
  };

  const handleDownloadBackup = () => downloadBackupFile(false);

  const handleResetBackup = async () => {
    const backup = await handleDownloadBackup();
    if (backup) {
      setResetBackup(backup);
      setResetBackupSaved(false);
    }
  };

  const handleResetBusinessData = async () => {
    if (!resetBackup) return;
    setResettingData(true);
    try {
      const result = await resetBusinessData({
        scope: resetScope,
        confirmation: resetConfirmation,
        reason: resetReason,
        backupFileName: resetBackup.fileName,
        backupChecksum: resetBackup.checksum,
        backupSaved: resetBackupSaved,
        backupCounts: resetBackup.counts,
      });
      if (result.ok) {
        setResetReason('');
        setResetConfirmation('');
        setResetBackupSaved(false);
        setResetBackup(null);
      }
    } finally {
      setResettingData(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') {
        pushToast('ملف النسخة الاحتياطية غير صالح', 'error');
        return;
      }
      if (isEncryptedBackup(parsed)) {
        setPendingEncryptedRestore({ fileName: file.name, envelope: parsed });
        setPendingRestore(null);
        pushToast('النسخة مشفرة — أدخل كلمة مرورها لفكها ومعاينتها', 'warning');
        return;
      }
      setPendingEncryptedRestore(null);
      setPendingRestore({
        fileName: file.name,
        data: parsed,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : undefined,
        counts: {
          products: Array.isArray(parsed.products) ? parsed.products.length : 0,
          sales: Array.isArray(parsed.sales) ? parsed.sales.length : 0,
          customers: Array.isArray(parsed.customers) ? parsed.customers.length : 0,
          transactions: Array.isArray(parsed.transactions) ? parsed.transactions.length : 0,
          repairs: Array.isArray(parsed.repairs) ? parsed.repairs.length : 0,
          installments: Array.isArray(parsed.installments) ? parsed.installments.length : 0,
          staff: Array.isArray(parsed.staff) ? parsed.staff.length : 0,
        },
      });
    } catch {
      pushToast('ملف النسخة الاحتياطية غير صالح أو تالف', 'error');
    } finally {
      if (backupFileRef.current) backupFileRef.current.value = '';
    }
  };

  const handleDecryptRestore = async () => {
    if (!pendingEncryptedRestore) return;
    try {
      const parsed = await decryptBackupJson(pendingEncryptedRestore.envelope, restorePassword);
      setPendingRestore({
        fileName: pendingEncryptedRestore.fileName,
        data: parsed,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : undefined,
        counts: {
          products: Array.isArray(parsed.products) ? parsed.products.length : 0,
          sales: Array.isArray(parsed.sales) ? parsed.sales.length : 0,
          customers: Array.isArray(parsed.customers) ? parsed.customers.length : 0,
          transactions: Array.isArray(parsed.transactions) ? parsed.transactions.length : 0,
          repairs: Array.isArray(parsed.repairs) ? parsed.repairs.length : 0,
          installments: Array.isArray(parsed.installments) ? parsed.installments.length : 0,
          staff: Array.isArray(parsed.staff) ? parsed.staff.length : 0,
        },
      });
      setPendingEncryptedRestore(null);
      setRestorePassword('');
      pushToast('تم فك تشفير النسخة — راجع المعاينة قبل تأكيد الاسترجاع', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'تعذّر فك تشفير النسخة', 'error');
    }
  };

  const confirmRestoreBackup = async () => {
    if (!pendingRestore) return;
    setRestoringBackup(true);
    try {
      // Auto-download a safety backup of current data before restoring
      await handleDownloadBackup();
      await restoreBackupJson(pendingRestore.data);
      setPendingRestore(null);
    } finally {
      setRestoringBackup(false);
    }
  };

  const validateSettingsForm = (): string | null => {
    if (!form.shopName.trim()) return 'اسم المشروع (عربي) مطلوب';
    const phones: [string, string][] = [
      ['رقم الطلبات', form.orderPhone || ''],
      ['رقم الدعم 1', form.supportPhone1 || ''],
      ['رقم الدعم 2', form.supportPhone2 || ''],
    ];
    for (const [label, raw] of phones) {
      const cleaned = raw.replace(/[\s\-+()]/g, '');
      if (cleaned && !/^(01[0125]\d{8}|0\d{8,10}|201[0125]\d{8})$/.test(cleaned)) {
        return `${label} غير صحيح — أدخل رقم مصري صحيح (11 رقم يبدأ بـ 01 أو رقم أرضي)`;
      }
    }
    if (form.taxNumber && !/^[\d\-\s]+$/.test(form.taxNumber.trim())) {
      return 'الرقم الضريبي يجب أن يحتوي على أرقام فقط';
    }
    if (form.commercialReg && !/^[\d\-\s]+$/.test(form.commercialReg.trim())) {
      return 'السجل التجاري يجب أن يحتوي على أرقام فقط';
    }
    const cfCheck = validateCustomFieldsConfigChange(
      settings.customFields as Record<string, unknown> | undefined,
      form.customFields as Record<string, unknown> | undefined,
      { products, customers, sales, repairs, stocktakes }
    );
    if (!cfCheck.allowed) {
      return cfCheck.message;
    }
    return null;
  };

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const validationErr = validateSettingsForm();
        if (validationErr) {
          setLastSaveError(validationErr);
          pushToast(validationErr, 'error');
          return;
        }
        setSavingSettings(true);
        setLastSaveError(null);
        try {
          const ok = await saveSettings(form);
          if (!ok) {
            setLastSaveError('فشل حفظ الإعدادات — تأكد من صلاحية التعديل أو اتصال الإنترنت');
          }
        } finally {
          setSavingSettings(false);
        }
      }}
      className="space-y-4 text-xs"
    >
      {/* Clean Grouped Settings Navigation + Sticky Save Bar */}
      <div className="sticky top-[56px] lg:top-[60px] z-20 space-y-2 bg-slate-100/95 dark:bg-[#020617]/95 backdrop-blur-md py-1.5 -mx-1 px-1 rounded-2xl">
        <div className="flex flex-wrap items-start justify-between gap-2 bg-white dark:bg-[#0f172a] p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 flex-1 min-w-0">
            {(
              [
                [
                  'أساسي',
                  [
                    ['general', 'عام والخزائن والفروع', Settings, 'عام خزينة خزائن فروع فرع موظف مستخدم مستخدمين هاتف عنوان سجل ضريبة'],
                    ['business', 'نشاط المحل', Sliders, 'نشاط المحل وحدات الأجهزة قطع الغيار الإكسسوارات الصيانة إخفاء الصيانة'],
                    ['printing', 'الفواتير والطباعة', Printer, 'فاتورة فواتير طباعة باركود حراري مقاس تذييل شعار'],
                  ],
                ],
                [
                  'سياسات وأمان',
                  [
                    ['policies', 'التسعير والسياسات', Sliders, 'تسعير سعر جملة قطاعي خصم ضريبة قسط أقساط بيع مرتجع نقاط ولاء سياسات'],
                    ['customFields', 'حقول إضافية', ListPlus, 'حقول إضافية مخصصة أصناف عملاء فواتير مشتريات'],
                    ['security', 'الأمان والواجهة', ShieldCheck, 'أمان قفل رمز بين صوت أصوات واجهة دارك لايت حجم خط صلاحيات'],
                  ],
                ],
                [
                  'تكاملات وأدوات',
                  [
                    ['storefront', 'المتجر', Store, 'متجر ستور أونلاين توصيل طلبات'],
                    ['whatsapp', 'واتساب', MessageCircle, 'واتساب وارد صندوق رسائل محادثات رد قوالب تقارير'],
                    ['adhkar', 'الأذكار والتذكير', Sparkles, 'أذكار تذكير تسبيح صلاة على النبي مؤقت'],
                    ['backup', 'النسخ الاحتياطي', Database, 'نسخة احتياطي تصدير استعادة استيراد داتا'],
                  ],
                ],
              ] as const
            ).map(([groupLabel, items]) => (
              <div key={groupLabel} className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] font-black text-slate-400 dark:text-slate-500 px-1.5 select-none">
                  {groupLabel}:
                </span>
                {items.map(([id, label, Icon, keywords]) => {
                  const q = settingsSearch.trim().toLowerCase();
                  const isMatch = q.length > 0 && `${label} ${keywords}`.toLowerCase().includes(q);
                  const isDim = q.length > 0 && !isMatch;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSettingsTab(id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-extrabold transition ${
                        settingsTab === id
                          ? 'bg-emerald-600 text-white shadow'
                          : isMatch
                          ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 ring-1 ring-amber-400'
                          : isDim
                          ? 'text-slate-400 dark:text-slate-500 opacity-55 hover:opacity-100'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" /> {label}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-48">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault();
                }}
                value={settingsSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setSettingsSearch(val);
                  const q = val.trim().toLowerCase();
                  if (!q) return;
                  const defs: [typeof settingsTab, string][] = [
                    ['general', 'عام والخزائن والفروع خزينة خزائن فروع فرع موظف مستخدم مستخدمين هاتف عنوان سجل ضريبة'],
                    ['business', 'نشاط المحل وحدات الأجهزة قطع الغيار الإكسسوارات الصيانة إخفاء الصيانة'],
                    ['policies', 'التسعير وسياسات البيع سعر جملة قطاعي خصم قسط أقساط بيع مرتجع نقاط ولاء'],
                    ['security', 'الأمان والواجهة قفل رمز بين صوت أصوات دارك لايت حجم خط صلاحيات'],
                    ['customFields', 'حقول إضافية مخصصة أصناف عملاء فواتير مشتريات'],
                    ['printing', 'الفواتير والطباعة فاتورة باركود حراري مقاس تذييل شعار'],
                    ['storefront', 'المتجر ستور أونلاين توصيل طلبات'],
                    ['whatsapp', 'واتساب وارد صندوق رسائل محادثات رد قوالب تقارير'],
                    ['adhkar', 'أذكار تذكير تسبيح صلاة على النبي مؤقت'],
                    ['backup', 'النسخ الاحتياطي تصدير استعادة استيراد داتا'],
                  ];
                  const hit = defs.find(([, kw]) => kw.toLowerCase().includes(q));
                  if (hit) setSettingsTab(hit[0]);
                }}
                placeholder="ابحث في الإعدادات..."
                className="w-full pr-8 pl-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold outline-none focus:border-emerald-500"
              />
            </div>
            <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-black text-slate-500 dark:text-slate-300 font-mono">
              {APP_VERSION}
            </span>
          </div>
        </div>

        {settingsTab !== 'backup' && settingsTab !== 'whatsapp' && settingsTab !== 'adhkar' && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl border shadow-sm transition ${
              lastSaveError
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700'
                : hasUnsavedChanges
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700'
                : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex items-center gap-2 font-extrabold">
              {lastSaveError ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                  <span className="text-rose-700 dark:text-rose-300">{lastSaveError}</span>
                </>
              ) : hasUnsavedChanges ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="text-amber-800 dark:text-amber-200">
                    لديك تعديلات غير محفوظة — اضغط «حفظ الإعدادات» لتطبيقها على كامل السيستم
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span className="text-slate-600 dark:text-slate-300">
                    جميع الإعدادات محفوظة ومفعّلة ✓
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              {hasUnsavedChanges && (
                <button
                  type="button"
                  onClick={() => {
                    setForm(hydratedSettings);
                    setLastSaveError(null);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold"
                >
                  تراجع
                </button>
              )}
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-gradient-to-l from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 disabled:opacity-50 text-white font-black shadow"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingSettings ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Tab: حقول إضافية (5 Sahl Sections wired to Products, Customers, POS & Purchases) */}
      {settingsTab === 'customFields' && (
        <div className="space-y-4">
          {/* 1. حقول إضافية للصنف (5 حقول نصية) */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-sm text-sky-600 dark:text-sky-400">
                1. حقول إضافية للصنف
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                يمكنك إضافة بيانات أخرى للصنف مثل الماركة، الموديل، المورد، كمية تكفي شهر، بدائل (تظهر مباشرةً في بطاقة إضافة وتعديل الصنف)
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={`pf-${idx}`}>
                  <label className="block font-bold mb-1 text-slate-600 dark:text-slate-300">
                    اسم الحقل {idx + 1}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      value={cfState.productFields[idx] || ''}
                      onChange={(e) => {
                        const currentLabel = (cfState.productFields[idx] || '').trim();
                        const nextLabel = e.target.value;
                        if (currentLabel && currentLabel !== nextLabel.trim()) {
                          const hasProductValues = products.some((p) => Boolean(p.customFields?.[currentLabel]?.trim()));
                          const hasSaleSnapshots = sales.some((sale) =>
                            (sale.items || []).some((item) => Boolean(item.customFields?.[currentLabel]?.trim()))
                          );
                          if (hasProductValues || hasSaleSnapshots) {
                            window.alert(`لا يمكن تغيير اسم الحقل «${currentLabel}» لوجود بيانات مرتبطة به. انقل البيانات أولاً أو اترك الاسم كما هو.`);
                            return;
                          }
                        }
                        const next = [...cfState.productFields];
                        next[idx] = nextLabel;
                        updateCustomFields({ productFields: next });
                      }}
                      placeholder={
                      idx === 0
                        ? 'مثال: الماركه'
                        : idx === 1
                        ? 'مثال: كميه تكفى شهر'
                        : idx === 2
                        ? 'مثال: بدائل'
                        : 'اختياري...'
                    }
                      className="min-w-0 flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const label = (cfState.productFields[idx] || '').trim();
                        if (!label) return;
                        const usage = findCustomFieldUsage('product', label, {
                          products,
                          sales,
                          repairs,
                          stocktakes,
                        });
                        if (usage.blocked) {
                          window.alert(formatCustomFieldUsageMessage('delete', label, usage));
                          return;
                        }
                        const next = cfState.productFields.filter((_, fieldIndex) => fieldIndex !== idx);
                        updateCustomFields({ productFields: next });
                      }}
                      disabled={!cfState.productFields[idx]}
                      className="shrink-0 p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30"
                      title="حذف الحقل إذا لم تكن عليه بيانات مرتبطة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
              {cfState.productFields.length < 5 && (
                <button
                  type="button"
                  onClick={() => updateCustomFields({ productFields: [...cfState.productFields, ''] })}
                  className="px-3 py-2 rounded-xl border border-dashed border-sky-500/50 text-sky-600 dark:text-sky-400 font-bold text-xs"
                >
                  <Plus className="inline w-3.5 h-3.5 ml-1" /> إضافة حقل صنف
                </button>
              )}
            </div>
          </div>

          {/* 2. حقول إضافية للعميل / الحساب (5 حقول نصية — مرتبطة بقسم العملاء والموردين) */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-sm text-sky-600 dark:text-sky-400">
                2. حقول إضافية للعميل / الحساب
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                يمكنك إضافة بيانات أخرى للعميل أو المورد (تظهر مباشرةً في قسم «العملاء» الحالي) مثل المدينة، الدولة، التصنيف الفرعي
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={`cf-${idx}`}>
                  <label className="block font-bold mb-1 text-slate-600 dark:text-slate-300">
                    اسم الحقل {idx + 1}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      value={cfState.customerFields[idx] || ''}
                      onChange={(e) => {
                        const next = [...cfState.customerFields];
                        next[idx] = e.target.value;
                        updateCustomFields({ customerFields: next });
                      }}
                      placeholder={
                        idx === 0
                          ? 'مثال: المدينة'
                          : idx === 1
                          ? 'مثال: الدولة'
                          : idx === 2
                          ? 'مثال: التصنيف الفرعي'
                          : 'اختياري...'
                      }
                      className="min-w-0 flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const label = (cfState.customerFields[idx] || '').trim();
                        if (!label) return;
                        const usage = findCustomFieldUsage('customer', label, { customers });
                        if (usage.blocked) {
                          window.alert(formatCustomFieldUsageMessage('delete', label, usage));
                          return;
                        }
                        const next = [...cfState.customerFields];
                        next[idx] = '';
                        updateCustomFields({ customerFields: next });
                      }}
                      disabled={!cfState.customerFields[idx]}
                      className="shrink-0 p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30"
                      title="حذف الحقل إذا لم تكن عليه بيانات مرتبطة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 3. حقول إضافية للفاتورة (5 حقول نصية) */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-sm text-sky-600 dark:text-sky-400">
                3. حقول إضافية للفاتورة
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                يمكنك إضافة بيانات أخرى للفاتورة، تظهر في أسفل شاشة الفاتورة (مثل: اسم المستلم، اسم العميل النقدي، رقم السيارة ... إلخ)
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={`if-${idx}`}>
                  <label className="block font-bold mb-1 text-slate-600 dark:text-slate-300">
                    اسم الحقل {idx + 1}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      value={cfState.invoiceFields[idx] || ''}
                      onChange={(e) => {
                        const next = [...cfState.invoiceFields];
                        next[idx] = e.target.value;
                        updateCustomFields({ invoiceFields: next });
                      }}
                      placeholder={
                        idx === 0
                          ? 'مثال: اسم المستلم'
                          : idx === 1
                          ? 'مثال: اسم العميل النقدي'
                          : idx === 2
                          ? 'مثال: رقم السيارة'
                          : 'اختياري...'
                      }
                      className="min-w-0 flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const label = (cfState.invoiceFields[idx] || '').trim();
                        if (!label) return;
                        const usage = findCustomFieldUsage('invoice', label, { sales, repairs });
                        if (usage.blocked) {
                          window.alert(formatCustomFieldUsageMessage('delete', label, usage));
                          return;
                        }
                        const next = [...cfState.invoiceFields];
                        next[idx] = '';
                        updateCustomFields({ invoiceFields: next });
                      }}
                      disabled={!cfState.invoiceFields[idx]}
                      className="shrink-0 p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30"
                      title="حذف الحقل إذا لم تكن عليه بيانات مرتبطة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 4. حقول إضافية حسابية للفاتورة (بيع + شراء — مطابقة للصورة) */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-sm text-sky-600 dark:text-sky-400">
                4. حقول إضافية حسابية للفاتورة
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                يمكنك إضافة إضافات ثابتة لإجمالي فاتورة البيع أو الشراء تُوزّع على أصناف الفاتورة، مثل ضريبة القيمة المضافة أو تكلفة الشحن أو تكلفة الصيانة .. إلخ
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* بيع (حقلان: اسم + نسبة افتراضية + قيمة افتراضية) */}
              <div className="rounded-xl border border-sky-200 dark:border-sky-800/60 overflow-hidden">
                <div className="bg-[#1ea7e1] text-white text-center font-black py-1.5 text-xs">
                  بيع
                </div>
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/50 dark:bg-slate-900/40">
                  {([0, 1] as const).map((idx) => {
                    const item = cfState.saleCalcFields[idx];
                    const updateItem = (patch: Partial<typeof item>) => {
                      const next: [typeof item, typeof item] = [
                        { ...cfState.saleCalcFields[0] },
                        { ...cfState.saleCalcFields[1] },
                      ];
                      next[idx] = { ...next[idx], ...patch };
                      updateCustomFields({ saleCalcFields: next });
                    };
                    return (
                      <div key={`scf-${idx}`} className="space-y-2">
                        <div>
                          <label className="block font-bold mb-1">اسم الحقل {idx + 1}</label>
                          <input
                            value={item.label}
                            onChange={(e) => updateItem({ label: e.target.value })}
                            placeholder={idx === 0 ? 'مثال: خدمة / تركيب' : 'مثال: شحن / تغليف'}
                            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              نسبة افتراضية %
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="0.5"
                              value={item.defaultPercent}
                              onChange={(e) =>
                                updateItem({
                                  defaultPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-black text-center"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                              قيمة افتراضية
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={item.defaultAmount}
                              onChange={(e) =>
                                updateItem({
                                  defaultAmount: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-black text-center"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* شراء (حقلان: اسم الحقل) */}
              <div className="rounded-xl border border-sky-200 dark:border-sky-800/60 overflow-hidden">
                <div className="bg-[#1ea7e1] text-white text-center font-black py-1.5 text-xs">
                  شراء
                </div>
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/50 dark:bg-slate-900/40">
                  {([0, 1] as const).map((idx) => (
                    <div key={`pcf-${idx}`}>
                      <label className="block font-bold mb-1">اسم الحقل {idx + 1}</label>
                      <input
                        value={cfState.purchaseCalcFields[idx] || ''}
                        onChange={(e) => {
                          const next: [string, string] = [
                            cfState.purchaseCalcFields[0] || '',
                            cfState.purchaseCalcFields[1] || '',
                          ];
                          next[idx] = e.target.value;
                          updateCustomFields({ purchaseCalcFields: next });
                        }}
                        placeholder={idx === 0 ? 'مثال: تكلفة الشحن / نقل' : 'مثال: ضريبة / جمارك'}
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 5. حقول إضافية لكل صنف بالفاتورة (3 حقول نصية) */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-sm text-sky-600 dark:text-sky-400">
                5. حقول إضافية لكل صنف بالفاتورة
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                يمكنك إضافة بيانات إضافية لكل صنف بالفاتورة مثل اللون أو ملاحظات أو الكرتون، تظهر ضمن خيارات السطر/الصنف داخل الفاتورة
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[0, 1, 2].map((idx) => (
                <div key={`iif-${idx}`}>
                  <label className="block font-bold mb-1 text-slate-600 dark:text-slate-300">
                    اسم الحقل {idx + 1}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      value={cfState.invoiceItemFields[idx] || ''}
                      onChange={(e) => {
                        const next = [...cfState.invoiceItemFields];
                        next[idx] = e.target.value;
                        updateCustomFields({ invoiceItemFields: next });
                      }}
                      placeholder={
                        idx === 0
                          ? 'مثال: اللون'
                          : idx === 1
                          ? 'مثال: ملاحظات'
                          : 'مثال: الكرتون'
                      }
                      className="min-w-0 flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const label = (cfState.invoiceItemFields[idx] || '').trim();
                        if (!label) return;
                        const usage = findCustomFieldUsage('invoiceItem', label, {
                          sales,
                          repairs,
                          stocktakes,
                        });
                        if (usage.blocked) {
                          window.alert(formatCustomFieldUsageMessage('delete', label, usage));
                          return;
                        }
                        const next = [...cfState.invoiceItemFields];
                        next[idx] = '';
                        updateCustomFields({ invoiceItemFields: next });
                      }}
                      disabled={!cfState.invoiceItemFields[idx]}
                      className="shrink-0 p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30"
                      title="حذف الحقل إذا لم تكن عليه بيانات مرتبطة"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 1: General Settings (6 Sahl Sections + VAT/Font + Dual UI Mode) */}
      {settingsTab === 'general' && (
        <div className="space-y-5">
          {/* ================= MAIN 2-COLUMN SAHL GENERAL LAYOUT ================= */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* RIGHT 5 COLS: 1. المخازن/الفروع  |  2. الخزائن/طرق السداد  |  3. مستخدمي البرنامج */}
            <div className="xl:col-span-5 space-y-4">
              {/* 1. المخازن / الفروع */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-black text-sm text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
                    <Building2 className="w-4 h-4" /> المخازن / الفروع
                  </h3>
                  <span className="text-[10px] font-bold text-slate-400">
                    {branchesList.filter((b) => b.active).length} مفعّل من {branchesList.length}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  {/* List Box */}
                  <div className="flex-1 min-h-[124px] max-h-48 overflow-y-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 divide-y divide-slate-200/70 dark:divide-slate-800">
                    {branchesList.map((br) => {
                      const isSel = selBranchId === br.id;
                      return (
                        <div
                          key={br.id}
                          onClick={() => setSelBranchId(br.id)}
                          className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer select-none transition ${
                            isSel
                              ? 'bg-[#22b567] text-white font-black'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800 font-bold'
                          } ${!br.active && !isSel ? 'opacity-50 line-through' : ''}`}
                        >
                          <label
                            className="flex items-center gap-2 cursor-pointer flex-1 min-w-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={br.active}
                              onChange={() =>
                                setBranchesList(
                                  branchesList.map((x) => (x.id === br.id ? { ...x, active: !x.active } : x))
                                )
                              }
                              className="w-4 h-4 accent-blue-600 shrink-0"
                            />
                            <span className="truncate">{br.name}</span>
                          </label>
                        </div>
                      );
                    })}
                  </div>

                  {/* Classic Sahl Side Action Buttons */}
                  <div className="sm:w-28 grid grid-cols-5 sm:grid-cols-1 gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setBranchEditorMode('add');
                        setBranchDraft('');
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-500/15 hover:text-blue-600 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5 text-blue-600" />
                      <span className="hidden sm:inline">جديد</span>
                    </button>
                    <button
                      type="button"
                      disabled={!selBranchId}
                      onClick={() => {
                        const target = branchesList.find((b) => b.id === selBranchId);
                        if (!target) return;
                        setBranchEditorMode('edit');
                        setBranchDraft(target.name);
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-500/15 hover:text-amber-600 disabled:opacity-40 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">تعديل</span>
                    </button>
                    <button
                      type="button"
                      disabled={!selBranchId || branchesList.length <= 1}
                      onClick={() => {
                        const next = branchesList.filter((b) => b.id !== selBranchId);
                        setBranchesList(next);
                        setSelBranchId(next[0]?.id || '');
                        setBranchEditorMode('none');
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 hover:text-rose-600 disabled:opacity-40 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Minus className="w-3.5 h-3.5 text-rose-500" />
                      <span className="hidden sm:inline">حذف</span>
                    </button>
                    <div className="col-span-2 sm:col-span-1 grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={!selBranchId}
                        onClick={() => setBranchesList(moveItem(branchesList, selBranchId, -1))}
                        className="py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                        title="تحريك لأعلى"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!selBranchId}
                        onClick={() => setBranchesList(moveItem(branchesList, selBranchId, 1))}
                        className="py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                        title="تحريك لأسفل"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {branchEditorMode !== 'none' && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      autoFocus
                      value={branchDraft}
                      onChange={(e) => setBranchDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const trimmed = branchDraft.trim();
                          if (!trimmed) return;
                          if (branchEditorMode === 'add') {
                            const id = `br-${Date.now()}`;
                            setBranchesList([...branchesList, { id, name: trimmed, active: true }]);
                            setSelBranchId(id);
                          } else {
                            setBranchesList(
                              branchesList.map((x) => (x.id === selBranchId ? { ...x, name: trimmed } : x))
                            );
                          }
                          setBranchDraft('');
                          setBranchEditorMode('none');
                        }
                      }}
                      placeholder={branchEditorMode === 'add' ? 'اسم المخزن / الفرع الجديد...' : 'تعديل اسم المخزن...'}
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-sky-500/60 font-bold outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const trimmed = branchDraft.trim();
                        if (!trimmed) return;
                        if (branchEditorMode === 'add') {
                          const id = `br-${Date.now()}`;
                          setBranchesList([...branchesList, { id, name: trimmed, active: true }]);
                          setSelBranchId(id);
                        } else {
                          setBranchesList(
                            branchesList.map((x) => (x.id === selBranchId ? { ...x, name: trimmed } : x))
                          );
                        }
                        setBranchDraft('');
                        setBranchEditorMode('none');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-black"
                    >
                      حفظ
                    </button>
                    <button
                      type="button"
                      onClick={() => setBranchEditorMode('none')}
                      className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* 2. الخزائن / طرق السداد */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-black text-sm text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
                    <Wallet className="w-4 h-4" /> الخزائن / طرق السداد
                  </h3>
                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                    تظهر تلقائياً في شاشة البيع (POS)
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="flex-1 min-h-[168px] max-h-56 overflow-y-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 divide-y divide-slate-200/70 dark:divide-slate-800">
                    {walletsList.map((wl) => {
                      const isSel = selWalletId === wl.id;
                      return (
                        <div
                          key={wl.id}
                          onClick={() => setSelWalletId(wl.id)}
                          className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer select-none transition ${
                            isSel
                              ? 'bg-[#22b567] text-white font-black'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800 font-bold'
                          } ${!wl.active && !isSel ? 'opacity-50 line-through' : ''}`}
                        >
                          <label
                            className="flex items-center gap-2 cursor-pointer flex-1 min-w-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={wl.active}
                              onChange={() => {
                                const activeCount = walletsList.filter((x) => x.active).length;
                                if (wl.active && activeCount <= 1) {
                                  pushToast('يجب بقاء خزينة واحدة مفعّلة على الأقل', 'warning');
                                  return;
                                }
                                setWalletsList(
                                  walletsList.map((x) => (x.id === wl.id ? { ...x, active: !x.active } : x))
                                );
                              }}
                              className="w-4 h-4 accent-blue-600 shrink-0"
                            />
                            <span className="truncate">{wl.name}</span>
                          </label>
                        </div>
                      );
                    })}
                  </div>

                  <div className="sm:w-28 grid grid-cols-5 sm:grid-cols-1 gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setWalletEditorMode('add');
                        setWalletDraft('');
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-500/15 hover:text-blue-600 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5 text-blue-600" />
                      <span className="hidden sm:inline">جديد</span>
                    </button>
                    <button
                      type="button"
                      disabled={!selWalletId}
                      onClick={() => {
                        const target = walletsList.find((w) => w.id === selWalletId);
                        if (!target) return;
                        setWalletEditorMode('edit');
                        setWalletDraft(target.name);
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-500/15 hover:text-amber-600 disabled:opacity-40 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">تعديل</span>
                    </button>
                    <button
                      type="button"
                      disabled={!selWalletId || walletsList.length <= 1}
                      onClick={() => {
                        const next = walletsList.filter((w) => w.id !== selWalletId);
                        if (!next.some((w) => w.active) && next[0]) next[0] = { ...next[0], active: true };
                        setWalletsList(next);
                        setSelWalletId(next[0]?.id || '');
                        setWalletEditorMode('none');
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 hover:text-rose-600 disabled:opacity-40 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Minus className="w-3.5 h-3.5 text-rose-500" />
                      <span className="hidden sm:inline">حذف</span>
                    </button>
                    <div className="col-span-2 sm:col-span-1 grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={!selWalletId}
                        onClick={() => setWalletsList(moveItem(walletsList, selWalletId, -1))}
                        className="py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                        title="تحريك لأعلى"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!selWalletId}
                        onClick={() => setWalletsList(moveItem(walletsList, selWalletId, 1))}
                        className="py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                        title="تحريك لأسفل"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {walletEditorMode !== 'none' && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      autoFocus
                      value={walletDraft}
                      onChange={(e) => setWalletDraft(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const trimmed = walletDraft.trim();
                          if (!trimmed) return;
                          if (walletEditorMode === 'add') {
                            const id = `wl-${Date.now()}`;
                            await setWalletsList([...walletsList, { id, name: trimmed, active: true }]);
                            setSelWalletId(id);
                          } else {
                            await setWalletsList(
                              walletsList.map((x) => (x.id === selWalletId ? { ...x, name: trimmed } : x))
                            );
                          }
                          setWalletDraft('');
                          setWalletEditorMode('none');
                        }
                      }}
                      placeholder={
                        walletEditorMode === 'add'
                          ? 'مثال: نقدي محمود، فودافون كاش، إنستاباي...'
                          : 'تعديل اسم الخزينة / طريقة السداد...'
                      }
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-sky-500/60 font-bold outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const trimmed = walletDraft.trim();
                        if (!trimmed) return;
                        if (walletEditorMode === 'add') {
                          const id = `wl-${Date.now()}`;
                          await setWalletsList([...walletsList, { id, name: trimmed, active: true }]);
                          setSelWalletId(id);
                        } else {
                          await setWalletsList(
                            walletsList.map((x) => (x.id === selWalletId ? { ...x, name: trimmed } : x))
                          );
                        }
                        setWalletDraft('');
                        setWalletEditorMode('none');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-black"
                    >
                      حفظ
                    </button>
                    <button
                      type="button"
                      onClick={() => setWalletEditorMode('none')}
                      className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* 3. مستخدمي البرنامج */}
              <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="font-black text-sm text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
                    <Users className="w-4 h-4" /> مستخدمي البرنامج
                  </h3>
                  <span className="text-[10px] font-bold text-slate-400">
                    {orderedAppUsers.length} موظف + المالك
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="flex-1 min-h-[152px] max-h-52 overflow-y-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 divide-y divide-slate-200/70 dark:divide-slate-800">
                    {/* Owner / Admin Row */}
                    <div
                      onClick={() => setSelUserId('owner-admin')}
                      onDoubleClick={() => {
                        if (!isOwner) {
                          pushToast('عرض أو تعديل حساب المالك متاح فقط لمالك المؤسسة', 'error');
                          return;
                        }
                        setSelUserId('owner-admin');
                        setEditingUser(null);
                        setViewingAdminModal(true);
                        setUserModalOpen(true);
                      }}
                      className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer select-none transition ${
                        selUserId === 'owner-admin'
                          ? 'bg-[#22b567] text-white font-black'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800 font-bold'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input type="checkbox" checked readOnly className="w-4 h-4 accent-blue-600 shrink-0" />
                        <span className="truncate">admin ({user?.displayName || 'المالك'})</span>
                      </div>
                      <span className="text-[10px] opacity-80 shrink-0">مدير النظام</span>
                    </div>

                    {orderedAppUsers.map((u) => {
                      const isSel = selUserId === u.id;
                      return (
                        <div
                          key={u.id}
                          onClick={() => setSelUserId(u.id)}
                          onDoubleClick={() => {
                            if (!isOwner) return;
                            setSelUserId(u.id);
                            setViewingAdminModal(false);
                            setEditingUser(u);
                            setUserModalOpen(true);
                          }}
                          className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer select-none transition ${
                            isSel
                              ? 'bg-[#22b567] text-white font-black'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800 font-bold'
                          } ${!u.active && !isSel ? 'opacity-50 line-through' : ''}`}
                        >
                          <label
                            className="flex items-center gap-2 cursor-pointer flex-1 min-w-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={u.active}
                              disabled={!isOwner}
                              onChange={() => void updateAppUser(u.id, { active: !u.active })}
                              className="w-4 h-4 accent-blue-600 shrink-0"
                            />
                            <span className="truncate">{u.displayName}</span>
                            <span className="text-[10px] font-mono opacity-75 truncate">@{u.username}</span>
                          </label>
                          <span className="text-[10px] opacity-80 shrink-0">
                            {u.role === 'manager'
                              ? 'مشرف'
                              : u.role === 'cashier'
                              ? 'كاشير'
                              : u.role === 'technician'
                              ? 'فني'
                              : 'مشاهد'}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="sm:w-28 grid grid-cols-5 sm:grid-cols-1 gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={!isOwner}
                      onClick={() => {
                        setViewingAdminModal(false);
                        setEditingUser(null);
                        setUserModalOpen(true);
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-500/15 hover:text-blue-600 disabled:opacity-40 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5 text-blue-600" />
                      <span className="hidden sm:inline">جديد</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isOwner || !selUserId}
                      onClick={() => {
                        if (!isOwner) {
                          pushToast('تعديل حساب المالك أو المستخدمين متاح فقط لمالك المؤسسة', 'error');
                          return;
                        }
                        if (selUserId === 'owner-admin') {
                          setEditingUser(null);
                          setViewingAdminModal(true);
                          setUserModalOpen(true);
                          return;
                        }
                        const target = orderedAppUsers.find((u) => u.id === selUserId);
                        if (!target) return;
                        setViewingAdminModal(false);
                        setEditingUser(target);
                        setUserModalOpen(true);
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-500/15 hover:text-amber-600 disabled:opacity-40 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">تعديل</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isOwner || !selUserId || selUserId === 'owner-admin'}
                      onClick={async () => {
                        const target = orderedAppUsers.find((u) => u.id === selUserId);
                        if (!target) return;
                        if (
                          !window.confirm(
                            `تحذير: هل أنت متأكد من حذف حساب المستخدم «${target.displayName || target.username}» نهائياً؟`
                          )
                        ) {
                          return;
                        }
                        await deleteAppUser(target.id);
                        setSelUserId('owner-admin');
                      }}
                      className="py-2 px-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 hover:text-rose-600 disabled:opacity-40 border border-slate-200 dark:border-slate-700 font-extrabold inline-flex items-center justify-center gap-1"
                    >
                      <Minus className="w-3.5 h-3.5 text-rose-500" />
                      <span className="hidden sm:inline">حذف</span>
                    </button>
                    <div className="col-span-2 sm:col-span-1 grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={!selUserId || selUserId === 'owner-admin'}
                        onClick={() => moveAppUserOrder(selUserId, -1)}
                        className="py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                        title="تحريك لأعلى"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!selUserId || selUserId === 'owner-admin'}
                        onClick={() => moveAppUserOrder(selUserId, 1)}
                        className="py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 border border-slate-200 dark:border-slate-700 flex items-center justify-center"
                        title="تحريك لأسفل"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* LEFT 7 COLS: 4. المشروع  |  5. قوائم أسعار البيع  |  6. العملة  |  الضرائب وحجم الخط */}
            <div className="xl:col-span-7 space-y-4">
              {/* 4. بيانات المشروع (تظهر في طباعة الفواتير) */}
              <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="font-black text-sm text-sky-600 dark:text-sky-400">
                      المشروع (تظهر هذه البيانات في طباعة الفواتير)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const hasExisting = Boolean(form.shopName?.trim() || form.address?.trim() || form.orderPhone?.trim());
                      const overwrite = !hasExisting || window.confirm('توجد بيانات مكتوبة حالياً. هل تريد استبدالها ببيانات مؤسسة أسامة الافتراضية؟ (إلغاء = ملء الحقول الفارغة فقط)');
                      setForm((prev) => {
                        if (overwrite) return { ...prev, ...OSAMA_PROJECT_PRESET };
                        const next = { ...prev };
                        for (const [k, v] of Object.entries(OSAMA_PROJECT_PRESET)) {
                          const cur = (prev as unknown as Record<string, unknown>)[k];
                          if (!cur || (typeof cur === 'string' && !cur.trim())) {
                            (next as unknown as Record<string, unknown>)[k] = v;
                          }
                        }
                        return next;
                      });
                      pushToast('تم تعبئة البيانات — اضغط «حفظ الإعدادات» بالأعلى لتأكيد الحفظ', 'info');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 text-[11px] font-extrabold transition"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> تعبئة بيانات مؤسسة أسامة
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1">اسم المشروع (عربي)</label>
                    <input
                      value={form.shopName}
                      onChange={(e) => setForm({ ...form, shopName: e.target.value })}
                      placeholder="مؤسسة أسامة لخدمات الهاتف المحمول"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">اسم المشروع (إنجليزي)</label>
                    <input
                      dir="ltr"
                      value={form.shopNameEn}
                      onChange={(e) => setForm({ ...form, shopNameEn: e.target.value })}
                      placeholder="OSAMA FOR MOBILE SERVICES"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-bold mb-1">رقم الطلبات والواتساب</label>
                    <input
                      dir="ltr"
                      value={form.orderPhone}
                      onChange={(e) => setForm({ ...form, orderPhone: e.target.value })}
                      placeholder="01080130059"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الشكاوى والمقترحات 1</label>
                    <input
                      dir="ltr"
                      value={form.supportPhone1}
                      onChange={(e) => setForm({ ...form, supportPhone1: e.target.value })}
                      placeholder="01030178142"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الشكاوى والمقترحات 2</label>
                    <input
                      dir="ltr"
                      value={form.supportPhone2}
                      onChange={(e) => setForm({ ...form, supportPhone2: e.target.value })}
                      placeholder="01001886474"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1">العنوان</label>
                    <input
                      value={form.address}
                      onChange={(e) => setForm({ ...form, address: e.target.value })}
                      placeholder="برج الصفوة - الميدان - سيدي سالم، كفر الشيخ"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الشعار / الوصف المختصر (يظهر بالفاتورة والمتجر)</label>
                    <input
                      value={form.tagline}
                      onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                      placeholder="بيع وصيانة وقطع غيار وإكسسوارات الهواتف المحمولة"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold"
                    />
                  </div>
                </div>
              </div>

              {/* 5. العملة */}
              <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="font-black text-sm text-sky-600 dark:text-sky-400 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
                  <Coins className="w-4 h-4" /> العملة
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block font-bold mb-1">اسم العملة</label>
                    <input
                      value={form.currencyName ?? 'جنيه'}
                      onChange={(e) => setForm({ ...form, currencyName: e.target.value })}
                      placeholder="جنيه"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">تتكون من</label>
                    <select
                      value={form.currencySubUnitCount ?? 100}
                      onChange={(e) =>
                        setForm({ ...form, currencySubUnitCount: Number(e.target.value) || 100 })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black"
                    >
                      <option value={100}>100</option>
                      <option value={1000}>1000</option>
                      <option value={10}>10</option>
                      <option value={1}>1</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold mb-1">اسم العملة الصغرى</label>
                    <input
                      value={form.currencySubUnitName ?? 'قرش'}
                      onChange={(e) => setForm({ ...form, currencySubUnitName: e.target.value })}
                      placeholder="قرش"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">رمز العملة</label>
                    <input
                      value={form.currencySymbol ?? 'ج.م'}
                      onChange={(e) => setForm({ ...form, currencySymbol: e.target.value })}
                      placeholder="ج.م"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black text-center"
                    />
                  </div>
                </div>
              </div>

              {/* 6. الضرائب والسجل التجاري */}
              <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="font-extrabold text-sm pb-2 border-b border-slate-200 dark:border-slate-800">
                  الضرائب والبيانات القانونية
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-bold mb-1">الرقم الضريبي</label>
                    <input
                      dir="ltr"
                      value={form.taxNumber || ''}
                      onChange={(e) => setForm({ ...form, taxNumber: e.target.value })}
                      placeholder="اختياري"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">السجل التجاري</label>
                    <input
                      dir="ltr"
                      value={form.commercialReg || ''}
                      onChange={(e) => setForm({ ...form, commercialReg: e.target.value })}
                      placeholder="اختياري"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <div>
                    <label className="block font-bold mb-1">نسبة ضريبة القيمة المضافة %</label>
                    <input
                      type="number"
                      value={form.vatRate ?? 0}
                      onChange={(e) => setForm({ ...form, vatRate: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    />
                  </div>
                  <label className="flex items-center gap-2 sm:pt-5 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.autoApplyVat)}
                      onChange={(e) => setForm({ ...form, autoApplyVat: e.target.checked })}
                      className="accent-cyan-500 w-4 h-4"
                    />
                    <span>إضافة الضريبة تلقائياً لفواتير البيع</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Full 7-Tab Sahl User Data & Permissions Screen */}
          <UserPermissionsModal
            open={userModalOpen}
            editingUser={editingUser}
            readOnlyAdmin={viewingAdminModal}
            availableBranches={branchesList.filter((b) => b.active).map((b) => b.name)}
            availableWallets={walletsList.filter((w) => w.active).map((w) => w.name)}
            onClose={() => {
              setUserModalOpen(false);
              setViewingAdminModal(false);
            }}
          />
        </div>
      )}

      {settingsTab === 'business' && (
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-black text-sm text-sky-600 dark:text-sky-400">نشاط المحل والوحدات المفعّلة</h3>
            <p className="text-xs text-slate-500">فعّل الأقسام التي يستخدمها المحل. تعطيل أي قسم يخفيه من الواجهة ولا يحذف بياناته السابقة.</p>
            {([
              ['devices', 'بيع وشراء الأجهزة', 'الأجهزة الجديدة والمستعملة وفواتيرها'],
              ['parts', 'قطع غيار الموبايل', 'مخزون الشاشات والبطاريات والفلاتات وقطع الغيار'],
              ['accessories', 'الإكسسوارات', 'مخزون وبيع الإكسسوارات'],
              ['repairs', 'الصيانة والإصلاح', 'تذاكر استلام الأجهزة والفنيين ومراحل الصيانة'],
            ] as const).map(([key, label, hint]) => (
              <label key={key} className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer">
                <span className="min-w-0">
                  <span className="block font-extrabold">{label}</span>
                  <span className="block text-[11px] text-slate-500 mt-0.5">{hint}</span>
                </span>
                <input
                  type="checkbox"
                  checked={form.businessModules?.[key] ?? true}
                  onChange={(e) => setForm((prev) => ({
                    ...prev,
                    businessModules: {
                      devices: prev.businessModules?.devices ?? true,
                      parts: prev.businessModules?.parts ?? true,
                      accessories: prev.businessModules?.accessories ?? true,
                      repairs: prev.businessModules?.repairs ?? true,
                      [key]: e.target.checked,
                    },
                  }))}
                  className="mt-1 w-5 h-5 accent-emerald-600 shrink-0"
                />
              </label>
            ))}
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/20 p-3 text-[11px] text-amber-900 dark:text-amber-200">
              تعطيل الصيانة لا يحذف التذاكر أو الحركات المالية أو سجل قطع الغيار. عند إعادة تفعيلها ستظهر البيانات السابقة مرة أخرى. لا يتم إيقاف صلاحيات الموظفين أو حذف حساباتهم تلقائيًا.
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: التسعير وسياسات البيع وسلوك نقطة البيع */}
      {settingsTab === 'policies' && (
        <div className="space-y-4">
          {/* قوائم أسعار البيع (4 مستويات) + تذكّر آخر سعر للعميل */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-sm text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
                <Tag className="w-4 h-4" /> قوائم أسعار البيع وتذكّر أسعار العملاء
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                تظهر هذه التسميات مباشرةً في بطاقة الصنف، جدول المخزن، وشاشة البيع.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block font-bold mb-1">سعر البيع الأول</label>
                <input
                  value={form.priceList1 ?? 'سعر البيع'}
                  onChange={(e) => setForm({ ...form, priceList1: e.target.value })}
                  placeholder="سعر البيع"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">سعر البيع الثاني</label>
                <input
                  value={form.priceList2 ?? 'جملة'}
                  onChange={(e) => setForm({ ...form, priceList2: e.target.value })}
                  placeholder="جملة"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">سعر البيع الثالث</label>
                <input
                  value={form.priceList3 ?? ''}
                  onChange={(e) => setForm({ ...form, priceList3: e.target.value })}
                  placeholder="جملة الجملة"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">سعر البيع الرابع (أقل سعر)</label>
                <input
                  value={form.priceList4 ?? ''}
                  onChange={(e) => setForm({ ...form, priceList4: e.target.value })}
                  placeholder="أقل سعر بيع"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1.5 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70">
              <label className="flex items-center gap-2 cursor-pointer font-bold flex-1 min-w-[230px]">
                <input
                  type="checkbox"
                  checked={form.rememberCustomerPrice !== false}
                  onChange={(e) => setForm({ ...form, rememberCustomerPrice: e.target.checked })}
                  className="w-4 h-4 accent-blue-600 shrink-0"
                />
                <span>استخدم سعر بيع الصنف الأخير للعميل تلقائياً حتى لو اختلف عن السعر الحالي لمدة</span>
              </label>
              <div className="flex items-center gap-1.5 shrink-0">
                <select
                  value={form.rememberCustomerPriceMonths ?? 12}
                  disabled={form.rememberCustomerPrice === false}
                  onChange={(e) =>
                    setForm({ ...form, rememberCustomerPriceMonths: Number(e.target.value) || 12 })
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-black disabled:opacity-50"
                >
                  {[1, 2, 3, 6, 12, 24, 36].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <span className="font-bold">شهر</span>
              </div>
            </div>
          </div>

          {/* سياسات البيع والعمولات والتسعير التلقائي */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="font-black text-sm text-sky-600 dark:text-sky-400 pb-2 border-b border-slate-200 dark:border-slate-800">
              سياسات البيع، العمولات، والتسعير التلقائي
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold mb-1">سياسة البيع بسعر أقل من التكلفة</label>
                <select
                  value={form.lossSalePolicy}
                  onChange={(e) => setForm({ ...form, lossSalePolicy: e.target.value as 'warn' | 'block' | 'allow' })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="warn">مسموح مع تحذير</option>
                  <option value="block">ممنوع نهائياً</option>
                  <option value="allow">مسموح بدون تحذير</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">وقت احتساب عمولة فني الصيانة</label>
                <select
                  value={form.commissionTiming}
                  onChange={(e) => setForm({ ...form, commissionTiming: e.target.value as 'on_delivery' | 'on_ready' })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="on_delivery">عند تسليم الجهاز للعميل</option>
                  <option value="on_ready">عند الجاهزية بالورشة</option>
                </select>
              </div>
            </div>

            <div>
              <div className="font-bold mb-2 text-cyan-600 dark:text-cyan-400">
                نسبة الربح الافتراضية عند إضافة صنف جديد (تقريب تلقائي لأقرب 5):
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block mb-1 font-bold">الأجهزة %</label>
                  <input
                    type="number"
                    value={form.autoMarkupDevices}
                    onChange={(e) => setForm({ ...form, autoMarkupDevices: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">الإكسسوارات %</label>
                  <input
                    type="number"
                    value={form.autoMarkupAccessories}
                    onChange={(e) => setForm({ ...form, autoMarkupAccessories: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-bold">قطع الغيار %</label>
                  <input
                    type="number"
                    value={form.autoMarkupParts}
                    onChange={(e) => setForm({ ...form, autoMarkupParts: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* سلوك نقطة البيع (POS) */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-black text-sm text-emerald-600 dark:text-emerald-400 pb-2 border-b border-slate-200 dark:border-slate-800">
              سلوك شاشة البيع
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>فتح نافذة الطباعة والمشاركة تلقائياً بعد حفظ الفاتورة</span>
                <input
                  type="checkbox"
                  checked={Boolean(form.posAutoPrint)}
                  onChange={(e) => setForm({ ...form, posAutoPrint: e.target.checked })}
                  className="accent-emerald-600 w-4 h-4 shrink-0"
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>فتح حاسبة السداد والباقي تلقائياً عند البيع النقدي</span>
                <input
                  type="checkbox"
                  checked={Boolean(form.posOpenCashDialog)}
                  onChange={(e) => setForm({ ...form, posOpenCashDialog: e.target.checked })}
                  className="accent-emerald-600 w-4 h-4 shrink-0"
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>السماح بتكرار نفس الصنف في سطور منفصلة بالفاتورة</span>
                <input
                  type="checkbox"
                  checked={Boolean(form.posAllowDuplicateRows)}
                  onChange={(e) => setForm({ ...form, posAllowDuplicateRows: e.target.checked })}
                  className="accent-emerald-600 w-4 h-4 shrink-0"
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>وضع المسح السريع بالباركود (تنبيه فوري لـ F12)</span>
                <input
                  type="checkbox"
                  checked={Boolean(form.posInstantScanSave)}
                  onChange={(e) => setForm({ ...form, posInstantScanSave: e.target.checked })}
                  className="accent-emerald-600 w-4 h-4 shrink-0"
                />
              </label>
            </div>
          </div>

          {/* سياسات الحماية والرقابة المالية (P0) */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-black text-sm text-rose-600 dark:text-rose-400 pb-2 border-b border-slate-200 dark:border-slate-800">
              سياسات الحماية والرقابة المالية (P0)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2">
                <span className="font-bold">أقصى نسبة خصم مسموحة للكاشير (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={form.maxCashierDiscountPercent ?? 15}
                  onChange={(e) =>
                    setForm({ ...form, maxCashierDiscountPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })
                  }
                  className="w-20 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-black text-center"
                />
              </div>
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>منع بيع المخزون الصفر/السالب للجميع (حتى المدير؛ بدونه المدير فقط مع تنبيه)</span>
                <input
                  type="checkbox"
                  checked={Boolean(form.blockZeroStockSale)}
                  onChange={(e) => setForm({ ...form, blockZeroStockSale: e.target.checked })}
                  className="accent-rose-600 w-4 h-4 shrink-0"
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>إلزام فتح وردية قبل إتمام أي عملية بيع</span>
                <input
                  type="checkbox"
                  checked={Boolean(form.requireOpenShift)}
                  onChange={(e) => setForm({ ...form, requireOpenShift: e.target.checked })}
                  className="accent-rose-600 w-4 h-4 shrink-0"
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>
                  منع البيع الآجل عند تجاوز حد ائتمان العميل
                  <span className="block text-[11px] font-normal text-slate-500">
                    مطفأ افتراضياً؛ عند تفعيله يُمنع الآجل المتجاوز لحد العميل، وحد ائتمان 0 يعني بلا سقف
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(form.enforceCreditLimit)}
                  onChange={(e) => setForm({ ...form, enforceCreditLimit: e.target.checked })}
                  className="accent-rose-600 w-4 h-4 shrink-0"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: الأمان والواجهة (Auto-Lock, Quick PIN, UI Mode, Font Scale) */}
      {settingsTab === 'security' && (
        <div className="space-y-4">
          {/* Security: Auto-Lock on Inactivity & Owner Quick PIN */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <h3 className="font-extrabold text-sm">
                  الأمان والقفل التلقائي عند الخمول (Auto-Lock &amp; Quick PIN)
                </h3>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                يحمي الحسابات ويحفظ الفواتير المفتوحة تلقائياً
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
              {/* Auto-Lock Enable + Timeout + Warning Countdown */}
              <div className="lg:col-span-7 space-y-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <label className="flex items-center justify-between gap-3 cursor-pointer p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center gap-2.5">
                    <Lock className="w-4 h-4 text-amber-500 shrink-0" />
                    <div>
                      <div className="font-black text-slate-800 dark:text-slate-100">
                        تفعيل القفل التلقائي للشاشة عند عدم النشاط
                      </div>
                      <div className="text-[11px] text-slate-500">
                        يراقب حركة الماوس والكيبورد واللمس ويقفل الشاشة دون حذف سلة البيع المفتوحة
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(form.autoLockEnabled) && (form.autoLockMinutes ?? 30) > 0}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setForm((prev) => ({
                        ...prev,
                        autoLockEnabled: on,
                        autoLockMinutes: on && (!prev.autoLockMinutes || prev.autoLockMinutes <= 0) ? 30 : prev.autoLockMinutes ?? 30,
                      }));
                    }}
                    className="w-4 h-4 accent-emerald-600 shrink-0"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="flex items-center gap-1.5 font-extrabold text-slate-700 dark:text-slate-200 mb-1">
                      <Clock className="w-3.5 h-3.5 text-sky-500" />
                      <span>مدة الخمول قبل القفل</span>
                    </label>
                    <select
                      value={
                        !form.autoLockEnabled || (form.autoLockMinutes ?? 0) <= 0
                          ? '0'
                          : customTimeoutMode
                          ? 'custom'
                          : [15, 30, 60, 120].includes(form.autoLockMinutes ?? 30)
                          ? String(form.autoLockMinutes ?? 30)
                          : 'custom'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '0') {
                          setCustomTimeoutMode(false);
                          setForm((prev) => ({ ...prev, autoLockEnabled: false, autoLockMinutes: 0 }));
                        } else if (val === 'custom') {
                          setCustomTimeoutMode(true);
                          setForm((prev) => ({
                            ...prev,
                            autoLockEnabled: true,
                            autoLockMinutes: prev.autoLockMinutes && prev.autoLockMinutes > 0 ? prev.autoLockMinutes : 10,
                          }));
                        } else {
                          setCustomTimeoutMode(false);
                          setForm((prev) => ({
                            ...prev,
                            autoLockEnabled: true,
                            autoLockMinutes: Number(val),
                          }));
                        }
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    >
                      <option value="0">معطّل / أبداً</option>
                      <option value="15">15 دقيقة</option>
                      <option value="30">30 دقيقة (موصى به)</option>
                      <option value="60">ساعة واحدة (60 دقيقة)</option>
                      <option value="120">ساعتان (120 دقيقة)</option>
                      <option value="custom">مدة مخصصة بالدقائق...</option>
                    </select>

                    {customTimeoutMode && form.autoLockEnabled && (
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          max={480}
                          value={form.autoLockMinutes || 10}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              autoLockEnabled: true,
                              autoLockMinutes: Math.max(1, Math.min(480, Number(e.target.value) || 1)),
                            }))
                          }
                          className="w-28 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-sky-400 font-black text-center"
                        />
                        <span className="text-[11px] font-bold text-slate-500">دقيقة (1 – 480)</span>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block font-extrabold text-slate-700 dark:text-slate-200 mb-1">
                      التنبيه قبل القفل
                    </label>
                    <select
                      value={String(form.autoLockWarnSeconds ?? 60)}
                      disabled={!form.autoLockEnabled || (form.autoLockMinutes ?? 0) <= 0}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          autoLockWarnSeconds: Number(e.target.value) || 60,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-50"
                    >
                      <option value="30">قبل القفل بـ 30 ثانية</option>
                      <option value="60">قبل القفل بـ 60 ثانية</option>
                    </select>
                    <p className="mt-1.5 text-[10px] text-slate-500">
                      يظهر شريط تنبيه مع عداد تنازلي وزر «متابعة العمل» قبل إغلاق الشاشة. ويمكن القفل يدوياً في أي لحظة باختصار <span className="font-mono font-bold">Ctrl+L</span> أو أيقونة القفل بالأعلى.
                    </p>
                  </div>
                </div>
              </div>

              {/* Owner Quick 4-Digit PIN */}
              <div className="lg:col-span-5 space-y-2.5 p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-black text-amber-900 dark:text-amber-200">
                    <KeyRound className="w-4 h-4 text-amber-600" />
                    <span>رمز PIN السريع لمدير النظام (4 أرقام)</span>
                  </div>
                  {ownerPinHash ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                      مُعيّن ومشفّر ✓
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px] font-bold">
                      غير مُعيّن
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  يسمح بفتح الشاشة فوراً بعد القفل بـ 4 أرقام مشفّرة (PBKDF2). وللموظفين يمكنك تعيين رمز PIN لكل مستخدم من <strong>عام ← مستخدمي البرنامج</strong>.
                </p>

                {isOwner ? (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {ownerPinHash && (
                        <input
                          dir="ltr"
                          inputMode="numeric"
                          maxLength={4}
                          type={showOwnerPin ? 'text' : 'password'}
                          value={ownerPinCurrent}
                          onChange={(e) => setOwnerPinCurrent(normalizePinDigits(e.target.value))}
                          placeholder="PIN الحالي"
                          aria-label="رمز PIN الحالي"
                          className="flex-1 min-w-[120px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 font-mono font-black tracking-[0.35em] text-center outline-none focus:border-amber-500"
                        />
                      )}
                      <input
                        dir="ltr"
                        inputMode="numeric"
                        maxLength={4}
                        type={showOwnerPin ? 'text' : 'password'}
                        value={ownerPinDraft}
                        onChange={(e) => setOwnerPinDraft(normalizePinDigits(e.target.value))}
                        placeholder={ownerPinHash ? 'PIN الجديد' : 'أدخل 4 أرقام'}
                        aria-label="رمز PIN الجديد"
                        className="flex-1 min-w-[120px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 font-mono font-black tracking-[0.35em] text-center outline-none focus:border-amber-500"
                      />
                      <input
                        dir="ltr"
                        inputMode="numeric"
                        maxLength={4}
                        type={showOwnerPin ? 'text' : 'password'}
                        value={ownerPinConfirm}
                        onChange={(e) => setOwnerPinConfirm(normalizePinDigits(e.target.value))}
                        placeholder="تأكيد الجديد"
                        aria-label="تأكيد رمز PIN الجديد"
                        className="flex-1 min-w-[120px] px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 font-mono font-black tracking-[0.35em] text-center outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowOwnerPin((v) => !v)}
                        className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-slate-400 hover:text-slate-600"
                        title={showOwnerPin ? 'إخفاء الرمز' : 'إظهار الرمز'}
                      >
                        {showOwnerPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={savingOwnerPin || !isValidFourDigitPin(ownerPinDraft) || ownerPinDraft !== ownerPinConfirm || (Boolean(ownerPinHash) && !isValidFourDigitPin(ownerPinCurrent))}
                        onClick={async () => {
                          if (!isValidFourDigitPin(ownerPinDraft) || ownerPinDraft !== ownerPinConfirm) {
                            pushToast('أدخل PIN جديداً من 4 أرقام وأكّده بنفس الرقم', 'warning');
                            return;
                          }
                          if (ownerPinHash && ownerPinDraft === ownerPinCurrent) {
                            pushToast('PIN الجديد يجب أن يختلف عن الحالي', 'warning');
                            return;
                          }
                          setSavingOwnerPin(true);
                          try {
                            if (ownerPinHash && !(await verifyQuickPin(ownerPinCurrent, ownerPinHash, ownerPinSalt))) {
                              pushToast('PIN الحالي غير صحيح — لم يتم التدوير', 'error');
                              return;
                            }
                            const { pinHash, pinSalt } = await hashQuickPin(ownerPinDraft);
                            const ok = await saveOwnerPin(pinHash, pinSalt);
                            if (ok) {
                              setOwnerPinDraft('');
                              setOwnerPinCurrent('');
                              setOwnerPinConfirm('');
                              setShowOwnerPin(false);
                            }
                          } finally {
                            setSavingOwnerPin(false);
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-black text-xs transition"
                      >
                        {savingOwnerPin ? 'جاري التدوير...' : ownerPinHash ? 'تدوير PIN وإبطال القديم' : 'حفظ PIN'}
                      </button>
                      {ownerPinHash && (
                        <button
                          type="button"
                          disabled={savingOwnerPin || !isValidFourDigitPin(ownerPinCurrent)}
                          onClick={async () => {
                            setSavingOwnerPin(true);
                            try {
                              if (!(await verifyQuickPin(ownerPinCurrent, ownerPinHash, ownerPinSalt))) {
                                pushToast('PIN الحالي غير صحيح — لم يتم الإلغاء', 'error');
                                return;
                              }
                              const ok = await saveOwnerPin('', '');
                              if (ok) {
                                setOwnerPinDraft('');
                                setOwnerPinCurrent('');
                                setOwnerPinConfirm('');
                              }
                            } finally {
                              setSavingOwnerPin(false);
                            }
                          }}
                          className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 text-rose-600 border border-rose-500/25 transition"
                          title="إلغاء رمز PIN بعد إدخال الحالي"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500">
                      أدخل الرقم بنفسك هنا فقط؛ لا ترسله في أي محادثة. بعد التدوير يبطل الرقم القديم فوراً.
                    </p>
                  </div>
                ) : (
                  <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                    تعديل رمز PIN المدير متاح لحساب مدير المؤسسة فقط.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Dual UI Mode Switcher + Font Scale */}
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <LayoutTemplate className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="font-extrabold text-sm">واجهة السيستم الموحدة وحجم الخط</h3>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-[11px] font-bold">
                واجهة واحدة موحدة لكل الشاشات • حجم الخط يُحفظ في السحابة
              </span>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              تم دمج الواجهتين في واجهة واحدة موحدة تجمع سرعة الكاشير واختصارات لوحة المفاتيح مع تصميم عصري هادئ ومتجاوب مع الموبايل والتابلت وسطح المكتب.
            </p>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="block font-bold mb-2">حجم خط البرنامج بالكامل ({form.fontScale || 100}%)</label>
              <div className="flex flex-wrap items-center gap-2">
                {[90, 100, 110, 120].map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={async () => {
                      const prevScale = form.fontScale || 100;
                      document.documentElement.style.fontSize = `${sc}%`;
                      setForm((prev) => ({ ...prev, fontScale: sc }));
                      const ok = await saveSettings({ fontScale: sc });
                      if (!ok) {
                        document.documentElement.style.fontSize = `${prevScale}%`;
                        setForm((prev) => ({ ...prev, fontScale: prevScale }));
                        setLastSaveError('تعذر حفظ حجم الخط');
                      } else {
                        setLastSaveError(null);
                      }
                    }}
                    className={`px-4 py-1.5 rounded-xl font-black border transition ${
                      (form.fontScale || 100) === sc
                        ? 'bg-cyan-600 text-white border-cyan-500 shadow'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-cyan-400'
                    }`}
                  >
                    {sc}%
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <div>
                  <div className="font-black text-slate-800 dark:text-slate-100">
                    التفاعل بالأصوات الهادئة والتحذيرية
                  </div>
                  <div className="text-[11px] text-slate-500">
                    صوت هادئ عند النجاح والحفظ والبيع، وصوت تحذيري خفيف عند الأخطاء أو بلوغ حد المخزون
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={soundsEnabled}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setSoundsEnabledState(next);
                    setSoundsEnabled(next);
                    if (next) playSuccessSound();
                  }}
                  className="w-4 h-4 accent-emerald-600 shrink-0"
                />
              </label>
              {soundsEnabled && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => playSuccessSound()}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-bold text-[11px] transition"
                  >
                    تجربة صوت هادئ (نجاح)
                  </button>
                  <button
                    type="button"
                    onClick={() => playWarningSound()}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 font-bold text-[11px] transition"
                  >
                    تجربة صوت تحذيري
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: الفواتير والطباعة */}
      {settingsTab === 'printing' && (
        <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-bold mb-1">مقاس الطباعة الافتراضي</label>
              <select
                value={form.printWidth}
                onChange={(e) => setForm({ ...form, printWidth: e.target.value as '80mm' | '58mm' | 'A4' })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="80mm">80mm (حراري قياسي)</option>
                <option value="58mm">58mm (حراري صغير)</option>
                <option value="A4">A4 (ورق عادي رسمي)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">بادئة فواتير البيع</label>
              <input
                dir="ltr"
                value={form.invoicePrefix}
                onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">بادئة تذاكر الصيانة</label>
              <input
                dir="ltr"
                value={form.repairPrefix}
                onChange={(e) => setForm({ ...form, repairPrefix: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">بادئة عروض الأسعار</label>
              <input
                dir="ltr"
                value={form.quotePrefix || 'QT-'}
                onChange={(e) => setForm({ ...form, quotePrefix: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
              <span>إظهار الكود / IMEI على الفاتورة والإيصال</span>
              <input
                type="checkbox"
                checked={form.showImeiOnInvoice ?? true}
                onChange={(e) => setForm({ ...form, showImeiOnInvoice: e.target.checked })}
                className="accent-cyan-500 w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
              <span>إظهار رصيد العميل على الفاتورة</span>
              <input
                type="checkbox"
                checked={form.showBalanceOnInvoice ?? true}
                onChange={(e) => setForm({ ...form, showBalanceOnInvoice: e.target.checked })}
                className="accent-cyan-500 w-4 h-4"
              />
            </label>
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
              <span>إظهار اسم الموظف/البائع على الفاتورة</span>
              <input
                type="checkbox"
                checked={form.showSellerOnInvoice ?? true}
                onChange={(e) => setForm({ ...form, showSellerOnInvoice: e.target.checked })}
                className="accent-cyan-500 w-4 h-4"
              />
            </label>
          </div>

          <div>
            <label className="block font-bold mb-1">رسالة نهاية الفاتورة (الفوتر — تظهر في الطباعة والصور والـ PDF)</label>
            <input
              value={form.invoiceFooter}
              onChange={(e) => setForm({ ...form, invoiceFooter: e.target.value })}
              placeholder="ربنا يبارك لنا ويباركلك"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold text-center"
            />
          </div>
        </div>
      )}

      {/* Tab 6: المتجر العام وقوالب واتساب */}
      {settingsTab === 'storefront' && (
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="font-black text-sm text-emerald-600 dark:text-emerald-400 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
              <Store className="w-4 h-4" /> إعدادات الستور العام أونلاين
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>الستور مفتوح للزبائن حالياً</span>
                <input
                  type="checkbox"
                  checked={form.storeOpen ?? true}
                  onChange={(e) => setForm({ ...form, storeOpen: e.target.checked })}
                  className="accent-emerald-500 w-5 h-5"
                />
              </label>
              <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 cursor-pointer font-bold">
                <span>إخفاء الأسعار (إظهار «اسأل عن السعر»)</span>
                <input
                  type="checkbox"
                  checked={form.hideStorePrices ?? false}
                  onChange={(e) => setForm({ ...form, hideStorePrices: e.target.checked })}
                  className="accent-cyan-500 w-5 h-5"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold mb-1">رابط فيسبوك المحل</label>
                <input
                  dir="ltr"
                  value={form.facebookUrl || ''}
                  onChange={(e) => setForm({ ...form, facebookUrl: e.target.value })}
                  placeholder="https://facebook.com/..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">رابط إنستجرام المحل</label>
                <input
                  dir="ltr"
                  value={form.instagramUrl || ''}
                  onChange={(e) => setForm({ ...form, instagramUrl: e.target.value })}
                  placeholder="https://instagram.com/..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="font-black text-sm text-emerald-600 dark:text-emerald-400 pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
              <MessageCircle className="w-4 h-4" /> قوالب رسائل واتساب التلقائية
            </h3>
            <div className="space-y-2">
              <div className="font-extrabold text-xs">1. قالب رسائل الصيانة (اضغط على المتغير لإضافته)</div>
              <div className="flex flex-wrap gap-1.5">
                {WHATSAPP_VARS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        whatsappRepairTemplate: `${prev.whatsappRepairTemplate} ${v}`,
                      }))
                    }
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-mono text-[11px] font-bold"
                  >
                    {v}
                  </button>
                ))}
              </div>
              <textarea
                rows={4}
                value={form.whatsappRepairTemplate}
                onChange={(e) => setForm({ ...form, whatsappRepairTemplate: e.target.value })}
                className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 leading-relaxed"
              />
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="font-extrabold text-xs">2. قالب تذكير المديونيات وكشف الحساب للعملاء</div>
              <div className="flex flex-wrap gap-1.5">
                {['{customer_name}', '{company_name}', '{balance}', '{order_phone}'].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        whatsappDebtTemplate: `${prev.whatsappDebtTemplate || ''} ${v}`,
                      }))
                    }
                    className="px-2.5 py-1 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-400 font-mono text-[11px] font-bold"
                  >
                    {v}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                value={form.whatsappDebtTemplate || ''}
                onChange={(e) => setForm({ ...form, whatsappDebtTemplate: e.target.value })}
                className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 leading-relaxed"
              />
            </div>
          </div>
        </div>
      )}

      {/* Tab: صندوق وارد واتساب */}
      {settingsTab === 'whatsapp' && (
        <div className="space-y-4">
          <WhatsAppInboxPage />
        </div>
      )}

      {/* Tab: الأذكار والتذكير */}
      {settingsTab === 'adhkar' && adhkarConfig && onChangeAdhkarConfig && onShowDhikrNow && (
        <div className="space-y-4">
          <AdhkarPage
            config={adhkarConfig}
            onChangeConfig={onChangeAdhkarConfig}
            onShowNow={onShowDhikrNow}
          />
        </div>
      )}

      {/* Tab 6: Full Backup & Restore (from Sahl) */}
      {settingsTab === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-extrabold text-sm flex items-center gap-2 text-emerald-500">
              <Download className="w-4 h-4" /> عمل نسخة احتياطية كاملة (JSON)
            </h3>
            <p className="text-slate-500 leading-relaxed">
              قم بتحميل نسخة احتياطية شاملة لكل أصناف المخزون، الفواتير، تذاكر الصيانة، الأقساط، العملاء، الخزينة، والإعدادات على جهازك في ملف واحد.
            </p>
            <button
              type="button"
              disabled={downloadingBackup || (!isOwner && !currentAppUser?.canBackup)}
              onClick={() => void handleDownloadBackup()}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />{' '}
              {downloadingBackup
                ? 'جاري تجهيز الملف...'
                : !isOwner && !currentAppUser?.canBackup
                ? 'غير مسموح بصلاحية عمل نسخة احتياطية'
                : 'تحميل النسخة الاحتياطية الآن'}
            </button>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <p className="text-slate-500 leading-relaxed">
                نسخة مشفرة بكلمة مرور تحددها وقت التصدير (للمالك فقط). فقدان كلمة المرور يعني عدم إمكان استعادة الملف، وكل تصدير يُسجَّل في سجل التدقيق.
              </p>
              <input
                type="password"
                value={backupPassword}
                onChange={(e) => setBackupPassword(e.target.value)}
                placeholder="كلمة مرور النسخة المشفرة (8 أحرف على الأقل)"
                autoComplete="new-password"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              />
              <button
                type="button"
                disabled={downloadingBackup || !isOwner || backupPassword.length < 8}
                onClick={() => void downloadBackupFile(true)}
                className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white font-bold flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4" />{' '}
                {!isOwner ? 'النسخة المشفرة مقتصرة على المالك فقط' : 'تحميل نسخة احتياطية مشفرة'}
              </button>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="font-extrabold text-sm flex items-center gap-2 text-cyan-500">
              <Upload className="w-4 h-4" /> استرجاع نسخة احتياطية
            </h3>
            <p className="text-slate-500 leading-relaxed">
              اختر ملف النسخة الاحتياطية (`osama-erp-backup-*.json`) لمعاينة محتوياته أولاً ثم التأكيد (سيتم تحميل نسخة أمان تلقائية لبياناتك الحالية قبل الاسترجاع).
            </p>
            <input
              ref={backupFileRef}
              type="file"
              accept=".json"
              onChange={handleRestoreFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={restoringBackup || !isOwner}
              onClick={() => backupFileRef.current?.click()}
              className="w-full py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white font-bold flex items-center justify-center gap-2"
            >
              <Upload className="w-4 h-4" />{' '}
              {!isOwner
                ? 'استرجاع النسخة الاحتياطية مقتصر على المالك فقط'
                : 'اختيار ملف النسخة للمعاينة'}
            </button>

            {pendingEncryptedRestore && (
              <div className="p-3.5 rounded-xl bg-violet-50 dark:bg-violet-950/30 border border-violet-300 dark:border-violet-700 space-y-2.5">
                <div className="font-black text-violet-800 dark:text-violet-200">
                  نسخة مشفرة: {pendingEncryptedRestore.fileName}
                </div>
                <input
                  type="password"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                  placeholder="كلمة مرور النسخة المشفرة"
                  autoComplete="current-password"
                  className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-violet-300 dark:border-violet-700 font-bold"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!restorePassword}
                    onClick={() => void handleDecryptRestore()}
                    className="flex-1 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-black"
                  >
                    فك التشفير ومعاينة النسخة
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPendingEncryptedRestore(null); setRestorePassword(''); }}
                    className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )}

            {pendingRestore && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 space-y-2.5">
                <div className="font-black text-amber-800 dark:text-amber-200">
                  معاينة النسخة: {pendingRestore.fileName}
                </div>
                {pendingRestore.exportedAt && (
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    تاريخ النسخة: {pendingRestore.exportedAt.slice(0, 19).replace('T', ' ')}
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] font-bold">
                  <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900">أصناف: {pendingRestore.counts.products}</div>
                  <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900">فواتير: {pendingRestore.counts.sales}</div>
                  <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900">عملاء: {pendingRestore.counts.customers}</div>
                  <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900">خزينة: {pendingRestore.counts.transactions}</div>
                  <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900">صيانة: {pendingRestore.counts.repairs}</div>
                  <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900">أقساط: {pendingRestore.counts.installments}</div>
                  <div className="p-1.5 rounded-lg bg-white dark:bg-slate-900">موظفين: {pendingRestore.counts.staff}</div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={restoringBackup}
                    onClick={confirmRestoreBackup}
                    className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-black"
                  >
                    {restoringBackup ? 'جاري الاسترجاع...' : 'تأكيد الاسترجاع (مع نسخة أمان تلقائية)'}
                  </button>
                  <button
                    type="button"
                    disabled={restoringBackup}
                    onClick={() => setPendingRestore(null)}
                    className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="md:col-span-2 p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/20 border border-rose-300 dark:border-rose-800 space-y-3">
            <h3 className="font-extrabold text-sm flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-4 h-4" /> تصفير بيانات الشغل — للمالك فقط
            </h3>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              سياسة التصفير: نسخة احتياطية إجبارية وبصمتها تُحفظ في أرشيف غير قابل للحذف، سبب واضح، عبارة تأكيد مكتوبة، وسجل تدقيق قبل وبعد.
              «البضاعة فقط» يصفّر الكميات ويخفي الأصناف من المتجر مع بقاء بطاقات الأصناف والتكاليف والتاريخ.
              «كل بيانات الشغل» يحذف الأصناف والعملاء والفواتير والصيانة والأقساط والخزينة والموظفين والورديات ومستندات الجرد،
              ويُبقي الإعدادات وحسابات الدخول وPIN المالك وسجل التدقيق والأرشيف.
            </p>
            {!isOwner ? (
              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 font-bold text-rose-600">
                تصفير البيانات مقتصر على المالك فقط، حتى لو كان الحساب مديراً أو له صلاحية نسخ احتياطي.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <label className={`p-3 rounded-xl border cursor-pointer font-bold ${resetScope === 'goods' ? 'border-rose-500 bg-white dark:bg-slate-900' : 'border-slate-300 dark:border-slate-700'}`}>
                    <input type="radio" name="resetScope" checked={resetScope === 'goods'} onChange={() => { setResetScope('goods'); setResetConfirmation(''); }} className="ml-2" />
                    تصفير كميات البضاعة فقط
                  </label>
                  <label className={`p-3 rounded-xl border cursor-pointer font-bold ${resetScope === 'all' ? 'border-rose-500 bg-white dark:bg-slate-900' : 'border-slate-300 dark:border-slate-700'}`}>
                    <input type="radio" name="resetScope" checked={resetScope === 'all'} onChange={() => { setResetScope('all'); setResetConfirmation(''); }} className="ml-2" />
                    تصفير كل بيانات الشغل
                  </label>
                </div>
                <button
                  type="button"
                  disabled={downloadingBackup || resettingData}
                  onClick={() => void handleResetBackup()}
                  className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-black"
                >
                  1) تحميل النسخة الاحتياطية الإجبارية الآن
                </button>
                {resetBackup && (
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 text-[11px] font-bold space-y-1">
                    <div>النسخة: {resetBackup.fileName}</div>
                    <div className="font-mono break-all">SHA-256: {resetBackup.checksum}</div>
                    <label className="flex items-center gap-2 pt-1 cursor-pointer">
                      <input type="checkbox" checked={resetBackupSaved} onChange={(e) => setResetBackupSaved(e.target.checked)} />
                      حفظت ملف النسخة الاحتياطية في مكان آمن خارج النظام
                    </label>
                  </div>
                )}
                <input
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  placeholder="2) سبب التصفير إلزامي — مثال: بدء تشغيل فعلي بعد فترة تجربة"
                  className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 font-bold"
                />
                <input
                  value={resetConfirmation}
                  onChange={(e) => setResetConfirmation(e.target.value)}
                  placeholder={`3) اكتب حرفياً: ${DATA_RESET_CONFIRMATIONS[resetScope]}`}
                  className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 font-black"
                />
                <button
                  type="button"
                  disabled={
                    resettingData ||
                    !resetBackup ||
                    !resetBackupSaved ||
                    resetReason.trim().length < 5 ||
                    resetConfirmation.trim() !== DATA_RESET_CONFIRMATIONS[resetScope]
                  }
                  onClick={() => void handleResetBusinessData()}
                  className="w-full py-3 rounded-xl bg-rose-700 hover:bg-rose-600 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black"
                >
                  {resettingData ? 'جاري التصفير والأرشفة...' : 'تنفيذ التصفير الآن'}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </form>
  );
}
