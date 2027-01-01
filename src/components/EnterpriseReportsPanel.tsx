import React, { useMemo, useState } from 'react';
import { Clock, Download, Lock, PackageX, ShieldCheck, Unlock } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useStore } from '../context/StoreContext';
import { computeShiftExpectedCash, formatDateTimeAr, formatEGP } from '../utils/format';

export type EnterpriseReportKind = 'shifts' | 'aging' | 'dead_stock' | 'audit';

export function EnterpriseReportsPanel({ kind }: { kind: EnterpriseReportKind }) {
  const {
    shifts,
    auditLogs,
    customers,
    sales,
    products,
    transactions,
    activeWallets,
    isOwner,
    currentAppUser,
    openShift,
    closeShift,
  } = useStore();
  const canViewCosts = isOwner || currentAppUser?.role === 'manager' || currentAppUser?.canViewCosts === true;

  // --- Shift Closure state (م1) ---
  const [shiftWallet, setShiftWallet] = useState(activeWallets[0] || 'خزينة المحل');
  const [openingCash, setOpeningCash] = useState('0');
  const [shiftInputs, setShiftInputs] = useState<Record<string, { counted: string; reason: string }>>({});
  const [busy, setBusy] = useState(false);

  // --- Dead Stock state (م12) ---
  const [deadDays, setDeadDays] = useState<30 | 60 | 90 | 180>(90);

  const openShifts = useMemo(() => shifts.filter((s) => s.status === 'open'), [shifts]);
  const closedShifts = useMemo(
    () =>
      shifts
        .filter((s) => s.status === 'closed')
        .sort((a, b) => (b.closedAt || b.openedAt).localeCompare(a.closedAt || a.openedAt)),
    [shifts]
  );

  // --- Debt Aging (م2 — FIFO across unpaid completed/partial_returned invoices only) ---
  const agingRows = useMemo(() => {
    const nowMs = Date.now();
    const debtors = customers.filter((c) => c.kind === 'customer' && c.balance > 0);
    return debtors
      .map((c) => {
        const custSales = sales
          .filter(
            (s) =>
              s.customerId === c.id &&
              (s.status === 'completed' || s.status === 'partial_returned') &&
              s.paidAmount < s.total
          )
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt)); // FIFO: oldest unpaid first
        let rem = c.balance;
        let b0_30 = 0;
        let b31_60 = 0;
        let b61_90 = 0;
        let b90Plus = 0;
        let maxAgeDays = 0;
        for (const s of custSales) {
          if (rem <= 0) break;
          const unpaid = Math.min(rem, Math.max(0, s.total - s.paidAmount));
          const days = Math.max(0, Math.floor((nowMs - new Date(s.createdAt).getTime()) / 86400000));
          if (days > maxAgeDays) maxAgeDays = days;
          if (days <= 30) b0_30 += unpaid;
          else if (days <= 60) b31_60 += unpaid;
          else if (days <= 90) b61_90 += unpaid;
          else b90Plus += unpaid;
          rem -= unpaid;
        }
        if (rem > 0) {
          const fallbackDays = Math.max(0, Math.floor((nowMs - new Date(c.createdAt).getTime()) / 86400000));
          if (fallbackDays > maxAgeDays) maxAgeDays = fallbackDays;
          if (fallbackDays <= 30) b0_30 += rem;
          else if (fallbackDays <= 60) b31_60 += rem;
          else if (fallbackDays <= 90) b61_90 += rem;
          else b90Plus += rem;
        }
        return {
          id: c.id,
          name: c.name,
          phone: c.phone || '—',
          balance: c.balance,
          ageDays: maxAgeDays,
          b0_30: Math.round(b0_30 * 100) / 100,
          b31_60: Math.round(b31_60 * 100) / 100,
          b61_90: Math.round(b61_90 * 100) / 100,
          b90Plus: Math.round(b90Plus * 100) / 100,
        };
      })
      .sort((a, b) => b.balance - a.balance);
  }, [customers, sales]);

  const agingTotals = useMemo(
    () =>
      agingRows.reduce(
        (acc, r) => ({
          total: acc.total + r.balance,
          b0_30: acc.b0_30 + r.b0_30,
          b31_60: acc.b31_60 + r.b31_60,
          b61_90: acc.b61_90 + r.b61_90,
          b90Plus: acc.b90Plus + r.b90Plus,
        }),
        { total: 0, b0_30: 0, b31_60: 0, b61_90: 0, b90Plus: 0 }
      ),
    [agingRows]
  );

  // --- Dead Stock (م12) ---
  const deadStockData = useMemo(() => {
    const nowMs = Date.now();
    const cutoffMs = nowMs - deadDays * 86400000;
    const lastSaleByProd = new Map<string, number>();
    sales
      .filter((s) => s.status === 'completed' || s.status === 'partial_returned')
      .forEach((s) => {
        const t = new Date(s.createdAt).getTime();
        if (Number.isNaN(t)) return;
        (s.items || []).forEach((it) => {
          const prev = lastSaleByProd.get(it.productId) || 0;
          if (t > prev) lastSaleByProd.set(it.productId, t);
        });
      });

    const totalStockCapital = products.reduce(
      (sum, p) => sum + (!p.isService && !p.inactive ? Math.max(0, p.qty) * (p.costPrice || 0) : 0),
      0
    );

    const rows = products
      .filter((p) => !p.isService && !p.inactive && p.qty > 0)
      .filter((p) => {
        const last = lastSaleByProd.get(p.id);
        return !last || last < cutoffMs;
      })
      .map((p) => {
        const last = lastSaleByProd.get(p.id);
        const daysIdle = last ? Math.floor((nowMs - last) / 86400000) : null;
        const lockedValue = Math.round(p.qty * (p.costPrice || 0));
        return {
          id: p.id,
          name: p.name,
          sku: p.sku,
          category: p.category,
          qty: p.qty,
          costPrice: p.costPrice || 0,
          lockedValue,
          daysIdle,
        };
      })
      .sort((a, b) => b.lockedValue - a.lockedValue);

    const totalLocked = rows.reduce((s, r) => s + r.lockedValue, 0);
    const pct = totalStockCapital > 0 ? Math.round((totalLocked / totalStockCapital) * 1000) / 10 : 0;
    return { rows, totalLocked, pct };
  }, [products, sales, deadDays]);

  const exportSheet = (rows: Record<string, unknown>[], filename: string) => {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Report');
    XLSX.writeFile(wb, filename);
  };

  if (kind === 'shifts') {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Open New Shift */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-black flex items-center gap-2 text-[#0f766e]">
              <Unlock className="w-4 h-4" />
              <span>فتح وردية جديدة (م1)</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">الخزينة</label>
                <select
                  value={shiftWallet}
                  onChange={(e) => setShiftWallet(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold"
                >
                  {activeWallets.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">الرصيد الافتتاحي المعدود</label>
                <input
                  type="number"
                  min={0}
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-black font-mono"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await openShift(Number(openingCash) || 0, shiftWallet);
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-2 rounded-xl bg-[#0f766e] hover:bg-[#0d645d] text-white text-xs font-black disabled:opacity-50"
            >
              فتح الوردية الآن
            </button>
          </div>

          {/* Active Open Shifts -> Close */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-black flex items-center gap-2 text-amber-600">
              <Lock className="w-4 h-4" />
              <span>الورديات المفتوحة حالياً ({openShifts.length})</span>
            </h3>
            {openShifts.length === 0 ? (
              <div className="text-xs text-slate-400 font-bold py-4 text-center">لا توجد ورديات مفتوحة حالياً</div>
            ) : (
              openShifts.map((sh) => {
                const { expectedCash: expected } = computeShiftExpectedCash(
                  sh.openingCash,
                  sh.walletName,
                  sh.openedAt,
                  transactions
                );
                const shInput = shiftInputs[sh.id] || { counted: '', reason: '' };
                const countedNum = Number(shInput.counted) || 0;
                const previewDiff = Math.round((countedNum - expected) * 100) / 100;

                return (
                  <div key={sh.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                    <div className="flex items-center justify-between font-bold">
                      <span>{sh.walletName} — {sh.cashierName}</span>
                      <span className="text-slate-400">{formatDateTimeAr(sh.openedAt)}</span>
                    </div>
                    <div className="flex flex-wrap gap-3 font-black">
                      <span>افتتاحي: {formatEGP(sh.openingCash)}</span>
                      <span className="text-[#0f766e]">المتوقع الآن: {formatEGP(expected)}</span>
                      {shInput.counted !== '' && (
                        <span className={previewDiff === 0 ? 'text-emerald-600' : 'text-rose-600'}>
                          الفرق: {previewDiff > 0 ? '+' : ''}{formatEGP(previewDiff)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="number"
                        min={0}
                        placeholder="النقد المعدود فعلياً"
                        value={shInput.counted}
                        onChange={(e) =>
                          setShiftInputs((prev) => ({
                            ...prev,
                            [sh.id]: { ...shInput, counted: e.target.value },
                          }))
                        }
                        className="h-9 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-black font-mono"
                      />
                      <input
                        type="text"
                        placeholder="سبب الفرق (إلزامي لو > 5)"
                        value={shInput.reason}
                        onChange={(e) =>
                          setShiftInputs((prev) => ({
                            ...prev,
                            [sh.id]: { ...shInput, reason: e.target.value },
                          }))
                        }
                        className="h-9 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                      />
                      <button
                        type="button"
                        disabled={busy || shInput.counted === ''}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            const ok = await closeShift(sh, Number(shInput.counted) || 0, shInput.reason);
                            if (ok) {
                              setShiftInputs((prev) => {
                                const next = { ...prev };
                                delete next[sh.id];
                                return next;
                              });
                            }
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="h-9 rounded-lg bg-[#0f766e] hover:bg-[#0d645d] text-white font-black disabled:opacity-40"
                      >
                        إقفال الوردية
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Closed Shifts History */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
          <h3 className="text-sm font-black">سجل فروق الورديات المغلقة ({closedShifts.length})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold">
                <tr>
                  <th className="p-2">التاريخ</th>
                  <th className="p-2">الموظف</th>
                  <th className="p-2">الخزينة</th>
                  <th className="p-2">المتوقع</th>
                  <th className="p-2">المعدود</th>
                  <th className="p-2">الفرق</th>
                  <th className="p-2">السبب</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {closedShifts.map((s) => (
                  <tr key={s.id}>
                    <td className="p-2 text-slate-500">{formatDateTimeAr(s.closedAt || s.openedAt)}</td>
                    <td className="p-2 font-bold">{s.cashierName}</td>
                    <td className="p-2">{s.walletName}</td>
                    <td className="p-2 font-mono font-bold">{formatEGP(s.expectedCash)}</td>
                    <td className="p-2 font-mono font-bold">{formatEGP(s.countedCash)}</td>
                    <td className={`p-2 font-mono font-black ${s.diff === 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {s.diff > 0 ? '+' : ''}{formatEGP(s.diff)}
                    </td>
                    <td className="p-2 text-slate-500">{s.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'aging') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 flex-1">
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 font-bold">إجمالي المديونيات</div>
              <div className="text-base font-black text-[#0f766e]">{formatEGP(agingTotals.total)}</div>
            </div>
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 font-bold">0 – 30 يوم</div>
              <div className="text-base font-black text-emerald-600">{formatEGP(agingTotals.b0_30)}</div>
            </div>
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 font-bold">31 – 60 يوم</div>
              <div className="text-base font-black text-amber-600">{formatEGP(agingTotals.b31_60)}</div>
            </div>
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 font-bold">61 – 90 يوم</div>
              <div className="text-base font-black text-orange-600">{formatEGP(agingTotals.b61_90)}</div>
            </div>
            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 font-bold">أكثر من 90 يوم</div>
              <div className="text-base font-black text-rose-600">{formatEGP(agingTotals.b90Plus)}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              exportSheet(
                agingRows.map((r) => ({
                  العميل: r.name,
                  الموبايل: r.phone,
                  الرصيد: r.balance,
                  'عمر الدين (يوم)': r.ageDays,
                  '0-30': r.b0_30,
                  '31-60': r.b31_60,
                  '61-90': r.b61_90,
                  '90+': r.b90Plus,
                })),
                'debt-aging.xlsx'
              )
            }
            className="px-3.5 py-2 rounded-xl bg-[#0f766e] text-white text-xs font-black inline-flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" />
            <span>تصدير Excel</span>
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold">
              <tr>
                <th className="p-2">العميل</th>
                <th className="p-2">الموبايل</th>
                <th className="p-2">عمر الدين</th>
                <th className="p-2">0–30</th>
                <th className="p-2">31–60</th>
                <th className="p-2">61–90</th>
                <th className="p-2">90+</th>
                <th className="p-2">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {agingRows.map((r) => (
                <tr key={r.id}>
                  <td className="p-2 font-bold">{r.name}</td>
                  <td className="p-2 font-mono text-slate-500">{r.phone}</td>
                  <td className="p-2 font-bold">{r.ageDays} يوم</td>
                  <td className="p-2 font-mono">{r.b0_30 ? formatEGP(r.b0_30) : '—'}</td>
                  <td className="p-2 font-mono">{r.b31_60 ? formatEGP(r.b31_60) : '—'}</td>
                  <td className="p-2 font-mono">{r.b61_90 ? formatEGP(r.b61_90) : '—'}</td>
                  <td className="p-2 font-mono text-rose-600 font-black">{r.b90Plus ? formatEGP(r.b90Plus) : '—'}</td>
                  <td className="p-2 font-mono font-black">{formatEGP(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (kind === 'dead_stock') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageX className="w-5 h-5 text-violet-600" />
            <span className="text-sm font-black">الأصناف الراكدة بدون بيع منذ:</span>
            {([30, 60, 90, 180] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDeadDays(d)}
                className={`px-3 py-1.5 rounded-lg text-xs font-black ${
                  deadDays === d
                    ? 'bg-[#0f766e] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {d} يوم
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {canViewCosts && (
              <div className="text-xs font-black text-rose-600">
                رأس المال المعلق: {formatEGP(deadStockData.totalLocked)} ({deadStockData.pct}% من المخزون)
              </div>
            )}
            <button
              type="button"
              onClick={() =>
                exportSheet(
                  deadStockData.rows.map((r) => ({
                    الصنف: r.name,
                    الكود: r.sku,
                    التصنيف: r.category,
                    المتاح: r.qty,
                    ...(canViewCosts
                      ? {
                          التكلفة: r.costPrice,
                          'قيمة رأس المال المعلق': r.lockedValue,
                        }
                      : {}),
                    'أيام الركود': r.daysIdle ?? 'لم يُبع أبداً',
                  })),
                  `dead-stock-${deadDays}d.xlsx`
                )
              }
              className="px-3.5 py-2 rounded-xl bg-[#0f766e] text-white text-xs font-black inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              <span>تصدير Excel</span>
            </button>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold">
              <tr>
                <th className="p-2">الصنف</th>
                <th className="p-2">التصنيف</th>
                <th className="p-2">المتاح</th>
                {canViewCosts && <th className="p-2">التكلفة</th>}
                {canViewCosts && <th className="p-2">رأس المال المعلق</th>}
                <th className="p-2">مدة الركود</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {deadStockData.rows.map((r) => (
                <tr key={r.id}>
                  <td className="p-2 font-bold">{r.name}</td>
                  <td className="p-2 text-slate-500">{r.category}</td>
                  <td className="p-2 font-mono font-bold tabular-nums">{r.qty}</td>
                  {canViewCosts && <td className="p-2 font-mono tabular-nums">{formatEGP(r.costPrice)}</td>}
                  {canViewCosts && <td className="p-2 font-mono font-black text-rose-600 tabular-nums">{formatEGP(r.lockedValue)}</td>}
                  <td className="p-2 text-slate-500">
                    {r.daysIdle !== null ? `${r.daysIdle} يوم` : 'لم يُبع من قبل'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // kind === 'audit' (م8)
  return (
    <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-black flex items-center gap-2 text-[#0f766e]">
          <ShieldCheck className="w-4 h-4" />
          <span>سجل التدقيق غير القابل للحذف أو التعديل ({auditLogs.length})</span>
        </h3>
        <span className="text-[11px] font-bold text-slate-400 inline-flex items-center gap-1">
          <Clock className="w-3.5 h-3.5" />
          <span>محمي في Firestore Rules</span>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-100 dark:bg-slate-800 text-slate-500 font-bold">
            <tr>
              <th className="p-2">الوقت</th>
              <th className="p-2">المستخدم</th>
              <th className="p-2">الإجراء</th>
              <th className="p-2">المرجع</th>
              <th className="p-2">قبل</th>
              <th className="p-2">بعد</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {auditLogs.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-slate-400 font-bold">
                  لا توجد أحداث مسجلة في سجل التدقيق بعد
                </td>
              </tr>
            ) : (
              auditLogs.slice(0, 100).map((log) => (
                <tr key={log.id}>
                  <td className="p-2 text-slate-500 whitespace-nowrap">{formatDateTimeAr(log.createdAt)}</td>
                  <td className="p-2 font-bold">{log.actorName}</td>
                  <td className="p-2 font-black text-[#0f766e]">{log.action}</td>
                  <td className="p-2 font-mono">{log.entityRef}</td>
                  <td className="p-2 text-slate-500">{log.beforeSummary || '—'}</td>
                  <td className="p-2 font-semibold">{log.afterSummary || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
