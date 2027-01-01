import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  RotateCcw,
  ShoppingBag,
  CheckCircle2,
  Wallet,
  FileText,
  Printer,
  Package,
  FileSpreadsheet,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { CustomerSearchPicker } from '../components/CustomerSearchPicker';
import { InvoicePrintModal } from '../components/InvoicePrintModal';
import { PurchaseInvoiceImportModal } from '../components/PurchaseInvoiceImportModal';
import type { Product, PurchaseCartItem, Transaction } from '../types';
import { formatEGP } from '../utils/format';
import { useOperationId } from '../utils/operationId';
import { defaultExchangeSettlementMode, manualPurchaseUnitCost } from '../utils/accounting';

export type TradePosMode = 'sale_return' | 'purchase' | 'purchase_return';

interface TradeCartRow {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unitPrice: number;
  maxQty?: number;
  lineIndex?: number;
}

const MODE_META: Record<
  TradePosMode,
  {
    title: string;
    subtitle: string;
    accentBg: string;
    accentBtn: string;
    partyLabel: string;
    priceLabel: string;
    submitLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  sale_return: {
    title: 'نقطة مرتجع البيع',
    subtitle: 'استرجاع أصناف من عميل مع تحديث المخزون والخزينة وحساب العميل وطباعة/مشاركة فاتورة المرتجع',
    accentBg: 'bg-rose-600',
    accentBtn: 'bg-rose-600 hover:bg-rose-500',
    partyLabel: 'العميل (اختياري للنقدي / مطلوب للآجل)',
    priceLabel: 'سعر المرتجع',
    submitLabel: 'حفظ مرتجع البيع وطباعة',
    icon: RotateCcw,
  },
  purchase: {
    title: 'نقطة فاتورة الشراء والتوريد',
    subtitle: 'شراء بضاعة من مورد مع إضافة تلقائية للمخزون وتحديث متوسط التكلفة وحساب المورد والخزينة',
    accentBg: 'bg-emerald-600',
    accentBtn: 'bg-emerald-600 hover:bg-emerald-500',
    partyLabel: 'المورد (اختياري للنقدي / مطلوب للآجل)',
    priceLabel: 'سعر الشراء',
    submitLabel: 'حفظ فاتورة الشراء وطباعة',
    icon: ShoppingBag,
  },
  purchase_return: {
    title: 'نقطة مرتجع الشراء للمورد',
    subtitle: 'إرجاع بضاعة للمورد مع خصم تلقائي من المخزون واسترداد نقدي للخزينة أو خصم من رصيد المورد',
    accentBg: 'bg-orange-600',
    accentBtn: 'bg-orange-600 hover:bg-orange-500',
    partyLabel: 'المورد (اختياري للنقدي / مطلوب للآجل)',
    priceLabel: 'سعر التكلفة',
    submitLabel: 'حفظ مرتجع الشراء وطباعة',
    icon: RotateCcw,
  },
};

export function TradePosPage({ mode }: { mode: TradePosMode }) {
  const {
    products,
    customers,
    sales,
    transactions,
    activeWallets,
    completePurchaseInvoice,
    recordSalesReturn,
    returnSaleItems,
    recordPurchaseReturn,
    returnPurchaseItems,
    isOwner,
    currentAppUser,
    pushToast,
  } = useStore();

  const meta = MODE_META[mode];
  const HeaderIcon = meta.icon;

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [cart, setCart] = useState<TradeCartRow[]>([]);
  const [partyId, setPartyId] = useState('');
  const [payMode, setPayMode] = useState<'cash' | 'credit' | 'partial'>('cash');
  const [paidAmount, setPaidAmount] = useState(0);
  const [discount, setDiscount] = useState(0);
  const [walletName, setWalletName] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [printTx, setPrintTx] = useState<Transaction | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const canEditInvoiceDate =
    isOwner ||
    currentAppUser?.role === 'manager' ||
    Boolean(currentAppUser?.canEditDateTime);
  const [customDateTime, setCustomDateTime] = useState('');
  const [linkedPurchaseId, setLinkedPurchaseId] = useState('');
  const [linkedSaleId, setLinkedSaleId] = useState('');
  const [exchangeProductId, setExchangeProductId] = useState('');
  const [exchangeQty, setExchangeQty] = useState(1);
  const [exchangePrice, setExchangePrice] = useState(0);
  const [exchangeSettlement, setExchangeSettlement] = useState<'auto' | 'cash' | 'credit'>('auto');
  const operationId = useOperationId();

  // Reset cart when switching between modes
  useEffect(() => {
    setCart([]);
    setPartyId('');
    setPayMode('cash');
    setPaidAmount(0);
    setDiscount(0);
    setNote('');
    setCustomDateTime('');
    setLinkedPurchaseId('');
    setLinkedSaleId('');
    setExchangeProductId('');
    setExchangeSettlement('auto');
    operationId.reset();
  }, [mode]);

  useEffect(() => {
    if (activeWallets.length > 0 && !activeWallets.includes(walletName)) {
      setWalletName(activeWallets[0]);
    }
  }, [activeWallets, walletName]);

  const categories = useMemo(
    () => Array.from(new Set(products.filter((p) => !p.inactive).map((p) => p.category).filter(Boolean))),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => !p.inactive)
      .filter((p) => catFilter === 'all' || p.category === catFilter)
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.sku || '').toLowerCase().includes(q) ||
          (p.barcode2 || '').toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [products, catFilter, search]);

  const purchaseInvoices = useMemo(
    () => transactions
      .filter((tx) => tx.type === 'purchase' && tx.direction === 'out' && !tx.voided && tx.returnStatus !== 'returned' && Array.isArray(tx.items) && tx.items.length > 0)
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 100),
    [transactions]
  );
  const saleInvoices = useMemo(
    () => sales
      .filter((sale) => (sale.status === 'completed' || sale.status === 'partial_returned') && Array.isArray(sale.items) && sale.items.length > 0)
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 100),
    [sales]
  );
  const loadLinkedSale = (id: string) => {
    setLinkedSaleId(id);
    operationId.reset();
    const sale = saleInvoices.find((item) => item.id === id);
    if (!sale) { setCart([]); return; }
    if (sale.customerId) setPartyId(sale.customerId);
    setPayMode(defaultExchangeSettlementMode({ invoiceTotal: sale.total, netPaidAmount: sale.paidAmount }));
    setCart((sale.items || []).map((li, lineIndex) => {
      const already = Math.max(Number(li.returnedQty || 0), Number(sale.returnedItems?.[`${li.productId}_${lineIndex}`] || 0));
      const remaining = Math.max(0, li.qty - already);
      return {
        productId: li.productId || '',
        sku: li.sku || '',
        name: li.name,
        qty: remaining,
        unitPrice: li.unitPrice,
        maxQty: remaining,
        lineIndex,
      };
    }).filter((row) => row.qty > 0));
  };
  const loadLinkedPurchase = (id: string) => {
    setLinkedPurchaseId(id);
    operationId.reset();
    const tx = purchaseInvoices.find((item) => item.id === id);
    if (!tx) { setCart([]); return; }
    if (tx.supplierId) setPartyId(tx.supplierId);
    setCart((tx.items || []).map((li, lineIndex) => ({
      productId: li.productId || '',
      sku: li.sku || '',
      name: li.name,
      qty: Math.max(0, (li.qty || 0) - (li.returnedQty || 0)),
      unitPrice: 0,
      maxQty: Math.max(0, (li.qty || 0) - (li.returnedQty || 0)),
      lineIndex,
    })).filter((row) => row.qty > 0));
  };

  const addToCart = (p: Product) => {
    if (mode === 'purchase_return' && p.qty <= 0) {
      pushToast(`الصنف "${p.name}" رصيده 0 في المخزن ولا يمكن إرجاعه للمورد`, 'warning');
      return;
    }
    const defaultPrice = mode === 'sale_return' ? p.retailPrice : manualPurchaseUnitCost(p);
    setCart((prev) => {
      const idx = prev.findIndex((r) => r.productId === p.id);
      if (idx >= 0) {
        const next = [...prev];
        const cur = next[idx];
        const newQty = cur.qty + 1;
        if (mode === 'purchase_return' && newQty > p.qty) {
          pushToast(`الكمية المتاحة في المخزن هي ${p.qty} فقط`, 'warning');
          return prev;
        }
        next[idx] = { ...cur, qty: newQty };
        return next;
      }
      return [
        ...prev,
        {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          qty: 1,
          unitPrice: defaultPrice || 0,
          maxQty: mode === 'purchase_return' ? p.qty : undefined,
        },
      ];
    });
  };

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = search.trim().toLowerCase();
    if (!q) return;
    const exact = products.find(
      (p) =>
        !p.inactive &&
        ((p.sku || '').toLowerCase() === q || (p.barcode2 || '').toLowerCase() === q)
    );
    if (exact) {
      addToCart(exact);
      setSearch('');
    } else if (filteredProducts.length === 1) {
      addToCart(filteredProducts[0]);
      setSearch('');
    }
  };

  const subtotal = useMemo(() => cart.reduce((s, r) => s + r.qty * r.unitPrice, 0), [cart]);
  const netTotal = Math.max(0, subtotal - (mode === 'purchase' ? discount : 0));

  const handleSubmit = async () => {
    if (submitting) return;
    if (cart.length === 0) {
      pushToast('السلة فارغة — أضف صنف واحد على الأقل أولاً', 'warning');
      return;
    }
    if ((payMode === 'credit' || payMode === 'partial') && !partyId) {
      pushToast(
        mode === 'sale_return'
          ? 'اختر العميل أولاً لخصم المرتجع من حسابه'
          : 'اختر المورد أولاً للتعامل بالآجل أو السداد الجزئي',
        'error'
      );
      return;
    }

    if (mode === 'purchase' && cart.some((r) => !Number.isFinite(Number(r.unitPrice)) || Number(r.unitPrice) <= 0)) {
      pushToast('يوجد صنف في فاتورة الشراء بسعر تكلفة صفر أو غير صالح — أدخل سعر الشراء أولاً!', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const selectedParty = customers.find((c) => c.id === partyId);
      if (mode === 'purchase') {
        const items: PurchaseCartItem[] = cart.map((r) => {
          const prod = products.find((p) => p.id === r.productId);
          return {
            productId: r.productId,
            sku: r.sku,
            name: r.name,
            category: prod?.category || 'عام',
            currentQty: prod?.qty ?? 0,
            qty: r.qty,
            unitCost: r.unitPrice,
          };
        });
        const tx = await completePurchaseInvoice({
          items,
          discount,
          supplierId: partyId || undefined,
          supplierName: selectedParty?.name || 'مورد نقدي',
          paidAmount: payMode === 'cash' ? netTotal : payMode === 'credit' ? 0 : paidAmount,
          walletName,
          note: note.trim(),
          operationId: operationId.current(),
          ...(canEditInvoiceDate && customDateTime ? { createdAt: customDateTime } : {}),
        });
        if (!tx) return;
        operationId.reset();
        setPrintTx(tx);
      } else if (mode === 'sale_return' && linkedSaleId) {
        const sale = saleInvoices.find((item) => item.id === linkedSaleId);
        if (!sale) {
          pushToast('اختر فاتورة البيع الأصلية أولاً.', 'warning');
          return;
        }
        const exchangeProduct = products.find((item) => item.id === exchangeProductId);
        const tx = await returnSaleItems({
          sale,
          items: cart.map((r) => ({ lineIndex: r.lineIndex, productId: r.productId, name: r.name, qty: r.qty, unitPrice: r.unitPrice })),
          refundMode: payMode === 'credit' ? 'credit' : 'cash',
          walletName,
          note: note.trim(),
          operationId: operationId.current(),
          ...(exchangeProduct && exchangeQty > 0 && exchangePrice > 0
            ? {
                exchange: {
                  items: [{ productId: exchangeProduct.id, name: exchangeProduct.name, qty: exchangeQty, unitPrice: exchangePrice, isService: exchangeProduct.isService }],
                  ...(exchangeSettlement !== 'auto' ? { settlementMode: exchangeSettlement } : {}),
                },
              }
            : {}),
        });
        if (!tx) return;
        operationId.reset();
        setPrintTx(tx);
        setLinkedSaleId('');
        setExchangeProductId('');
      } else if (mode === 'sale_return') {
        const refundMode: 'cash' | 'credit' = payMode === 'credit' ? 'credit' : 'cash';
        let lastTx: Transaction | null = null;
        const failedRows: typeof cart = [];
        for (const r of cart) {
          const tx = await recordSalesReturn({
            productId: r.productId,
            qty: r.qty,
            unitPrice: r.unitPrice,
            customerId: partyId || undefined,
            customerName: selectedParty?.name || 'عميل نقدي',
            refundMode,
            walletName,
            note: note.trim(),
            ...(canEditInvoiceDate && customDateTime ? { createdAt: customDateTime } : {}),
          });
          if (tx) lastTx = tx;
          else failedRows.push(r);
        }
        if (lastTx) setPrintTx(lastTx);
        if (failedRows.length > 0) {
          setCart(failedRows);
          pushToast(`تم حفظ ${cart.length - failedRows.length} صنف، وتعذّر حفظ ${failedRows.length} صنف — بقيت في السلة للمراجعة.`, 'warning');
          return;
        }
      } else if (linkedPurchaseId) {
        const purchaseTx = purchaseInvoices.find((tx) => tx.id === linkedPurchaseId);
        if (!purchaseTx) {
          pushToast('اختر فاتورة الشراء الأصلية أولاً.', 'warning');
          return;
        }
        const tx = await returnPurchaseItems({
          purchaseTx,
          items: cart.map((r) => ({ productId: r.productId, name: r.name, qty: r.qty, unitPrice: 0, lineIndex: r.lineIndex })),
          refundMode: payMode === 'credit' ? 'credit' : 'cash',
          supplierId: partyId || purchaseTx.supplierId,
          walletName,
          note: note.trim(),
          operationId: operationId.current(),
        });
        if (!tx) return;
        operationId.reset();
        setPrintTx(tx);
        setLinkedPurchaseId('');
      } else {
        const refundMode: 'cash' | 'credit' = payMode === 'credit' ? 'credit' : 'cash';
        let lastTx: Transaction | null = null;
        const failedRows: typeof cart = [];
        for (const r of cart) {
          const tx = await recordPurchaseReturn({
            productId: r.productId,
            qty: r.qty,
            unitCost: r.unitPrice,
            supplierId: partyId || undefined,
            supplierName: selectedParty?.name || 'مورد نقدي',
            refundMode,
            walletName,
            note: note.trim(),
            ...(canEditInvoiceDate && customDateTime ? { createdAt: customDateTime } : {}),
          });
          if (tx) lastTx = tx;
          else failedRows.push(r);
        }
        if (lastTx) setPrintTx(lastTx);
        if (failedRows.length > 0) {
          setCart(failedRows);
          pushToast(`تم حفظ ${cart.length - failedRows.length} صنف، وتعذّر حفظ ${failedRows.length} صنف — بقيت في السلة للمراجعة.`, 'warning');
          return;
        }
      }

      setCart([]);
      setDiscount(0);
      setPaidAmount(0);
      setNote('');
      setCustomDateTime('');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'تعذر حفظ العملية — لم تُمسح السلة.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Banner */}
      <div className={`${meta.accentBg} text-white rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-sm`}>
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-white/15">
            <HeaderIcon className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-black">{meta.title}</h1>
            <p className="text-[11px] text-white/85 font-bold">{meta.subtitle}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'purchase' && isOwner && (
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-black bg-amber-400 hover:bg-amber-300 text-slate-950 px-3 py-1.5 rounded-xl shadow-sm transition"
              title="استيراد فواتير شراء من Excel/CSV أو لصق جدول (للمالك فقط)"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>استيراد فواتير شراء</span>
            </button>
          )}
          <div className="flex items-center gap-2 text-xs font-black bg-black/15 px-3 py-1.5 rounded-xl">
            <ShoppingCart className="w-4 h-4" />
            <span>{cart.reduce((s, r) => s + r.qty, 0)} قطعة</span>
            <span className="opacity-60">•</span>
            <span>{formatEGP(netTotal)}</span>
          </div>
        </div>
      </div>

      {mode === 'purchase_return' && !isOwner && currentAppUser?.role !== 'manager' && (
        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/70 text-amber-900 dark:text-amber-200 text-xs font-bold">
          تنبيه: مرتجع الشراء الحر (بدون ربط بفاتورة شراء) مقيّد بصلاحية المدير/المالك. لتسجيل مرتجع شراء مرتبط بفاتورة أصلية واستكمال القيود المحاسبية بدقة، يُرجى تنفيذه من صفحة <strong>الفواتير ← مرتجع الشراء</strong> أو التواصل مع المالك.
        </div>
      )}

      {/* Main POS 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Right (7 cols): Product Search & Grid */}
        <div className="lg:col-span-7 space-y-3 bg-white dark:bg-[#0f172a] p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleBarcodeEnter}
                placeholder="امسح الباركود أو ابحث باسم الصنف أو الكود واضغط Enter..."
                className="w-full pr-9 pl-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold outline-none focus:border-cyan-500"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold"
            >
              <option value="all">كل الأقسام</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[540px] overflow-y-auto pr-0.5">
            {filteredProducts.length === 0 ? (
              <div className="col-span-full py-12 text-center text-slate-400 text-xs font-bold">
                لا توجد أصناف مطابقة للبحث
              </div>
            ) : (
              filteredProducts.map((p) => {
                const displayPrice = mode === 'sale_return' ? p.retailPrice : p.costPrice;
                const inCart = cart.find((r) => r.productId === p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addToCart(p)}
                    className={`text-right p-3 rounded-xl border transition flex flex-col justify-between gap-2 ${
                      inCart
                        ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/30 ring-1 ring-cyan-500/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 hover:border-cyan-400'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-black text-slate-800 dark:text-slate-100 line-clamp-2">
                        {p.name}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">{p.sku}</div>
                    </div>
                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-200/60 dark:border-slate-800">
                      <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                        {formatEGP(displayPrice)}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                          p.qty > 0
                            ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            : 'bg-rose-500/15 text-rose-600'
                        }`}
                      >
                        مخزون: {p.qty}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Left (5 cols): Cart & Settlement */}
        <div className="lg:col-span-5 space-y-3 bg-white dark:bg-[#0f172a] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs">
          {mode === 'purchase_return' && (
            <div>
              <label className="block font-extrabold text-slate-600 dark:text-slate-300 mb-1">
                فاتورة الشراء الأصلية (المرتجع المرتبط هو المسار الأساسي)
              </label>
              <select
                value={linkedPurchaseId}
                onChange={(e) => loadLinkedPurchase(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="">مرتجع حر يدوي — للمالك/المدير فقط وعند الضرورة</option>
                {purchaseInvoices.map((tx) => (
                  <option key={tx.id} value={tx.id}>
                    {tx.refNo} — {tx.partyName} — {formatEGP(tx.invoiceTotal ?? tx.amount)}
                  </option>
                ))}
              </select>
              {linkedPurchaseId && (
                <p className="mt-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  ستُحسب قيمة المرتجع من تكلفة الشراء التاريخية، ويُرد نقداً بحد المدفوع فعلياً ويُخصم الباقي من مديونية المورد.
                </p>
              )}
            </div>
          )}
          {mode === 'sale_return' && (
            <div className="space-y-2.5">
              <div>
                <label className="block font-extrabold text-slate-600 dark:text-slate-300 mb-1">
                  فاتورة البيع الأصلية (للمرتجع المرتبط والاستبدال)
                </label>
                <select
                  value={linkedSaleId}
                  onChange={(e) => loadLinkedSale(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="">مرتجع حر يدوي</option>
                  {saleInvoices.map((sale) => (
                    <option key={sale.id} value={sale.id}>
                      {sale.invoiceNo} — {sale.customerName} — {formatEGP(sale.total)}
                    </option>
                  ))}
                </select>
                {linkedSaleId && (
                  <p className="mt-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    رسوم التوصيل والإضافات لا تُرد في المرتجع الجزئي. فرق الاستبدال افتراضياً حسب طريقة الفاتورة الأصلية.
                  </p>
                )}
              </div>
              {linkedSaleId && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-bold text-slate-500 mb-1">صنف الاستبدال (اختياري)</label>
                    <select
                      value={exchangeProductId}
                      onChange={(e) => {
                        const prod = products.find((item) => item.id === e.target.value);
                        setExchangeProductId(e.target.value);
                        setExchangePrice(prod?.retailPrice || 0);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                    >
                      <option value="">بدون استبدال</option>
                      {products.filter((item) => !item.inactive).slice(0, 300).map((item) => (
                        <option key={item.id} value={item.id}>{item.name} — مخزون {item.qty}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-bold text-slate-500 mb-1">كمية البديل</label>
                      <input type="number" min={1} value={exchangeQty} onChange={(e) => setExchangeQty(Math.max(1, Number(e.target.value) || 1))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-bold" />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-500 mb-1">سعر البديل</label>
                      <input type="number" min={0} step="any" value={exchangePrice} onChange={(e) => setExchangePrice(Math.max(0, Number(e.target.value) || 0))} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-bold" />
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-500 mb-1">تسوية فرق الاستبدال</label>
                    <select value={exchangeSettlement} onChange={(e) => setExchangeSettlement(e.target.value as 'auto' | 'cash' | 'credit')} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold">
                      <option value="auto">حسب الفاتورة الأصلية</option>
                      <option value="cash">نقدي — يسمع في الخزينة</option>
                      <option value="credit">آجل — يسمع في حساب العميل</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}
          {/* Party Picker */}
          <div>
            <label className="block font-extrabold text-slate-600 dark:text-slate-300 mb-1">
              {meta.partyLabel}
            </label>
            <CustomerSearchPicker
              customers={customers}
              value={partyId}
              onChange={(id) => setPartyId(id)}
              placeholder={mode === 'sale_return' ? 'ابحث عن عميل...' : 'ابحث عن مورد...'}
            />
          </div>

          {/* Cart Items */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900/80 font-black flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-cyan-600" />
                السلة ({cart.length} صنف)
              </span>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('هل تريد تفريغ جميع أصناف السلة الحالية؟')) setCart([]);
                  }}
                  className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline font-bold"
                >
                  تفريغ السلة
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
              {cart.length === 0 ? (
                <div className="py-8 text-center text-slate-400 font-bold">
                  اضغط على أي صنف من القائمة لإضافته للسلة
                </div>
              ) : (
                cart.map((row) => (
                  <div key={row.productId} className="p-2.5 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-slate-800 dark:text-slate-100 truncate">{row.name}</span>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((x) => x.productId !== row.productId))}
                        className="text-rose-500 hover:text-rose-600 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="إنقاص الكمية"
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((x) =>
                                x.productId === row.productId ? { ...x, qty: Math.max(1, x.qty - 1) } : x
                              )
                            )
                          }
                          className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={row.maxQty}
                          value={row.qty}
                          onChange={(e) => {
                            const val = Math.max(1, Number(e.target.value) || 1);
                            setCart((prev) =>
                              prev.map((x) =>
                                x.productId === row.productId
                                  ? { ...x, qty: row.maxQty ? Math.min(row.maxQty, val) : val }
                                  : x
                              )
                            );
                          }}
                          className="w-14 h-9 text-center py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-black tabular-nums"
                        />
                        <button
                          type="button"
                          aria-label="زيادة الكمية"
                          onClick={() =>
                            setCart((prev) =>
                              prev.map((x) =>
                                x.productId === row.productId
                                  ? { ...x, qty: row.maxQty ? Math.min(row.maxQty, x.qty + 1) : x.qty + 1 }
                                  : x
                              )
                            )
                          }
                          className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-400">{meta.priceLabel}:</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.unitPrice}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setCart((prev) =>
                              prev.map((x) => (x.productId === row.productId ? { ...x, unitPrice: val } : x))
                            );
                          }}
                          className="w-20 h-9 text-center py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-black tabular-nums"
                        />
                      </div>

                      <span className="font-black text-emerald-600 dark:text-emerald-400 min-w-[68px] text-left tabular-nums">
                        {formatEGP(row.qty * row.unitPrice)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Payment / Refund Mode + Wallet */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-extrabold text-slate-600 dark:text-slate-300 mb-1">
                طريقة السداد / التسوية
              </label>
              <select
                value={payMode}
                onChange={(e) => setPayMode(e.target.value as 'cash' | 'credit' | 'partial')}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="cash">
                  {mode === 'purchase' ? 'نقدي من الخزينة' : mode === 'sale_return' ? 'رد نقدي من الخزينة' : 'استرداد نقدي للخزينة'}
                </option>
                <option value="credit">
                  {mode === 'purchase' ? 'آجل على حساب المورد' : mode === 'sale_return' ? 'خصم من مديونية العميل' : 'خصم من حساب المورد'}
                </option>
                {mode === 'purchase' && <option value="partial">سداد جزئي</option>}
              </select>
            </div>
            <div>
              <label className="block font-extrabold text-slate-600 dark:text-slate-300 mb-1">
                <span className="inline-flex items-center gap-1">
                  <Wallet className="w-3.5 h-3.5 text-blue-600" /> الخزينة
                </span>
              </label>
              <select
                value={walletName}
                onChange={(e) => setWalletName(e.target.value)}
                disabled={payMode === 'credit'}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold disabled:opacity-50"
              >
                {activeWallets.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {mode === 'purchase' && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-bold text-slate-500 mb-1">خصم الفاتورة (ج.م)</label>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    value={discount}
                    onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-bold tabular-nums"
                  />
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-black text-slate-400">
                    ج.م
                  </span>
                </div>
              </div>
              {payMode === 'partial' && (
                <div>
                  <label className="block font-bold text-slate-500 mb-1">المدفوع الآن</label>
                  <input
                    type="number"
                    min={0}
                    max={netTotal}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block font-bold text-slate-500 mb-1">ملاحظات (اختياري)</label>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="مثال: رقم فاتورة المورد أو سبب المرتجع..."
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
            />
          </div>

          {/* Editable Date & Time (Owner / Manager / canEditDateTime) */}
          {canEditInvoiceDate && (
            <div>
              <label className="block font-extrabold text-slate-600 dark:text-slate-300 mb-1">
                تاريخ ووقت الفاتورة (اختياري — اتركه فارغاً للوقت الحالي)
              </label>
              <input
                type="datetime-local"
                value={customDateTime}
                onChange={(e) => setCustomDateTime(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono font-bold"
              />
            </div>
          )}

          {/* Total & Submit */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-sm font-black">
              <span>الإجمالي النهائي</span>
              <span className="text-lg text-emerald-600 dark:text-emerald-400">{formatEGP(netTotal)}</span>
            </div>
            <button
              type="button"
              disabled={submitting || cart.length === 0}
              onClick={handleSubmit}
              className={`w-full py-3 rounded-xl ${meta.accentBtn} disabled:opacity-40 text-white font-black text-sm shadow flex items-center justify-center gap-2 transition`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'جاري الحفظ...' : meta.submitLabel}</span>
              <Printer className="w-4 h-4 opacity-80" />
            </button>
          </div>
        </div>
      </div>

      <InvoicePrintModal transaction={printTx} onClose={() => setPrintTx(null)} />
      {mode === 'purchase' && isOwner && (
        <PurchaseInvoiceImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={(txs) => {
            if (txs.length > 0) setPrintTx(txs[txs.length - 1]);
          }}
        />
      )}
    </div>
  );
}
