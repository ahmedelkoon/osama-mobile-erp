import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarClock,
  Compass,
  Package,
  Receipt,
  Search,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatEGP } from '../utils/format';
import { BarcodeScanButton } from './BarcodeScannerModal';
import type { NavSection } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  onNavigate: (s: NavSection) => void;
}

const SCREEN_ACTIONS: { id: NavSection; label: string; keywords: string }[] = [
  { id: 'dashboard', label: 'الرئيسية', keywords: 'رئيسية لوحة dashboard home' },
  { id: 'pos', label: 'نقطة البيع (POS)', keywords: 'بيع كاشير فاتورة pos sale' },
  { id: 'sale_return', label: 'مرتجع البيع', keywords: 'مرتجع بيع استرجاع return' },
  { id: 'purchase', label: 'فاتورة الشراء', keywords: 'شراء توريد purchase' },
  { id: 'purchase_return', label: 'مرتجع الشراء', keywords: 'مرتجع شراء مورد' },
  { id: 'repairs', label: 'مركز الصيانة', keywords: 'صيانة تذكرة جهاز عطل repair' },
  { id: 'transfers', label: 'التحويلات والخزينة', keywords: 'خزينة خزائن تحويل محفظة treasury' },
  { id: 'installments', label: 'الأقساط والعقود', keywords: 'قسط أقساط عقد installment' },
  { id: 'inventory', label: 'المخازن والنواقص', keywords: 'مخزون بضاعة صنف أصناف نواقص inventory' },
  { id: 'sales', label: 'الفواتير والمراجعة', keywords: 'فواتير مبيعات مشتريات جرد invoices' },
  { id: 'customers', label: 'العملاء والموردين', keywords: 'عملاء موردين حسابات ديون customers' },
  { id: 'storefront', label: 'ستور المحل أونلاين', keywords: 'متجر ستور أونلاين storefront' },
  { id: 'staff', label: 'الموظفين والعمولات', keywords: 'موظفين عمولات رواتب staff' },
  { id: 'reports', label: 'التقارير والتحليلات', keywords: 'تقارير أرباح ضريبة يومية reports' },
  { id: 'settings', label: 'الإعدادات والسياسات', keywords: 'إعدادات خزائن صلاحيات نسخة احتياطي settings' },
];

interface FlatItem {
  key: string;
  target: NavSection;
}

export function GlobalSearchModal({ open, onClose, onNavigate }: Props) {
  const { products, customers, repairs, sales, installments, allowedTabs } = useStore();
  const [q, setQ] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const visibleScreens = useMemo(
    () => SCREEN_ACTIONS.filter((s) => allowedTabs.includes(s.id)),
    [allowedTabs]
  );

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return null;
    return {
      screens: visibleScreens.filter(
        (s) =>
          s.label.toLowerCase().includes(term) ||
          s.keywords.toLowerCase().includes(term)
      ),
      products: allowedTabs.includes('inventory') || allowedTabs.includes('pos')
        ? products
            .filter(
              (p) =>
                p.name.toLowerCase().includes(term) ||
                p.sku.toLowerCase().includes(term) ||
                (p.barcode2 || '').toLowerCase().includes(term) ||
                p.imei.toLowerCase().includes(term) ||
                (p.alternatives || '').toLowerCase().includes(term) ||
                p.category.toLowerCase().includes(term)
            )
            .slice(0, 6)
        : [],
      repairs: allowedTabs.includes('repairs')
        ? repairs
            .filter(
              (r) =>
                r.ticketNo.toLowerCase().includes(term) ||
                r.customerName.toLowerCase().includes(term) ||
                r.customerPhone.includes(term) ||
                r.imei.toLowerCase().includes(term) ||
                r.deviceModel.toLowerCase().includes(term)
            )
            .slice(0, 5)
        : [],
      customers: allowedTabs.includes('customers')
        ? customers
            .filter((c) => c.name.toLowerCase().includes(term) || c.phone.includes(term))
            .slice(0, 5)
        : [],
      sales: allowedTabs.includes('sales')
        ? sales
            .filter(
              (s) =>
                s.invoiceNo.toLowerCase().includes(term) ||
                s.customerName.toLowerCase().includes(term) ||
                s.itemsSummary.toLowerCase().includes(term)
            )
            .slice(0, 5)
        : [],
      installments: allowedTabs.includes('installments')
        ? installments
            .filter(
              (i) =>
                i.contractNo.toLowerCase().includes(term) ||
                i.customerName.toLowerCase().includes(term) ||
                i.imei.toLowerCase().includes(term) ||
                i.deviceName.toLowerCase().includes(term)
            )
            .slice(0, 4)
        : [],
    };
  }, [q, visibleScreens, allowedTabs, products, customers, repairs, sales, installments]);

  const flatItems = useMemo<FlatItem[]>(() => {
    if (!results) return visibleScreens.slice(0, 6).map((s) => ({ key: `scr-${s.id}`, target: s.id }));
    return [
      ...results.screens.map((s) => ({ key: `scr-${s.id}`, target: s.id })),
      ...results.products.map((p) => ({ key: `prd-${p.id}`, target: 'inventory' as NavSection })),
      ...results.repairs.map((r) => ({ key: `rep-${r.id}`, target: 'repairs' as NavSection })),
      ...results.customers.map((c) => ({ key: `cus-${c.id}`, target: 'customers' as NavSection })),
      ...results.sales.map((s) => ({ key: `sal-${s.id}`, target: 'sales' as NavSection })),
      ...results.installments.map((i) => ({ key: `ins-${i.id}`, target: 'installments' as NavSection })),
    ];
  }, [results, visibleScreens]);

  useEffect(() => {
    setActiveIdx(0);
  }, [q, open]);

  if (!open) return null;

  const jump = (s: NavSection) => {
    onNavigate(s);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (flatItems.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const targetItem = flatItems[activeIdx];
      if (targetItem) jump(targetItem.target);
    }
  };

  const isHighlighted = (key: string) => flatItems[activeIdx]?.key === key;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center pt-10 sm:pt-16 px-3 sm:px-4 bg-slate-950/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-3.5 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-5 h-5 text-cyan-500 shrink-0" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="ابحث عن شاشة، صنف، باركود، IMEI، تذكرة صيانة، عميل، أو فاتورة..."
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
            title="إغلاق (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-4 space-y-4">
          {!results ? (
            <div className="space-y-3">
              <div className="text-[11px] font-bold text-slate-500 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-cyan-500" /> انتقال سريع للشاشات المسموحة لك
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {visibleScreens.slice(0, 6).map((s) => (
                  <button
                    key={s.id}
                    onClick={() => jump(s.id)}
                    className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold text-right transition ${
                      isHighlighted(`scr-${s.id}`)
                        ? 'bg-cyan-600 text-white shadow'
                        : 'bg-slate-50 dark:bg-slate-800/70 hover:bg-cyan-500/10'
                    }`}
                  >
                    <span className="truncate">{s.label}</span>
                    <ArrowLeftRight className="w-3 h-3 opacity-60 shrink-0" />
                  </button>
                ))}
              </div>
              <p className="text-center text-[11px] text-slate-400">
                استخدم الأسهم ↑↓ للتنقل و Enter لفتح النتيجة المظللة • Esc للإغلاق
              </p>
            </div>
          ) : (
            <>
              {results.screens.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold text-sky-500 mb-2 flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5" /> الشاشات ({results.screens.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {results.screens.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => jump(s.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                          isHighlighted(`scr-${s.id}`)
                            ? 'bg-sky-600 text-white shadow'
                            : 'bg-slate-100 dark:bg-slate-800 hover:bg-sky-500/15'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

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
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl text-right transition ${
                          isHighlighted(`prd-${p.id}`)
                            ? 'bg-cyan-500/15 ring-1 ring-cyan-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-cyan-500/10'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-bold">{p.name}</div>
                          <div className="text-[11px] text-slate-500">
                            رقم: {p.sku}
                            {p.barcode2 ? ` • باركود: ${p.barcode2}` : ''} • {p.category}
                            {p.imei ? ` • IMEI: ${p.imei}` : ''}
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
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl text-right transition ${
                          isHighlighted(`rep-${r.id}`)
                            ? 'bg-violet-500/15 ring-1 ring-violet-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-violet-500/10'
                        }`}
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
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl text-right transition ${
                          isHighlighted(`cus-${c.id}`)
                            ? 'bg-emerald-500/15 ring-1 ring-emerald-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-emerald-500/10'
                        }`}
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
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl text-right transition ${
                          isHighlighted(`sal-${s.id}`)
                            ? 'bg-amber-500/15 ring-1 ring-amber-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-amber-500/10'
                        }`}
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

              {results.installments.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold text-indigo-500 mb-2 flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5" /> الأقساط والعقود ({results.installments.length})
                  </div>
                  <div className="space-y-1.5">
                    {results.installments.map((i) => (
                      <button
                        key={i.id}
                        onClick={() => jump('installments')}
                        className={`w-full flex items-center justify-between p-2.5 rounded-xl text-right transition ${
                          isHighlighted(`ins-${i.id}`)
                            ? 'bg-indigo-500/15 ring-1 ring-indigo-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-indigo-500/10'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-bold">
                            {i.contractNo} — {i.customerName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {i.deviceName} {i.imei ? `• IMEI: ${i.imei}` : ''}
                          </div>
                        </div>
                        <div className="text-left">
                          <div className="text-xs font-bold text-indigo-500">{formatEGP(i.monthlyAmount)}/شهر</div>
                          <div className="text-[10px] text-slate-500">
                            متبقي {Math.max(0, i.months - i.paidMonths)} من {i.months} قسط
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {flatItems.length === 0 && (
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
