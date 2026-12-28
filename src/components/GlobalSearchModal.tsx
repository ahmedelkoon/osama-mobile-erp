import React, { useMemo, useState } from 'react';
import { Package, Receipt, Search, Users, Wrench, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatEGP } from '../utils/format';
import { BarcodeScanButton } from './BarcodeScannerModal';
import type { NavSection } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  onNavigate: (s: NavSection) => void;
}

export function GlobalSearchModal({ open, onClose, onNavigate }: Props) {
  const { products, customers, repairs, sales, installments } = useStore();
  const [q, setQ] = useState('');

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return null;
    return {
      products: products
        .filter(
          (p) =>
            p.name.toLowerCase().includes(term) ||
            p.sku.toLowerCase().includes(term) ||
            p.imei.toLowerCase().includes(term) ||
            (p.alternatives || '').toLowerCase().includes(term) ||
            p.category.toLowerCase().includes(term)
        )
        .slice(0, 6),
      repairs: repairs
        .filter(
          (r) =>
            r.ticketNo.toLowerCase().includes(term) ||
            r.customerName.toLowerCase().includes(term) ||
            r.customerPhone.includes(term) ||
            r.imei.toLowerCase().includes(term) ||
            r.deviceModel.toLowerCase().includes(term)
        )
        .slice(0, 5),
      customers: customers
        .filter((c) => c.name.toLowerCase().includes(term) || c.phone.includes(term))
        .slice(0, 5),
      sales: sales
        .filter(
          (s) =>
            s.invoiceNo.toLowerCase().includes(term) ||
            s.customerName.toLowerCase().includes(term) ||
            s.itemsSummary.toLowerCase().includes(term)
        )
        .slice(0, 5),
      installments: installments
        .filter(
          (i) =>
            i.contractNo.toLowerCase().includes(term) ||
            i.customerName.toLowerCase().includes(term) ||
            i.imei.toLowerCase().includes(term) ||
            i.deviceName.toLowerCase().includes(term)
        )
        .slice(0, 4),
    };
  }, [q, products, customers, repairs, sales, installments]);

  if (!open) return null;

  const jump = (s: NavSection) => {
    onNavigate(s);
    onClose();
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-start justify-center pt-10 sm:pt-16 px-3 sm:px-4 bg-slate-950/70 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2 px-3.5 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-5 h-5 text-cyan-500 shrink-0" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ابحث باسم الصنف، كود، IMEI، تذكرة صيانة، عميل، أو فاتورة..."
            className="flex-1 min-w-0 bg-transparent text-sm outline-none text-slate-900 dark:text-white placeholder:text-slate-400"
          />
          <BarcodeScanButton
            onScan={(code) => setQ(code)}
            title="مسح باركود أو IMEI بالكاميرا"
            className="p-2 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-600 dark:text-emerald-400 shrink-0 transition"
          />
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-4 space-y-4">
          {!results ? (
            <div className="text-center py-8 text-xs text-slate-500 space-y-2">
              <p className="font-bold text-slate-700 dark:text-slate-300">
                بحث فوري عبر كل أقسام النظام (بما في ذلك تتبع IMEI الكامل)
              </p>
              <p>جرّب كتابة: هاوس، iPhone، 010، R-2612، أو أي رقم IMEI</p>
            </div>
          ) : (
            <>
              {results.products.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold text-cyan-500 mb-2 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5" /> المخزون ({results.products.length})
                  </div>
                  <div className="space-y-1.5">
                    {results.products.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => jump('inventory')}
                        className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-cyan-500/10 text-right transition"
                      >
                        <div>
                          <div className="text-xs font-bold">{p.name}</div>
                          <div className="text-[11px] text-slate-500">
                            كود: {p.sku} • {p.category} {p.imei ? `• IMEI: ${p.imei}` : ''}
                          </div>
                        </div>
                        <div className="text-left">
                          <div className="text-xs font-extrabold text-cyan-600 dark:text-cyan-400">
                            {formatEGP(p.retailPrice)}
                          </div>
                          <div className="text-[10px] text-slate-500">المتاح: {p.qty}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.repairs.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold text-violet-500 mb-2 flex items-center gap-1.5">
                    <Wrench className="w-3.5 h-3.5" /> تذاكر الصيانة ({results.repairs.length})
                  </div>
                  <div className="space-y-1.5">
                    {results.repairs.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => jump('repairs')}
                        className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-violet-500/10 text-right transition"
                      >
                        <div>
                          <div className="text-xs font-bold">
                            {r.ticketNo} — {r.deviceBrand} {r.deviceModel}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            العميل: {r.customerName} ({r.customerPhone}) {r.imei ? `• IMEI: ${r.imei}` : ''}
                          </div>
                        </div>
                        <div className="text-xs font-bold text-emerald-500">{formatEGP(r.finalCost)}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.customers.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold text-emerald-500 mb-2 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" /> العملاء والموردين ({results.customers.length})
                  </div>
                  <div className="space-y-1.5">
                    {results.customers.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => jump('customers')}
                        className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-emerald-500/10 text-right transition"
                      >
                        <div>
                          <div className="text-xs font-bold flex items-center gap-2">
                            {c.name}
                            {c.blacklisted && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-500 text-[10px]">
                                بلاك ليست
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">{c.phone || 'بدون هاتف'}</div>
                        </div>
                        <div className="text-xs font-bold">{formatEGP(c.balance)}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.sales.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold text-amber-500 mb-2 flex items-center gap-1.5">
                    <Receipt className="w-3.5 h-3.5" /> الفواتير ({results.sales.length})
                  </div>
                  <div className="space-y-1.5">
                    {results.sales.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => jump('sales')}
                        className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-amber-500/10 text-right transition"
                      >
                        <div>
                          <div className="text-xs font-bold">
                            {s.invoiceNo} — {s.customerName}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-md">{s.itemsSummary}</div>
                        </div>
                        <div className="text-xs font-bold text-cyan-500">{formatEGP(s.total)}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.products.length === 0 &&
                results.repairs.length === 0 &&
                results.customers.length === 0 &&
                results.sales.length === 0 &&
                results.installments.length === 0 && (
                  <div className="text-center py-8 text-xs text-slate-400">
                    لا توجد نتائج مطابقة للبحث «{q}»
                  </div>
                )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
