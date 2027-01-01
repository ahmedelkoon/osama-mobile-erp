import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Printer, RotateCcw, Search, Share2, Wallet, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatDateTimeAr, formatEGP, getActiveCurrencySymbol } from '../utils/format';
import { useOperationId } from '../utils/operationId';
import { paymentWalletConflict, walletPaymentMethod } from '../utils/accounting';
import { InvoicePrintModal } from '../components/InvoicePrintModal';
import type { Customer, Transaction } from '../types';

export type VoucherDirection = 'in' | 'out';

interface VoucherPageProps {
  initialDirection?: VoucherDirection;
}

const EXPENSE_CATEGORIES = [
  'إيجار',
  'كهرباء ومياه',
  'مرتبات',
  'مواصلات',
  'أدوات ومستلزمات',
  'صيانة',
  'أخرى',
];

const PAYMENT_METHODS = ['نقدي', 'فودافون كاش', 'انستاباي', 'تحويل بنكي'] as const;

export function VoucherPage({ initialDirection = 'in' }: VoucherPageProps) {
  const {
    customers,
    sales,
    transactions,
    activeWallets,
    settings,
    currentAppUser,
    isOwner,
    collectCustomerPayment,
    addTransaction,
    pushToast,
  } = useStore();

  const [direction, setDirection] = useState<VoucherDirection>(initialDirection);
  const [partyId, setPartyId] = useState('');
  const [partyQuery, setPartyQuery] = useState('');
  const [partyOpen, setPartyOpen] = useState(false);
  const [partyClearedHint, setPartyClearedHint] = useState(false);

  const [expenseCategory, setExpenseCategory] = useState('إيجار');
  const [customExpenseCategory, setCustomExpenseCategory] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<(typeof PAYMENT_METHODS)[number]>('نقدي');
  const [walletName, setWalletName] = useState<string>(
    currentAppUser?.defaultWallet || activeWallets[0] || 'خزينة المحل'
  );
  const [note, setNote] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [printTx, setPrintTx] = useState<Transaction | null>(null);
  const [targetInvoiceId, setTargetInvoiceId] = useState('');

  const operationId = useOperationId();
  const amountInputRef = useRef<HTMLInputElement>(null);
  const noteInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDirection(initialDirection);
    window.setTimeout(() => amountInputRef.current?.focus(), 60);
  }, [initialDirection]);

  useEffect(() => {
    if (activeWallets.length > 0 && !activeWallets.includes(walletName)) {
      setWalletName(activeWallets[0]);
    }
  }, [activeWallets, walletName]);

  // Auto-match wallet when payment method changes
  useEffect(() => {
    if (activeWallets.length === 0) return;
    const match = activeWallets.find((w) => {
      if (paymentMethod === 'نقدي') return w.includes('خزينة') || w.includes('نقد');
      if (paymentMethod === 'فودافون كاش') return w.includes('فودافون');
      if (paymentMethod === 'انستاباي') return w.includes('انستا') || w.includes('إنستا');
      if (paymentMethod === 'تحويل بنكي') return w.includes('بنك');
      return false;
    });
    if (match) setWalletName(match);
  }, [paymentMethod, activeWallets]);

  const walletBalanceMap = useMemo(() => {
    const map = new Map<string, number>();
    activeWallets.forEach((w) => {
      const wTx = transactions.filter((t) => t.walletName === w);
      const totalIn = wTx.filter((t) => t.direction === 'in').reduce((s, t) => s + t.amount + (t.fee || 0), 0);
      const totalOut = wTx.filter((t) => t.direction === 'out').reduce((s, t) => s + t.amount + (t.fee || 0), 0);
      map.set(w, totalIn - totalOut);
    });
    return map;
  }, [activeWallets, transactions]);

  const selectedWalletBalance = walletBalanceMap.get(walletName) ?? 0;

  const eligibleParties = useMemo(() => {
    const targetKind = direction === 'in' ? 'customer' : 'supplier';
    return customers.filter((c) => !c.inactive && c.kind === targetKind);
  }, [customers, direction]);

  const filteredParties = useMemo(() => {
    const q = partyQuery.trim().toLowerCase();
    if (!q) return eligibleParties.slice(0, 30);
    return eligibleParties
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [eligibleParties, partyQuery]);

  const selectedParty: Customer | null = useMemo(
    () => customers.find((c) => c.id === partyId) || null,
    [customers, partyId]
  );

  const handleSwitchDirection = (nextDir: VoucherDirection) => {
    if (nextDir === direction) return;
    setDirection(nextDir);
    if (partyId) {
      setPartyId('');
      setPartyQuery('');
      setPartyClearedHint(true);
      window.setTimeout(() => setPartyClearedHint(false), 3500);
    }
    setErrorMsg('');
  };

  const amount = Math.max(0, Number(amountStr.replace(/,/g, '')) || 0);
  const isExpenseMode = direction === 'out' && !selectedParty;
  const effectiveExpenseCat =
    expenseCategory === 'أخرى' ? customExpenseCategory.trim() : expenseCategory;

  // Balance & overpayment warnings (Section 5.4.6)
  const customerOwed = selectedParty ? Math.max(0, selectedParty.balance) : 0;
  const supplierOwed = selectedParty ? Math.max(0, -selectedParty.balance) : 0;
  const excessIn = direction === 'in' && selectedParty && amount > customerOwed ? amount - customerOwed : 0;
  const excessOut = direction === 'out' && selectedParty && amount > supplierOwed ? amount - supplierOwed : 0;
  const insufficientWallet = direction === 'out' && amount > 0 && amount > selectedWalletBalance;

  const openInvoices = useMemo(() => {
    if (!selectedParty) return [];
    if (direction === 'in' && selectedParty.kind === 'customer') {
      return sales
        .filter((sale) => sale.customerId === selectedParty.id && (sale.status === 'completed' || sale.status === 'partial_returned'))
        .map((sale) => ({
          id: sale.id,
          refNo: sale.invoiceNo,
          due: Math.max(0, (sale.total || 0) - (sale.returnedValueTotal || 0) - (sale.paidAmount || 0)),
          createdAt: sale.createdAt,
        }))
        .filter((i) => i.due > 0)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    }
    if (direction === 'out' && selectedParty.kind === 'supplier') {
      return transactions
        .filter((tx) => tx.type === 'purchase' && tx.direction === 'out' && !tx.voided && (tx.supplierId === selectedParty.id || (!tx.supplierId && tx.partyName === selectedParty.name)))
        .map((tx) => ({
          id: tx.id,
          refNo: tx.refNo,
          due: Math.max(0, (tx.invoiceTotal ?? tx.amount ?? 0) - (tx.returnedValueTotal || 0) - (tx.amount || 0)),
          createdAt: tx.createdAt,
        }))
        .filter((i) => i.due > 0)
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    }
    return [];
  }, [selectedParty, direction, sales, transactions]);

  useEffect(() => {
    if (targetInvoiceId && !openInvoices.some((i) => i.id === targetInvoiceId)) {
      setTargetInvoiceId('');
    }
  }, [openInvoices, targetInvoiceId]);

  const walletConflict = paymentWalletConflict(paymentMethod, walletName);
  const needsNote = !selectedParty && !note.trim();
  const needsCustomCat = isExpenseMode && expenseCategory === 'أخرى' && !customExpenseCategory.trim();
  const canSubmit = amount > 0 && !saving && !insufficientWallet && !needsCustomCat && Boolean(walletName) && !walletConflict;

  const recentVouchers = useMemo(() => {
    return transactions
      .filter((t) => t.type === 'debt_payment' || t.type === 'expense')
      .slice(0, isExpenseMode ? 6 : 10);
  }, [transactions, isExpenseMode]);

  const quickChips =
    direction === 'in'
      ? ['سداد فاتورة', 'دفعة على الحساب', 'دفعة مقدمة']
      : ['دفعة لمورد', 'مصروف نثري', 'فاتورة مستحقة'];

  const resetForm = () => {
    setAmountStr('');
    setNote('');
    setPartyId('');
    setPartyQuery('');
    setTargetInvoiceId('');
    setErrorMsg('');
    window.setTimeout(() => amountInputRef.current?.focus(), 60);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (saving) return;
    setErrorMsg('');
    if (amount <= 0) {
      amountInputRef.current?.focus();
      return;
    }
    if (needsNote) {
      setErrorMsg('اكتب البيان أو اختر طرفاً قبل تأكيد السند.');
      noteInputRef.current?.focus();
      return;
    }
    if (insufficientWallet) {
      setErrorMsg(`الرصيد المتاح في ${walletName} هو ${formatEGP(selectedWalletBalance)} فقط.`);
      return;
    }
    if (needsCustomCat) {
      setErrorMsg('يرجى كتابة اسم بند المصروف.');
      return;
    }
    if (walletConflict) {
      setErrorMsg(`طريقة الدفع «${paymentMethod}» لا تطابق الخزنة «${walletName}» (${walletConflict}). غيّر أحدهما قبل الحفظ.`);
      return;
    }

    setSaving(true);
    try {
      const fullNote = `${note.trim() || (direction === 'in' ? 'سند قبض' : 'سند صرف')} (${paymentMethod})`;
      if (selectedParty) {
        await collectCustomerPayment(selectedParty, amount, walletName, fullNote, direction, operationId.current(), targetInvoiceId || undefined, paymentMethod);
      } else {
        await addTransaction({
          type: direction === 'out' ? 'expense' : 'debt_payment',
          direction,
          walletName,
          amount,
          fee: 0,
          partyName: direction === 'out' ? effectiveExpenseCat || 'مصروف' : 'سند قبض عام',
          category: direction === 'out' ? effectiveExpenseCat || 'مصروف' : 'سند قبض بلا طرف',
          paymentMethod,
          note: fullNote,
        });
      }
      operationId.reset();
      resetForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ السند.');
      pushToast('تعذر حفظ السند، تحقق من البيانات وحاول مرة أخرى.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const cur = getActiveCurrencySymbol();
  const primaryBtnLabel = saving
    ? 'بيتحفظ...'
    : direction === 'in'
    ? excessIn > 0
      ? `تأكيد القبض + ${excessIn.toLocaleString('en-US')} ${cur} دفعة مقدمة`
      : 'تأكيد القبض'
    : excessOut > 0
    ? `تأكيد الصرف + ${excessOut.toLocaleString('en-US')} ${cur} رصيد للمورد`
    : 'تأكيد الصرف';

  return (
    <div dir="rtl" className="w-full px-4 pb-20 space-y-3">
      {/* Header (48px) */}
      <div className="flex items-center justify-between h-12 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <h1 className="text-[18px] font-black text-slate-900 dark:text-white flex items-center gap-2">
            {direction === 'in' ? (
              <ArrowDownLeft className="w-5 h-5 text-[#0f766e]" />
            ) : (
              <ArrowUpRight className="w-5 h-5 text-[#0f766e]" />
            )}
            <span>{direction === 'in' ? 'سند قبض' : 'سند صرف'}</span>
          </h1>
          <span className="text-xs font-mono text-slate-400">
            {direction === 'in' ? 'RCP-' : 'PAY-'}تلقائي
          </span>
        </div>
        <button
          type="button"
          onClick={resetForm}
          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>جديد</span>
        </button>
      </div>

      {/* 3-Column Full-Width Layout (No max-width) */}
      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start"
      >
        {/* Column 1: Fields (5 cols) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3.5">
          {/* 1. Direction Switch */}
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1.5">الاتجاه</label>
            <div className="grid grid-cols-2 gap-2 h-11">
              <button
                type="button"
                onClick={() => handleSwitchDirection('in')}
                className={`rounded-xl font-black text-sm transition flex items-center justify-center gap-1.5 ${
                  direction === 'in'
                    ? 'bg-[#0f766e] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>قبض (وارد للخزينة)</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchDirection('out')}
                className={`rounded-xl font-black text-sm transition flex items-center justify-center gap-1.5 ${
                  direction === 'out'
                    ? 'bg-[#0f766e] text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>صرف (خارج من الخزينة)</span>
              </button>
            </div>
          </div>

          {/* 2. Party (Optional) */}
          <div className="relative">
            <label className="block text-xs font-bold text-slate-500 mb-1.5">
              {direction === 'in' ? 'العميل (اختياري — اتركه فارغاً لسند قبض عام)' : 'المورد (اختياري — اتركه فارغاً لتسجيل مصروف)'}
            </label>
            {selectedParty ? (
              <div className="h-11 px-3 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-[#0f766e] flex items-center justify-between">
                <div className="min-w-0">
                  <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                    {selectedParty.name}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {selectedParty.balance > 0
                      ? `عليه ${formatEGP(selectedParty.balance)}`
                      : selectedParty.balance < 0
                      ? `له ${formatEGP(Math.abs(selectedParty.balance))}`
                      : 'الرصيد متزن (0)'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPartyId('');
                    setPartyQuery('');
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                  title="إزالة الطرف"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={partyQuery}
                  onFocus={() => setPartyOpen(true)}
                  onChange={(e) => {
                    setPartyQuery(e.target.value);
                    setPartyOpen(true);
                  }}
                  placeholder={direction === 'in' ? 'ابحث عن عميل بالاسم أو الموبايل...' : 'ابحث عن مورد بالاسم أو الموبايل...'}
                  className="w-full h-11 pr-9 pl-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold outline-none focus:border-[#0f766e]"
                />
                {partyOpen && filteredParties.length > 0 && (
                  <div className="absolute z-30 top-full mt-1 inset-x-0 max-h-56 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredParties.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setPartyId(c.id);
                          setPartyQuery(c.name);
                          setPartyOpen(false);
                        }}
                        className="w-full text-right px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between text-xs"
                      >
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white">{c.name}</div>
                          {c.phone && <div className="text-[11px] font-mono text-slate-400">{c.phone}</div>}
                        </div>
                        <span className="font-black text-slate-600 dark:text-slate-300">
                          {c.balance > 0 ? `عليه ${formatEGP(c.balance)}` : c.balance < 0 ? `له ${formatEGP(Math.abs(c.balance))}` : '0'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {partyClearedHint && (
              <p className="text-[11px] text-amber-600 font-bold mt-1">الطرف اتشال لأن الاتجاه اتغير</p>
            )}
            {selectedParty && openInvoices.length > 0 && (
              <div className="mt-2">
                <label className="block text-xs font-bold text-slate-500 mb-1.5">
                  سداد فاتورة محددة (اختياري)
                </label>
                <select
                  value={targetInvoiceId}
                  onChange={(e) => setTargetInvoiceId(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold outline-none focus:border-[#0f766e]"
                >
                  <option value="">الأقدم أولاً تلقائياً</option>
                  {openInvoices.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.refNo} — المستحق {formatEGP(inv.due)}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-400 mt-1">
                  الفاتورة المحددة تُسدد أولاً، وأي باقٍ يوزع على الأقدم فالأقدم ويظهر في السند.
                </p>
              </div>
            )}
          </div>

          {/* 3. Expense Category (ONLY in out + no party) */}
          {isExpenseMode && (
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1.5">بند المصروف</label>
              <select
                value={expenseCategory}
                onChange={(e) => setExpenseCategory(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold outline-none focus:border-[#0f766e]"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              {expenseCategory === 'أخرى' && (
                <input
                  type="text"
                  value={customExpenseCategory}
                  onChange={(e) => setCustomExpenseCategory(e.target.value)}
                  placeholder="اكتب اسم البند..."
                  className="mt-2 w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold outline-none focus:border-[#0f766e]"
                />
              )}
            </div>
          )}

          {/* 4. Payment Method */}
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1.5">طريقة الدفع</label>
            <div className="grid grid-cols-4 gap-1.5 h-11">
              {PAYMENT_METHODS.map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => setPaymentMethod(pm)}
                  className={`rounded-xl text-xs font-bold transition ${
                    paymentMethod === pm
                      ? 'bg-[#0f766e] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                  }`}
                >
                  {pm}
                </button>
              ))}
            </div>
          </div>

          {/* 5. Wallet */}
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1.5">الخزينة</label>
            <select
              value={walletName}
              onChange={(e) => {
                setWalletName(e.target.value);
                const implied = walletPaymentMethod(e.target.value);
                const match = implied
                  ? PAYMENT_METHODS.find((pm) => pm.replace(/[إأ]/g, 'ا') === implied.replace(/[إأ]/g, 'ا'))
                  : undefined;
                if (match) setPaymentMethod(match);
              }}
              className="w-full h-11 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold outline-none focus:border-[#0f766e]"
            >
              {activeWallets.map((w) => (
                <option key={w} value={w}>
                  {w} — الرصيد: {formatEGP(walletBalanceMap.get(w) ?? 0)}
                </option>
              ))}
            </select>
            {walletConflict && (
              <p className="text-[11px] text-rose-600 font-bold mt-1">
                تعارض: طريقة الدفع «{paymentMethod}» لا تطابق الخزنة «{walletName}» ({walletConflict}) — لن يُحفظ السند حتى يتطابقا.
              </p>
            )}
          </div>

          {/* 6. Statement (البيان) + 3 Quick Chips */}
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1.5">
              البيان {!selectedParty && <span className="text-rose-500">(إلزامي بدون طرف)</span>}
            </label>
            <input
              ref={noteInputRef}
              type="text"
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
              placeholder="اكتب وصف الحركة..."
              className="w-full h-11 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold outline-none focus:border-[#0f766e]"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setNote(chip)}
                  className="h-7 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-xs font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Column 2: Recent Vouchers (4 cols) */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="h-10 px-3.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-black text-slate-700 dark:text-slate-200">آخر السندات</span>
            <span className="text-[11px] font-bold text-slate-400">{recentVouchers.length} حركة</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[460px] overflow-y-auto">
            {recentVouchers.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 font-bold">لا توجد سندات مسجلة بعد</div>
            ) : (
              recentVouchers.map((t) => (
                <div
                  key={t.id}
                  className="h-12 px-3.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {t.partyName || t.category}
                    </div>
                    <div className="text-[10.5px] text-slate-400 truncate">
                      {t.refNo} · {formatDateTimeAr(t.createdAt)}
                      {Array.isArray(t.allocations) && t.allocations.length > 0
                        ? ` · فواتير: ${t.allocations.map((a) => `${a.refNo}:${formatEGP(a.amount)}`).join('، ')}`
                        : ''}
                      {t.unallocatedAmount ? ` · غير مخصص ${formatEGP(t.unallocatedAmount)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-black ${
                        t.direction === 'in' ? 'text-[#16a34a]' : 'text-[#dc2626]'
                      }`}
                    >
                      {t.direction === 'in' ? '+' : '-'}
                      {formatEGP(t.amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPrintTx(t)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-[#0f766e] hover:bg-teal-50 dark:hover:bg-teal-950/30"
                      title="اطبع تاني"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Column 3: Money Anchor (3 cols) */}
        <div className="lg:col-span-3 space-y-3">
          {selectedParty && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400">
                {direction === 'in' ? 'بطاقة العميل' : 'بطاقة المورد'}
              </div>
              <div className="text-sm font-black text-slate-900 dark:text-white">{selectedParty.name}</div>
              {selectedParty.phone && (
                <div className="text-xs font-mono text-slate-500">{selectedParty.phone}</div>
              )}
              <div className="pt-1 text-xs font-black text-[#0f766e]">
                الرصيد الحالي:{' '}
                {selectedParty.balance > 0
                  ? `عليه ${formatEGP(selectedParty.balance)}`
                  : selectedParty.balance < 0
                  ? `له ${formatEGP(Math.abs(selectedParty.balance))}`
                  : '0'}
              </div>
            </div>
          )}

          {/* Fixed Money Block (190px+) */}
          <div className="bg-[#f8fafc] dark:bg-slate-900 border-t-2 border-t-[#0f172a] dark:border-t-teal-500 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div>
              <div className="text-xs font-bold text-slate-500 mb-1">
                {direction === 'in' ? 'المبلغ المقبوض' : 'المبلغ المصروف'}
              </div>
              <div className="flex items-baseline gap-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 focus-within:border-[#0f766e]">
                <input
                  ref={amountInputRef}
                  type="number"
                  min={0}
                  step="any"
                  value={amountStr}
                  onChange={(e) => {
                    setAmountStr(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="0"
                  className="w-full bg-transparent text-[32px] leading-none font-black text-[#0f172a] dark:text-white outline-none font-mono"
                />
                <span className="text-sm font-bold text-slate-400 shrink-0">{cur}</span>
              </div>
            </div>

            {/* Balance / Warning Line */}
            {insufficientWallet ? (
              <div className="text-xs font-black text-[#dc2626]">
                الرصيد المتاح في الخزينة: {formatEGP(selectedWalletBalance)}
              </div>
            ) : excessIn > 0 ? (
              <div className="text-xs font-bold text-[#d97706]">
                أكبر من اللي عليه بـ {formatEGP(excessIn)}. هيبقوا دفعة مقدمة.
              </div>
            ) : excessOut > 0 ? (
              <div className="text-xs font-bold text-[#d97706]">
                أكبر من اللي ليه بـ {formatEGP(excessOut)}. هيبقوا رصيد ليه عندك.
              </div>
            ) : (
              <div className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                <span className="inline-flex items-center gap-1">
                  <Wallet className="w-3.5 h-3.5 text-[#0f766e]" />
                  <span>رصيد {walletName} بعد:</span>
                </span>
                <span className="font-black">
                  {formatEGP(
                    direction === 'in'
                      ? selectedWalletBalance + amount
                      : selectedWalletBalance - amount
                  )}
                </span>
              </div>
            )}

            {errorMsg && <div className="text-xs font-black text-[#dc2626]">{errorMsg}</div>}

            <button
              type="submit"
              disabled={!canSubmit}
              className="w-full h-14 rounded-xl bg-[#0f766e] hover:bg-[#0d645d] disabled:opacity-40 text-white font-black text-[17px] transition flex items-center justify-center gap-2 shadow-sm"
            >
              <span>{primaryBtnLabel}</span>
              <span className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-mono">Enter</span>
            </button>
          </div>
        </div>
      </form>

      {/* سجل آخر سندات القبض والصرف مع زر مشاركة وطباعة لكل سند */}
      {(() => {
        const voucherRows = transactions
          .filter(
            (t) =>
              t.type === 'debt_payment' ||
              t.type === 'expense' ||
              t.type === 'salary' ||
              t.type === 'transfer'
          )
          .slice(0, 30);
        if (voucherRows.length === 0) return null;
        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-800 dark:text-white">
                آخر سندات القبض والصرف ({voucherRows.length})
              </h3>
              <span className="text-[11px] font-bold text-slate-500">
                مشاركة (صورة / PDF / Excel / واتساب) أو طباعة
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-3 font-extrabold">النوع</th>
                    <th className="py-2 px-3 font-extrabold">الرقم</th>
                    <th className="py-2 px-3 font-extrabold">التاريخ</th>
                    <th className="py-2 px-3 font-extrabold">الطرف / البيان</th>
                    <th className="py-2 px-3 font-extrabold">الخزنة</th>
                    <th className="py-2 px-3 font-extrabold">المبلغ</th>
                    <th className="py-2 px-3 font-extrabold text-center">مشاركة / طباعة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {voucherRows.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-extrabold ${
                            tx.direction === 'in'
                              ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {tx.direction === 'in' ? 'سند قبض' : 'سند صرف'}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono font-bold whitespace-nowrap">{tx.refNo}</td>
                      <td className="py-2 px-3 text-slate-500 whitespace-nowrap font-mono text-[11px]">
                        {formatDateTimeAr(tx.createdAt)}
                      </td>
                      <td className="py-2 px-3 font-bold">
                        {tx.partyName || tx.category || '-'}
                        {tx.note ? <span className="text-slate-400 font-normal"> — {tx.note}</span> : null}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap font-bold text-slate-600 dark:text-slate-300">
                        {tx.walletName}
                      </td>
                      <td className="py-2 px-3 font-black whitespace-nowrap">
                        <span className={tx.direction === 'in' ? 'text-emerald-600' : 'text-rose-600'}>
                          {tx.direction === 'in' ? '+' : '-'} {formatEGP(tx.amount)}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setPrintTx(tx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0f766e] hover:bg-[#0d645d] text-white font-bold text-[11px]"
                        >
                          <Share2 className="w-3 h-3" />
                          <span>مشاركة / طباعة</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      <InvoicePrintModal
        transaction={printTx}
        onClose={() => setPrintTx(null)}
      />
    </div>
  );
}
