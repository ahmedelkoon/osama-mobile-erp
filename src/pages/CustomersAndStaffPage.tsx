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
import { SmartDataTable } from '../components/SmartDataTable';
import { UserPermissionsModal } from '../components/UserPermissionsModal';
import type { AppUser, AppUserRole, Customer, NavSection, StaffMember } from '../types';

const TAB_LABELS: { id: NavSection; label: string }[] = [
  { id: 'dashboard', label: 'الرئيسية' },
  { id: 'pos', label: 'نقطة البيع' },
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
    appUsers,
    currentAppUser,
    isOwner,
    repairs,
    settings,
    activeWallets,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    collectCustomerPayment,
    addStaff,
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

  const [staffSubTab, setStaffSubTab] = useState<'employees' | 'users'>('employees');
  const [permModalOpen, setPermModalOpen] = useState(false);
  const [permEditingUser, setPermEditingUser] = useState<AppUser | null>(null);
  const [permInitialStaff, setPermInitialStaff] = useState<{ id: string; name: string }>({
    id: '',
    name: '',
  });
  const [filter, setFilter] = useState<string>(initialBlacklistOnly ? 'blacklist' : 'all');
  const [hideZeroBalance, setHideZeroBalance] = useState(false);
  const [search, setSearch] = useState('');
  const [showAddCust, setShowAddCust] = useState(false);
  const [editingCust, setEditingCust] = useState<Customer | null>(null);
  const [payTarget, setPayTarget] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payWallet, setPayWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [statementTarget, setStatementTarget] = useState<Customer | null>(null);
  const [statementTab, setStatementTab] = useState<'financial' | 'items'>('financial');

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
      pushToast('صلاحية حسابك لا تسمح بحذف العملاء أو الحسابات', 'error');
      return;
    }
    if (Math.abs(Number(c.balance) || 0) > 0.01) {
      pushToast(
        `لا يمكن حذف الحساب «${c.name}» لأن عليه/له رصيد مالي (${formatEGP(c.balance)}). صفّي الحساب أولاً أو عطّله.`,
        'error'
      );
      return;
    }
    if (
      !window.confirm(
        `تحذير: هل أنت متأكد من حذف الحساب «${c.name}» نهائياً؟\nملاحظة: سيتم منع الحذف تلقائياً إذا كان للحساب أي فواتير أو سندات أو صيانة أو أقساط.`
      )
    ) {
      return;
    }
    await deleteCustomer(c.id);
  };

  const [staffForm, setStaffForm] = useState({
    name: '',
    phone: '',
    role: 'technician' as StaffMember['role'],
    salary: 4500,
    payCycle: 'monthly' as 'monthly' | 'weekly',
    commissionRate: 15,
    leaveBalance: 21,
    partnerShare: 0,
  });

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
                  disabled={Math.abs(Number(c.balance) || 0) > 0.01}
                  onClick={() => void handleDeleteCustomer(c)}
                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 disabled:cursor-not-allowed"
                  title={
                    Math.abs(Number(c.balance) || 0) > 0.01
                      ? 'غير متاح الحذف — للحساب رصيد مالي'
                      : 'حذف الحساب (مع تحذير وتأكيد)'
                  }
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
                    onChange={(e) =>
                      setCustForm({ ...custForm, creditLimit: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-1">
                    {editingCust ? 'الرصيد الحالي (+عليه / -له)' : 'رصيد أول المدة (+عليه / -له)'}
                  </label>
                  <input
                    type="number"
                    value={custForm.balance}
                    onChange={(e) => setCustForm({ ...custForm, balance: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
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
                await collectCustomerPayment(payTarget, payAmount, payWallet, '');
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
                    ...custSales.map((s) => ({
                      id: `s-${s.id}`,
                      date: s.createdAt,
                      label: `فاتورة ${s.invoiceNo} (${s.status === 'returned' ? 'مرتجع' : s.status === 'quote' ? 'عرض أسعار' : 'بيع'})`,
                      detail: s.itemsSummary,
                      debit: s.status === 'completed' ? s.total : 0,
                      credit: s.status === 'completed' ? s.paidAmount : 0,
                    })),
                    ...custTx
                      .filter((t) => t.type === 'debt_payment' || t.type === 'purchase')
                      .map((t) => ({
                        id: `t-${t.id}`,
                        date: t.createdAt,
                        label: `${t.type === 'purchase' ? 'توريد/شراء' : 'سند دفع/تحصيل'} ${t.refNo}`,
                        detail: `${t.walletName} — ${t.note}`,
                        debit: 0,
                        credit: t.amount,
                      })),
                  ].sort((a, b) => b.date.localeCompare(a.date));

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
      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#0f172a] p-2 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs">
        <button
          type="button"
          onClick={() => setStaffSubTab('employees')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-extrabold transition ${
            staffSubTab === 'employees'
              ? 'bg-cyan-600 text-white shadow'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <UserCog className="w-4 h-4" /> الموظفين والفنيين والعمولات ({staff.length})
        </button>
        <button
          type="button"
          onClick={() => setStaffSubTab('users')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-extrabold transition ${
            staffSubTab === 'users'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <KeyRound className="w-4 h-4" /> مستخدمي البرنامج والصلاحيات ({appUsers.length})
        </button>
      </div>

      {staffSubTab === 'employees' ? (
        <>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!staffForm.name.trim()) return;
              await addStaff({ ...staffForm, active: true });
              setStaffForm({
                name: '',
                phone: '',
                role: 'technician',
                salary: 4500,
                payCycle: 'monthly',
                commissionRate: 15,
                leaveBalance: 21,
                partnerShare: 0,
              });
            }}
            className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs"
          >
            <div className="font-extrabold text-sm flex items-center gap-2">
              <UserCog className="w-4 h-4 text-cyan-500" /> إضافة موظف / فني صيانة / شريك
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <input
                required
                placeholder="الاسم *"
                value={staffForm.name}
                onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <input
                placeholder="الموبايل"
                value={staffForm.phone}
                onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value })}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <select
                value={staffForm.role}
                onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value as StaffMember['role'] })}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="technician">فني صيانة</option>
                <option value="cashier">كاشير / مبيعات</option>
                <option value="manager">مدير نظام</option>
                <option value="partner">شريك</option>
              </select>
              <input
                type="number"
                placeholder="الراتب ج.م"
                value={staffForm.salary}
                onChange={(e) => setStaffForm({ ...staffForm, salary: Number(e.target.value) || 0 })}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <input
                type="number"
                placeholder="عمولة صيانة %"
                value={staffForm.commissionRate}
                onChange={(e) => setStaffForm({ ...staffForm, commissionRate: Number(e.target.value) || 0 })}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <button
                type="submit"
                className="py-2 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold"
              >
                إضافة للفريق
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {staff.map((m) => {
              const techRepairs = repairs.filter(
                (r) =>
                  r.technician === m.name &&
                  (settings.commissionTiming === 'on_ready'
                    ? r.status === 'ready' || r.status === 'delivered'
                    : r.status === 'delivered')
              );
              const laborProfit = techRepairs.reduce(
                (s, r) => s + Math.max(0, (r.finalCost || r.estimatedCost) - r.partsCost),
                0
              );
              const earnedCommission = Math.round((laborProfit * m.commissionRate) / 100);
              const linkedUser = appUsers.find((u) => u.staffId === m.id || u.id === m.linkedUserId);

              return (
                <div
                  key={m.id}
                  className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-extrabold text-sm">{m.name}</div>
                      <div className="text-xs text-slate-500">
                        {m.role === 'technician'
                          ? 'فني صيانة'
                          : m.role === 'cashier'
                          ? 'كاشير ومبيعات'
                          : m.role === 'partner'
                          ? 'شريك'
                          : 'مدير النظام'}{' '}
                        • {m.phone || '—'}
                      </div>
                    </div>
                    <button
                      onClick={() => deleteStaff(m.id)}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-slate-500">الراتب ({m.payCycle === 'weekly' ? 'أسبوعي' : 'شهري'})</div>
                      <div className="font-extrabold mt-0.5">{formatEGP(m.salary)}</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-slate-500">حافز الصيانة ({m.commissionRate}%)</div>
                      <div className="font-extrabold text-emerald-500 mt-0.5">{formatEGP(earnedCommission)}</div>
                    </div>
                  </div>

                  {/* Linked System User Account Badge / Action */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                    {linkedUser || m.linkedUsername ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-500 font-bold">
                        <UserCheck className="w-3.5 h-3.5" />
                        مرتبط بالمستخدم: @{linkedUser?.username || m.linkedUsername}
                      </span>
                    ) : isOwner ? (
                      <button
                        type="button"
                        onClick={() => {
                          const mappedRole: AppUserRole =
                            m.role === 'manager'
                              ? 'manager'
                              : m.role === 'technician'
                              ? 'technician'
                              : 'cashier';
                          setUserForm({
                            username: '',
                            password: '',
                            displayName: m.name,
                            role: mappedRole,
                            staffId: m.id,
                            allowedTabs: DEFAULT_ROLE_TABS[mappedRole],
                            canViewCosts: mappedRole === 'manager',
                            defaultWallet: activeWallets[0] || 'خزينة المحل',
                            maxDiscountPercent: mappedRole === 'manager' ? 100 : 10,
                            maxDiscountAmount: 0,
                            canEditSalePrice: mappedRole === 'manager',
                            allowCreditSale: true,
                            todaySalesOnly: mappedRole !== 'manager',
                            hideTreasuryBalance: mappedRole !== 'manager',
                            hideCustomerBalances: false,
                          });
                          setStaffSubTab('users');
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-500 font-bold transition"
                      >
                        <Link2 className="w-3.5 h-3.5" /> إنشاء حساب دخول وربطه بالموظف
                      </button>
                    ) : (
                      <span className="text-slate-400">غير مرتبط بحساب دخول</span>
                    )}
                    <span className="text-slate-500">تذاكر: {techRepairs.length}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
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
              {/* Create New System User Form */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!userForm.username.trim() || !userForm.password) return;
                  setCreatingUser(true);
                  try {
                    const ok = await createAppUser(userForm);
                    if (ok) {
                      setUserForm({
                        username: '',
                        password: '',
                        displayName: '',
                        role: 'cashier',
                        staffId: '',
                        allowedTabs: DEFAULT_ROLE_TABS.cashier,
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
                    }
                  } finally {
                    setCreatingUser(false);
                  }
                }}
                className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <div className="font-extrabold text-sm flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-emerald-500" /> إنشاء حساب مستخدم جديد (مصفوفة صلاحيات سهل)
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPermEditingUser(null);
                      setPermInitialStaff({ id: '', name: '' });
                      setPermModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#f4c534] hover:bg-[#e5b525] text-slate-900 font-black text-xs shadow-sm transition"
                  >
                    <ShieldCheck className="w-4 h-4" /> شاشة بيانات وصلاحيات مستخدم (7 تبويبات)
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block font-bold mb-1">اسم المستخدم (إنجليزي) *</label>
                    <input
                      required
                      dir="ltr"
                      placeholder="مثال: ahmed أو cashier1"
                      value={userForm.username}
                      onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-left"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">كلمة المرور (6+ أحرف) *</label>
                    <div className="relative">
                      <input
                        required
                        type={showUserPassword ? 'text' : 'password'}
                        dir="ltr"
                        minLength={6}
                        placeholder="مثال: 123456"
                        value={userForm.password}
                        onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                        className="w-full pr-3 pl-9 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-left"
                      />
                      <button
                        type="button"
                        onClick={() => setShowUserPassword((v) => !v)}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        title={showUserPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      >
                        {showUserPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الاسم الظاهر</label>
                    <input
                      placeholder="مثال: أحمد علي"
                      value={userForm.displayName}
                      onChange={(e) => setUserForm({ ...userForm, displayName: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">ربط بموظف (اختياري)</label>
                    <select
                      value={userForm.staffId}
                      onChange={(e) => {
                        const sid = e.target.value;
                        const emp = staff.find((s) => s.id === sid);
                        setUserForm((prev) => ({
                          ...prev,
                          staffId: sid,
                          displayName: prev.displayName || emp?.name || '',
                        }));
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    >
                      <option value="">— مستخدم مستقل بدون ربط موظف —</option>
                      {staff.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.role === 'technician' ? 'فني' : s.role === 'cashier' ? 'كاشير' : s.role === 'manager' ? 'مدير' : 'شريك'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold mb-1">الدور الوظيفي</label>
                    <select
                      value={userForm.role}
                      onChange={(e) => {
                        const nextRole = e.target.value as AppUserRole;
                        setUserForm({
                          ...userForm,
                          role: nextRole,
                          allowedTabs: DEFAULT_ROLE_TABS[nextRole],
                          canViewCosts: nextRole === 'manager',
                          maxDiscountPercent: nextRole === 'manager' ? 100 : 10,
                          canEditSalePrice: nextRole === 'manager',
                          hideTreasuryBalance: nextRole !== 'manager',
                        });
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    >
                      <option value="cashier">كاشير / مبيعات</option>
                      <option value="technician">فني صيانة</option>
                      <option value="manager">مدير / مشرف كامل</option>
                      <option value="viewer">مشاهدة فقط</option>
                    </select>
                  </div>
                </div>

                {/* Sahl 6-Group Granular Permissions Matrix */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                  {/* 1. صلاحيات عامة */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-2.5">
                    <div className="font-black text-cyan-600 dark:text-cyan-400">1. صلاحيات عامة</div>
                    <div>
                      <label className="block text-[11px] font-bold mb-1">الخزينة / العهدة الافتراضية</label>
                      <select
                        value={userForm.defaultWallet}
                        onChange={(e) => setUserForm({ ...userForm, defaultWallet: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                      >
                        {activeWallets.map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={userForm.todaySalesOnly}
                        onChange={(e) => setUserForm({ ...userForm, todaySalesOnly: e.target.checked })}
                        className="accent-cyan-500 w-4 h-4"
                      />
                      <span>حصر المستخدم في فواتير اليوم فقط</span>
                    </label>
                  </div>

                  {/* 2. صلاحيات الفواتير */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-2">
                    <div className="font-black text-emerald-600 dark:text-emerald-400">2. صلاحيات الفواتير</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold mb-1">أعلى خصم (%)</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={userForm.maxDiscountPercent}
                          onChange={(e) =>
                            setUserForm({
                              ...userForm,
                              maxDiscountPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold mb-1">أعلى خصم (ج.م)</label>
                        <input
                          type="number"
                          min={0}
                          value={userForm.maxDiscountAmount}
                          onChange={(e) =>
                            setUserForm({
                              ...userForm,
                              maxDiscountAmount: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          placeholder="0 = بلا حد"
                          className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={userForm.canEditSalePrice}
                        onChange={(e) => setUserForm({ ...userForm, canEditSalePrice: e.target.checked })}
                        className="accent-emerald-500 w-4 h-4"
                      />
                      <span>السماح بتعديل أسعار البيع بالفاتورة</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={userForm.allowCreditSale}
                        onChange={(e) => setUserForm({ ...userForm, allowCreditSale: e.target.checked })}
                        className="accent-emerald-500 w-4 h-4"
                      />
                      <span>السماح بالبيع الآجل والدفع الجزئي</span>
                    </label>
                  </div>

                  {/* 3 & 4 & 5. البضاعة والحسابات والخزينة */}
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-2.5">
                    <div className="font-black text-amber-600 dark:text-amber-400">
                      3-5. البضاعة والحسابات والخزينة
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-amber-600 dark:text-amber-400">
                      <input
                        type="checkbox"
                        checked={userForm.canViewCosts}
                        onChange={(e) => setUserForm({ ...userForm, canViewCosts: e.target.checked })}
                        className="accent-amber-500 w-4 h-4"
                      />
                      <span>إظهار سعر التكلفة والأرباح ورأس المال</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={userForm.hideCustomerBalances}
                        onChange={(e) => setUserForm({ ...userForm, hideCustomerBalances: e.target.checked })}
                        className="accent-rose-500 w-4 h-4"
                      />
                      <span>إخفاء أرصدة العملاء والموردين</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={userForm.hideTreasuryBalance}
                        onChange={(e) => setUserForm({ ...userForm, hideTreasuryBalance: e.target.checked })}
                        className="accent-rose-500 w-4 h-4"
                      />
                      <span>إخفاء أرصدة وحركة الخزينة (تسليم عهدة فقط)</span>
                    </label>
                  </div>
                </div>

                {/* 6. الشاشات والتقارير والتقسيط */}
                <div className="space-y-2 pt-1">
                  <span className="font-black text-slate-600 dark:text-slate-300">
                    6. الشاشات والتقارير والتقسيط المسموح بفتحها:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {TAB_LABELS.map((tab) => {
                      const checked = userForm.allowedTabs.includes(tab.id);
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() =>
                            setUserForm((prev) => ({
                              ...prev,
                              allowedTabs: checked
                                ? prev.allowedTabs.filter((t) => t !== tab.id)
                                : [...prev.allowedTabs, tab.id],
                            }))
                          }
                          className={`px-3 py-1.5 rounded-xl font-bold border transition ${
                            checked
                              ? 'bg-cyan-600 text-white border-cyan-500'
                              : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                          }`}
                        >
                          {checked ? '✓ ' : ''}
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="px-6 py-2.5 rounded-xl bg-gradient-to-l from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-50 text-white font-black shadow"
                  >
                    {creatingUser ? 'جاري إنشاء الحساب...' : 'إنشاء حساب المستخدم الآن'}
                  </button>
                </div>
              </form>

              {/* Existing Users List */}
              {appUsers.length === 0 ? (
                <div className="p-8 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center text-slate-500">
                  لا يوجد مستخدمون مضافون بعد. أضف أول حساب موظف من النموذج بالأعلى ليتمكن من الدخول باسم المستخدم وكلمة المرور.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {appUsers.map((u) => (
                    <div
                      key={u.id}
                      className={`p-5 rounded-2xl bg-white dark:bg-[#0f172a] border space-y-3 ${
                        u.active
                          ? 'border-slate-200 dark:border-slate-800'
                          : 'border-rose-500/40 opacity-75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-black text-sm">{u.displayName}</span>
                            <span
                              dir="ltr"
                              className="px-2 py-0.5 rounded-lg bg-cyan-500/10 text-cyan-500 font-mono font-bold text-[11px]"
                            >
                              @{u.username}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                u.active
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-rose-500/15 text-rose-500'
                              }`}
                            >
                              {u.active ? 'نشط' : 'موقوف'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-1">
                            الدور:{' '}
                            {u.role === 'manager'
                              ? 'مدير / مشرف'
                              : u.role === 'cashier'
                              ? 'كاشير ومبيعات'
                              : u.role === 'technician'
                              ? 'فني صيانة'
                              : 'مشاهد'}{' '}
                            • خصم حتى {u.maxDiscountPercent ?? 100}%
                            {u.maxDiscountAmount ? ` / ${formatEGP(u.maxDiscountAmount)}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setPermEditingUser(u);
                              setPermInitialStaff({ id: u.staffId || '', name: u.displayName });
                              setPermModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 font-extrabold text-[11px]"
                            title="تعديل بيانات وصلاحيات المستخدم (7 تبويبات)"
                          >
                            <Pencil className="w-3.5 h-3.5" /> الصلاحيات
                          </button>
                          <button
                            type="button"
                            onClick={() => updateAppUser(u.id, { active: !u.active })}
                            className={`p-1.5 rounded-lg ${
                              u.active
                                ? 'text-amber-500 hover:bg-amber-500/10'
                                : 'text-emerald-500 hover:bg-emerald-500/10'
                            }`}
                            title={u.active ? 'إيقاف الحساب مؤقتاً' : 'إعادة تفعيل الحساب'}
                          >
                            <Power className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `تنبيه: هل أنت متأكد من حذف صلاحية دخول المستخدم «${u.displayName || u.username}»؟`
                                )
                              ) {
                                void deleteAppUser(u.id);
                              }
                            }}
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                            title="حذف صلاحية الدخول"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Forced Transfer / Scoped Wallets Summary Pills */}
                      {(u.forcedTransferTargetWallet ||
                        (u.allowedWallets && u.allowedWallets.length > 0) ||
                        (u.allowedWarehouses && u.allowedWarehouses.length > 0)) && (
                        <div className="flex flex-wrap gap-1.5 text-[10px]">
                          {u.allowedWarehouses && u.allowedWarehouses.length > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-300 font-bold">
                              المخازن: {u.allowedWarehouses.length}
                            </span>
                          )}
                          {u.allowedWallets && u.allowedWallets.length > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-bold">
                              الخزائن: {u.allowedWallets.join('، ')}
                            </span>
                          )}
                          {u.forcedTransferTargetWallet && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 font-extrabold">
                              التحويل فقط إلى: {u.forcedTransferTargetWallet}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Quick 1-click Granular Permission Toggles */}
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => updateAppUser(u.id, { canViewCosts: !u.canViewCosts })}
                          className={`px-2 py-1 rounded-lg font-bold border ${
                            u.canViewCosts
                              ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-transparent'
                          }`}
                        >
                          التكلفة: {u.canViewCosts ? 'ظاهرة' : 'مخفية'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateAppUser(u.id, { canEditSalePrice: u.canEditSalePrice === false })}
                          className={`px-2 py-1 rounded-lg font-bold border ${
                            u.canEditSalePrice !== false
                              ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                              : 'bg-rose-500/15 text-rose-500 border-rose-500/30'
                          }`}
                        >
                          تعديل السعر: {u.canEditSalePrice !== false ? 'مسموح' : 'ممنوع'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateAppUser(u.id, { allowCreditSale: u.allowCreditSale === false })}
                          className={`px-2 py-1 rounded-lg font-bold border ${
                            u.allowCreditSale !== false
                              ? 'bg-cyan-500/15 text-cyan-500 border-cyan-500/30'
                              : 'bg-rose-500/15 text-rose-500 border-rose-500/30'
                          }`}
                        >
                          الآجل: {u.allowCreditSale !== false ? 'مسموح' : 'ممنوع'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateAppUser(u.id, { hideTreasuryBalance: !u.hideTreasuryBalance })}
                          className={`px-2 py-1 rounded-lg font-bold border ${
                            u.hideTreasuryBalance
                              ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-transparent'
                          }`}
                        >
                          رصيد الخزينة: {u.hideTreasuryBalance ? 'مخفي' : 'ظاهر'}
                        </button>
                        <button
                          type="button"
                          onClick={() => updateAppUser(u.id, { hideCustomerBalances: !u.hideCustomerBalances })}
                          className={`px-2 py-1 rounded-lg font-bold border ${
                            u.hideCustomerBalances
                              ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-transparent'
                          }`}
                        >
                          أرصدة العملاء: {u.hideCustomerBalances ? 'مخفية' : 'ظاهرة'}
                        </button>
                      </div>

                      {/* Link / Change Linked Staff Dropdown */}
                      <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <Link2 className="w-4 h-4 text-cyan-500 shrink-0" />
                        <span className="font-bold text-slate-500 shrink-0">الموظف المرتبط:</span>
                        <select
                          value={u.staffId || ''}
                          onChange={(e) => updateAppUser(u.id, { staffId: e.target.value })}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                        >
                          <option value="">— غير مرتبط بموظف —</option>
                          {staff.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Allowed Tabs Pills */}
                      <div className="flex flex-wrap gap-1">
                        {u.allowedTabs.map((t) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-bold"
                          >
                            {TAB_LABELS.find((x) => x.id === t)?.label || t}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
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
