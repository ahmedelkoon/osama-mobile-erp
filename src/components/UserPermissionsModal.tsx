import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { ALL_NAV_TABS, DEFAULT_ROLE_TABS, useStore } from '../context/StoreContext';
import { DEFAULT_BRANCHES, DEFAULT_WALLETS_LIST } from '../utils/format';
import { isValidFourDigitPin, normalizePinDigits } from '../utils/pinHash';
import type {
  AppUser,
  AppUserRole,
  NavSection,
  UserPermissionsMap,
} from '../types';

type PermTabId =
  | 'general'
  | 'invoices'
  | 'goods'
  | 'accounts'
  | 'treasury'
  | 'reports'
  | 'installments';

const PERM_TABS: { id: PermTabId; label: string }[] = [
  { id: 'general', label: 'صلاحيات عامة' },
  { id: 'invoices', label: 'الفواتير' },
  { id: 'goods', label: 'البضاعة' },
  { id: 'accounts', label: 'العملاء (الحسابات)' },
  { id: 'treasury', label: 'الخزينة' },
  { id: 'reports', label: 'تقارير متقدمة' },
  { id: 'installments', label: 'تقسيط' },
];

interface FormState {
  username: string;
  password: string;
  displayName: string;
  role: AppUserRole;
  staffId: string;
  active: boolean;
  // Tab 1: General
  canManageProgram: boolean;
  canBackup: boolean;
  canRestoreBackup: boolean;
  canEditInvoiceNumbers: boolean;
  canEditDateTime: boolean;
  todaySalesOnly: boolean;
  editTodaySalesOnly: boolean;
  canSendEInvoices: boolean;
  allowedWarehouses: string[];
  allowedWallets: string[];
  forcedTransferTargetWallet: string;
  // Tab 2-7 core & granular
  allowedTabs: NavSection[];
  canViewCosts: boolean;
  canEditCosts: boolean;
  defaultWallet: string;
  maxDiscountPercent: number;
  maxDiscountAmount: number;
  canEditSalePrice: boolean;
  allowCreditSale: boolean;
  hideTreasuryBalance: boolean;
  hideCustomerBalances: boolean;
  perms: UserPermissionsMap;
  quickPin: string;
  clearPin: boolean;
}

const DEFAULT_PERMS_BY_ROLE = (role: AppUserRole): UserPermissionsMap => {
  const isMgr = role === 'manager';
  const isCash = role === 'cashier';
  const isTech = role === 'technician';
  const isViewer = role === 'viewer';
  return {
    // أولاً: فواتير المبيعات (عرض، جديد، تعديل، حذف)
    sales_view: !isTech,
    sales_add: isMgr || isCash,
    sales_edit: isMgr || isCash,
    sales_delete: isMgr,

    // ثانياً: الأنواع الأخرى (صفوف: عرض، جديد، تعديل، حذف)
    quotes_view: !isTech,
    quotes_add: isMgr || isCash,
    quotes_edit: isMgr || isCash,
    quotes_delete: isMgr,

    purchases_view: !isTech && !isViewer,
    purchases_add: isMgr || isCash,
    purchases_edit: isMgr || isCash,
    purchases_delete: isMgr,

    stocktake_view: !isViewer,
    stocktake_add: isMgr || isCash || isTech,
    stocktake_edit: isMgr || isCash,
    stocktake_delete: false, // غير متفعّل افتراضياً

    branchTransfer_view: !isViewer,
    branchTransfer_add: isMgr || isCash,
    branchTransfer_edit: isMgr || isCash,
    branchTransfer_delete: false, // غير متفعّل افتراضياً

    settlements_view: isMgr || isCash,
    settlements_add: isMgr || isCash,
    settlements_edit: isMgr || isCash,
    settlements_delete: false, // غير متفعّل افتراضياً

    expenses_view: isMgr || isCash,
    expenses_add: isMgr || isCash,
    expenses_edit: isMgr || isCash,
    expenses_delete: false, // غير متفعّل افتراضياً

    receipts_view: isMgr || isCash,
    receipts_add: isMgr || isCash,
    receipts_edit: isMgr || isCash,
    receipts_delete: false, // غير متفعّل افتراضياً

    walletTransfer_edit: isMgr || isCash,
    walletTransfer_delete: isMgr || isCash,

    // ثالثاً: صلاحيات البيع
    allowInvoiceDiscount: isMgr || isCash,
    allowSellBelowCost: isMgr,
    allowSellBelowMinPrice: isMgr,
    allowSalesReturn: isMgr || isCash,
    followUpSalesInvoices: isMgr || isCash,
    viewSalesInvoicesProfit: isMgr,
    viewCurrentInvoiceProfit: isMgr,
    editSalesTax: isMgr,

    // رابعاً: صلاحيات الشراء
    allowCreditPurchase: isMgr,
    allowPurchaseReturn: isMgr,
    editPurchaseTax: isMgr,

    // خامساً: صلاحيات الخزينة والشيكات والأقساط
    followUpChecksInstallments: isMgr || isCash,
    addCheckInstallment: isMgr || isCash,
    bypassTreasuryInVoucher: false, // غير متفعّل افتراضياً
    closeCreditInvoices: isMgr || isCash,

    // === تبويب البضاعة ===
    goods_view: true,
    goods_add: isMgr || isCash || isTech,
    goods_edit: isMgr || isTech,
    goods_delete: isMgr,
    report_itemMovement: isMgr || isCash || isTech,
    report_warehouseStock: isMgr, // حساسة (علامة حمراء)
    viewInventorySummary: false, // للمالك افتراضياً أو من يحدده المالك
    report_warehouseMovement: isMgr || isCash || isTech,
    allowSellUnavailableQty: isMgr, // حساسة (علامة حمراء)
    printBarcodeLabels: isMgr, // حساسة (علامة حمراء)

    // === تبويب العملاء (الحسابات) ===
    accounts_view: true,
    accounts_add: isMgr || isCash || isTech,
    accounts_edit: isMgr || isCash,
    accounts_delete: isMgr,
    accountKind_customer: true,
    accountKind_supplier: isMgr || isCash,
    accountKind_rep: isMgr || isCash,
    accountKind_other: isMgr || isCash,
    accounts_statement: isMgr, // حساسة (علامة حمراء)

    // === تبويب الخزينة ===
    treasury_receiptsAnalysis: isMgr || isCash,
    treasury_expensesAnalysis: isMgr || isCash,

    // توافقية وباقي التبويبات
    allowPurchases: isMgr || isCash,
    allowDeleteInvoices: isMgr,
    allowEditProducts: isMgr || isTech,
    allowDeleteProducts: isMgr,
    allowStocktake: isMgr || isCash,
    allowBulkPriceUpdate: isMgr,
    allowEditCustomers: isMgr || isCash || isTech,
    allowCollectDebts: isMgr || isCash,
    allowManageBlacklist: isMgr,
    allowTreasuryVouchers: isMgr || isCash,
    allowWalletTransfer: isMgr || isCash,
    allowDeleteTransactions: isMgr,
    viewDailyReport: isMgr,
    report_salesAnalysis: isMgr,
    report_purchasesAnalysis: isMgr,
    viewPnlReport: isMgr,
    viewReorderReport: isMgr || isCash,
    viewAnalyticsReport: isMgr,
    exportReports: isMgr,
    installments_view: isMgr || isCash,
    createInstallment: isMgr || isCash,
    installments_edit: isMgr || isCash,
    installments_delete: isMgr,
    collectInstallment: isMgr || isCash,
    installments_dueAndOverdue: isMgr || isCash,
    manageInstallments: isMgr,
  };
};

function Dot({ color }: { color?: 'red' | 'green' }) {
  if (!color) return <span className="inline-block w-2 h-2 shrink-0" />;
  return (
    <span
      className={`inline-block w-2 h-2 rounded-full shrink-0 ${
        color === 'red' ? 'bg-rose-500' : 'bg-emerald-500'
      }`}
    />
  );
}

export function UserPermissionsModal({
  open,
  editingUser,
  readOnlyAdmin = false,
  initialStaffId = '',
  initialDisplayName = '',
  availableBranches,
  availableWallets,
  onClose,
}: {
  open: boolean;
  editingUser: AppUser | null;
  readOnlyAdmin?: boolean;
  initialStaffId?: string;
  initialDisplayName?: string;
  availableBranches?: string[];
  availableWallets?: string[];
  onClose: () => void;
}) {
  const {
    user,
    isOwner,
    staff,
    settings,
    allActiveWallets,
    createAppUser,
    updateAppUser,
    pushToast,
  } = useStore();

  const branchOptions = useMemo(() => {
    if (availableBranches && availableBranches.length > 0) return availableBranches;
    if (Array.isArray(settings.branches) && settings.branches.length > 0) {
      const enabled = settings.branches
        .filter((b) => b.active !== false && b.name.trim())
        .map((b) => b.name.trim());
      if (enabled.length > 0) return Array.from(new Set(enabled));
    }
    return DEFAULT_BRANCHES.map((b) => b.name);
  }, [availableBranches, settings.branches]);

  const walletOptions = useMemo(() => {
    if (availableWallets && availableWallets.length > 0) return availableWallets;
    if (allActiveWallets.length > 0) return allActiveWallets;
    return DEFAULT_WALLETS_LIST.map((w) => w.name);
  }, [availableWallets, allActiveWallets]);

  const [activeTab, setActiveTab] = useState<PermTabId>('general');
  const [showPassword, setShowPassword] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [saving, setSaving] = useState(false);

  const buildInitialState = (): FormState => {
    if (readOnlyAdmin) {
      return {
        username: 'admin',
        password: '********',
        displayName: user?.displayName || 'مدير النظام',
        role: 'manager',
        staffId: '',
        active: true,
        canManageProgram: true,
        canBackup: true,
        canRestoreBackup: false,
        canEditInvoiceNumbers: true,
        canEditDateTime: true,
        todaySalesOnly: false,
        editTodaySalesOnly: false,
        canSendEInvoices: true,
        allowedWarehouses: [...branchOptions],
        allowedWallets: [...walletOptions],
        forcedTransferTargetWallet: '',
        allowedTabs: [...ALL_NAV_TABS],
        canViewCosts: true,
        canEditCosts: true,
        defaultWallet: walletOptions[0] || 'خزينة المحل',
        maxDiscountPercent: 0,
        maxDiscountAmount: 0,
        canEditSalePrice: true,
        allowCreditSale: true,
        hideTreasuryBalance: false,
        hideCustomerBalances: false,
        perms: DEFAULT_PERMS_BY_ROLE('manager'),
        quickPin: '',
        clearPin: false,
      };
    }

    if (editingUser) {
      const rolePerms = DEFAULT_PERMS_BY_ROLE(editingUser.role);
      return {
        username: editingUser.username,
        password: '********',
        displayName: editingUser.displayName,
        role: editingUser.role,
        staffId: editingUser.staffId || '',
        active: editingUser.active !== false,
        canManageProgram:
          editingUser.canManageProgram ??
          (editingUser.role === 'manager' || editingUser.allowedTabs.includes('settings')),
        canBackup: editingUser.canBackup ?? editingUser.role === 'manager',
        canRestoreBackup: false,
        canEditInvoiceNumbers: editingUser.canEditInvoiceNumbers ?? false,
        canEditDateTime: editingUser.canEditDateTime ?? editingUser.role === 'manager',
        todaySalesOnly: Boolean(editingUser.todaySalesOnly),
        editTodaySalesOnly: Boolean(editingUser.editTodaySalesOnly),
        canSendEInvoices: editingUser.canSendEInvoices ?? editingUser.role === 'manager',
        allowedWarehouses:
          editingUser.allowedWarehouses && editingUser.allowedWarehouses.length > 0
            ? editingUser.allowedWarehouses
            : [...branchOptions],
        allowedWallets:
          editingUser.allowedWallets && editingUser.allowedWallets.length > 0
            ? editingUser.allowedWallets
            : [...walletOptions],
        forcedTransferTargetWallet: editingUser.forcedTransferTargetWallet || '',
        allowedTabs: editingUser.allowedTabs.length
          ? [...editingUser.allowedTabs]
          : [...DEFAULT_ROLE_TABS[editingUser.role]],
        canViewCosts: Boolean(editingUser.canViewCosts),
        canEditCosts: Boolean(editingUser.canEditCosts) && editingUser.role === 'manager',
        defaultWallet: editingUser.defaultWallet || walletOptions[0] || 'خزينة المحل',
        maxDiscountPercent: editingUser.maxDiscountPercent ?? 0,
        maxDiscountAmount: editingUser.maxDiscountAmount ?? 0,
        canEditSalePrice: editingUser.canEditSalePrice !== false,
        allowCreditSale: editingUser.allowCreditSale !== false,
        hideTreasuryBalance: Boolean(editingUser.hideTreasuryBalance),
        hideCustomerBalances: Boolean(editingUser.hideCustomerBalances),
        perms: { ...rolePerms, ...(editingUser.perms || {}) },
        quickPin: '',
        clearPin: false,
      };
    }

    // Creating a new user (Sahl default: most Invoices permissions enabled, limits 0)
    return {
      username: '',
      password: '',
      displayName: initialDisplayName,
      role: 'cashier',
      staffId: initialStaffId,
      active: true,
      canManageProgram: false,
      canBackup: false,
      canRestoreBackup: false,
      canEditInvoiceNumbers: false,
      canEditDateTime: false,
      todaySalesOnly: false,
      editTodaySalesOnly: false,
      canSendEInvoices: false,
      allowedWarehouses: [...branchOptions],
      allowedWallets: [...walletOptions],
      forcedTransferTargetWallet: '',
      allowedTabs: [...DEFAULT_ROLE_TABS.cashier],
      canViewCosts: false,
      canEditCosts: false,
      defaultWallet: walletOptions[0] || 'خزينة المحل',
      maxDiscountPercent: 0,
      maxDiscountAmount: 0,
      canEditSalePrice: true,
      allowCreditSale: true,
      hideTreasuryBalance: false,
      hideCustomerBalances: false,
      perms: DEFAULT_PERMS_BY_ROLE('cashier'),
      quickPin: '',
      clearPin: false,
    };
  };

  const [form, setForm] = useState<FormState>(buildInitialState);

  useEffect(() => {
    if (open) {
      setActiveTab('general');
      setShowPassword(false);
      setShowPin(false);
      setForm(buildInitialState());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingUser?.id, readOnlyAdmin, initialStaffId, initialDisplayName]);

  if (!open || !isOwner) return null;

  const isLocked = readOnlyAdmin;

  const toggleTabPermission = (tab: NavSection) => {
    if (isLocked) return;
    setForm((prev) => {
      const exists = prev.allowedTabs.includes(tab);
      const next = exists
        ? prev.allowedTabs.filter((t) => t !== tab)
        : [...prev.allowedTabs, tab];
      return { ...prev, allowedTabs: next.length ? next : ['dashboard'] };
    });
  };

  const togglePermKey = (key: keyof UserPermissionsMap) => {
    if (isLocked) return;
    setForm((prev) => ({
      ...prev,
      perms: { ...prev.perms, [key]: !prev.perms[key] },
    }));
  };

  const toggleWarehouse = (name: string) => {
    if (isLocked) return;
    setForm((prev) => ({
      ...prev,
      allowedWarehouses: prev.allowedWarehouses.includes(name)
        ? prev.allowedWarehouses.filter((x) => x !== name)
        : [...prev.allowedWarehouses, name],
    }));
  };

  const toggleWallet = (name: string) => {
    if (isLocked) return;
    setForm((prev) => {
      const next = prev.allowedWallets.includes(name)
        ? prev.allowedWallets.filter((x) => x !== name)
        : [...prev.allowedWallets, name];
      const nextDefault =
        next.length > 0 && !next.includes(prev.defaultWallet) ? next[0] : prev.defaultWallet;
      return { ...prev, allowedWallets: next, defaultWallet: nextDefault };
    });
  };

  const applyRolePreset = (role: AppUserRole) => {
    if (isLocked) return;
    const isMgr = role === 'manager';
    setForm((prev) => ({
      ...prev,
      role,
      allowedTabs: [...DEFAULT_ROLE_TABS[role]],
      canManageProgram: isMgr,
      canBackup: isMgr,
      canRestoreBackup: false,
      canEditDateTime: isMgr,
      canSendEInvoices: isMgr,
      canViewCosts: isMgr,
      canEditCosts: false,
      maxDiscountPercent: 0,
      maxDiscountAmount: 0,
      canEditSalePrice: isMgr || role === 'cashier',
      allowCreditSale: isMgr || role === 'cashier',
      hideTreasuryBalance: !isMgr,
      perms: DEFAULT_PERMS_BY_ROLE(role),
    }));
  };

  const handleSave = async () => {
    if (isLocked) {
      onClose();
      return;
    }

    const cleanUsername = form.username.trim();
    if (!editingUser) {
      if (!cleanUsername) {
        pushToast('أدخل اسم المستخدم أولاً (حروف إنجليزية أو أرقام)', 'warning');
        return;
      }
      if (form.password.length < 6) {
        pushToast('كلمة السر يجب ألا تقل عن 6 أحرف أو أرقام', 'warning');
        return;
      }
    }

    if (!form.clearPin && form.quickPin.trim() !== '' && !isValidFourDigitPin(form.quickPin)) {
      pushToast('رمز الـ PIN السريع يجب أن يتكون من 4 أرقام إنجليزية بالضبط (أو اتركه فارغاً)', 'warning');
      return;
    }

    // Sync allowedTabs with General & Invoices tab permissions
    let finalTabs = [...form.allowedTabs];
    const setTab = (tab: NavSection, on: boolean) => {
      if (on && !finalTabs.includes(tab)) finalTabs.push(tab);
      if (!on && finalTabs.includes(tab)) finalTabs = finalTabs.filter((t) => t !== tab);
    };
    setTab('settings', form.canManageProgram);
    if (form.perms.sales_add || form.perms.sales_view) setTab('pos', true);
    if (form.perms.sales_view || form.perms.quotes_view || form.perms.purchases_view) {
      setTab('sales', true);
    }
    if (form.perms.expenses_view || form.perms.receipts_view) setTab('transfers', true);
    setTab('inventory', Boolean(form.perms.goods_view));
    setTab('customers', Boolean(form.perms.accounts_view));
    setTab('installments', Boolean(form.perms.installments_view));
    if (finalTabs.length === 0) finalTabs = ['dashboard'];

    setSaving(true);
    try {
      if (editingUser) {
        await updateAppUser(editingUser.id, {
          displayName: form.displayName.trim() || editingUser.displayName,
          role: form.role,
          staffId: form.staffId,
          active: form.active,
          allowedTabs: finalTabs,
          canViewCosts: form.canViewCosts,
          canEditCosts: form.role === 'manager' ? form.canEditCosts : false,
          defaultWallet: form.defaultWallet,
          maxDiscountPercent: form.maxDiscountPercent,
          maxDiscountAmount: form.maxDiscountAmount,
          canEditSalePrice: form.canEditSalePrice,
          allowCreditSale: form.allowCreditSale,
          todaySalesOnly: form.todaySalesOnly,
          editTodaySalesOnly: form.editTodaySalesOnly,
          hideTreasuryBalance: form.hideTreasuryBalance,
          hideCustomerBalances: form.hideCustomerBalances,
          canManageProgram: form.canManageProgram,
          canBackup: form.canBackup,
          canRestoreBackup: false,
          canEditInvoiceNumbers: form.canEditInvoiceNumbers,
          canEditDateTime: form.canEditDateTime,
          canSendEInvoices: form.canSendEInvoices,
          allowedWarehouses: form.allowedWarehouses,
          allowedWallets: form.allowedWallets,
          forcedTransferTargetWallet: form.forcedTransferTargetWallet,
          perms: form.perms,
          pin: form.clearPin ? undefined : form.quickPin || undefined,
          clearPin: form.clearPin || undefined,
        });
        onClose();
      } else {
        const ok = await createAppUser({
          username: cleanUsername,
          password: form.password,
          displayName: form.displayName.trim() || cleanUsername,
          role: form.role,
          staffId: form.staffId,
          active: form.active,
          allowedTabs: finalTabs,
          canViewCosts: form.canViewCosts,
          canEditCosts: form.role === 'manager' ? form.canEditCosts : false,
          defaultWallet: form.defaultWallet,
          maxDiscountPercent: form.maxDiscountPercent,
          maxDiscountAmount: form.maxDiscountAmount,
          canEditSalePrice: form.canEditSalePrice,
          allowCreditSale: form.allowCreditSale,
          todaySalesOnly: form.todaySalesOnly,
          editTodaySalesOnly: form.editTodaySalesOnly,
          hideTreasuryBalance: form.hideTreasuryBalance,
          hideCustomerBalances: form.hideCustomerBalances,
          canManageProgram: form.canManageProgram,
          canBackup: form.canBackup,
          canRestoreBackup: false,
          canEditInvoiceNumbers: form.canEditInvoiceNumbers,
          canEditDateTime: form.canEditDateTime,
          canSendEInvoices: form.canSendEInvoices,
          allowedWarehouses: form.allowedWarehouses,
          allowedWallets: form.allowedWallets,
          forcedTransferTargetWallet: form.forcedTransferTargetWallet,
          perms: form.perms,
          pin: form.quickPin || undefined,
        });
        if (ok) onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[94vh] text-xs"
      >
        {/* Classic Window Title Bar */}
        <div className="shrink-0 px-4 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>بيانات وصلاحيات مستخدم</span>
            {readOnlyAdmin && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                حساب المدير الرئيسي (صلاحيات كاملة)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {/* Top Header: Title + Yellow Save & Gray Cancel Buttons + Basic User Fields */}
        <div className="shrink-0 p-4 sm:px-6 sm:pt-4 sm:pb-3 bg-[#f8fafc] dark:bg-slate-900/70 space-y-3 border-b border-slate-200 dark:border-slate-800">
          {/* Row 1: Green Heading (Right) + Save & Cancel Buttons (Left) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg sm:text-xl font-black text-[#1aa36f] dark:text-emerald-400">
              بيانات وصلاحيات مستخدم
            </h2>

            <div className="flex items-center gap-2">
              {!isLocked && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="px-6 py-2 rounded-lg bg-[#f4c534] hover:bg-[#e5b525] disabled:opacity-50 text-slate-900 font-black text-sm shadow-sm inline-flex items-center gap-1.5 transition"
                >
                  <Check className="w-4 h-4 text-sky-700 stroke-[3]" />
                  <span>{saving ? 'جاري الحفظ...' : 'حفظ'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-black text-sm inline-flex items-center gap-1.5 transition"
              >
                <X className="w-4 h-4 text-slate-500 stroke-[3]" />
                <span>تراجع</span>
              </button>
            </div>
          </div>

          {/* Row 2: Basic Data (اسم المستخدم | كلمة السر | مستخدم نشط) */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5">
              <label className="block font-extrabold text-slate-700 dark:text-slate-200 mb-1">
                اسم المستخدم {!editingUser && !isLocked && <span className="text-rose-500">*</span>}
              </label>
              <input
                dir="ltr"
                value={form.username}
                disabled={Boolean(editingUser) || isLocked}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="مثال: mahmoud أو admin"
                className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-800 border-2 border-sky-400/70 focus:border-sky-500 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 disabled:border-slate-300 dark:disabled:border-slate-700 font-mono font-bold text-left outline-none"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block font-extrabold text-slate-700 dark:text-slate-200 mb-1">
                كلمة السر {!editingUser && !isLocked && <span className="text-rose-500">*</span>}
              </label>
              <div className="relative">
                <input
                  dir="ltr"
                  type={showPassword && !editingUser && !isLocked ? 'text' : 'password'}
                  value={editingUser || isLocked ? '********' : form.password}
                  disabled={Boolean(editingUser) || isLocked}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="6 أحرف فأكثر"
                  className="w-full px-3 py-2 pl-9 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 disabled:bg-slate-100 dark:disabled:bg-slate-800/70 font-mono font-bold text-left outline-none focus:border-sky-500"
                />
                {!editingUser && !isLocked ? (
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    title={showPassword ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                ) : (
                  <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                )}
              </div>
            </div>

            <div className="sm:col-span-3 flex items-center justify-between sm:justify-start gap-2 pb-1.5">
              <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-black w-full justify-center">
                <input
                  type="checkbox"
                  checked={form.active}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="w-4 h-4 accent-blue-600"
                />
                <span className={form.active ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-500'}>
                  مستخدم نشط
                </span>
              </label>
            </div>
          </div>

          {/* Row 3: Compact Profile Link Row (الاسم الظاهر + قالب الدور + ربط بموظف + رمز PIN السريع) */}
          {!isLocked && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1 text-[11px]">
              <div>
                <label className="block font-bold text-slate-500 mb-0.5">الاسم الظاهر بالفاتورة</label>
                <input
                  value={form.displayName}
                  onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                  placeholder="مثال: محمود عادل"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-500 mb-0.5">قالب الدور الوظيفي (سريع)</label>
                <select
                  value={form.role}
                  onChange={(e) => applyRolePreset(e.target.value as AppUserRole)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="cashier">كاشير / مبيعات</option>
                  <option value="manager">مدير / مشرف كامل</option>
                  <option value="technician">فني صيانة</option>
                  <option value="viewer">مشاهد فقط</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-500 mb-0.5">ربط بسجل موظف (اختياري)</label>
                <select
                  value={form.staffId}
                  onChange={(e) => {
                    const sid = e.target.value;
                    const emp = staff.find((s) => s.id === sid);
                    setForm((prev) => ({
                      ...prev,
                      staffId: sid,
                      displayName: prev.displayName || emp?.name || '',
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="">— بدون ربط موظف —</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between gap-1 mb-0.5">
                  <label className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300">
                    <KeyRound className="w-3 h-3" />
                    <span>رمز PIN سريع (4 أرقام)</span>
                  </label>
                  {editingUser?.pinHash && !form.clearPin && (
                    <span className="text-[10px] font-black text-emerald-600 dark:text-emerald-400">
                      مشفّر ✓
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    dir="ltr"
                    inputMode="numeric"
                    maxLength={4}
                    disabled={form.clearPin}
                    type={showPin ? 'text' : 'password'}
                    value={form.quickPin}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        quickPin: normalizePinDigits(e.target.value),
                      }))
                    }
                    placeholder={
                      form.clearPin
                        ? 'سيتم مسح الـ PIN عند الحفظ'
                        : editingUser?.pinHash
                        ? 'اتركه فارغاً للإبقاء أو اكتب 4 أرقام'
                        : 'اختياري: 4 أرقام للفتح السريع'
                    }
                    className="w-full px-2.5 py-1.5 pl-8 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700/70 disabled:opacity-50 font-mono font-bold text-left outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((p) => !p)}
                    className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    title={showPin ? 'إخفاء رمز الـ PIN' : 'إظهار رمز الـ PIN'}
                  >
                    {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                {editingUser?.pinHash && (
                  <label className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-bold text-rose-600 dark:text-rose-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.clearPin}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          clearPin: e.target.checked,
                          quickPin: e.target.checked ? '' : prev.quickPin,
                        }))
                      }
                      className="w-3 h-3 accent-rose-600"
                    />
                    <span>مسح رمز الـ PIN الحالي لهذا المستخدم</span>
                  </label>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Live Effective Permissions Summary ("ماذا يستطيع هذا المستخدم فعلاً؟") */}
        {!isLocked && (() => {
          const isNonMgr = form.role !== 'manager';
          const risky: string[] = [];
          if (isNonMgr && form.canManageProgram) risky.push('إدارة البرنامج والإعدادات');
          if (isNonMgr && (form.canBackup || form.canRestoreBackup)) risky.push('النسخ الاحتياطي/الاستعادة');
          if (isNonMgr && form.canViewCosts) risky.push('رؤية أسعار التكلفة');
          if (isNonMgr && form.perms.allowSellBelowCost) risky.push('البيع أقل من التكلفة');
          if (isNonMgr && form.perms.allowSellUnavailableQty) risky.push('البيع بكمية غير متاحة');
          if (isNonMgr && (form.perms.sales_delete || form.perms.goods_delete || form.perms.accounts_delete)) {
            risky.push('صلاحيات حذف');
          }
          if (isNonMgr && form.maxDiscountPercent >= 50) risky.push(`خصم مرتفع (${form.maxDiscountPercent}%)`);

          const defaultTabs = DEFAULT_ROLE_TABS[form.role] || [];
          const defaultPerms = DEFAULT_PERMS_BY_ROLE(form.role);
          const tabsChanged =
            form.allowedTabs.length !== defaultTabs.length ||
            form.allowedTabs.some((t) => !defaultTabs.includes(t));
          const keyPermsChanged = (
            [
              'sales_delete',
              'goods_delete',
              'accounts_delete',
              'allowSellBelowCost',
              'allowSellUnavailableQty',
              'viewSalesInvoicesProfit',
            ] as const
          ).some((k) => Boolean(form.perms[k]) !== Boolean(defaultPerms[k]));
          const isCustomRole = tabsChanged || keyPermsChanged || (isNonMgr && (form.canManageProgram || form.canViewCosts || form.canBackup));

          const navLabels: Record<string, string> = {
            dashboard: 'الرئيسية',
            pos: 'بيع',
            sale_return: 'مرتجع البيع',
            purchase: 'المشتريات',
            purchase_return: 'مرتجع الشراء',
            repairs: 'الصيانة',
            transfers: 'الخزينة والتحويلات',
            installments: 'الأقساط',
            inventory: 'المخزون',
            sales: 'الفواتير',
            customers: 'العملاء',
            storefront: 'المتجر',
            staff: 'الموظفين',
            reports: 'التقارير',
            settings: 'الإعدادات',
            voucher: 'السندات',
          };
          const tabNames = form.allowedTabs
            .map((t) => navLabels[t] || t)
            .slice(0, 6)
            .join('، ');
          const moreTabsCount = Math.max(0, form.allowedTabs.length - 6);
          const walletsText =
            form.allowedWallets.length > 0 ? form.allowedWallets.join('، ') : 'لا توجد خزائن محددة (يجب تحديد خزينة)';
          const discountText =
            form.role === 'manager'
              ? 'مفتوح للمدير'
              : form.maxDiscountPercent > 0
              ? `حتى ${form.maxDiscountPercent}%`
              : 'حسب سقف المحل الافتراضي';
          const cannotList: string[] = [];
          if (!form.allowedTabs.includes('settings')) cannotList.push('فتح الإعدادات');
          if (!form.canViewCosts) cannotList.push('رؤية التكلفة');
          if (!form.perms.sales_delete) cannotList.push('حذف الفواتير');

          return (
            <div className={`px-4 sm:px-5 py-2.5 border-b text-[11px] space-y-1.5 ${
              risky.length > 0
                ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/60 text-rose-900 dark:text-rose-200'
                : 'bg-sky-50/70 dark:bg-slate-900/80 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}>
              <div className="font-bold leading-relaxed">
                <span className="font-black">ملخص الصلاحيات: </span>
                يستطيع هذا المستخدم فتح ({tabNames || 'لا توجد شاشات'}{moreTabsCount > 0 ? ` و${moreTabsCount} أخرى` : ''})، واستخدام ({walletsText})، والخصم {discountText}
                {cannotList.length > 0 ? `، ولا يستطيع ${cannotList.join(' أو ')}.` : '.'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isCustomRole && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-400/50 font-black text-[10px]">
                    هذا المستخدم لديه صلاحيات مخصصة تختلف عن قالب الدور
                  </span>
                )}
                {risky.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 font-black text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>تنبيه صلاحيات خطرة: {risky.join('، ')}</span>
                  </span>
                )}
              </div>
            </div>
          );
        })()}

        {/* Select All / Deselect All Permissions Bar */}
        {(() => {
          const allPermKeys = Object.keys(
            DEFAULT_PERMS_BY_ROLE('manager')
          ) as (keyof UserPermissionsMap)[];
          const enabledPermCount = allPermKeys.filter((k) => Boolean(form.perms[k])).length;
          const allTopFlagsOn =
            form.canManageProgram &&
            form.canBackup &&
            form.canEditInvoiceNumbers &&
            form.canEditDateTime &&
            form.canSendEInvoices &&
            form.canViewCosts &&
            (form.role !== 'manager' || form.canEditCosts) &&
            form.canEditSalePrice &&
            form.allowCreditSale &&
            !form.todaySalesOnly &&
            !form.editTodaySalesOnly &&
            !form.hideTreasuryBalance &&
            !form.hideCustomerBalances;
          const allSelected =
            allPermKeys.length > 0 &&
            enabledPermCount === allPermKeys.length &&
            form.allowedTabs.length >= ALL_NAV_TABS.length &&
            allTopFlagsOn;

          const setAllPermissions = (enable: boolean) => {
            if (isLocked) return;
            const nextPerms: UserPermissionsMap = {};
            allPermKeys.forEach((k) => {
              nextPerms[k] = enable;
            });
            setForm((prev) => ({
              ...prev,
              perms: nextPerms,
              allowedTabs: enable ? [...ALL_NAV_TABS] : (['dashboard'] as NavSection[]),
              canManageProgram: enable,
              canBackup: enable,
              canRestoreBackup: false,
              canEditInvoiceNumbers: enable,
              canEditDateTime: enable,
              canSendEInvoices: enable,
              canViewCosts: enable,
              canEditCosts: enable && prev.role === 'manager',
              canEditSalePrice: enable,
              allowCreditSale: enable,
              todaySalesOnly: !enable,
              editTodaySalesOnly: !enable,
              hideTreasuryBalance: !enable,
              hideCustomerBalances: !enable,
              maxDiscountPercent: enable ? 100 : 0,
              maxDiscountAmount: enable ? prev.maxDiscountAmount : 0,
            }));
          };

          return (
            <div className="px-4 sm:px-5 py-2 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
              <label className={`inline-flex items-center gap-2 font-black text-slate-800 dark:text-slate-100 select-none ${isLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={isLocked}
                  onChange={(e) => setAllPermissions(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-600 disabled:cursor-not-allowed"
                />
                <span>تحديد كل الصلاحيات للمستخدم</span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {enabledPermCount} / {allPermKeys.length}
                </span>
              </label>

              {!isLocked && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAllPermissions(true)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllPermissions(false)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 font-bold text-[11px] transition"
                  >
                    إلغاء الكل
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {/* 7 Sahl Tabs Strip */}
        <div className="sticky top-0 z-10 shrink-0 px-3 sm:px-5 pt-2.5 bg-[#f1f5f9] dark:bg-slate-900 border-b border-slate-300 dark:border-slate-700 flex items-end gap-1 overflow-x-auto no-scrollbar">
          {PERM_TABS.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 sm:px-5 py-2 rounded-t-xl font-extrabold whitespace-nowrap border border-b-0 transition-all text-xs ${
                  active
                    ? 'bg-white dark:bg-[#0f172a] text-slate-900 dark:text-white border-slate-300 dark:border-slate-700 -mb-px pb-2.5 shadow-sm'
                    : 'bg-[#dbe4ee] dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300/70 dark:border-slate-700/70 hover:bg-[#cedae7] dark:hover:bg-slate-700'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="p-4 sm:p-6 bg-white dark:bg-[#0f172a]">
          {/* ==================== TAB 1: صلاحيات عامة ==================== */}
          {activeTab === 'general' && (
            <div className="space-y-5">
              {/* Group 1: صلاحيات الإدارة والنظام */}
              <div className="space-y-2.5 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={form.canManageProgram}
                      disabled={isLocked}
                      onChange={(e) => setForm({ ...form, canManageProgram: e.target.checked })}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>إدارة البرنامج</span>
                  </label>
                  <span className="text-[11px] text-slate-400 font-semibold">
                    إعدادات البرنامج / المستخدمين / تعديل تصميم نماذج الفواتير والتقارير
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                    <Dot />
                    <input
                      type="checkbox"
                      checked={form.canBackup}
                      disabled={isLocked}
                      onChange={(e) => setForm({ ...form, canBackup: e.target.checked })}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>عمل نسخة احتياطية</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-not-allowed font-extrabold text-slate-400 dark:text-slate-500">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={false}
                      disabled={true}
                      readOnly
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>استرجاع نسخة احتياطية (مقتصر على المالك فقط)</span>
                  </label>
                </div>
              </div>

              {/* Group 2: صلاحيات الفواتير والتاريخ */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={form.canEditInvoiceNumbers}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, canEditInvoiceNumbers: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تعديل أرقام الفواتير</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={form.canEditDateTime}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, canEditDateTime: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تعديل التاريخ والوقت</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="green" />
                  <input
                    type="checkbox"
                    checked={form.todaySalesOnly}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, todaySalesOnly: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>عرض فواتير اليوم فقط</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="green" />
                  <input
                    type="checkbox"
                    checked={form.editTodaySalesOnly}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, editTodaySalesOnly: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تعديل فواتير اليوم فقط</span>
                </label>
              </div>

              {/* Group 3: المخازن والخزائن (3 Columns matching Sahl screenshot) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* 3a. المخازن المسموح بها */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-800 dark:text-slate-100">
                      <Dot color="red" />
                      <span>المخازن المسموح بها</span>
                    </span>
                    {!isLocked && (
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, allowedWarehouses: [...branchOptions] })}
                          className="text-sky-600 hover:underline font-bold"
                        >
                          الكل
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, allowedWarehouses: [] })}
                          className="text-slate-400 hover:underline font-bold"
                        >
                          مسح
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="h-44 overflow-y-auto rounded-lg border border-slate-400/70 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 space-y-1">
                    {branchOptions.map((branchName) => {
                      const checked = form.allowedWarehouses.includes(branchName);
                      return (
                        <label
                          key={branchName}
                          className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer font-bold"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isLocked}
                            onChange={() => toggleWarehouse(branchName)}
                            className="w-4 h-4 accent-blue-600 shrink-0"
                          />
                          <span className="truncate">{branchName}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* 3b. الخزائن المسموح بها */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-800 dark:text-slate-100">
                      <Dot color="red" />
                      <span>الخزائن المسموح بها</span>
                    </span>
                    {!isLocked && (
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, allowedWallets: [...walletOptions] })}
                          className="text-sky-600 hover:underline font-bold"
                        >
                          الكل
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, allowedWallets: [] })}
                          className="text-slate-400 hover:underline font-bold"
                        >
                          مسح
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    الخزينة المفعّلة في الإعدادات لا تظهر لهذا المستخدم في البيع أو الشراء
                    إلا إذا كانت محددة هنا. تفعيل خزينة جديدة (مثل خزينة المحل) لا يضيفها
                    تلقائياً لأي مستخدم.
                  </p>
                  <div className="h-44 overflow-y-auto rounded-lg border border-slate-400/70 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 space-y-1">
                    {walletOptions.map((walletName) => {
                      const checked = form.allowedWallets.includes(walletName);
                      return (
                        <label
                          key={walletName}
                          className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer font-bold"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isLocked}
                            onChange={() => toggleWallet(walletName)}
                            className="w-4 h-4 accent-blue-600 shrink-0"
                          />
                          <span className="truncate">{walletName}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* 3c. تحويل النقدية فقط إلى خزينة */}
                <div className="space-y-1.5">
                  <label className="block font-extrabold text-slate-800 dark:text-slate-100">
                    تحويل النقدية فقط إلى خزينة
                  </label>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={form.forcedTransferTargetWallet}
                      disabled={isLocked}
                      onChange={(e) =>
                        setForm({ ...form, forcedTransferTargetWallet: e.target.value })
                      }
                      className="flex-1 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-bold"
                    >
                      <option value="">— اختيار حر (غير مقيد) —</option>
                      {walletOptions.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isLocked || !form.forcedTransferTargetWallet}
                      onClick={() => setForm({ ...form, forcedTransferTargetWallet: '' })}
                      className="p-2 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-600 dark:text-slate-300"
                      title="إلغاء التقييد (السماح بالاختيار بحرية)"
                    >
                      <X className="w-4 h-4 stroke-[2.5]" />
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed pt-0.5">
                    لا تختار خزينة للسماح للمستخدم باختيارها في التحويل
                  </p>
                  {form.forcedTransferTargetWallet && (
                    <div className="mt-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      سيُجبر هذا المستخدم عند تحويل النقدية على التحويل فقط إلى: «
                      {form.forcedTransferTargetWallet}»
                    </div>
                  )}
                </div>
              </div>

              {/* Bottom Row matching screenshot: مستخدم نشط + إرسال الفواتير الإلكترونية */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                <label className="inline-flex items-center gap-2 cursor-pointer font-black text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={form.active}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, active: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>مستخدم نشط</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={form.canSendEInvoices}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, canSendEInvoices: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>إرسال الفواتير الإلكترونية</span>
                </label>

                <div className="text-[11px] text-slate-400 flex items-center gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Dot color="red" /> صلاحية حساسة
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Dot color="green" /> تقييد أمان
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: الفواتير ==================== */}
          {activeTab === 'invoices' && (
            <div className="space-y-4">
              {/* Top 2-Column Layout: Right (أولاً + ثانياً) | Left (ثالثاً + رابعاً) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* العمود الأيمن: أولاً (فواتير المبيعات) + ثانياً (الأنواع الأخرى) */}
                <div className="lg:col-span-7 space-y-3">
                  {/* أولاً: صلاحيات الفواتير الأساسية (عرض فواتير المبيعات) */}
                  <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer font-black text-slate-900 dark:text-white min-w-[165px]">
                        <input
                          type="checkbox"
                          checked={Boolean(form.perms.sales_view)}
                          disabled={isLocked}
                          onChange={() => togglePermKey('sales_view')}
                          className="w-4 h-4 accent-blue-600"
                        />
                        <span>عرض فواتير المبيعات</span>
                      </label>

                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                          <input
                            type="checkbox"
                            checked={Boolean(form.perms.sales_add)}
                            disabled={isLocked}
                            onChange={() => togglePermKey('sales_add')}
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>جديد</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                          <Dot color="red" />
                          <input
                            type="checkbox"
                            checked={Boolean(form.perms.sales_edit)}
                            disabled={isLocked}
                            onChange={() => togglePermKey('sales_edit')}
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>تعديل</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                          <Dot color="red" />
                          <input
                            type="checkbox"
                            checked={Boolean(form.perms.sales_delete)}
                            disabled={isLocked}
                            onChange={() => togglePermKey('sales_delete')}
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>حذف</span>
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* ثانياً: صلاحيات الأنواع الأخرى (صفوف: عرض، جديد، تعديل، حذف) */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800/80">
                    {(
                      [
                        {
                          label: 'عرض عروض الأسعار',
                          v: 'quotes_view',
                          a: 'quotes_add',
                          e: 'quotes_edit',
                          d: 'quotes_delete',
                        },
                        {
                          label: 'عرض فواتير الشراء',
                          v: 'purchases_view',
                          a: 'purchases_add',
                          e: 'purchases_edit',
                          d: 'purchases_delete',
                        },
                        {
                          label: 'عرض الجرد',
                          v: 'stocktake_view',
                          a: 'stocktake_add',
                          e: 'stocktake_edit',
                          d: 'stocktake_delete',
                        },
                        {
                          label: 'عرض تحويلات الفروع',
                          v: 'branchTransfer_view',
                          a: 'branchTransfer_add',
                          e: 'branchTransfer_edit',
                          d: 'branchTransfer_delete',
                        },
                        {
                          label: 'عرض التسويات',
                          v: 'settlements_view',
                          a: 'settlements_add',
                          e: 'settlements_edit',
                          d: 'settlements_delete',
                        },
                        {
                          label: 'عرض المصروفات',
                          v: 'expenses_view',
                          a: 'expenses_add',
                          e: 'expenses_edit',
                          d: 'expenses_delete',
                        },
                        {
                          label: 'عرض المقبوضات',
                          v: 'receipts_view',
                          a: 'receipts_add',
                          e: 'receipts_edit',
                          d: 'receipts_delete',
                        },
                      ] as const
                    ).map((row, idx) => (
                      <div
                        key={row.v}
                        className={`px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                          idx % 2 === 0
                            ? 'bg-white dark:bg-[#0f172a]'
                            : 'bg-slate-50/70 dark:bg-slate-900/50'
                        }`}
                      >
                        <label className="inline-flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100 min-w-[165px]">
                          <input
                            type="checkbox"
                            checked={Boolean(form.perms[row.v])}
                            disabled={isLocked}
                            onChange={() => togglePermKey(row.v)}
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>{row.label}</span>
                        </label>

                        <div className="flex flex-wrap items-center gap-4">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                            <input
                              type="checkbox"
                              checked={Boolean(form.perms[row.a])}
                              disabled={isLocked}
                              onChange={() => togglePermKey(row.a)}
                              className="w-4 h-4 accent-blue-600"
                            />
                            <span>جديد</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                            <Dot color="red" />
                            <input
                              type="checkbox"
                              checked={Boolean(form.perms[row.e])}
                              disabled={isLocked}
                              onChange={() => togglePermKey(row.e)}
                              className="w-4 h-4 accent-blue-600"
                            />
                            <span>تعديل</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                            <Dot color="red" />
                            <input
                              type="checkbox"
                              checked={Boolean(form.perms[row.d])}
                              disabled={isLocked}
                              onChange={() => togglePermKey(row.d)}
                              className="w-4 h-4 accent-blue-600"
                            />
                            <span>حذف</span>
                          </label>
                        </div>
                      </div>
                    ))}

                    {/* الصف الثامن: تحويل من خزينة لأخرى (تعديل وحذف فقط) */}
                    <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/50">
                      <span className="font-extrabold text-slate-800 dark:text-slate-100 min-w-[165px] pr-6">
                        تحويل من خزينة لأخرى
                      </span>
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="w-[50px] hidden sm:inline-block" />
                        <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                          <Dot color="red" />
                          <input
                            type="checkbox"
                            checked={Boolean(form.perms.walletTransfer_edit)}
                            disabled={isLocked}
                            onChange={() => togglePermKey('walletTransfer_edit')}
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>تعديل</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold">
                          <Dot color="red" />
                          <input
                            type="checkbox"
                            checked={Boolean(form.perms.walletTransfer_delete)}
                            disabled={isLocked}
                            onChange={() => togglePermKey('walletTransfer_delete')}
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>حذف</span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                {/* العمود الأيسر: ثالثاً (صلاحيات البيع) + رابعاً (صلاحيات الشراء) */}
                <div className="lg:col-span-5 space-y-3">
                  {/* ثالثاً: صلاحيات البيع */}
                  <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="font-black text-xs text-sky-700 dark:text-sky-400 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                      صلاحيات البيع
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer font-extrabold">
                      <input
                        type="checkbox"
                        checked={form.perms.allowInvoiceDiscount !== false}
                        disabled={isLocked}
                        onChange={() => togglePermKey('allowInvoiceDiscount')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>إضافة خصم للفاتورة</span>
                    </label>

                    <div className="grid grid-cols-2 gap-2 pr-6 py-1">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-0.5">
                          أعلى نسبة خصم %
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          disabled={isLocked || form.perms.allowInvoiceDiscount === false}
                          value={form.maxDiscountPercent}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              maxDiscountPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-mono font-black text-center disabled:opacity-50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-0.5">
                          أعلى قيمة خصم
                        </label>
                        <input
                          type="number"
                          min={0}
                          disabled={isLocked || form.perms.allowInvoiceDiscount === false}
                          value={form.maxDiscountAmount}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              maxDiscountAmount: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-mono font-black text-center disabled:opacity-50"
                        />
                      </div>
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={form.canEditSalePrice}
                        disabled={isLocked}
                        onChange={(e) => setForm({ ...form, canEditSalePrice: e.target.checked })}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>تعديل أسعار البيع</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={form.allowCreditSale}
                        disabled={isLocked}
                        onChange={(e) => setForm({ ...form, allowCreditSale: e.target.checked })}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>البيع بالآجل</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <Dot color="red" />
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.allowSellBelowCost)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('allowSellBelowCost')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>البيع بأقل من سعر الشراء</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <Dot color="red" />
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.allowSellBelowMinPrice)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('allowSellBelowMinPrice')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>البيع بأقل من أقل سعر بيع</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.allowSalesReturn)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('allowSalesReturn')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>مرتجعات المبيعات</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.followUpSalesInvoices)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('followUpSalesInvoices')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>متابعة فواتير البيع</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <Dot color="red" />
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.viewSalesInvoicesProfit)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('viewSalesInvoicesProfit')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>عرض أرباح فواتير البيع</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <Dot color="red" />
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.viewCurrentInvoiceProfit)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('viewCurrentInvoiceProfit')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>عرض ربح الفاتورة الحالية</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.editSalesTax)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('editSalesTax')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>تعديل الضريبة في البيع</span>
                    </label>
                  </div>

                  {/* رابعاً: صلاحيات الشراء */}
                  <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="font-black text-xs text-sky-700 dark:text-sky-400 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                      صلاحيات الشراء
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.allowCreditPurchase)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('allowCreditPurchase')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>الشراء بالآجل</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.allowPurchaseReturn)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('allowPurchaseReturn')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>مرتجعات المشتريات</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={Boolean(form.perms.editPurchaseTax)}
                        disabled={isLocked}
                        onChange={() => togglePermKey('editPurchaseTax')}
                        className="w-4 h-4 accent-blue-600"
                      />
                      <span>تعديل الضريبة في الشراء</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* خامساً: صلاحيات الخزينة والشيكات والأقساط (أسفل الشاشة) */}
              <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="font-black text-xs text-sky-700 dark:text-sky-400 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                  صلاحيات الخزينة والشيكات والأقساط
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.followUpChecksInstallments)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('followUpChecksInstallments')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>متابعة سداد الشيكات والأقساط</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.addCheckInstallment)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('addCheckInstallment')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>إضافة شيك/قسط</span>
                  </label>
                </div>

                <div className="pt-1 space-y-1">
                  <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.bypassTreasuryInVoucher)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('bypassTreasuryInVoucher')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>إلغاء الخزينة في الصرف أو القبض</span>
                  </label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 pr-8 leading-relaxed">
                    هذه الصلاحية تسمح بتسجيل صرف أو قبض يؤثر على حساب العميل أو المورد بدون التأثير في الخزينة
                  </p>
                </div>

                <label className="flex items-center gap-2 cursor-pointer font-bold pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.closeCreditInvoices)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('closeCreditInvoices')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>إغلاق الفواتير الآجلة (إيقاف تنبيهات السداد لها)</span>
                </label>
              </div>
            </div>
          )}

          {/* ==================== TAB 3: البضاعة ==================== */}
          {activeTab === 'goods' && (
            <div className="space-y-4">
              {/* أولاً: صلاحيات الأصناف (أول صف: عرض الأصناف، جديد، تعديل، حذف) */}
              <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-2.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-black text-slate-900 dark:text-white min-w-[140px]">
                    <Dot />
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.goods_view)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('goods_view')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>عرض الأصناف</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.goods_add)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('goods_add')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>جديد</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.goods_edit)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('goods_edit')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>تعديل</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.goods_delete)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('goods_delete')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>حذف</span>
                  </label>
                </div>
              </div>

              {/* ثانياً: التقارير */}
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="font-black text-xs text-sky-700 dark:text-sky-400 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                  التقارير
                </div>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.report_itemMovement)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('report_itemMovement')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تقرير حركة الصنف</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.report_warehouseStock)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('report_warehouseStock')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تقرير بضاعة مخزن</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.report_warehouseMovement)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('report_warehouseMovement')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تقرير حركة مخزن</span>
                </label>
              </div>

              {/* ثالثاً: صلاحيات متقدمة (كلها بعلامة حمراء) */}
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="font-black text-xs text-rose-600 dark:text-rose-400 pb-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span>صلاحيات متقدمة (حساسة)</span>
                  <span className="text-[10px] font-bold text-slate-400">يُفضّل قصرها على المدير فقط</span>
                </div>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={form.canViewCosts}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, canViewCosts: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>يمكنه معرفة تكلفة الأصناف (قراءة فقط)</span>
                </label>

                <label className={`flex items-center gap-2 font-extrabold ${form.role === 'manager' ? 'cursor-pointer text-slate-800 dark:text-slate-100' : 'cursor-not-allowed text-slate-400 dark:text-slate-500'}`}>
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={form.role === 'manager' && form.canEditCosts}
                    disabled={isLocked || form.role !== 'manager'}
                    onChange={(e) => setForm({ ...form, canEditCosts: e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>يمكنه تعديل أسعار التكلفة واعتماد المشتريات (للمدير فقط)</span>
                </label>

                <label className={`flex items-center gap-2 font-extrabold ${form.role === 'manager' ? 'cursor-pointer text-slate-800 dark:text-slate-100' : 'cursor-not-allowed text-slate-400 dark:text-slate-500'}`}>
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={form.role === 'manager' && Boolean(form.perms.allowSellUnavailableQty)}
                    disabled={isLocked || form.role !== 'manager'}
                    onChange={() => togglePermKey('allowSellUnavailableQty')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>يمكنه بيع مخزون صفر/سالب مع تنبيه (للمدير فقط، لا للكاشير)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.printBarcodeLabels)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('printBarcodeLabels')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>طباعة ملصقات الباركود</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.viewInventorySummary)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('viewInventorySummary')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>عرض ملخص المخزون ورأس المال المخزني</span>
                </label>
              </div>

              {/* مزايا إضافية خاصة بالسيستم */}
              <div className="p-4 rounded-xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200/80 dark:border-cyan-800/50 space-y-2.5">
                <div className="font-black text-xs text-cyan-700 dark:text-cyan-400 pb-1.5 border-b border-cyan-200/70 dark:border-cyan-800/50">
                  مزايا إضافية خاصة بالسيستم
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={form.allowedTabs.includes('storefront')}
                      disabled={isLocked}
                      onChange={() => toggleTabPermission('storefront')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>إدارة المتجر الإلكتروني وعرض الأصناف</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.allowStocktake)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('allowStocktake')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>الجرد الفعلي وتحويل البضاعة بين المخازن</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.allowBulkPriceUpdate)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('allowBulkPriceUpdate')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>تحديث الأسعار الجماعي والاستيراد/التصدير عبر Excel</span>
                  </label>
                </div>
              </div>

              {/* تنبيه للصلاحيات الحساسة عند تفعيلها لمستخدم غير مدير */}
              {!isLocked &&
                form.role !== 'manager' &&
                (form.canViewCosts ||
                  form.perms.report_warehouseStock ||
                  form.perms.allowSellUnavailableQty ||
                  form.perms.printBarcodeLabels) && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-start gap-2">
                    <Dot color="red" />
                    <span>
                      تنبيه أمان: قمت بتفعيل صلاحية حساسة (ذات علامة حمراء) لمستخدم دوره ليس مديراً — مثل معرفة تكلفة الأصناف أو البيع بكميات غير متاحة بالمخزن. تأكد من رغبتك في منحها لهذا الموظف.
                    </span>
                  </div>
                )}
            </div>
          )}

          {/* ==================== TAB 4: العملاء (الحسابات) ==================== */}
          {activeTab === 'accounts' && (
            <div className="space-y-4">
              {/* 1. إدارة الحسابات (العملاء): عرض + جديد، تعديل، حذف */}
              <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-2.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-black text-slate-900 dark:text-white min-w-[170px]">
                    <Dot />
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accounts_view)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accounts_view')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>عرض العملاء / الحسابات</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accounts_add)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accounts_add')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>جديد</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accounts_edit)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accounts_edit')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>تعديل</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accounts_delete)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accounts_delete')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>حذف</span>
                  </label>
                </div>
              </div>

              {/* 2. أنواع الحسابات المسموح بها (صف أفقي: عميل، مورد، مندوب بيع، أخرى) */}
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-2.5">
                  <span className="font-extrabold text-slate-700 dark:text-slate-200 min-w-[170px] pr-4">
                    الحسابات المسموح بها
                  </span>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accountKind_customer)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accountKind_customer')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>عميل</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accountKind_supplier)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accountKind_supplier')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>مورد</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accountKind_rep)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accountKind_rep')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>مندوب بيع</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.accountKind_other)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('accountKind_other')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>أخرى</span>
                  </label>
                </div>
              </div>

              {/* 3. العرض والتقارير الحسابية (رصيد الحساب، كشف حساب — بعلامة حمراء) */}
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="font-black text-xs text-rose-600 dark:text-rose-400 pb-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span>العرض والتقارير الحسابية (حساسة)</span>
                  <span className="text-[10px] font-bold text-slate-400">
                    مرتبط مباشرةً بقسم «العملاء» والموردين
                  </span>
                </div>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={!form.hideCustomerBalances}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, hideCustomerBalances: !e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>رصيد الحساب</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.accounts_statement)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('accounts_statement')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>كشف حساب</span>
                </label>
              </div>

              {/* مزايا إضافية خاصة بالسيستم */}
              <div className="p-4 rounded-xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200/80 dark:border-cyan-800/50 space-y-2.5">
                <div className="font-black text-xs text-cyan-700 dark:text-cyan-400 pb-1.5 border-b border-cyan-200/70 dark:border-cyan-800/50">
                  مزايا إضافية خاصة بالسيستم
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={form.allowedTabs.includes('staff')}
                      disabled={isLocked}
                      onChange={() => toggleTabPermission('staff')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>فتح شاشة الموظفين والرواتب والعمولات</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.allowCollectDebts)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('allowCollectDebts')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>تحصيل المديونيات وسداد حسابات الموردين</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold sm:col-span-2">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.allowManageBlacklist)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('allowManageBlacklist')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>إدارة القائمة السوداء (Blacklist) وحد الائتمان</span>
                  </label>
                </div>
              </div>

              {/* تنبيه عند منح صلاحية حساسة لمستخدم غير مدير */}
              {!isLocked &&
                form.role !== 'manager' &&
                (!form.hideCustomerBalances || form.perms.accounts_statement) && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-start gap-2">
                    <Dot color="red" />
                    <span>
                      تنبيه أمان: صلاحيتا «رصيد الحساب» و«كشف حساب» حساستان وتُظهران مديونيات العملاء والموردين — يمكنك إلغاء تفعيلهما لإخفاء الأرصدة والكشوف عن هذا المستخدم.
                    </span>
                  </div>
                )}
            </div>
          )}

          {/* ==================== TAB 5: الخزينة ==================== */}
          {activeTab === 'treasury' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-3">
                <label className="flex items-center gap-2.5 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={!form.hideTreasuryBalance}
                    disabled={isLocked}
                    onChange={(e) => setForm({ ...form, hideTreasuryBalance: !e.target.checked })}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>عرض حركة الخزينة ورصيدها</span>
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.treasury_receiptsAnalysis)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('treasury_receiptsAnalysis')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تحليل المقبوضات</span>
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.treasury_expensesAnalysis)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('treasury_expensesAnalysis')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تحليل المصروفات</span>
                </label>
              </div>

              {/* مزايا إضافية خاصة بالسيستم */}
              <div className="p-4 rounded-xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200/80 dark:border-cyan-800/50 space-y-2.5">
                <div className="font-black text-xs text-cyan-700 dark:text-cyan-400 pb-1.5 border-b border-cyan-200/70 dark:border-cyan-800/50">
                  مزايا إضافية خاصة بالسيستم
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={form.allowedTabs.includes('transfers')}
                      disabled={isLocked}
                      onChange={() => toggleTabPermission('transfers')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>فتح شاشة الخزينة والمحافظ والتحويلات</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.allowTreasuryVouchers)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('allowTreasuryVouchers')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>تسجيل سندات القبض والصرف والمصروفات</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.allowWalletTransfer)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('allowWalletTransfer')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>التحويل النقدي بين الخزائن والمحافظ</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.allowDeleteTransactions)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('allowDeleteTransactions')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>حذف حركات الخزينة والمحافظ المسجلة</span>
                  </label>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 max-w-md">
                <label className="block font-extrabold mb-1 text-slate-600 dark:text-slate-300">
                  الخزينة / العهدة الافتراضية للمستخدم في شاشة البيع
                </label>
                <select
                  value={form.defaultWallet}
                  disabled={isLocked}
                  onChange={(e) => setForm({ ...form, defaultWallet: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  {(form.allowedWallets.length > 0 ? form.allowedWallets : walletOptions).map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* ==================== TAB 6: تقارير متقدمة ==================== */}
          {activeTab === 'reports' && (
            <div className="space-y-4">
              {/* الصلاحيات الأساسية للتقارير المتقدمة (مطابقة للصورة — كلها بعلامة حمراء) */}
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-1.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-black text-slate-900 dark:text-white">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={form.allowedTabs.includes('reports')}
                      disabled={isLocked}
                      onChange={() => toggleTabPermission('reports')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>تقارير متقدمة</span>
                  </label>
                  <span className="text-[11px] text-slate-400 font-semibold">
                    الوصول لشاشة وقائمة التقارير، وبعض التقارير المتقدمة مثل تقرير الضريبة وغيرها
                  </span>
                </div>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.viewDailyReport)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('viewDailyReport')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تقرير الحركة اليومية</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.report_salesAnalysis)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('report_salesAnalysis')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تقرير تحليل المبيعات</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <Dot color="red" />
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.report_purchasesAnalysis)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('report_purchasesAnalysis')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>تقرير تحليل المشتريات</span>
                </label>
              </div>

              {/* مزايا إضافية خاصة بالسيستم */}
              <div className="p-4 rounded-xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200/80 dark:border-cyan-800/50 space-y-2.5">
                <div className="font-black text-xs text-cyan-700 dark:text-cyan-400 pb-1.5 border-b border-cyan-200/70 dark:border-cyan-800/50">
                  مزايا إضافية خاصة بالسيستم
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={form.allowedTabs.includes('dashboard')}
                      disabled={isLocked}
                      onChange={() => toggleTabPermission('dashboard')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>فتح لوحة المعلومات الرئيسية (Dashboard)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.viewPnlReport)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('viewPnlReport')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>عرض قائمة الأرباح والخسائر والميزانية (P&L)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.viewReorderReport)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('viewReorderReport')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>تقرير النواقص والطلب الشهري</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.exportReports)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('exportReports')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>تصدير وطباعة التقارير (PDF / Excel)</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 7: تقسيط ==================== */}
          {activeTab === 'installments' && (
            <div className="space-y-4">
              {/* أولاً: صلاحيات عقود التقسيط (صف أفقي: عرض عقود التقسيط + جديد، تعديل، حذف) */}
              <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60">
                <div className="flex flex-wrap items-center gap-x-8 gap-y-2.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-black text-slate-900 dark:text-white min-w-[155px]">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.installments_view)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('installments_view')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>عرض عقود التقسيط</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.createInstallment)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('createInstallment')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>جديد</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.installments_edit)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('installments_edit')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>تعديل</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.installments_delete)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('installments_delete')}
                      className="w-4 h-4 accent-blue-600"
                    />
                    <span>حذف</span>
                  </label>
                </div>
              </div>

              {/* ثانياً: السداد والمتابعة */}
              <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-3">
                <label className="flex items-center gap-2.5 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.collectInstallment)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('collectInstallment')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>سداد القسط</span>
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer font-extrabold text-slate-800 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={Boolean(form.perms.installments_dueAndOverdue)}
                    disabled={isLocked}
                    onChange={() => togglePermKey('installments_dueAndOverdue')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  <span>الأقساط المستحقة والمتأخرة</span>
                </label>
              </div>

              {/* مزايا إضافية خاصة بالسيستم */}
              <div className="p-4 rounded-xl bg-cyan-50/50 dark:bg-cyan-950/20 border border-cyan-200/80 dark:border-cyan-800/50 space-y-2.5">
                <div className="font-black text-xs text-cyan-700 dark:text-cyan-400 pb-1.5 border-b border-cyan-200/70 dark:border-cyan-800/50">
                  مزايا إضافية خاصة بالسيستم
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <input
                      type="checkbox"
                      checked={form.allowedTabs.includes('repairs')}
                      disabled={isLocked}
                      onChange={() => toggleTabPermission('repairs')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>فتح مركز الصيانة وتذاكر الأجهزة</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-bold">
                    <Dot color="red" />
                    <input
                      type="checkbox"
                      checked={Boolean(form.perms.manageInstallments)}
                      disabled={isLocked}
                      onChange={() => togglePermKey('manageInstallments')}
                      className="w-4 h-4 accent-cyan-600"
                    />
                    <span>تعديل شروط العقود وإدارة التقسيط المتقدمة</span>
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
        </div>

        {/* Subtle Footer Summary */}
        <div className="shrink-0 px-5 py-2.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
            المخازن المحددة: <strong className="text-slate-800 dark:text-slate-200">{form.allowedWarehouses.length}</strong>
            {' • '}
            الخزائن المحددة: <strong className="text-slate-800 dark:text-slate-200">{form.allowedWallets.length}</strong>
            {' • '}
            التحويل الإجباري:{' '}
            <strong className="text-slate-800 dark:text-slate-200">
              {form.forcedTransferTargetWallet || 'حر (غير مقيد)'}
            </strong>
          </span>
          <span className="text-[10px]">
            يتم تحديث القوائم تلقائياً من شاشة الإعدادات العامة
          </span>
        </div>
      </div>
    </div>
  );
}
