import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Link2,
  MessageCircle,
  Pencil,
  Plus,
  Power,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { DEFAULT_ROLE_TABS, useStore } from '../context/StoreContext';
import { buildWhatsAppUrl, formatDateAr, formatEGP } from '../utils/format';
import { useOperationId } from '../utils/operationId';
import { getCustomerArchiveAction } from '../utils/customerArchivePolicy';
import { SmartDataTable } from '../components/SmartDataTable';
import { UserPermissionsModal } from '../components/UserPermissionsModal';
import type { AppUser, AppUserRole, Customer, NavSection, StaffMember } from '../types';

const TAB_LABELS: { id: NavSection; label: string }[] = [
  { id: 'dashboard', label: 'الرئيسية' },
  { id: 'pos', label: 'بيع' },
  { id: 'repairs', label: 'الصيانة' },
  { id: 'installments', label: 'الأقساط' },
  { id: 'inventory', label: 'المخازن' },
  { id: 'storefront', label: 'الستور' },
  { id: 'sales', label: 'الفواتير' },
  { id: 'transfers', label: 'الخزينة' },
  { id: 'customers', label: 'العملاء' },
  { id: 'staff', label: 'الموظفين' },
  { id: 'reports', label: 'التقارير' },
  { id: 'settings', label: 'الإعدادات' },
];

export function CustomersAndStaffPage({
  mode,
  initialBlacklistOnly = false,
}: {
  mode: 'customers' | 'staff';
  initialBlacklistOnly?: boolean;
}) {
  const {
    customers,
    sales,
    transactions,
    staff,
    staffMovements,
    appUsers,
    currentAppUser,
    isOwner,
    repairs,
    installments,
    settings,
    activeWallets,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    collectCustomerPayment,
    adjustCustomerBalance,
    addStaffMovement,
    payStaffSalary,
    addStaff,
    updateStaff,
    deleteStaff,
    createAppUser,
    updateAppUser,
    deleteAppUser,
    pushToast,
  } = useStore();

  const hideCustomerBalances = !isOwner && Boolean(currentAppUser?.hideCustomerBalances);
  const canAddAccount = isOwner ? true : currentAppUser?.perms?.accounts_add !== false;
  const canEditAccount = isOwner ? true : currentAppUser?.perms?.accounts_edit !== false;
  const canDeleteAccount = isOwner ? true : currentAppUser?.perms?.accounts_delete !== false;
  const canViewStatement = isOwner ? true : currentAppUser?.perms?.accounts_statement !== false;
  const allowedAccountKinds = useMemo(
    () => ({
      customer: isOwner ? true : currentAppUser?.perms?.accountKind_customer !== false,
      supplier: isOwner ? true : currentAppUser?.perms?.accountKind_supplier !== false,
      rep: isOwner ? true : currentAppUser?.perms?.accountKind_rep !== false,
      other: isOwner ? true : currentAppUser?.perms?.accountKind_other !== false,
    }),
    [isOwner, currentAppUser?.perms]
  );

  const [staffSubTab, setStaffSubTab] = useState<'employees' | 'partners' | 'users'>('employees');
  const [staffSearch, setStaffSearch] = useState('');
  const [staffQuickFilter, setStaffQuickFilter] = useState<'all' | 'unlinked' | 'inactive'>('all');
  const [staffSort, setStaffSort] = useState<'newest' | 'name' | 'salary'>('newest');
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [staffSaving, setStaffSaving] = useState(false);
  const [slipTarget, setSlipTarget] = useState<StaffMember | null>(null);
  const [permModalOpen, setPermModalOpen] = useState(false);
  const [permEditingUser, setPermEditingUser] = useState<AppUser | null>(null);
  const [permInitialStaff, setPermInitialStaff] = useState<{ id: string; name: string }>({
    id: '',
    name: '',
  });
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | AppUserRole>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [userBranchFilter, setUserBranchFilter] = useState('all');
  const [filter, setFilter] = useState<string>(initialBlacklistOnly ? 'blacklist' : 'all');
  const [hideZeroBalance, setHideZeroBalance] = useState(false);
  const [search, setSearch] = useState('');
  const operationId = useOperationId();
  const [showAddCust, setShowAddCust] = useState(false);
  const [editingCust, setEditingCust] = useState<Customer | null>(null);
  const [payTarget, setPayTarget] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payWallet, setPayWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [statementTarget, setStatementTarget] = useState<Customer | null>(null);
  const [statementTab, setStatementTab] = useState<'financial' | 'items'>('financial');
  const [salaryWallet, setSalaryWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [salarySaving, setSalarySaving] = useState(false);
  const [movementTarget, setMovementTarget] = useState<StaffMember | null>(null);
  const [movementKind, setMovementKind] = useState<'advance' | 'deduction' | 'advance_reversal' | 'deduction_reversal'>('advance');
  const [movementAmount, setMovementAmount] = useState(0);
  const [movementNote, setMovementNote] = useState('');
  const [movementSaving, setMovementSaving] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<Customer | null>(null);
  const [adjustDelta, setAdjustDelta] = useState(0);
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustSaving, setAdjustSaving] = useState(false);
  const canAdjustBalance = isOwner || currentAppUser?.role === 'manager';

  useEffect(() => {
    if (activeWallets.length > 0 && !activeWallets.includes(payWallet)) {
      setPayWallet(activeWallets[0]);
    }
  }, [activeWallets, payWallet]);

  const formatDebtWhatsAppMsg = (c: Customer) => {
    const balLabel =
      c.balance > 0
        ? `${formatEGP(c.balance)} (عليه)`
        : c.balance < 0
        ? `${formatEGP(Math.abs(c.balance))} (له)`
        : formatEGP(0);
    const tpl =
      (settings.whatsappDebtTemplate || '').trim() ||
      'السلام عليكم أ/ {customer_name}\nتحية طيبة من {company_name}\nنود تذكيركم بأن رصيد حسابكم الحالي هو: {balance}\nللاستفسار والسداد: {order_phone}';
    return tpl
      .replaceAll('{customer_name}', c.name)
      .replaceAll('{company_name}', settings.shopName || '')
      .replaceAll('{balance}', balLabel)
      .replaceAll('{order_phone}', settings.orderPhone || '');
  };

  const firstAllowedKind: Customer['kind'] = allowedAccountKinds.customer
    ? 'customer'
    : allowedAccountKinds.supplier
    ? 'supplier'
    : allowedAccountKinds.rep
    ? 'rep'
    : 'other';

  const activeCustomerCustomFields = useMemo(
    () =>
      (settings.customFields?.customerFields || [])
        .map((x) => x.trim())
        .filter(Boolean),
    [settings.customFields?.customerFields]
  );

  const blankCustForm = () => ({
    name: '',
    kind: firstAllowedKind,
    segment: 'both' as Customer['segment'],
    phone: '',
    address: '',
    taxNumber: '',
    defaultPricingTier: 'retail' as 'retail' | 'wholesale',
    defaultDiscountPercent: 0,
    inactive: false,
    balance: 0,
    creditLimit: 5000,
    blacklisted: false,
    blacklistReason: '',
    notes: '',
    customFields: {} as Record<string, string>,
  });

  const [custForm, setCustForm] = useState(blankCustForm);

  const openAddCustomer = () => {
    if (!canAddAccount) {
      pushToast('صلاحية حسابك لا تسمح بإضافة عملاء أو حسابات جديدة', 'error');
      return;
    }
    setEditingCust(null);
    setCustForm(blankCustForm());
    setShowAddCust(true);
  };

  const openEditCustomer = (c: Customer) => {
    if (!canEditAccount) {
      pushToast('صلاحية حسابك لا تسمح بتعديل بيانات العملاء أو الحسابات', 'error');
      return;
    }
    setEditingCust(c);
    setCustForm({
      name: c.name,
      kind: c.kind,
      segment: c.segment,
      phone: c.phone || '',
      address: c.address || '',
      taxNumber: c.taxNumber || '',
      defaultPricingTier: c.defaultPricingTier || 'retail',
      defaultDiscountPercent: c.defaultDiscountPercent || 0,
      inactive: Boolean(c.inactive),
      balance: c.balance,
      creditLimit: c.creditLimit,
      blacklisted: Boolean(c.blacklisted),
      blacklistReason: c.blacklistReason || '',
      notes: c.notes || '',
      customFields: { ...(c.customFields || {}) },
    });
    setShowAddCust(true);
  };

  const openCustomerStatement = (c: Customer) => {
    if (!canViewStatement) {
      pushToast('صلاحية حسابك لا تسمح بعرض كشف الحساب', 'error');
      return;
    }
    setStatementTarget(c);
  };

  const handleDeleteCustomer = async (c: Customer) => {
    if (!canDeleteAccount) {
      pushToast('صلاحية حسابك لا تسمح بحذف أو أرشفة العملاء والحسابات', 'error');
      return;
    }
    const { mode, links } = getCustomerArchiveAction(c, {
      sales,
      transactions,
      repairs,
      installments,
    });
    const confirmMsg =
      mode === 'archive'
        ? `الحساب «${c.name}» مرتبط ببيانات محفوظة (رصيد: ${formatEGP(c.balance)} — فواتير: ${links.linkedSales} — سندات: ${links.linkedTransactions} — صيانة: ${links.linkedRepairs} — أقساط: ${links.linkedInstallments}).\nهل تريد إيقاف/أرشفة الحساب؟ ستبقى كل سجلاته وفواتيره وحركاته التاريخية محفوظة بالكامل.`
        : `تحذير: هل أنت متأكد من حذف الحساب «${c.name}» نهائياً؟ (لا يوجد عليه رصيد أو حركات مسجلة.)`;
    if (!window.confirm(confirmMsg)) {
      return;
    }
    await deleteCustomer(c.id);
  };

  const blankStaffForm = (kind: 'employee' | 'technician' | 'partner' = 'employee') => ({
    name: '',
    phone: '',
    memberType: kind as 'employee' | 'technician' | 'partner',
    loginRole: (kind === 'technician' ? 'technician' : 'cashier') as AppUserRole,
    role: (kind === 'partner' ? 'partner' : kind === 'technician' ? 'technician' : 'cashier') as StaffMember['role'],
    branch: '',
    salary: 0,
    payCycle: 'monthly' as 'monthly' | 'weekly',
    commissionRate: 0,
    withdrawals: 0,
    deductions: 0,
    custodyNote: '',
    hireDate: new Date().toISOString().slice(0, 10),
    leaveBalance: 21,
    partnerShare: 0,
  });

  const [staffForm, setStaffForm] = useState(() => blankStaffForm('employee'));

  const openAddStaff = (kind: 'employee' | 'technician' | 'partner' = 'employee') => {
    setEditingStaff(null);
    setStaffForm(blankStaffForm(kind));
    setStaffModalOpen(true);
  };

  const openEditStaff = (m: StaffMember) => {
    const inferredType: 'employee' | 'technician' | 'partner' =
      m.memberType || (m.role === 'partner' ? 'partner' : m.role === 'technician' ? 'technician' : 'employee');
    const inferredLoginRole: AppUserRole =
      m.loginRole || (m.role === 'manager' ? 'manager' : m.role === 'technician' ? 'technician' : 'cashier');
    setEditingStaff(m);
    setStaffForm({
      name: m.name || '',
      phone: m.phone || '',
      memberType: inferredType,
      loginRole: inferredLoginRole,
      role: m.role,
      branch: m.branch || '',
      salary: Number(m.salary) || 0,
      payCycle: m.payCycle || 'monthly',
      commissionRate: Number(m.commissionRate) || 0,
      withdrawals: Number(m.withdrawals) || 0,
      deductions: Number(m.deductions) || 0,
      custodyNote: m.custodyNote || '',
      hireDate: m.hireDate || (m.createdAt ? m.createdAt.slice(0, 10) : ''),
      leaveBalance: Number(m.leaveBalance ?? 21),
      partnerShare: Number(m.partnerShare) || 0,
    });
    setStaffModalOpen(true);
  };

  const [creatingUser, setCreatingUser] = useState(false);
  const [showUserPassword, setShowUserPassword] = useState(false);
  const [userForm, setUserForm] = useState({
    username: '',
    password: '',
    displayName: '',
    role: 'cashier' as AppUserRole,
    staffId: '',
    allowedTabs: DEFAULT_ROLE_TABS.cashier as NavSection[],
    canViewCosts: false,
    defaultWallet: activeWallets[0] || 'خزينة المحل',
    maxDiscountPercent: 10,
    maxDiscountAmount: 0,
    canEditSalePrice: true,
    allowCreditSale: true,
    todaySalesOnly: false,
    hideTreasuryBalance: false,
    hideCustomerBalances: false,
  });

  const visibleCustomersByKind = useMemo(
    () => customers.filter((c) => allowedAccountKinds[c.kind] !== false),
    [customers, allowedAccountKinds]
  );

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleCustomersByKind.filter((c) => {
      if (hideZeroBalance && c.balance === 0) return false;
      if (filter === 'blacklist' && !c.blacklisted) return false;
      if (filter === 'inactive' && !c.inactive) return false;
      if (filter !== 'inactive' && filter !== 'all' && c.inactive) return false;
      if (filter === 'debtors' && !(c.kind === 'customer' && c.balance > 0)) return false;
      if (filter === 'suppliers' && c.kind !== 'supplier') return false;
      if (filter === 'reps' && c.kind !== 'rep') return false;
      if (filter === 'vip' && c.segment !== 'vip') return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.phone.includes(q);
    });
  }, [visibleCustomersByKind, filter, hideZeroBalance, search]);

  // Unified definition with the dashboard: customer debts are positive
  // balances of kind 'customer' only (supplier positive balances are not
  // customer receivables).
  const totalReceivables = visibleCustomersByKind
    .filter((c) => c.kind === 'customer' && c.balance > 0)
    .reduce((s, c) => s + c.balance, 0);
  const totalPayables = visibleCustomersByKind
    .filter((c) => c.balance < 0)
    .reduce((s, c) => s + Math.abs(c.balance), 0);

  if (mode === 'customers') {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-bold text-slate-500">إجمالي الحسابات</div>
            <div className="text-xl font-black mt-1">{customers.length}</div>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-bold text-slate-500">إجمالي عليه (لنا عند السوق)</div>
            <div className="text-xl font-black text-rose-500 mt-1">
              {hideCustomerBalances ? '••••' : formatEGP(totalReceivables)}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-bold text-slate-500">إجمالي له (علينا للموردين)</div>
            <div className="text-xl font-black text-emerald-500 mt-1">
              {hideCustomerBalances ? '••••' : formatEGP(totalPayables)}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-bold text-slate-500">البلاك ليست</div>
            <div className="text-xl font-black text-amber-500 mt-1">
              {customers.filter((c) => c.blacklisted).length}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث بالاسم أو رقم الموبايل..."
              className="flex-1 min-w-[200px] px-4 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-cyan-500"
            />
            {(
              [
                ['all', 'الكل'],
                ['debtors', 'مدينين'],
                ['vip', 'VIP'],
                ['suppliers', 'الموردين'],
                ['reps', 'مندوبين'],
                ['blacklist', 'البلاك ليست'],
                ['inactive', 'المعطلين'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`px-3 py-2 rounded-xl text-xs font-bold ${
                  filter === k
                    ? k === 'blacklist'
                      ? 'bg-rose-600 text-white'
                      : 'bg-cyan-600 text-white'
                    : 'bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800'
                }`}
              >
                {lbl}
              </button>
            ))}
            <button
              onClick={() => setHideZeroBalance((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold border ${
                hideZeroBalance
                  ? 'bg-amber-600 text-white border-amber-500'
                  : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {hideZeroBalance ? '✓ إخفاء الأرصدة الصفرية' : 'إخفاء الصفرية'}
            </button>
          </div>

          <button
            onClick={openAddCustomer}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
          >
            <Plus className="w-4 h-4" /> إضافة عميل / مورد
          </button>
        </div>

        {/* Mobile Customer Cards (< md) */}
        <div className="md:hidden space-y-2.5">
          {filteredCustomers.map((c) => (
            <div
              key={c.id}
              className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-extrabold text-sm flex items-center gap-1.5 flex-wrap">
                    <span>{c.name}</span>
                    {c.inactive && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-500 text-[10px]">
                        معطل
                      </span>
                    )}
                    {c.blacklisted && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 text-[10px]">
                        بلاك ليست
                      </span>
                    )}
                    {c.segment === 'vip' && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500 text-[10px]">
                        VIP
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {c.kind === 'supplier' ? 'مورد' : c.kind === 'rep' ? 'مندوب' : 'عميل'} • {c.phone || 'بدون رقم'}
                  </div>
                </div>
                <div className="text-left shrink-0">
                  <div
                    className={`text-sm font-black ${
                      hideCustomerBalances
                        ? 'text-slate-400'
                        : c.balance > 0
                        ? 'text-rose-500'
                        : c.balance < 0
                        ? 'text-emerald-500'
                        : 'text-slate-500'
                    }`}
                  >
                    {hideCustomerBalances
                      ? '••••'
                      : c.balance === 0
                      ? 'متوازن'
                      : formatEGP(Math.abs(c.balance))}
                  </div>
                  {!hideCustomerBalances && c.balance !== 0 && (
                    <div className="text-[10px] text-slate-400">{c.balance > 0 ? 'عليه' : 'له'}</div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  onClick={() => {
                    setPayTarget(c);
                    setPayAmount(Math.abs(c.balance));
                    setPayWallet(activeWallets[0] || 'خزينة المحل');
                  }}
                  className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1"
                >
                  <Wallet className="w-3.5 h-3.5" /> تحصيل / سداد
                </button>
                {canAdjustBalance && (
                  <button
                    onClick={() => { setAdjustTarget(c); setAdjustDelta(0); setAdjustReason(''); }}
                    className="px-3 py-2 rounded-xl bg-amber-500/15 text-amber-600 text-xs font-bold"
                    title="قيد تسوية رصيد موثق بسبب"
                  >
                    تسوية رصيد
                  </button>
                )}
                <button
                  onClick={() => openCustomerStatement(c)}
                  className="px-3 py-2 rounded-xl bg-cyan-500/15 text-cyan-500 text-xs font-bold inline-flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" /> كشف
                </button>
                <button
                  onClick={() => openEditCustomer(c)}
                  className="p-2.5 rounded-xl bg-amber-500/15 text-amber-500"
                  title="تعديل بيانات الحساب"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                {c.phone && (
                  <a
                    href={buildWhatsAppUrl(c.phone, formatDebtWhatsAppMsg(c))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-500"
                  >
                    <MessageCircle className="w-4 h-4" />
                  </a>
                )}
                <button
                  onClick={() =>
                    updateCustomer(c.id, {
                      blacklisted: !c.blacklisted,
                      blacklistReason: !c.blacklisted ? 'مضاف يدوياً للبلاك ليست' : '',
                    })
                  }
                  className={`p-2.5 rounded-xl ${
                    c.blacklisted ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                  }`}
                >
                  <Ban className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop Customer Table (md+) */}
        <div className="hidden md:block">
          <SmartDataTable<Customer>
            tableId="customers_suppliers_accounts"
            title="جدول العملاء والموردين والمندوبين"
            rows={filteredCustomers}
            getRowKey={(c) => c.id}
            emptyText="لا توجد حسابات مطابقة"
            columns={[
              {
                key: 'name',
                label: 'الاسم',
                defaultWidth: 195,
                sortable: true,
                filterType: 'text',
                filterValue: (c) => `${c.name} ${c.blacklistReason || ''} ${c.notes || ''}`,
                sortValue: (c) => c.name,
                render: (c) => (
                  <div>
                    <div className="font-bold flex items-center gap-1.5 flex-wrap">
                      <span>{c.name}</span>
                      {c.inactive && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-500 text-[10px]">
                        معطل
                      </span>
                    )}
                    {c.blacklisted && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 text-[10px]">
                          بلاك ليست
                        </span>
                      )}
                      {c.segment === 'vip' && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500 text-[10px]">
                          VIP
                        </span>
                      )}
                    </div>
                    {c.blacklistReason && (
                      <div className="text-[10px] text-rose-400 mt-0.5 truncate">{c.blacklistReason}</div>
                    )}
                  </div>
                ),
              },
              {
                key: 'kind',
                label: 'النوع',
                defaultWidth: 100,
                align: 'center',
                filterType: 'select',
                filterOptions: [
                  { value: 'customer', label: 'عميل' },
                  { value: 'supplier', label: 'مورد' },
                  { value: 'rep', label: 'مندوب' },
                  { value: 'other', label: 'آخر' },
                ],
                filterValue: (c) => c.kind,
                render: (c) => (
                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold text-[11px]">
                    {c.kind === 'supplier' ? 'مورد' : c.kind === 'rep' ? 'مندوب' : c.kind === 'other' ? 'آخر' : 'عميل'}
                  </span>
                ),
              },
              {
                key: 'phone',
                label: 'الموبايل',
                defaultWidth: 130,
                filterType: 'text',
                filterValue: (c) => c.phone || '',
                render: (c) => <span className="font-mono">{c.phone || '—'}</span>,
              },
              {
                key: 'address',
                label: 'العنوان',
                defaultWidth: 150,
                defaultVisible: false,
                filterType: 'text',
                filterValue: (c) => c.address || '',
                render: (c) => <span className="text-slate-500 truncate block">{c.address || '—'}</span>,
              },
              {
                key: 'balance',
                label: 'الرصيد',
                defaultWidth: 135,
                align: 'center',
                sortable: true,
                filterType: 'number',
                filterPlaceholder: '>0',
                filterValue: (c) => c.balance,
                sortValue: (c) => c.balance,
                render: (c) =>
                  hideCustomerBalances ? (
                    <span className="font-bold text-slate-400">••••</span>
                  ) : (
                    <span
                      className={`font-extrabold ${
                        c.balance > 0
                          ? 'text-rose-500'
                          : c.balance < 0
                          ? 'text-emerald-500'
                          : 'text-slate-500'
                      }`}
                    >
                      {c.balance === 0 ? 'متوازن' : formatEGP(Math.abs(c.balance))}
                      {c.balance > 0 ? ' (عليه)' : c.balance < 0 ? ' (له)' : ''}
                    </span>
                  ),
              },
              {
                key: 'loyaltyPoints',
                label: 'نقاط الولاء',
                defaultWidth: 105,
                align: 'center',
                sortable: true,
                filterType: 'number',
                filterValue: (c) => c.loyaltyPoints,
                sortValue: (c) => c.loyaltyPoints,
                render: (c) => <span className="font-bold text-cyan-500">{c.loyaltyPoints} نقطة</span>,
              },
            ]}
            actionsWidth={340}
            renderActions={(c) => (
              <div className="inline-flex items-center gap-1.5">
                <button
                  onClick={() => {
                    setPayTarget(c);
                    setPayAmount(Math.abs(c.balance));
                    setPayWallet(activeWallets[0] || 'خزينة المحل');
                  }}
                  className="px-2 py-1.5 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center gap-1 text-[11px]"
                >
                  <Wallet className="w-3.5 h-3.5" /> تحصيل/سداد
                </button>
                <button
                  onClick={() => openCustomerStatement(c)}
                  className="px-2 py-1.5 rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/25 font-bold inline-flex items-center gap-1 text-[11px]"
                  title="كشف حساب تفصيلي"
                >
                  <FileText className="w-3.5 h-3.5" /> كشف
                </button>
                <button
                  onClick={() => openEditCustomer(c)}
                  className="px-2 py-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 font-bold inline-flex items-center gap-1 text-[11px]"
                  title="تعديل بيانات الحساب"
                >
                  <Pencil className="w-3.5 h-3.5" /> تعديل
                </button>
                <button
                  onClick={() =>
                    updateCustomer(c.id, {
                      blacklisted: !c.blacklisted,
                      blacklistReason: !c.blacklisted ? 'مضاف يدوياً للبلاك ليست' : '',
                    })
                  }
                  className={`p-1.5 rounded-lg ${
                    c.blacklisted
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : 'bg-rose-500/15 text-rose-500'
                  }`}
                  title={c.blacklisted ? 'إزالة من البلاك ليست' : 'إضافة للبلاك ليست'}
                >
                  <Ban className="w-4 h-4" />
                </button>
                {c.phone && (
                  <a
                    href={buildWhatsAppUrl(c.phone, formatDebtWhatsAppMsg(c))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-500"
                    title="إرسال كشف حساب واتساب"
                  >
                    <MessageCircle className="w-4 h-4" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void handleDeleteCustomer(c)}
                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                  title="حذف حساب بلا حركات، أو تعطيله مع الاحتفاظ بالسجل إذا كان مرتبطاً بحركات أو رصيد"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            renderFooterSummary={(rowsNow) => {
              const sumRec = rowsNow.filter((x) => x.balance > 0).reduce((s, x) => s + x.balance, 0);
              const sumPay = rowsNow.filter((x) => x.balance < 0).reduce((s, x) => s + Math.abs(x.balance), 0);
              return (
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    لنا عند العملاء:{' '}
                    <strong className="text-rose-500">
                      {hideCustomerBalances ? '••••' : formatEGP(sumRec)}
                    </strong>
                  </span>
                  <span>
                    علينا للموردين/العملاء:{' '}
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {hideCustomerBalances ? '••••' : formatEGP(sumPay)}
                    </strong>
                  </span>
                </div>
              );
            }}
          />
        </div>

        {/* Add / Edit Customer Modal */}
        {showAddCust && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!custForm.name.trim()) return;
                if (editingCust) {
                  await updateCustomer(editingCust.id, custForm);
                } else {
                  await addCustomer({ ...custForm, loyaltyPoints: 0 });
                }
                setShowAddCust(false);
                setEditingCust(null);
                setCustForm(blankCustForm());
              }}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && e.ctrlKey && !editingCust) {
                  e.preventDefault();
                  if (!custForm.name.trim()) return;
                  await addCustomer({ ...custForm, loyaltyPoints: 0 });
                  setCustForm(blankCustForm());
                }
              }}
              className="w-full max-w-lg bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 text-xs max-h-[90vh] overflow-y-auto"
            >
              <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-800">
                <h3 className="font-extrabold text-sm flex items-center gap-2">
                  <Users className="w-4 h-4 text-cyan-500" />{' '}
                  {editingCust ? `تعديل بيانات الحساب: ${editingCust.name}` : 'بطاقة حساب جديد (عميل / مورد / مندوب)'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddCust(false);
                    setEditingCust(null);
                  }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                required
                autoFocus
                placeholder="الاسم الكامل *"
                value={custForm.name}
                onChange={(e) => setCustForm({ ...custForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">تصنيف الحساب</label>
                  <select
                    value={custForm.kind}
                    onChange={(e) => setCustForm({ ...custForm, kind: e.target.value as Customer['kind'] })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    {allowedAccountKinds.customer && <option value="customer">عميل</option>}
                    {allowedAccountKinds.supplier && <option value="supplier">مورد</option>}
                    {allowedAccountKinds.rep && <option value="rep">مندوب بيع</option>}
                    {allowedAccountKinds.other && <option value="other">أخرى</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">الشريحة</label>
                  <select
                    value={custForm.segment}
                    onChange={(e) => setCustForm({ ...custForm, segment: e.target.value as Customer['segment'] })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="both">مبيعات وصيانة</option>
                    <option value="new">جديد</option>
                    <option value="vip">عميل VIP</option>
                    <option value="sales">مبيعات فقط</option>
                    <option value="repair">صيانة فقط</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">شريحة السعر الافتراضية</label>
                  <select
                    value={custForm.defaultPricingTier}
                    onChange={(e) =>
                      setCustForm({
                        ...custForm,
                        defaultPricingTier: e.target.value as 'retail' | 'wholesale',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    <option value="retail">سعر القطاعي</option>
                    <option value="wholesale">سعر الجملة</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">نسبة خصم ثابتة (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={custForm.defaultDiscountPercent}
                    onChange={(e) =>
                      setCustForm({
                        ...custForm,
                        defaultDiscountPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">رقم الموبايل</label>
                  <input
                    placeholder="010..."
                    value={custForm.phone}
                    onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">أعلى دين مسموح (Credit Limit)</label>
                  <input
                    type="number"
                    min={0}
                    value={custForm.creditLimit}
                    title="0 يعني بلا سقف ائتماني" 
                    onChange={(e) =>
                      setCustForm({ ...custForm, creditLimit: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-400 -mt-1">حد الائتمان 0 يعني بلا سقف؛ المنع يعمل فقط عند تفعيله من الإعدادات.</p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">
                    {editingCust ? 'الرصيد الحالي (+عليه / -له)' : 'رصيد أول المدة (+عليه / -له)'}
                  </label>
                  <input
                    type="number"
                    value={custForm.balance}
                    readOnly={Boolean(editingCust)}
                    title={editingCust ? 'الرصيد لا يُعدّل من بطاقة الحساب — استخدم سند قبض/صرف أو قيد تسوية موثقاً' : undefined}
                    onChange={(e) => { if (!editingCust) setCustForm({ ...custForm, balance: Number(e.target.value) || 0 }); }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold read-only:opacity-60"
                  />
                  {editingCust && <span className="text-[10px] text-slate-400">للقراءة فقط — التصحيح بسند أو قيد تسوية بسبب واضح.</span>}
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">الرقم الضريبي (اختياري)</label>
                  <input
                    value={custForm.taxNumber}
                    onChange={(e) => setCustForm({ ...custForm, taxNumber: e.target.value })}
                    placeholder="مثال: 300-123-456"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                  />
                </div>
              </div>
              <input
                placeholder="العنوان"
                value={custForm.address}
                onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <input
                placeholder="ملاحظات على الحساب (اختياري)"
                value={custForm.notes}
                onChange={(e) => setCustForm({ ...custForm, notes: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              {activeCustomerCustomFields.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="text-[11px] font-black text-sky-600 dark:text-sky-400">
                    حقول إضافية للعميل / الحساب
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activeCustomerCustomFields.map((fieldLabel) => (
                      <div key={fieldLabel}>
                        <label className="block text-[10px] font-bold text-slate-500 mb-0.5">
                          {fieldLabel}
                        </label>
                        <input
                          value={custForm.customFields?.[fieldLabel] || ''}
                          onChange={(e) =>
                            setCustForm({
                              ...custForm,
                              customFields: {
                                ...(custForm.customFields || {}),
                                [fieldLabel]: e.target.value,
                              },
                            })
                          }
                          placeholder={fieldLabel}
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 pt-2">
                <span className="text-[10px] text-slate-400">
                  {editingCust ? 'سيتم تحديث بيانات الحساب فوراً' : 'Enter للحفظ • Ctrl+Enter حفظ وجديد'}
                </span>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold"
                >
                  {editingCust ? 'حفظ التعديلات' : 'حفظ الحساب'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Payment Modal with 1-Click تصفير الرصيد (from Sahl) */}
        {payTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (payAmount <= 0) return;
                await collectCustomerPayment(payTarget, payAmount, payWallet, '', undefined, operationId.current());
                operationId.reset();
                setPayTarget(null);
              }}
              className="w-full max-w-sm bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 text-xs"
            >
              <div className="flex justify-between items-center">
                <h3 className="font-extrabold text-sm">
                  {payTarget.kind === 'supplier' ? 'سند صرف لمورد' : 'سند قبض من عميل'}: {payTarget.name}
                </h3>
                <button type="button" onClick={() => setPayTarget(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <span className="text-slate-500">
                  الرصيد الحالي:{' '}
                  <strong className="text-rose-500">
                    {hideCustomerBalances ? '••••' : formatEGP(Math.abs(payTarget.balance))}
                  </strong>
                </span>
                {!hideCustomerBalances && (
                  <button
                    type="button"
                    onClick={() => setPayAmount(Math.abs(payTarget.balance))}
                    className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-500 font-bold"
                  >
                    تصفير الرصيد
                  </button>
                )}
              </div>
              <input
                type="number"
                required
                min={1}
                value={payAmount}
                onChange={(e) => setPayAmount(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black text-base"
              />
              <select
                value={payWallet}
                onChange={(e) => setPayWallet(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              >
                {activeWallets.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-bold"
              >
                تأكيد السند وتحديث الخزينة
              </button>
            </form>
          </div>
        )}

        {/* Account Statement Modal (كشف حساب مالي + كشف حساب بالأصناف from Sahl) */}
        {statementTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
            <div className="w-full max-w-2xl bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden max-h-[90vh] flex flex-col text-xs">
              <div className="no-print flex items-center justify-between px-5 py-3.5 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800">
                <div className="font-extrabold text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4 text-cyan-500" /> كشف حساب تفصيلي: {statementTarget.name}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600 text-white font-bold"
                  >
                    <Printer className="w-3.5 h-3.5" /> طباعة
                  </button>
                  {statementTarget.phone && (
                    <a
                      href={buildWhatsAppUrl(
                        statementTarget.phone,
                        formatDebtWhatsAppMsg(statementTarget)
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> واتساب
                    </a>
                  )}
                  <button type="button" onClick={() => setStatementTarget(null)} className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="p-5 overflow-y-auto space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="font-black text-base">{settings.shopName}</div>
                    <div className="text-slate-500">
                      {statementTarget.name} • {statementTarget.phone || '—'}
                      {statementTarget.taxNumber ? ` • ضريبي: ${statementTarget.taxNumber}` : ''}
                    </div>
                  </div>
                  {!hideCustomerBalances && (
                    <div className="text-left">
                      <div className="text-slate-500">الرصيد الحالي</div>
                      <div className={`text-lg font-black ${statementTarget.balance > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
                        {formatEGP(Math.abs(statementTarget.balance))}{' '}
                        {statementTarget.balance > 0 ? '(عليه)' : statementTarget.balance < 0 ? '(له)' : '(متوازن)'}
                      </div>
                    </div>
                  )}
                </div>

                {/* Sahl Dual Statement Tabs: Financial vs Itemized */}
                <div className="no-print flex gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl font-bold">
                  <button
                    type="button"
                    onClick={() => setStatementTab('financial')}
                    className={`flex-1 py-1.5 rounded-lg transition ${
                      statementTab === 'financial' ? 'bg-cyan-600 text-white' : 'text-slate-500'
                    }`}
                  >
                    كشف حساب مالي (مدين / دائن)
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatementTab('items')}
                    className={`flex-1 py-1.5 rounded-lg transition ${
                      statementTab === 'items' ? 'bg-cyan-600 text-white' : 'text-slate-500'
                    }`}
                  >
                    كشف حساب بالأصناف والفواتير
                  </button>
                </div>

                {(() => {
                  const custSales = sales.filter(
                    (s) => s.customerId === statementTarget.id || s.customerName === statementTarget.name
                  );
                  const custTx = transactions.filter((t) => t.partyName === statementTarget.name);

                  if (statementTab === 'items') {
                    return custSales.length === 0 ? (
                      <div className="text-center py-8 text-slate-400">لا توجد فواتير أصناف مسجلة لهذا الحساب بعد.</div>
                    ) : (
                      <table className="w-full text-right">
                        <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 font-bold">
                          <tr>
                            <th className="p-2.5">التاريخ</th>
                            <th className="p-2.5">رقم الفاتورة</th>
                            <th className="p-2.5">الأصناف والكميات</th>
                            <th className="p-2.5">العدد</th>
                            <th className="p-2.5">الإجمالي</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {custSales.map((s) => (
                            <tr key={s.id}>
                              <td className="p-2.5 text-slate-500 whitespace-nowrap">{formatDateAr(s.createdAt)}</td>
                              <td className="p-2.5 font-mono font-bold text-cyan-600">{s.invoiceNo}</td>
                              <td className="p-2.5 font-semibold">{s.itemsSummary}</td>
                              <td className="p-2.5 font-bold">{s.itemsCount}</td>
                              <td className="p-2.5 font-black text-emerald-600">{formatEGP(s.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    );
                  }

                  const entries = [
                    ...custSales
                      .filter((s) => s.status === 'completed' || s.status === 'partial_returned' || s.status === 'returned')
                      .map((s) => ({
                        id: `s-${s.id}`,
                        date: s.createdAt,
                        label: `فاتورة ${s.invoiceNo} (${s.status === 'returned' ? 'مرتجع' : s.status === 'partial_returned' ? 'مرتجع جزئي' : 'بيع'})`,
                        detail: s.itemsSummary,
                        debit: s.status === 'returned' ? 0 : s.total,
                        credit: s.status === 'returned' ? 0 : s.paidAmount,
                      })),
                    ...custTx
                      .filter((t) => !t.voided && !t.reversesRefNo && !(t.refNo || '').startsWith('VOID-'))
                      .filter((t) => ['debt_payment', 'purchase', 'installment', 'repair'].includes(t.type) || (t.type === 'sale' && t.direction === 'out'))
                      .map((t) => {
                        const isPurchase = t.type === 'purchase' && t.direction === 'out';
                        const isPurchaseRet = t.type === 'purchase' && t.direction === 'in';
                        const isSaleRet = t.type === 'sale' && t.direction === 'out';
                        const invTotal = Number(t.invoiceTotal ?? t.amount) || 0;
                        let debit = 0;
                        let credit = 0;
                        if (isPurchase) {
                          debit = t.amount;
                          credit = invTotal;
                        } else if (isPurchaseRet) {
                          debit = invTotal;
                        } else if (isSaleRet) {
                          credit = t.amount;
                        } else if (t.direction === 'out') {
                          debit = t.amount;
                        } else {
                          credit = t.amount;
                        }
                        return {
                          id: `t-${t.id}`,
                          date: t.createdAt,
                          label: isPurchase
                            ? `توريد/شراء ${t.refNo}`
                            : isPurchaseRet
                            ? `مرتجع شراء ${t.refNo}`
                            : isSaleRet
                            ? `مرتجع بيع ${t.refNo}`
                            : `${t.category || (t.direction === 'out' ? 'سند صرف' : 'سند قبض')} ${t.refNo}`,
                          detail: `${t.walletName} — ${t.note}`,
                          debit,
                          credit,
                        };
                      }),
                  ].sort((a, b) => b.date.localeCompare(a.date));

                  const totalDebit = entries.reduce((s, r) => s + r.debit, 0);
                  const totalCredit = entries.reduce((s, r) => s + r.credit, 0);

                  return entries.length === 0 ? (
                    <div className="text-center py-8 text-slate-400">لا توجد حركات مسجلة لهذا الحساب بعد.</div>
                  ) : (
                    <table className="w-full text-right">
                      <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 font-bold">
                        <tr>
                          <th className="p-2.5">التاريخ</th>
                          <th className="p-2.5">البيان</th>
                          <th className="p-2.5">عليه (مدين)</th>
                          <th className="p-2.5">له / مدفوع</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {entries.map((row) => (
                          <tr key={row.id}>
                            <td className="p-2.5 text-slate-500 whitespace-nowrap">{formatDateAr(row.date)}</td>
                            <td className="p-2.5">
                              <div className="font-bold">{row.label}</div>
                              <div className="text-[10px] text-slate-400 truncate max-w-xs">{row.detail}</div>
                            </td>
                            <td className="p-2.5 font-bold text-rose-500">{row.debit > 0 ? formatEGP(row.debit) : '—'}</td>
                            <td className="p-2.5 font-bold text-emerald-500">{row.credit > 0 ? formatEGP(row.credit) : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-slate-100 dark:bg-slate-800 font-black">
                        <tr>
                          <td colSpan={2} className="p-2.5">الإجمالي (الصافي: {formatEGP(totalDebit - totalCredit)})</td>
                          <td className="p-2.5 text-rose-600">{formatEGP(totalDebit)}</td>
                          <td className="p-2.5 text-emerald-600">{formatEGP(totalCredit)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  );
                })()}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Staff, Technicians Commissions & System Users (Username/Password + Linking) Mode
  return (
    <div className="space-y-5">
      {/* Sub-navigation Tabs (separated Team, Partners, and Program Users with descriptive subtitles) */}
      {(() => {
        const teamMembers = staff.filter((m) => (m.memberType || (m.role === 'partner' ? 'partner' : 'employee')) !== 'partner');
        const partnerMembers = staff.filter((m) => (m.memberType || (m.role === 'partner' ? 'partner' : 'employee')) === 'partner');
        const unlinkedTeamCount = teamMembers.filter(
          (m) => m.active !== false && !appUsers.some((u) => u.staffId === m.id || u.id === m.linkedUserId) && !m.linkedUsername
        ).length;
        const inactiveTeamCount = teamMembers.filter((m) => m.active === false).length;

        const getMemberRepairs = (m: StaffMember) =>
          repairs.filter(
            (r) =>
              r.technician === m.name &&
              (settings.commissionTiming === 'on_ready'
                ? r.status === 'ready' || r.status === 'delivered'
                : r.status === 'delivered')
          );
        const getEarnedCommission = (m: StaffMember) => {
          const techRepairs = getMemberRepairs(m);
          const laborProfit = techRepairs.reduce(
            (s, r) => s + Math.max(0, (r.finalCost || r.estimatedCost) - r.partsCost),
            0
          );
          return Math.round((laborProfit * (Number(m.commissionRate) || 0)) / 100);
        };

        const roleLabel = (r: StaffMember['role'] | AppUserRole) =>
          r === 'technician'
            ? 'فني صيانة'
            : r === 'cashier'
            ? 'كاشير'
            : r === 'manager'
            ? 'مدير فرع'
            : r === 'partner'
            ? 'شريك'
            : 'مشاهدة فقط';

        const memberTypeLabel = (m: StaffMember) => {
          const t = m.memberType || (m.role === 'partner' ? 'partner' : m.role === 'technician' ? 'technician' : 'employee');
          return t === 'partner' ? 'شريك' : t === 'technician' ? 'فني صيانة' : 'موظف';
        };

        const formatLastLogin = (iso?: string) => {
          if (!iso) return 'لم يدخل بعد';
          const d = new Date(iso);
          if (Number.isNaN(d.getTime())) return '—';
          return d.toLocaleString('ar-EG', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });
        };

        const formatTenure = (hireDate?: string) => {
          if (!hireDate) return '';
          const d = new Date(hireDate);
          if (Number.isNaN(d.getTime())) return '';
          const months = Math.max(
            0,
            Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 30.4))
          );
          if (months === 0) return 'أقل من شهر';
          if (months === 1) return 'شهر واحد';
          return `${months} أشهر`;
        };

        const totalMonthlySalaries = teamMembers
          .filter((m) => m.active !== false)
          .reduce((s, m) => s + (Number(m.salary) || 0), 0);
        const totalWithdrawals = teamMembers
          .filter((m) => m.active !== false)
          .reduce((s, m) => s + (Number(m.withdrawals) || 0), 0);
        const employeesWithWithdrawals = teamMembers.filter(
          (m) => m.active !== false && (Number(m.withdrawals) || 0) > 0
        ).length;
        const totalCommissions = teamMembers
          .filter((m) => m.active !== false)
          .reduce((s, m) => s + getEarnedCommission(m), 0);

        const q = staffSearch.trim().toLowerCase();
        const filteredTeam = teamMembers
          .filter((m) => {
            if (staffQuickFilter === 'unlinked') {
              const linked =
                appUsers.some((u) => u.staffId === m.id || u.id === m.linkedUserId) || Boolean(m.linkedUsername);
              if (linked) return false;
            }
            if (staffQuickFilter === 'inactive' && m.active !== false) return false;
            if (!q) return true;
            return (
              m.name.toLowerCase().includes(q) ||
              (m.phone || '').toLowerCase().includes(q) ||
              (m.branch || '').toLowerCase().includes(q)
            );
          })
          .sort((a, b) => {
            if (staffSort === 'name') return a.name.localeCompare(b.name, 'ar');
            if (staffSort === 'salary') return (Number(b.salary) || 0) - (Number(a.salary) || 0);
            const da = a.hireDate || a.createdAt || '';
            const db = b.hireDate || b.createdAt || '';
            return db.localeCompare(da);
          });

        const totalPartnerShare = partnerMembers
          .filter((p) => p.active !== false)
          .reduce((s, p) => s + (Number(p.partnerShare) || 0), 0);

        return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#0f172a] p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStaffSubTab('employees')}
                  className={`flex flex-col items-start px-4 py-2 rounded-xl transition ${
                    staffSubTab === 'employees'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-extrabold">
                    <UserCog className="w-4 h-4" /> الفريق ({teamMembers.length})
                  </span>
                  <span
                    className={`text-[10px] ${
                      staffSubTab === 'employees' ? 'text-emerald-100' : 'text-slate-400'
                    }`}
                  >
                    موظفون وفنيو صيانة بأجر
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStaffSubTab('partners')}
                  className={`flex flex-col items-start px-4 py-2 rounded-xl transition ${
                    staffSubTab === 'partners'
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-extrabold">
                    <Users className="w-4 h-4" /> الشركاء ({partnerMembers.length})
                  </span>
                  <span
                    className={`text-[10px] ${
                      staffSubTab === 'partners' ? 'text-indigo-100' : 'text-slate-400'
                    }`}
                  >
                    نسب ملكية بدون رواتب
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setStaffSubTab('users')}
                  className={`flex flex-col items-start px-4 py-2 rounded-xl transition ${
                    staffSubTab === 'users'
                      ? 'bg-cyan-600 text-white shadow'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-extrabold">
                    <KeyRound className="w-4 h-4" /> مستخدمو البرنامج والصلاحيات ({appUsers.length})
                  </span>
                  <span
                    className={`text-[10px] ${
                      staffSubTab === 'users' ? 'text-cyan-100' : 'text-slate-400'
                    }`}
                  >
                    حسابات الدخول وقوالب الأدوار
                  </span>
                </button>
              </div>
            </div>

            {staffSubTab === 'employees' ? (
              <div className="space-y-4">
                {/* Summary KPI Bar (#6) */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-4 rounded-2xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">عدد الفريق</div>
                    <div className="text-2xl font-black mt-1 text-slate-900 dark:text-white font-mono">
                      {teamMembers.filter((m) => m.active !== false).length}
                    </div>
                    <div
                      className={`text-[11px] mt-1 font-bold ${
                        unlinkedTeamCount > 0 ? 'text-rose-500' : 'text-emerald-500'
                      }`}
                    >
                      {unlinkedTeamCount > 0
                        ? `منهم ${unlinkedTeamCount} بلا حساب دخول`
                        : 'جميعهم مرتبطون بحساب دخول'}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      إجمالي الرواتب المسجّلة
                    </div>
                    <div className="text-2xl font-black mt-1 text-slate-900 dark:text-white font-mono">
                      {formatEGP(totalMonthlySalaries)}
                    </div>
                    <div className="text-[11px] mt-1 text-slate-400">
                      {teamMembers.filter((m) => m.active !== false).length} موظف نشط (بدون الشركاء)
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      مسحوبات مستحقة
                    </div>
                    <div className="text-2xl font-black mt-1 text-amber-600 dark:text-amber-300 font-mono">
                      {formatEGP(totalWithdrawals)}
                    </div>
                    <div className="text-[11px] mt-1 text-slate-400">
                      {employeesWithWithdrawals > 0
                        ? `على ${employeesWithWithdrawals} موظف`
                        : 'لا توجد مسحوبات حالياً'}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                      حوافز الصيانة المستحقة
                    </div>
                    <div className="text-2xl font-black mt-1 text-emerald-600 dark:text-emerald-300 font-mono">
                      {formatEGP(totalCommissions)}
                    </div>
                    <div className="text-[11px] mt-1 text-slate-400">من صافي إيراد الصيانة</div>
                  </div>
                </div>

                {/* Search, Filter Pills, Sort & Add Employee Button (#12) */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white dark:bg-[#0f172a] p-3 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                      <input
                        value={staffSearch}
                        onChange={(e) => setStaffSearch(e.target.value)}
                        placeholder="بحث بالاسم أو الموبايل..."
                        className="w-56 pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 font-bold outline-none focus:border-emerald-500"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setStaffQuickFilter('all')}
                      className={`px-3 py-1.5 rounded-xl font-bold transition ${
                        staffQuickFilter === 'all'
                          ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      الكل ({teamMembers.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStaffQuickFilter('unlinked')}
                      className={`px-3 py-1.5 rounded-xl font-bold transition ${
                        staffQuickFilter === 'unlinked'
                          ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/40'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      بلا حساب دخول ({unlinkedTeamCount})
                    </button>
                    {inactiveTeamCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setStaffQuickFilter('inactive')}
                        className={`px-3 py-1.5 rounded-xl font-bold transition ${
                          staffQuickFilter === 'inactive'
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        موقوف ({inactiveTeamCount})
                      </button>
                    )}
                    <select
                      value={staffSort}
                      onChange={(e) => setStaffSort(e.target.value as 'newest' | 'name' | 'salary')}
                      className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    >
                      <option value="newest">الترتيب: الأحدث تعييناً</option>
                      <option value="name">الترتيب: الأبجدي</option>
                      <option value="salary">الترتيب: الأعلى راتباً</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => openAddStaff('employee')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black shadow-lg shadow-emerald-600/20 transition"
                  >
                    <Plus className="w-4 h-4" /> إضافة موظف
                  </button>
                </div>

                {/* Employee Cards (#1-#5, #7, #8) */}
                {filteredTeam.length === 0 ? (
                  <div className="p-10 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center space-y-2 text-xs text-slate-400">
                    <UserCog className="w-10 h-10 mx-auto opacity-40" />
                    <div className="font-bold text-slate-600 dark:text-slate-300">لا يوجد موظفون مطابقون للبحث أو التصفية</div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {filteredTeam.map((m) => {
                      const techRepairs = getMemberRepairs(m);
                      const earnedCommission = getEarnedCommission(m);
                      const linkedUser = appUsers.find((u) => u.staffId === m.id || u.id === m.linkedUserId);
                      const withdrawals = Number(m.withdrawals) || 0;
                      const deductions = Number(m.deductions) || 0;
                      const netPayable = (Number(m.salary) || 0) + earnedCommission - withdrawals - deductions;
                      const activePermCount = linkedUser
                        ? Object.values(linkedUser.perms || {}).filter(Boolean).length
                        : 0;
                      const displayRole = linkedUser ? roleLabel(linkedUser.role) : roleLabel(m.loginRole || m.role);
                      const isLinked = Boolean(linkedUser || m.linkedUsername);

                      return (
                        <div
                          key={m.id}
                          className={`rounded-2xl bg-white dark:bg-[#0c1a2e] border p-5 flex flex-col justify-between gap-4 transition ${
                            m.active === false
                              ? 'border-amber-500/40 opacity-80'
                              : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500/40'
                          }`}
                        >
                          {/* Card Header */}
                          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center font-black text-base text-slate-700 dark:text-slate-200 shrink-0">
                                {m.name.trim().charAt(0) || 'م'}
                              </div>
                              <div className="min-w-0">
                                <div className="font-black text-sm text-slate-900 dark:text-white truncate">{m.name}</div>
                                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  {m.phone || 'بدون رقم موبايل'}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                  m.active === false
                                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {m.active === false ? 'موقوف' : 'نشط'}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                {displayRole}
                              </span>
                            </div>
                          </div>

                          {/* Aligned Details Rows */}
                          <div className="space-y-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400">النوع</span>
                              <span className="font-bold text-slate-800 dark:text-slate-200">{memberTypeLabel(m)}</span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400">الدور والقالب</span>
                              <span className="font-bold text-slate-800 dark:text-slate-200">
                                {displayRole}
                                {linkedUser && activePermCount > 0 ? ` • ${activePermCount} صلاحية` : ''}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/70">
                              <span className="text-slate-500 dark:text-slate-400">
                                الراتب ({m.payCycle === 'weekly' ? 'أسبوعي' : 'شهري'})
                              </span>
                              <span className="font-mono font-black text-slate-900 dark:text-white">
                                {formatEGP(m.salary)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400">المسحوبات</span>
                              <span
                                className={`font-mono font-black ${
                                  withdrawals > 0 ? 'text-amber-500' : 'text-slate-400'
                                }`}
                              >
                                {formatEGP(withdrawals)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400">الخصومات</span>
                              <span className={`font-mono font-bold ${deductions > 0 ? 'text-rose-500' : 'text-slate-400'}`}>
                                {formatEGP(deductions)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/70">
                              <span className="font-bold text-slate-600 dark:text-slate-300">الصافي المتوقع</span>
                              <span className="font-mono font-black text-emerald-500 text-sm">
                                {formatEGP(netPayable)}
                              </span>
                            </div>

                            {Number(m.commissionRate) > 0 && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500 dark:text-slate-400">
                                  حافز الصيانة ({m.commissionRate}% من صافي أجرة الصيانة بعد قطع الغيار)
                                </span>
                                <span className="font-mono font-bold text-cyan-500">
                                  {formatEGP(earnedCommission)} ({techRepairs.length})
                                </span>
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400">الدفاتر / العهد</span>
                              <span className="font-bold text-slate-700 dark:text-slate-300 truncate max-w-[180px]" title={m.custodyNote || ''}>
                                {m.custodyNote?.trim() || 'لا يوجد'}
                              </span>
                            </div>

                            {m.hireDate && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500 dark:text-slate-400">تاريخ التعيين</span>
                                <span className="font-bold text-slate-700 dark:text-slate-300">
                                  {m.hireDate}
                                  {formatTenure(m.hireDate) ? ` • ${formatTenure(m.hireDate)}` : ''}
                                </span>
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400">آخر دخول</span>
                              <span className="font-bold text-slate-600 dark:text-slate-300">
                                {formatLastLogin(linkedUser?.lastLoginAt)}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500 dark:text-slate-400">حساب الدخول</span>
                              {isLinked ? (
                                <span className="font-bold text-emerald-500 inline-flex items-center gap-1">
                                  <UserCheck className="w-3.5 h-3.5" /> مرتبط • @{linkedUser?.username || m.linkedUsername}
                                </span>
                              ) : (
                                <span className="font-bold text-rose-500">غير مرتبط</span>
                              )}
                            </div>
                          </div>

                          {/* Card Footer Actions (#1, #2, #3) */}
                          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-[11px]">
                            {!isLinked && isOwner ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setPermEditingUser(null);
                                  setPermInitialStaff({ id: m.id, name: m.name });
                                  setPermModalOpen(true);
                                }}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black transition whitespace-nowrap"
                              >
                                <Link2 className="w-3.5 h-3.5" /> إنشاء حساب وربطه
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditStaff(m)}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black transition"
                              >
                                <Pencil className="w-3.5 h-3.5" /> تعديل
                              </button>
                            )}

                            {!isLinked && isOwner && (
                              <button
                                type="button"
                                onClick={() => openEditStaff(m)}
                                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold transition"
                              >
                                <Pencil className="w-3.5 h-3.5" /> تعديل
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setSlipTarget(m)}
                              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold transition"
                            >
                              <FileText className="w-3.5 h-3.5" /> كشف الراتب
                            </button>

                            <button
                              type="button"
                              onClick={() => { setMovementTarget(m); setMovementAmount(0); setMovementNote(''); setMovementKind('advance'); }}
                              className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold transition"
                            >
                              <Wallet className="w-3.5 h-3.5" /> سلفة / خصم
                            </button>

                            <button
                              type="button"
                              onClick={async () => {
                                const nextActive = m.active === false;
                                const msg = nextActive
                                  ? `هل تريد إعادة تفعيل الموظف «${m.name}»${linkedUser ? ' وحساب الدخول المرتبط به' : ''}؟`
                                  : `هل تريد إيقاف الموظف «${m.name}»${linkedUser ? ' وإيقاف حساب الدخول المرتبط به فوراً' : ''}؟`;
                                if (!window.confirm(msg)) return;
                                await updateStaff(m.id, { active: nextActive });
                                if (linkedUser && isOwner) {
                                  await updateAppUser(linkedUser.id, { active: nextActive });
                                }
                              }}
                              className={`inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl font-bold transition ${
                                m.active === false
                                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-300'
                                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-600 dark:text-slate-300 hover:text-rose-500'
                              }`}
                            >
                              <Power className="w-3.5 h-3.5" /> {m.active === false ? 'تفعيل' : 'إيقاف'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : staffSubTab === 'partners' ? (
              <div className="space-y-4">
                {/* Partners Summary (#11) */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0f172a] p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="font-black text-sm text-slate-900 dark:text-white">
                      الشركاء ونسب الملكية (منفصلون تماماً عن الرواتب)
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      إجمالي نسب الشركاء النشطين:{' '}
                      <span className="font-mono font-black text-indigo-500">{totalPartnerShare}%</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openAddStaff('partner')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black transition"
                  >
                    <Plus className="w-4 h-4" /> إضافة شريك
                  </button>
                </div>

                {partnerMembers.length === 0 ? (
                  <div className="p-10 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center space-y-2 text-xs text-slate-400">
                    <Users className="w-10 h-10 mx-auto opacity-40" />
                    <div className="font-bold text-slate-600 dark:text-slate-300">لا يوجد شركاء مسجلون حالياً</div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {partnerMembers.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-2xl bg-white dark:bg-[#0c1a2e] border border-slate-200 dark:border-slate-800 p-5 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                          <div>
                            <div className="font-black text-sm text-slate-900 dark:text-white">{p.name}</div>
                            <div className="text-[11px] font-mono text-slate-500">{p.phone || 'بدون موبايل'}</div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                              p.active === false
                                ? 'bg-rose-500/15 text-rose-500'
                                : 'bg-indigo-500/15 text-indigo-500'
                            }`}
                          >
                            {p.active === false ? 'موقوف' : 'شريك نشط'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500">نسبة الشراكة</span>
                          <span className="font-mono font-black text-lg text-indigo-500">{p.partnerShare || 0}%</span>
                        </div>
                        {p.hireDate && (
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-500">تاريخ الانضمام</span>
                            <span className="font-bold text-slate-700 dark:text-slate-300">{p.hireDate}</span>
                          </div>
                        )}
                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => openEditStaff(p)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black transition"
                          >
                            <Pencil className="w-3.5 h-3.5" /> تعديل
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const nextActive = p.active === false;
                              if (
                                !window.confirm(
                                  nextActive ? `إعادة تفعيل الشريك «${p.name}»؟` : `إيقاف الشريك «${p.name}»؟`
                                )
                              ) {
                                return;
                              }
                              await updateStaff(p.id, { active: nextActive });
                            }}
                            className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold"
                          >
                            <Power className="w-3.5 h-3.5" /> {p.active === false ? 'تفعيل' : 'إيقاف'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-5 text-xs">
                {!isOwner ? (
                  <div className="p-8 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center space-y-2">
                    <ShieldCheck className="w-10 h-10 mx-auto text-amber-500" />
                    <div className="font-extrabold text-sm">إدارة حسابات المستخدمين متاحة فقط لمالك المؤسسة</div>
                    <p className="text-slate-500">
                      سجّل الدخول بحساب مدير المؤسسة الرئيسي (Google) لإنشاء حسابات الموظفين أو تعديل صلاحياتهم.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Clean Top Bar: Search + Role/Status/Branch Filters + Add User Button (No permanently open form!) */}
                    {(() => {
                      const branchOptions = Array.from(
                        new Set(
                          appUsers
                            .flatMap((u) => u.allowedWarehouses || [])
                            .filter(Boolean)
                        )
                      );
                      const roleName = (r: AppUserRole) =>
                        r === 'manager'
                          ? 'مدير / مشرف'
                          : r === 'cashier'
                          ? 'كاشير'
                          : r === 'technician'
                          ? 'فني صيانة'
                    : 'مشاهد';
                const filteredUsers = appUsers.filter((u) => {
                  const q = userSearch.trim().toLowerCase();
                  if (q && !`${u.displayName || ''} ${u.username || ''}`.toLowerCase().includes(q)) return false;
                  if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
                  if (userStatusFilter === 'active' && !u.active) return false;
                  if (userStatusFilter === 'disabled' && u.active) return false;
                  if (userBranchFilter !== 'all' && !(u.allowedWarehouses || []).includes(userBranchFilter)) return false;
                  return true;
                });

                const buildSummarySentence = (u: AppUser) => {
                  const tabsText = (u.allowedTabs || [])
                    .slice(0, 4)
                    .map((t) => TAB_LABELS.find((x) => x.id === t)?.label || t)
                    .join('، ');
                  const moreTabs = (u.allowedTabs || []).length > 4 ? ` و${u.allowedTabs.length - 4} أخرى` : '';
                  const walletsText =
                    u.allowedWallets && u.allowedWallets.length > 0
                      ? u.allowedWallets.join('، ')
                      : 'كل الخزائن المفعّلة';
                  const discText =
                    u.role === 'manager'
                      ? 'خصم مفتوح للمدير'
                      : (u.maxDiscountPercent ?? 0) > 0
                      ? `الخصم حتى ${u.maxDiscountPercent}%`
                      : 'الخصم حسب سقف المحل';
                  const blocked: string[] = [];
                  if (!u.allowedTabs?.includes('settings')) blocked.push('الإعدادات');
                  if (!u.canViewCosts) blocked.push('التكلفة');
                  if (!u.perms?.sales_delete) blocked.push('حذف الفواتير');
                  return `يستطيع فتح: ${tabsText || 'لا شيء'}${moreTabs} • الخزائن: ${walletsText} • ${discText}${
                    blocked.length > 0 ? ` • لا يستطيع: ${blocked.join('، ')}` : ''
                  }`;
                };

                return (
                  <div className="space-y-4">
                    <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                        <div className="relative flex-1 min-w-[180px]">
                          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            value={userSearch}
                            onChange={(e) => setUserSearch(e.target.value)}
                            placeholder="بحث بالاسم أو اسم المستخدم..."
                            className="w-full pr-9 pl-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold outline-none focus:border-cyan-500"
                          />
                        </div>
                        <select
                          value={userRoleFilter}
                          onChange={(e) => setUserRoleFilter(e.target.value as 'all' | AppUserRole)}
                          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                        >
                          <option value="all">كل الأدوار</option>
                          <option value="manager">مدير / مشرف</option>
                          <option value="cashier">كاشير</option>
                          <option value="technician">فني صيانة</option>
                          <option value="viewer">مشاهد</option>
                        </select>
                        <select
                          value={userStatusFilter}
                          onChange={(e) => setUserStatusFilter(e.target.value as 'all' | 'active' | 'disabled')}
                          className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                        >
                          <option value="all">كل الحالات</option>
                          <option value="active">نشط فقط</option>
                          <option value="disabled">معطل فقط</option>
                        </select>
                        {branchOptions.length > 0 && (
                          <select
                            value={userBranchFilter}
                            onChange={(e) => setUserBranchFilter(e.target.value)}
                            className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                          >
                            <option value="all">كل الفروع</option>
                            {branchOptions.map((b) => (
                              <option key={b} value={b}>
                                {b}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setPermEditingUser(null);
                          setPermInitialStaff({ id: '', name: '' });
                          setPermModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black shadow-sm shrink-0"
                      >
                        <Plus className="w-4 h-4" />
                        <span>إضافة مستخدم</span>
                      </button>
                    </div>

                    {/* Compact Users List */}
                    {filteredUsers.length === 0 ? (
                      <div className="p-8 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center text-slate-500 font-bold">
                        {appUsers.length === 0
                          ? 'لا يوجد مستخدمون مضافون بعد — اضغط «إضافة مستخدم» لإنشاء أول حساب موظف.'
                          : 'لا توجد حسابات مطابقة للبحث أو الفلتر المحدد.'}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                        {filteredUsers.map((u) => {
                          const linkedEmp = staff.find((s) => s.id === u.staffId);
                          const isCustom =
                            u.role !== 'manager' &&
                            (u.canManageProgram ||
                              u.canBackup ||
                              u.canViewCosts ||
                              Boolean(u.perms?.sales_delete) ||
                              Boolean(u.perms?.allowSellBelowCost) ||
                              Boolean(u.perms?.allowSellUnavailableQty));
                          return (
                            <div
                              key={u.id}
                              className={`p-4 rounded-2xl bg-white dark:bg-[#0f172a] border space-y-3 transition ${
                                u.active
                                  ? 'border-slate-200 dark:border-slate-800'
                                  : 'border-rose-500/40 bg-rose-50/30 dark:bg-rose-950/10 opacity-85'
                              }`}
                            >
                              {/* Top Row: Identity & Status */}
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-black text-sm text-slate-900 dark:text-white">
                                      {u.displayName || u.username}
                                    </span>
                                    <span
                                      dir="ltr"
                                      className="px-2 py-0.5 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 font-mono font-bold text-[11px]"
                                    >
                                      @{u.username}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                        u.active
                                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                      }`}
                                    >
                                      {u.active ? 'نشط' : 'معطل'}
                                    </span>
                                    {isCustom && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                                        صلاحيات مخصصة
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-bold">
                                    <span>الدور: {roleName(u.role)}</span>
                                    {linkedEmp && <span>• الموظف: {linkedEmp.name}</span>}
                                    {u.allowedWarehouses && u.allowedWarehouses.length > 0 && (
                                      <span>• الفروع/المخازن: {u.allowedWarehouses.join('، ')}</span>
                                    )}
                                  </div>
                                </div>
                                <span className="text-[10px] text-slate-400 font-bold shrink-0">
                                  آخر دخول:{' '}
                                  {(u as { lastLoginAt?: string }).lastLoginAt
                                    ? String((u as { lastLoginAt?: string }).lastLoginAt).slice(0, 16).replace('T', ' ')
                                    : 'غير مسجل'}
                                </span>
                              </div>

                              {/* Plain-Arabic Effective Permissions Summary */}
                              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300 leading-relaxed">
                                {buildSummarySentence(u)}
                              </div>

                              {/* Clear Text Action Buttons (No icon-only destructive buttons!) */}
                              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPermEditingUser(u);
                                    setPermInitialStaff({ id: u.staffId || '', name: u.displayName });
                                    setPermModalOpen(true);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px]"
                                >
                                  <Pencil className="w-3.5 h-3.5" /> تعديل الصلاحيات
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const ok = window.confirm(
                                      `إعادة تعيين كلمة المرور للمستخدم «${u.displayName || u.username}»:\nفي نظام Firebase Auth، لإعادة تعيين كلمة المرور بأمان يمكنك حذف صلاحية الدخول ثم إعادة إنشائها بكلمة المرور الجديدة بنفس الاسم، أو استخدام رمز PIN السريع داخل شاشة «تعديل الصلاحيات».\n\nهل تريد فتح شاشة «تعديل الصلاحيات» لضبط رمز PIN الآن؟`
                                    );
                                    if (ok) {
                                      setPermEditingUser(u);
                                      setPermInitialStaff({ id: u.staffId || '', name: u.displayName });
                                      setPermModalOpen(true);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 font-bold text-[11px]"
                                >
                                  <KeyRound className="w-3.5 h-3.5" /> كلمة المرور / PIN
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = !u.active;
                                    const ok = window.confirm(
                                      next
                                        ? `إعادة تفعيل حساب المستخدم «${u.displayName || u.username}»؟`
                                        : `تأكيد تعطيل حساب المستخدم «${u.displayName || u.username}»؟ لن يتمكن من الدخول للنظام حتى إعادة تفعيله.`
                                    );
                                    if (ok) void updateAppUser(u.id, { active: next });
                                  }}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl font-bold text-[11px] ${
                                    u.active
                                      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300'
                                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                                  }`}
                                >
                                  <Power className="w-3.5 h-3.5" /> {u.active ? 'تعطيل الحساب' : 'تفعيل الحساب'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `تنبيه: هل أنت متأكد تماماً من حذف حساب وصلاحية دخول «${u.displayName || u.username}»؟`
                                      )
                                    ) {
                                      void deleteAppUser(u.id);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 font-bold text-[11px] mr-auto"
                                >
                                  <Trash2 className="w-3.5 h-3.5" /> حذف الحساب
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}
            </>
          )}
        </div>
      )}
          </>
        );
      })()}

      {/* Add / Edit Employee, Technician, or Partner Modal (#9) */}
      {staffModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setStaffModalOpen(false)}
        >
          {(() => {
            const isPartner = staffForm.memberType === 'partner';
            const cleanPhone = staffForm.phone.trim();
            const duplicatePhone =
              cleanPhone.length >= 6 &&
              staff.some(
                (s) =>
                  s.id !== editingStaff?.id &&
                  (s.phone || '').replace(/\s+/g, '') === cleanPhone.replace(/\s+/g, '')
              );
            const canSave =
              staffForm.name.trim().length > 0 &&
              cleanPhone.length > 0 &&
              !duplicatePhone &&
              (isPartner ? staffForm.partnerShare >= 0 && staffForm.partnerShare <= 100 : staffForm.salary >= 0);

            return (
              <form
                onClick={(e) => e.stopPropagation()}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!canSave || staffSaving) return;
                  setStaffSaving(true);
                  try {
                    const effectiveRole: StaffMember['role'] = isPartner
                      ? 'partner'
                      : staffForm.memberType === 'technician'
                      ? 'technician'
                      : staffForm.loginRole === 'manager'
                      ? 'manager'
                      : staffForm.loginRole === 'technician'
                      ? 'technician'
                      : 'cashier';

                    const payload = {
                      name: staffForm.name.trim(),
                      phone: cleanPhone,
                      role: effectiveRole,
                      memberType: staffForm.memberType,
                      loginRole: isPartner ? 'viewer' : staffForm.loginRole,
                      branch: staffForm.branch.trim(),
                      salary: isPartner ? 0 : Math.max(0, Number(staffForm.salary) || 0),
                      payCycle: staffForm.payCycle,
                      commissionRate: isPartner ? 0 : Math.min(100, Math.max(0, Number(staffForm.commissionRate) || 0)),
                      withdrawals: isPartner ? 0 : Math.max(0, Number(staffForm.withdrawals) || 0),
                      deductions: isPartner ? 0 : Math.max(0, Number(staffForm.deductions) || 0),
                      custodyNote: staffForm.custodyNote.trim(),
                      hireDate: staffForm.hireDate,
                      leaveBalance: Math.max(0, Number(staffForm.leaveBalance) || 0),
                      partnerShare: isPartner ? Math.min(100, Math.max(0, Number(staffForm.partnerShare) || 0)) : 0,
                    };

                    if (editingStaff) {
                      await updateStaff(editingStaff.id, payload);
                    } else {
                      await addStaff({ ...payload, active: true });
                    }
                    setStaffModalOpen(false);
                  } finally {
                    setStaffSaving(false);
                  }
                }}
                className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-[#071120] text-white border border-slate-700/80 shadow-2xl p-6 space-y-5 text-xs"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="font-black text-base">
                      {editingStaff
                        ? isPartner
                          ? `تعديل بيانات الشريك: ${editingStaff.name}`
                          : `تعديل بيانات الموظف: ${editingStaff.name}`
                        : isPartner
                        ? 'إضافة شريك جديد'
                        : 'إضافة عضو جديد للفريق'}
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      الحقول المعلّمة بـ * إلزامية، ولا يتفعّل زر الحفظ قبل اكتمالها.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStaffModalOpen(false)}
                    className="p-2 rounded-xl hover:bg-slate-800 text-slate-400"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1.5">الاسم *</label>
                    <input
                      required
                      value={staffForm.name}
                      onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })}
                      placeholder="مثال: حسن علي"
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-bold text-white outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1.5">الموبايل *</label>
                    <input
                      required
                      value={staffForm.phone}
                      onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })}
                      placeholder="010xxxxxxxx"
                      className={`w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border font-mono font-bold text-white outline-none ${
                        duplicatePhone ? 'border-rose-500' : 'border-slate-700 focus:border-emerald-500'
                      }`}
                    />
                    {duplicatePhone && (
                      <div className="text-[10px] font-bold text-rose-400 mt-1">
                        رقم الموبايل مسجّل بالفعل لموظف آخر!
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1.5">النوع *</label>
                    <select
                      value={staffForm.memberType}
                      onChange={(e) => {
                        const nextType = e.target.value as 'employee' | 'technician' | 'partner';
                        setStaffForm({
                          ...staffForm,
                          memberType: nextType,
                          loginRole: nextType === 'technician' ? 'technician' : staffForm.loginRole,
                        });
                      }}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-bold text-white outline-none focus:border-emerald-500"
                    >
                      <option value="employee">موظف</option>
                      <option value="technician">فني صيانة</option>
                      <option value="partner">شريك</option>
                    </select>
                  </div>

                  {!isPartner ? (
                    <>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                          الدور الوظيفي (قالب الصلاحيات) *
                        </label>
                        <select
                          value={staffForm.loginRole}
                          onChange={(e) => setStaffForm({ ...staffForm, loginRole: e.target.value as AppUserRole })}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-bold text-white outline-none focus:border-emerald-500"
                        >
                          <option value="cashier">كاشير</option>
                          <option value="technician">فني صيانة</option>
                          <option value="manager">مدير فرع / مشرف</option>
                          <option value="viewer">مشاهدة فقط</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1.5">الراتب *</label>
                        <input
                          type="number"
                          min={0}
                          value={staffForm.salary}
                          onChange={(e) => setStaffForm({ ...staffForm, salary: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-mono font-bold text-white outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1.5">دورة الصرف</label>
                        <select
                          value={staffForm.payCycle}
                          onChange={(e) => setStaffForm({ ...staffForm, payCycle: e.target.value as 'monthly' | 'weekly' })}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-bold text-white outline-none focus:border-emerald-500"
                        >
                          <option value="monthly">شهري</option>
                          <option value="weekly">أسبوعي</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                          حافز الصيانة (% من صافي أجرة الصيانة بعد قطع الغيار)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={staffForm.commissionRate}
                          onChange={(e) =>
                            setStaffForm({
                              ...staffForm,
                              commissionRate: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-mono font-bold text-white outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1.5">المسحوبات / السلف</label>
                        <input
                          type="number"
                          min={0}
                          value={staffForm.withdrawals}
                          onChange={(e) =>
                            setStaffForm({ ...staffForm, withdrawals: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-mono font-bold text-amber-300 outline-none focus:border-amber-500"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1.5">الخصومات</label>
                        <input
                          type="number"
                          min={0}
                          value={staffForm.deductions}
                          onChange={(e) =>
                            setStaffForm({ ...staffForm, deductions: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-mono font-bold text-rose-300 outline-none focus:border-rose-500"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                          الدفاتر / العهد المسلّمة
                        </label>
                        <input
                          value={staffForm.custodyNote}
                          onChange={(e) => setStaffForm({ ...staffForm, custodyNote: e.target.value })}
                          placeholder="مثال: دفتر شفت + جهاز صيانة"
                          className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-bold text-white outline-none focus:border-emerald-500"
                        />
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                        نسبة الشراكة / الملكية (%) *
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={staffForm.partnerShare}
                        onChange={(e) =>
                          setStaffForm({
                            ...staffForm,
                            partnerShare: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-indigo-500/60 font-mono font-black text-indigo-300 outline-none focus:border-indigo-400"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                      {isPartner ? 'تاريخ الانضمام' : 'تاريخ التعيين'}
                    </label>
                    <input
                      type="date"
                      value={staffForm.hireDate}
                      onChange={(e) => setStaffForm({ ...staffForm, hireDate: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0c1a2e] border border-slate-700 font-bold text-white outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  {editingStaff ? (
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          !window.confirm(
  `هل تريد إيقاف «${editingStaff.name}»؟ ستظل كل حركاته وسجلاته محفوظة ويمكن مراجعتها لاحقاً.`
                          )
                        ) {
                          return;
                        }
                        await deleteStaff(editingStaff.id);
                        setStaffModalOpen(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 font-black transition"
                    >
                      <Trash2 className="w-4 h-4" /> إيقاف الموظف
                    </button>
                  ) : (
                    <div />
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setStaffModalOpen(false)}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 font-bold text-slate-200"
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      disabled={!canSave || staffSaving}
                      className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed font-black text-white transition"
                    >
                      {staffSaving ? 'جاري الحفظ...' : editingStaff ? 'حفظ التعديلات' : isPartner ? 'إضافة الشريك' : 'إضافة للفريق'}
                    </button>
                  </div>
                </div>
              </form>
            );
          })()}
        </div>
      )}

      {/* Printable Salary Slip Modal (كشف الراتب - #3) */}
      {slipTarget && (() => {
        const slipRepairs = repairs.filter(
          (r) =>
            r.technician === slipTarget.name &&
            (settings.commissionTiming === 'on_ready'
              ? r.status === 'ready' || r.status === 'delivered'
              : r.status === 'delivered')
        );
        const laborProfit = slipRepairs.reduce(
          (s, r) => s + Math.max(0, (r.finalCost || r.estimatedCost) - r.partsCost),
          0
        );
        const earnedCommission = Math.round((laborProfit * (Number(slipTarget.commissionRate) || 0)) / 100);
        const withdrawals = Number(slipTarget.withdrawals) || 0;
        const deductions = Number(slipTarget.deductions) || 0;
        const net = (Number(slipTarget.salary) || 0) + earnedCommission - withdrawals - deductions;

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setSlipTarget(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl bg-[#071120] text-white border border-slate-700/80 shadow-2xl p-6 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="font-black text-base">كشف راتب — {slipTarget.name}</h3>
                  <p className="text-[11px] text-slate-400">
                    {slipTarget.payCycle === 'weekly' ? 'دورة أسبوعية' : 'دورة شهرية'} • {new Date().toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSlipTarget(null)}
                  className="p-2 rounded-xl hover:bg-slate-800 text-slate-400"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2.5 bg-[#0c1a2e] rounded-2xl p-4 border border-slate-800">
                <div className="flex justify-between">
                  <span className="text-slate-400">الراتب الأساسي</span>
                  <span className="font-mono font-black">{formatEGP(slipTarget.salary)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">
                    حافز الصيانة ({slipTarget.commissionRate || 0}% • {slipRepairs.length} تذكرة)
                  </span>
                  <span className="font-mono font-black text-cyan-400">+ {formatEGP(earnedCommission)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">المسحوبات / السلف</span>
                  <span className="font-mono font-black text-amber-400">- {formatEGP(withdrawals)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">الخصومات</span>
                  <span className="font-mono font-black text-rose-400">- {formatEGP(deductions)}</span>
                </div>
                <div className="pt-3 border-t border-slate-700 flex justify-between items-center text-sm">
                  <span className="font-black">الصافي المستحق</span>
                  <span className="font-mono font-black text-emerald-400 text-lg">{formatEGP(net)}</span>
                </div>
              </div>

              {(() => {
                const lastSalary = staffMovements
                  .filter((mv) => mv.staffId === slipTarget.id && mv.kind === 'salary' && !mv.voided)
                  .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
                return (
                  <div className="space-y-2 bg-[#0c1a2e] rounded-2xl p-4 border border-slate-800">
                    <div className="font-black">صرف الراتب من الخزينة</div>
                    {lastSalary && (
                      <p className="text-[11px] text-amber-400">
                        آخر صرف مسجل: {formatEGP(lastSalary.amount)} بتاريخ {new Date(lastSalary.createdAt).toLocaleDateString('ar-EG')}
                        {lastSalary.period ? ` عن فترة ${lastSalary.period}` : ''} — تأكد أنه ليس صرفاً مكرراً لنفس الفترة.
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400">
                      الصرف يُسجل على الموظف والخزينة وسجل التدقيق. لا يُصفّر السلف/الخصومات تلقائياً حتى تُحسم سياسة الفترة.
                    </p>
                    <div className="flex gap-2">
                      <select
                        value={salaryWallet}
                        onChange={(e) => setSalaryWallet(e.target.value)}
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 font-bold"
                      >
                        {activeWallets.map((w) => (
                          <option key={w} value={w}>{w}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={salarySaving || net <= 0}
                        onClick={async () => {
                          const period = new Date().toISOString().slice(0, 7);
                          if (!window.confirm(`صرف ${formatEGP(net)} لـ ${slipTarget.name} من ${salaryWallet} عن فترة ${period}؟`)) return;
                          setSalarySaving(true);
                          try {
                            const ok = await payStaffSalary({
                              staffId: slipTarget.id,
                              amount: net,
                              walletName: salaryWallet,
                              note: `صرف راتب ${slipTarget.name} عن فترة ${period}`,
                              period,
                              operationId: operationId.current(),
                            });
                            if (ok) { operationId.reset(); setSlipTarget(null); }
                          } finally {
                            setSalarySaving(false);
                          }
                        }}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 font-bold text-white"
                      >
                        {salarySaving ? 'بيتصرف...' : `صرف ${formatEGP(Math.max(0, net))}`}
                      </button>
                    </div>
                  </div>
                );
              })()}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 font-bold text-white"
                >
                  <Printer className="w-4 h-4" /> طباعة الكشف
                </button>
                <button
                  type="button"
                  onClick={() => setSlipTarget(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 font-bold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {movementTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (movementAmount <= 0 || movementSaving) return;
              setMovementSaving(true);
              try {
                const ok = await addStaffMovement({
                  staffId: movementTarget.id,
                  kind: movementKind,
                  amount: movementAmount,
                  note: movementNote.trim(),
                  operationId: operationId.current(),
                });
                if (ok) { operationId.reset(); setMovementTarget(null); }
              } finally {
                setMovementSaving(false);
              }
            }}
            className="w-full max-w-md bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-extrabold text-sm">سجل سلف وخصومات: {movementTarget.name}</h3>
              <button type="button" onClick={() => setMovementTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-[11px] text-slate-500">
              السلف الحالية {formatEGP(Number(movementTarget.withdrawals) || 0)} • الخصومات {formatEGP(Number(movementTarget.deductions) || 0)}.
              كل حركة تُسجل بالتاريخ واسم المُدخِل؛ التصحيح بحركة عكسية لا بتعديل الرقم.
            </p>
            <select
              value={movementKind}
              onChange={(e) => setMovementKind(e.target.value as typeof movementKind)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
            >
              <option value="advance">سلفة / مسحوبات (+)</option>
              <option value="deduction">خصم (+)</option>
              <option value="advance_reversal">عكس سلفة (−)</option>
              <option value="deduction_reversal">عكس خصم (−)</option>
            </select>
            <input
              type="number" required min={1} value={movementAmount}
              onChange={(e) => setMovementAmount(Math.max(0, Number(e.target.value) || 0))}
              placeholder="المبلغ"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black text-base"
            />
            <input
              type="text" value={movementNote}
              onChange={(e) => setMovementNote(e.target.value)}
              placeholder="السبب / البيان"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
            <button type="submit" disabled={movementSaving} className="w-full py-2.5 rounded-xl bg-emerald-600 disabled:opacity-50 text-white font-bold">
              {movementSaving ? 'بيتحفظ...' : 'تسجيل الحركة'}
            </button>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5">
              <div className="font-black">آخر الحركات</div>
              {staffMovements
                .filter((mv) => mv.staffId === movementTarget.id)
                .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
                .slice(0, 20)
                .map((mv) => (
                  <div key={mv.id} className="flex justify-between gap-2 text-[11px]">
                    <span>
                      {new Date(mv.createdAt).toLocaleDateString('ar-EG')} • {
                        mv.kind === 'advance' ? 'سلفة' : mv.kind === 'deduction' ? 'خصم' :
                        mv.kind === 'salary' ? 'صرف راتب' : mv.kind === 'advance_reversal' ? 'عكس سلفة' : 'عكس خصم'
                      }{mv.voided ? ' — ملغي' : ''}{mv.note ? ` — ${mv.note}` : ''}{mv.createdByName ? ` • ${mv.createdByName}` : ''}
                    </span>
                    <span className="font-black shrink-0">{formatEGP(mv.amount)}</span>
                  </div>
                ))}
              {staffMovements.filter((mv) => mv.staffId === movementTarget.id).length === 0 && (
                <p className="text-[11px] text-slate-400">لا حركات مسجلة بعد؛ الرقم الحالي يُعامل كرصيد افتتاحي.</p>
              )}
            </div>
          </form>
        </div>
      )}

      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (adjustDelta === 0 || !adjustReason.trim() || adjustSaving) return;
              setAdjustSaving(true);
              try {
                const ok = await adjustCustomerBalance(adjustTarget.id, adjustDelta, adjustReason.trim(), operationId.current());
                if (ok) { operationId.reset(); setAdjustTarget(null); }
              } finally {
                setAdjustSaving(false);
              }
            }}
            className="w-full max-w-sm bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-extrabold text-sm">قيد تسوية رصيد: {adjustTarget.name}</h3>
              <button type="button" onClick={() => setAdjustTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-[11px] text-slate-500">
              الرصيد الحالي {formatEGP(adjustTarget.balance)} (+عليه / −له). التسوية قيد موثق بسبب وسجل تدقيق، بلا أثر على الخزينة.
            </p>
            <input
              type="number" required step="any" value={adjustDelta}
              onChange={(e) => setAdjustDelta(Number(e.target.value) || 0)}
              placeholder="قيمة التسوية (+ زيادة مديونية / − تخفيض)"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black text-base"
            />
            <input
              type="text" required value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              placeholder="سبب التسوية (إلزامي)"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
            <button type="submit" disabled={adjustSaving} className="w-full py-2.5 rounded-xl bg-amber-600 disabled:opacity-50 text-white font-bold">
              {adjustSaving ? 'بيتحفظ...' : 'تسجيل قيد التسوية'}
            </button>
          </form>
        </div>
      )}

      {/* Full 7-Tab Sahl User Data & Permissions Screen */}
      <UserPermissionsModal
        open={permModalOpen}
        editingUser={permEditingUser}
        initialStaffId={permInitialStaff.id}
        initialDisplayName={permInitialStaff.name}
        onClose={() => {
          setPermModalOpen(false);
          setPermEditingUser(null);
        }}
      />
    </div>
  );
}
