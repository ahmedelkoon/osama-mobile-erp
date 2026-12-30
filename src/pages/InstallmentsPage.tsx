import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calculator, CalendarClock, CheckCircle2, Printer, Share2, Wallet } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { addMonthsClamped, computeInstallmentFinancedTotal, formatEGP, toCairoDateKey } from '../utils/format';
import { ProductPickerField } from '../components/ProductPickerModal';
import { InvoicePrintModal } from '../components/InvoicePrintModal';
import type { InstallmentContract } from '../types';

export function InstallmentsPage() {
  const {
    products,
    customers,
    installments,
    activeWallets,
    isOwner,
    currentAppUser,
    createInstallment,
    payInstallmentMonth,
    pushToast,
  } = useStore();

  const canCreateInstallment = isOwner
    ? true
    : currentAppUser?.perms?.createInstallment !== false;
  const canCollectInstallment = isOwner
    ? true
    : currentAppUser?.perms?.collectInstallment !== false;
  const canViewDueAndOverdue = isOwner
    ? true
    : currentAppUser?.perms?.installments_dueAndOverdue !== false;

  const [onlyDueFilter, setOnlyDueFilter] = useState(false);
  const [printContract, setPrintContract] = useState<InstallmentContract | null>(null);
  const [collectingId, setCollectingId] = useState<string | null>(null);

  const [productId, setProductId] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [imei, setImei] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [devicePrice, setDevicePrice] = useState(25000);
  const [discount, setDiscount] = useState(0);
  const [downPayment, setDownPayment] = useState(5000);
  const [months, setMonths] = useState(12);
  const [annualRate, setAnnualRate] = useState(24);
  const [adminFee, setAdminFee] = useState(300);
  const [lateFeePerDay, setLateFeePerDay] = useState(20);
  const [walletName, setWalletName] = useState<string>(activeWallets[0] || 'خزينة المحل');

  useEffect(() => {
    if (activeWallets.length > 0 && !activeWallets.includes(walletName)) {
      setWalletName(activeWallets[0]);
    }
  }, [activeWallets, walletName]);
  const [firstDueDate, setFirstDueDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return d.toISOString().slice(0, 10);
  });

  const selectedCustomer = customers.find((c) => c.id === customerId);
  const devices = products.filter((p) => p.warehouse === 'devices' && p.qty > 0);

  const calc = useMemo(() => {
    const netPrice = Math.max(0, devicePrice - discount);
    const financed = Math.max(0, netPrice - downPayment);
    const totalInterest = Math.round(financed * (annualRate / 100) * (months / 12));
    const totalFinancedWithInterest = financed + totalInterest;
    const monthly = months > 0 ? Math.ceil(totalFinancedWithInterest / months) : 0;
    const totalPayable = downPayment + adminFee + totalFinancedWithInterest;

    const schedule = Array.from({ length: Math.min(months, 24) }, (_, idx) => {
      // Clamp to month end (31 Jan + 1 month = 28/29 Feb, never 3 Mar),
      // and let the last installment absorb the rounding difference so
      // the schedule sums exactly to the financed total.
      const isLast = idx === Math.min(months, 24) - 1;
      return {
        num: idx + 1,
        due: addMonthsClamped(firstDueDate || new Date().toISOString(), idx).slice(0, 10),
        amount: isLast
          ? Math.max(0, totalFinancedWithInterest - monthly * (Math.min(months, 24) - 1))
          : monthly,
      };
    });
    return { financed, totalInterest, monthly, totalPayable, schedule };
  }, [devicePrice, discount, downPayment, months, annualRate, adminFee, firstDueDate]);

  const handleSelectDevice = (id: string) => {
    setProductId(id);
    const dev = products.find((d) => d.id === id);
    if (dev) {
      setDeviceName(dev.name);
      setImei(dev.imei);
      setDevicePrice(dev.retailPrice);
      setDownPayment(Math.round(dev.retailPrice * 0.2));
    }
  };

  const handleSelectCustomer = (id: string) => {
    setCustomerId(id);
    const c = customers.find((x) => x.id === id);
    if (c) {
      setCustomerName(c.name);
      setCustomerPhone(c.phone);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreateInstallment) {
      pushToast('صلاحية حسابك لا تسمح بإنشاء عقود تقسيط جديدة', 'error');
      return;
    }
    if (selectedCustomer?.blacklisted) {
      pushToast('مرفوض: العميل مدرج في قائمة البلاك ليست ولا يمكن فتح عقد تقسيط له!', 'error');
      return;
    }
    if (!deviceName.trim() || !customerName.trim()) {
      pushToast('أدخل اسم الجهاز واسم العميل أولاً', 'warning');
      return;
    }
    await createInstallment(
      {
        customerId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        deviceName: deviceName.trim(),
        imei: imei.trim(),
        devicePrice,
        discount,
        downPayment,
        months,
        annualRate,
        adminFee,
        lateFeePerDay,
        monthlyAmount: calc.monthly,
        totalPayable: calc.totalPayable,
        paidMonths: 0,
        nextDueDate: firstDueDate,
        status: 'active',
      },
      walletName,
      productId || undefined
    );
    setProductId('');
    setDeviceName('');
    setImei('');
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Contract Form */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-7 bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs"
        >
          <div className="flex items-center gap-2 font-extrabold text-sm pb-3 border-b border-slate-200 dark:border-slate-800">
            <CalendarClock className="w-5 h-5 text-cyan-500" />
            <span>إنشاء عقد تقسيط جديد</span>
          </div>

          {selectedCustomer?.blacklisted && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-500 font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>تنبيه أمني: هذا العميل في البلاك ليست ({selectedCustomer.blacklistReason || 'متعثر سابقاً'})!</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-bold mb-1">اختر جهازاً من المخزن (قائمة + بحث بالأعمدة)</label>
              <ProductPickerField
                value={productId}
                onChange={(p) => handleSelectDevice(p ? p.id : '')}
                onlyInStock={true}
                allowServices={false}
                defaultWarehouse="devices"
                placeholder="— اختر جهازاً من المخزن أو اكتب اسمه يدوياً —"
                modalTitle="اختيار جهاز للتقسيط من المخزن (بحث بالأعمدة)"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">اسم الجهاز *</label>
              <input
                required
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="مثال: iPhone 15 Pro Max"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </div>

            <div>
              <label className="block font-bold mb-1">IMEI / السيريال</label>
              <input
                value={imei}
                onChange={(e) => setImei(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">اختر عميلاً مسجلاً</label>
              <select
                value={customerId}
                onChange={(e) => handleSelectCustomer(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                <option value="">— عميل جديد —</option>
                {customers
                  .filter((c) => c.kind === 'customer')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.blacklisted ? '⛔ بلاك ليست' : ''}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block font-bold mb-1">اسم العميل *</label>
              <input
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">رقم موبايل العميل</label>
              <input
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </div>

            <div>
              <label className="block font-bold mb-1">سعر الجهاز (ج.م)</label>
              <input
                type="number"
                value={devicePrice}
                onChange={(e) => setDevicePrice(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">خصم (اختياري)</label>
              <input
                type="number"
                value={discount}
                onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold">المقدم (الدفعة الأولى)</label>
                <div className="flex gap-1.5">
                  {[0, 10, 20, 30, 50].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setDownPayment(Math.round((devicePrice - discount) * (pct / 100)))}
                      className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/20 text-[10px] font-bold"
                    >
                      {pct === 0 ? 'بدون' : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                value={downPayment}
                onChange={(e) => setDownPayment(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              />
            </div>

            <div>
              <label className="block font-bold mb-1">عدد الشهور</label>
              <select
                value={months}
                onChange={(e) => setMonths(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              >
                {[3, 6, 9, 12, 18, 24].map((m) => (
                  <option key={m} value={m}>
                    {m} شهر
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">الفائدة السنوية %</label>
              <input
                type="number"
                value={annualRate}
                onChange={(e) => setAnnualRate(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">مصاريف إدارية (مقدماً)</label>
              <input
                type="number"
                value={adminFee}
                onChange={(e) => setAdminFee(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">غرامة تأخير / يوم</label>
              <input
                type="number"
                value={lateFeePerDay}
                onChange={(e) => setLateFeePerDay(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">تاريخ أول قسط</label>
              <input
                type="date"
                value={firstDueDate}
                onChange={(e) => setFirstDueDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">خزينة تحصيل المقدم</label>
              <select
                value={walletName}
                onChange={(e) => setWalletName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                {activeWallets.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-sm shadow-lg shadow-emerald-500/20"
          >
            تسجيل عقد التقسيط وتحصيل المقدم
          </button>
        </form>

        {/* Live Calculator & Schedule Preview */}
        <div className="xl:col-span-5 bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center gap-2 font-extrabold text-sm pb-3 border-b border-slate-200 dark:border-slate-800">
            <Calculator className="w-5 h-5 text-emerald-500" />
            <span>الحاسبة الفورية وجدول الأقساط</span>
          </div>

          <div className="space-y-2 text-xs p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60">
            <div className="flex justify-between">
              <span className="text-slate-500">المبلغ المموّل</span>
              <span className="font-bold">{formatEGP(calc.financed)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">إجمالي الفائدة</span>
              <span className="font-bold text-cyan-500">{formatEGP(calc.totalInterest)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">المصاريف الإدارية</span>
              <span className="font-bold">{formatEGP(adminFee)}</span>
            </div>
            <div className="flex justify-between items-center pt-2 border-t border-slate-200 dark:border-slate-700">
              <span className="font-extrabold">القسط الشهري</span>
              <span className="text-xl font-black text-emerald-500">{formatEGP(calc.monthly)}</span>
            </div>
            <div className="flex justify-between text-[11px] font-bold">
              <span>إجمالي ما يدفعه العميل</span>
              <span>{formatEGP(calc.totalPayable)}</span>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 sticky top-0">
                <tr>
                  <th className="p-2.5">#</th>
                  <th className="p-2.5">تاريخ الاستحقاق</th>
                  <th className="p-2.5">القسط</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {calc.schedule.map((row) => (
                  <tr key={row.num}>
                    <td className="p-2.5 font-bold">{row.num}</td>
                    <td className="p-2.5 font-mono">{row.due}</td>
                    <td className="p-2.5 font-extrabold text-cyan-600 dark:text-cyan-400">
                      {formatEGP(row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Active Contracts List */}
      <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-extrabold text-sm">العقود النشطة وسجل التحصيل ({installments.length})</h3>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
              <Wallet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>خزينة التحصيل:</span>
              <select
                value={walletName}
                onChange={(e) => setWalletName(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700/70 text-xs font-extrabold"
              >
                {activeWallets.map((w) => (
                  <option key={w} value={w}>{w}</option>
                ))}
              </select>
            </label>
            {canViewDueAndOverdue && (
              <button
                type="button"
                onClick={() => setOnlyDueFilter((v) => !v)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                  onlyDueFilter
                    ? 'bg-amber-600 text-white border-amber-500'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {onlyDueFilter ? '✓ عرض الأقساط المستحقة والمتأخرة فقط' : 'الأقساط المستحقة والمتأخرة'}
              </button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {installments
            .filter((c) => {
              if (!onlyDueFilter) return true;
              const todayIso = toCairoDateKey();
              return c.status !== 'completed' && (c.status === 'overdue' || (c.nextDueDate && c.nextDueDate <= todayIso));
            })
            .map((c) => {
            const pct = Math.round((c.paidMonths / Math.max(1, c.months)) * 100);
            const todayIso = toCairoDateKey();
            const isOverdue = c.status !== 'completed' && (c.status === 'overdue' || (c.nextDueDate && c.nextDueDate < todayIso));
            const financedTotal = computeInstallmentFinancedTotal(c.totalPayable, c.downPayment, c.adminFee);
            const remainingBalance = c.status === 'completed'
              ? 0
              : Math.max(0, Math.round(financedTotal - Math.max(0, c.paidMonths) * Math.max(0, Number(c.monthlyAmount) || 0)));
            const isFinal = c.paidMonths + 1 >= c.months;
            const nextCollectAmt = isFinal ? remainingBalance : Math.min(Number(c.monthlyAmount) || 0, remainingBalance || (Number(c.monthlyAmount) || 0));
            return (
              <div
                key={c.id}
                className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/70 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono text-cyan-500 font-bold">{c.contractNo}</div>
                    <div className="font-extrabold text-sm">{c.deviceName}</div>
                    <div className="text-xs text-slate-500">
                      العميل: {c.customerName} ({c.customerPhone || '—'})
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                      c.status === 'completed'
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : isOverdue
                        ? 'bg-rose-500/15 text-rose-500'
                        : 'bg-cyan-500/15 text-cyan-500'
                    }`}
                  >
                    {c.status === 'completed'
                      ? 'مكتمل السداد'
                      : isOverdue
                      ? `متأخر — استحقاق: ${c.nextDueDate}`
                      : `القسط القادم: ${c.nextDueDate}`}
                  </span>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] font-bold mb-1">
                    <span>
                      تم سداد {c.paidMonths} من {c.months} قسط ({pct}%)
                    </span>
                    <span className="text-emerald-500">
                      القسط: {formatEGP(c.monthlyAmount)} · المتبقي: {formatEGP(remainingBalance)}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div className="h-full bg-gradient-to-l from-cyan-500 to-emerald-500" style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {c.status !== 'completed' ? (
                    <button
                      disabled={collectingId === c.id}
                      onClick={async () => {
                        if (collectingId) return;
                        if (!canCollectInstallment) {
                          pushToast('صلاحية حسابك لا تسمح بسداد أو تحصيل الأقساط', 'error');
                          return;
                        }
                        const ok = window.confirm(
                          `تأكيد تحصيل القسط رقم ${c.paidMonths + 1} للعميل "${c.customerName}" بقيمة ${formatEGP(nextCollectAmt)} في خزينة "${walletName}"؟`
                        );
                        if (!ok) return;
                        setCollectingId(c.id);
                        try {
                          await payInstallmentMonth(c, walletName);
                        } finally {
                          setCollectingId(null);
                        }
                      }}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Wallet className="w-4 h-4" />
                      {collectingId === c.id
                        ? 'جاري التحصيل...'
                        : `تحصيل القسط رقم ${c.paidMonths + 1} (${formatEGP(nextCollectAmt)})`}
                    </button>
                  ) : (
                    <div className="flex-1 text-center text-xs font-bold text-emerald-500 flex items-center justify-center gap-1">
                      <CheckCircle2 className="w-4 h-4" /> تم سداد كامل العقد بنجاح
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setPrintContract(c)}
                    className="px-3 py-2 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 border border-sky-500/25 text-xs font-extrabold inline-flex items-center gap-1 shrink-0"
                    title="طباعة ومشاركة بيان العقد (صورة / PDF / إكسل / واتساب)"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <Printer className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
          {installments.length === 0 && (
            <div className="col-span-full text-center py-8 text-xs text-slate-400">
              لا توجد عقود تقسيط مسجلة بعد
            </div>
          )}
        </div>
      </div>
      <InvoicePrintModal installment={printContract} onClose={() => setPrintContract(null)} />
    </div>
  );
}
