import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  PackagePlus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Share2,
  ShoppingCart,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatDateTimeAr, formatEGP, toLocalDateKey } from '../utils/format';
import { InvoicePrintModal } from '../components/InvoicePrintModal';
import { ProductPickerField, ProductPickerModal } from '../components/ProductPickerModal';
import { SmartDataTable, type SmartColumn } from '../components/SmartDataTable';
import { UnifiedInvoicesHub } from '../components/UnifiedInvoicesHub';
import type { NavSection, Product, PurchaseCartItem, Sale, Transaction } from '../types';

export type SalesSubTab = 'all_hub' | 'sales' | 'sales_return' | 'purchases' | 'purchase_return' | 'quotes';

export function SalesAndTreasuryPage({
  mode,
  initialSubTab,
  onNavigate,
  onOpenVoucher,
}: {
  mode: 'sales' | 'transfers';
  initialSubTab?: SalesSubTab;
  onNavigate?: (tab: NavSection) => void;
  onOpenVoucher?: (dir: 'in' | 'out') => void;
}) {
  const {
    sales,
    products,
    customers,
    transactions,
    settings,
    allActiveWallets,
    activeWallets,
    canViewCosts,
    currentAppUser,
    isOwner,
    returnSale,
    returnSaleItems,
    convertQuoteToSale,
    completePurchaseInvoice,
    recordPurchaseReturn,
    recordSalesReturn,
    addTransaction,
    transferBetweenWallets,
    voidTransaction,
    deleteTransaction,
  } = useStore();

  const hideTreasuryBalance = !isOwner && Boolean(currentAppUser?.hideTreasuryBalance);
  const forcedTransferTarget = !isOwner
    ? (currentAppUser?.forcedTransferTargetWallet || '').trim()
    : '';
  const hasRestrictedWallets =
    !isOwner &&
    Array.isArray(currentAppUser?.allowedWallets) &&
    currentAppUser.allowedWallets.length > 0;

  const [printSale, setPrintSale] = useState<Sale | null>(null);
  const [printTx, setPrintTx] = useState<Transaction | null>(null);
  const [saleTab, setSaleTab] = useState<SalesSubTab>(initialSubTab || 'all_hub');

  useEffect(() => {
    if (initialSubTab) setSaleTab(initialSubTab);
  }, [initialSubTab]);

  const [periodFilter, setPeriodFilter] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month'>(
    !isOwner && currentAppUser?.todaySalesOnly ? 'today' : 'all'
  );
  const [payFilter, setPayFilter] = useState<'all' | 'cash' | 'credit'>('all');
  const [walletFilter, setWalletFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'returned'>('all');
  const [saleSearch, setSaleSearch] = useState('');

  // Multi-Item Purchase Invoice Cart state (نقدي / آجل / سداد جزئي)
  const [purCart, setPurCart] = useState<PurchaseCartItem[]>([]);
  const [purPickerOpen, setPurPickerOpen] = useState(false);
  const [purQuickId, setPurQuickId] = useState('');
  const [purDiscount, setPurDiscount] = useState(0);
  const [purSupplierId, setPurSupplierId] = useState('');
  const [purPayMode, setPurPayMode] = useState<'cash' | 'credit' | 'partial'>('cash');
  const [purPaidAmount, setPurPaidAmount] = useState(0);
  const [purWallet, setPurWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [purNote, setPurNote] = useState('');

  // Purchase Return form state (مرتجع الشراء للمورد)
  const [pretProdId, setPretProdId] = useState('');
  const [pretQty, setPretQty] = useState(1);
  const [pretCost, setPretCost] = useState(0);
  const [pretSupplierId, setPretSupplierId] = useState('');
  const [pretRefundMode, setPretRefundMode] = useState<'cash' | 'credit'>('cash');
  const [pretWallet, setPretWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [pretNote, setPretNote] = useState('');

  // Sales Return form state (مرتجع البيع: يدوي + مرتجع مفصل من فاتورة)
  const [sretProdId, setSretProdId] = useState('');
  const [sretQty, setSretQty] = useState(1);
  const [sretPrice, setSretPrice] = useState(0);
  const [sretCustId, setSretCustId] = useState('');
  const [sretRefundMode, setSretRefundMode] = useState<'cash' | 'credit'>('cash');
  const [sretWallet, setSretWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [sretNote, setSretNote] = useState('');
  const [retInvoiceSearch, setRetInvoiceSearch] = useState('');
  const [expandedReturnSaleId, setExpandedReturnSaleId] = useState<string | null>(null);
  const [returnItemQtys, setReturnItemQtys] = useState<Record<string, number>>({});
  const [invRetRefundMode, setInvRetRefundMode] = useState<'cash' | 'credit'>('cash');
  const [invRetExcessMode, setInvRetExcessMode] = useState<'cash' | 'customer_credit'>('cash');
  const [invRetWallet, setInvRetWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [invRetNote, setInvRetNote] = useState('');

  const [txType, setTxType] = useState<Transaction['type']>('transfer');
  const [txDir, setTxDir] = useState<'in' | 'out'>('in');
  const [txWallet, setTxWallet] = useState<string>(activeWallets[0] || 'خزينة المحل');
  const [txAmount, setTxAmount] = useState(0);
  const [txFee, setTxFee] = useState(0);
  const [txParty, setTxParty] = useState('');
  const [txNote, setTxNote] = useState('');

  // Wallet-to-wallet internal transfer (from Sahl)
  const [trfFrom, setTrfFrom] = useState<string>(
    currentAppUser?.defaultWallet || activeWallets[1] || activeWallets[0] || 'فودافون كاش'
  );
  const [trfTo, setTrfTo] = useState<string>(
    forcedTransferTarget || allActiveWallets[0] || 'خزينة المحل'
  );
  const [trfAmount, setTrfAmount] = useState(0);
  const [trfFee, setTrfFee] = useState(0);
  const [trfNote, setTrfNote] = useState('');

  useEffect(() => {
    if (forcedTransferTarget) {
      setTrfTo(forcedTransferTarget);
    }
  }, [forcedTransferTarget]);

  useEffect(() => {
    const first = activeWallets[0];
    if (!first) return;
    if (!activeWallets.includes(purWallet)) setPurWallet(first);
    if (!activeWallets.includes(pretWallet)) setPretWallet(first);
    if (!activeWallets.includes(sretWallet)) setSretWallet(first);
    if (!activeWallets.includes(invRetWallet)) setInvRetWallet(first);
    if (!activeWallets.includes(txWallet)) setTxWallet(first);
    if (!activeWallets.includes(trfFrom)) setTrfFrom(currentAppUser?.defaultWallet && activeWallets.includes(currentAppUser.defaultWallet) ? currentAppUser.defaultWallet : first);
    if (!forcedTransferTarget && allActiveWallets.length > 0 && !allActiveWallets.includes(trfTo)) {
      setTrfTo(allActiveWallets[0]);
    }
  }, [
    activeWallets,
    allActiveWallets,
    forcedTransferTarget,
    currentAppUser?.defaultWallet,
    purWallet,
    pretWallet,
    sretWallet,
    invRetWallet,
    txWallet,
    trfFrom,
    trfTo,
  ]);

  const walletBalances = useMemo(() => {
    const activeSet = new Set(activeWallets);
    const txWalletNames = Array.from(new Set(transactions.map((t) => t.walletName).filter(Boolean)));
    const allNames = Array.from(new Set([...activeWallets, ...txWalletNames]));
    return allNames
      .map((w) => {
        const wTx = transactions.filter((t) => t.walletName === w);
        const totalIn = Math.round(wTx.filter((t) => t.direction === 'in').reduce((s, t) => s + t.amount + (t.fee || 0), 0) * 100) / 100;
        const totalOut = Math.round(wTx.filter((t) => t.direction === 'out').reduce((s, t) => s + t.amount + (t.fee || 0), 0) * 100) / 100;
        const fees = Math.round(
          wTx
            .filter((t) => !t.voided && !t.reversesRefNo && !(t.refNo || '').startsWith('VOID-'))
            .reduce((s, t) => s + (t.fee || 0), 0) * 100
        ) / 100;
        const balance = Math.round((totalIn - totalOut) * 100) / 100;
        const disabled = !activeSet.has(w);
        return { name: w, balance, totalIn, totalOut, fees, disabled };
      })
      .filter((w) => !w.disabled || Math.abs(w.balance) > 0.01);
  }, [activeWallets, transactions]);

  const effectivePeriod = !isOwner && currentAppUser?.todaySalesOnly ? 'today' : periodFilter;

  const completedAndReturned = useMemo(() => {
    const now = new Date();
    const todayIso = toLocalDateKey(now);
    const yest = toLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    const weekAgo = toLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7));
    const monthPrefix = todayIso.slice(0, 7);
    const q = saleSearch.trim().toLowerCase();

    return sales
      .filter((s) => s.status === 'completed' || s.status === 'partial_returned' || s.status === 'returned')
      .filter((s) => {
        const d = toLocalDateKey(s.createdAt);
        if (effectivePeriod === 'today' && d !== todayIso) return false;
        if (effectivePeriod === 'yesterday' && d !== yest) return false;
        if (effectivePeriod === 'week' && d < weekAgo) return false;
        if (effectivePeriod === 'month' && !d.startsWith(monthPrefix)) return false;
        if (payFilter === 'cash' && s.paidAmount < s.total) return false;
        if (payFilter === 'credit' && s.paidAmount >= s.total) return false;
        if (walletFilter !== 'all' && s.walletName !== walletFilter) return false;
        if (statusFilter !== 'all' && s.status !== statusFilter) return false;
        if (
          q &&
          !s.invoiceNo.toLowerCase().includes(q) &&
          !s.customerName.toLowerCase().includes(q) &&
          !s.itemsSummary.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [sales, effectivePeriod, payFilter, walletFilter, statusFilter, saleSearch]);

  const quotesAndHeld = sales.filter((s) => s.status === 'quote' || s.status === 'held');
  const purchases = transactions.filter((t) => t.type === 'purchase' && t.direction === 'out');
  const purchaseReturns = transactions.filter((t) => t.type === 'purchase' && t.direction === 'in');
  const salesReturnTx = transactions.filter((t) => t.type === 'sale' && t.direction === 'out');
  const returnedSalesInvoices = sales.filter((s) => s.status === 'returned');

  const addToPurchaseCart = (p: Product) => {
    setPurCart((prev) => {
      const existing = prev.find((i) => i.productId === p.id);
      if (existing) {
        return prev.map((i) => (i.productId === p.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [
        ...prev,
        {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          category: p.category,
          currentQty: p.qty,
          qty: 1,
          unitCost: p.costPrice,
        },
      ];
    });
  };

  const purSelectedCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of purCart) {
      map[item.productId] = (map[item.productId] || 0) + item.qty;
    }
    return map;
  }, [purCart]);

  const purCalcLabels = useMemo(
    () =>
      (settings.customFields?.purchaseCalcFields || ['', ''])
        .map((x) => x.trim()),
    [settings.customFields?.purchaseCalcFields]
  );
  const [purExtraAmounts, setPurExtraAmounts] = useState<[number, number]>([0, 0]);
  const purExtraTotal =
    (purCalcLabels[0] ? Math.max(0, purExtraAmounts[0] || 0) : 0) +
    (purCalcLabels[1] ? Math.max(0, purExtraAmounts[1] || 0) : 0);

  const purSubtotal = useMemo(
    () => purCart.reduce((sum, item) => sum + item.qty * item.unitCost, 0),
    [purCart]
  );
  const purNetTotal = Math.max(0, purSubtotal - Math.max(0, purDiscount) + purExtraTotal);
  const purEffectivePaid =
    purPayMode === 'cash'
      ? purNetTotal
      : purPayMode === 'credit'
      ? 0
      : Math.min(purNetTotal, Math.max(0, purPaidAmount));
  const purRemainingCredit = Math.max(0, purNetTotal - purEffectivePaid);

  const handleCompletePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (purCart.length === 0) return;
    const sup = customers.find((c) => c.id === purSupplierId);
    const extraParts = [0, 1]
      .filter((i) => purCalcLabels[i] && purExtraAmounts[i] > 0)
      .map((i) => `${purCalcLabels[i]}: ${formatEGP(purExtraAmounts[i])}`);
    const mergedNote = [purNote.trim(), ...extraParts].filter(Boolean).join(' | ');
    const savedPurTx = await completePurchaseInvoice({
      items: purCart,
      discount: purDiscount,
      extraChargesTotal: purExtraTotal,
      supplierId: sup?.id,
      supplierName: sup?.name || 'مورد نقدي',
      paidAmount: purEffectivePaid,
      walletName: purWallet,
      note: mergedNote,
    });
    if (savedPurTx) {
      setPurCart([]);
      setPurQuickId('');
      setPurDiscount(0);
      setPurExtraAmounts([0, 0]);
      setPurPaidAmount(0);
      setPurNote('');
      setPrintTx(savedPurTx);
    }
  };

  const getSaleLineAvailableQty = (s: Sale, it: NonNullable<Sale['items']>[number], idx: number) => {
    const itemKey = `${it.productId || 'item'}_${idx}`;
    const prevMap = s.returnedItems || {};
    const alreadyRet = Math.max(
      Number(it.returnedQty || 0),
      Number(prevMap[itemKey] || prevMap[it.productId] || 0)
    );
    return Math.max(0, Number(it.qty || 0) - alreadyRet);
  };

  const toggleExpandReturnSale = (s: Sale) => {
    if (expandedReturnSaleId === s.id) {
      setExpandedReturnSaleId(null);
      setReturnItemQtys({});
      return;
    }
    setExpandedReturnSaleId(s.id);
    const initial: Record<string, number> = {};
    (s.items || []).forEach((it, idx) => {
      initial[`${it.productId}::${idx}`] = getSaleLineAvailableQty(s, it, idx);
    });
    setReturnItemQtys(initial);
    setInvRetRefundMode(s.customerId && s.paidAmount < s.total ? 'credit' : 'cash');
    setInvRetExcessMode('cash');
    setInvRetWallet(s.walletName || activeWallets[0] || 'خزينة المحل');
    setInvRetNote('');
  };

  const handleItemizedReturn = async (s: Sale) => {
    const items = (s.items || [])
      .map((it, idx) => {
        const available = getSaleLineAvailableQty(s, it, idx);
        return {
          lineIndex: idx,
          productId: it.productId,
          name: it.name,
          qty: Math.min(available, Math.max(0, Number(returnItemQtys[`${it.productId}::${idx}`]) || 0)),
          unitPrice: it.unitPrice,
          isService: it.isService,
        };
      })
      .filter((it) => it.qty > 0);
    if (items.length === 0) return;
    const isFullReturn = (s.items || []).every((it, idx) => {
      const available = getSaleLineAvailableQty(s, it, idx);
      return (Number(returnItemQtys[`${it.productId}::${idx}`]) || 0) >= available;
    });
    const retTx = await returnSaleItems({
      sale: s,
      items,
      refundMode: invRetRefundMode,
      excessCreditMode: invRetExcessMode,
      walletName: invRetWallet,
      note: invRetNote.trim(),
      markInvoiceReturned: isFullReturn,
    });
    if (retTx) {
      setExpandedReturnSaleId(null);
      setReturnItemQtys({});
      setInvRetNote('');
      setPrintTx(retTx);
    }
  };

  const handlePurchaseReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pretProdId || pretQty <= 0) return;
    const sup = customers.find((c) => c.id === pretSupplierId);
    const retTx = await recordPurchaseReturn({
      productId: pretProdId,
      qty: pretQty,
      unitCost: pretCost,
      supplierId: sup?.id,
      supplierName: sup?.name || 'مورد',
      refundMode: pretRefundMode,
      walletName: pretWallet,
      note: pretNote.trim(),
    });
    setPretProdId('');
    setPretQty(1);
    setPretCost(0);
    setPretNote('');
    if (retTx) setPrintTx(retTx);
  };

  const handleSalesReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sretProdId || sretQty <= 0) return;
    const cust = customers.find((c) => c.id === sretCustId);
    const retTx = await recordSalesReturn({
      productId: sretProdId,
      qty: sretQty,
      unitPrice: sretPrice,
      customerId: cust?.id,
      customerName: cust?.name || 'عميل نقدي',
      refundMode: sretRefundMode,
      walletName: sretWallet,
      note: sretNote.trim(),
    });
    setSretProdId('');
    setSretQty(1);
    setSretPrice(0);
    setSretNote('');
    if (retTx) setPrintTx(retTx);
  };

  const handleAddTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txAmount <= 0) return;
    await addTransaction({
      type: txType,
      direction: txType === 'expense' || txType === 'salary' ? 'out' : txDir,
      walletName: txWallet,
      amount: txAmount,
      fee: txType === 'transfer' ? txFee : 0,
      partyName: txParty.trim() || (txType === 'transfer' ? 'تحويل محفظة' : 'مصروف تشغيل'),
      category:
        txType === 'transfer'
          ? 'تحويلات محافظ إلكترونية'
          : txType === 'expense'
          ? 'مصروفات تشغيل'
          : txType === 'salary'
          ? 'رواتب وعمولات'
          : txDir === 'in'
          ? 'سند قبض'
          : 'سند صرف',
      note: txNote.trim(),
    });
    setTxAmount(0);
    setTxFee(0);
    setTxParty('');
    setTxNote('');
  };

  if (mode === 'sales') {
    const handleOpenDocument = (
      kind: 'sale' | 'sale_return' | 'quote' | 'purchase' | 'purchase_return' | 'receipt' | 'payment' | 'stocktake' | 'transfer' | 'adjustment'
    ) => {
      if (kind === 'purchase') onNavigate?.('purchase');
      else if (kind === 'purchase_return') onNavigate?.('purchase_return');
      else if (kind === 'sale_return') onNavigate?.('sale_return');
      else if (kind === 'sale' || kind === 'quote') onNavigate?.('pos');
      else if (kind === 'receipt') onOpenVoucher?.('in');
      else if (kind === 'payment') onOpenVoucher?.('out');
      else onNavigate?.('inventory');
    };

    const mappedInitialKind =
      saleTab === 'sales'
        ? 'sale'
        : saleTab === 'quotes'
        ? 'quote'
        : saleTab === 'sales_return'
        ? 'sale_return'
        : saleTab === 'purchases'
        ? 'purchase'
        : saleTab === 'purchase_return'
        ? 'purchase_return'
        : 'all';

    return (
      <div className="space-y-2">
        <UnifiedInvoicesHub
          initialKind={mappedInitialKind}
          onShareSale={(s) => setPrintSale(s)}
          onShareTransaction={(t) => setPrintTx(t)}
          onOpenDocument={handleOpenDocument}
        />
        <InvoicePrintModal
          sale={printSale}
          transaction={printTx}
          onClose={() => {
            setPrintSale(null);
            setPrintTx(null);
          }}
        />
      </div>
    );
  }

  // Legacy block retained unreachable? No — removed cleanly below.
  if (false as boolean) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setSaleTab('all_hub')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold ${
                saleTab === 'all_hub'
                  ? 'bg-slate-900 dark:bg-cyan-600 text-white shadow'
                  : 'bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800'
              }`}
            >
              كل الفواتير والحركات
            </button>
            <button
              onClick={() => setSaleTab('sales')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold ${
                saleTab === 'sales'
                  ? 'bg-cyan-600 text-white shadow'
                  : 'bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800'
              }`}
            >
              فواتير المبيعات ({completedAndReturned.length})
            </button>
            <button
              onClick={() => setSaleTab('sales_return')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 ${
                saleTab === 'sales_return'
                  ? 'bg-rose-600 text-white shadow'
                  : 'bg-white dark:bg-[#0f172a] border border-rose-500/30 text-rose-600 dark:text-rose-400'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" /> مرتجع البيع ({salesReturnTx.length})
            </button>
            <button
              onClick={() => setSaleTab('purchases')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold ${
                saleTab === 'purchases'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'bg-white dark:bg-[#0f172a] border border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              الشراء والتوريد ({purchases.length})
            </button>
            <button
              onClick={() => setSaleTab('purchase_return')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 ${
                saleTab === 'purchase_return'
                  ? 'bg-orange-600 text-white shadow'
                  : 'bg-white dark:bg-[#0f172a] border border-orange-500/30 text-orange-600 dark:text-orange-400'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" /> مرتجع الشراء ({purchaseReturns.length})
            </button>
            <button
              onClick={() => setSaleTab('quotes')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
                saleTab === 'quotes'
                  ? 'bg-amber-600 text-white shadow'
                  : 'bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800'
              }`}
            >
              <FileText className="w-3.5 h-3.5" /> عروض الأسعار والمعلقة ({quotesAndHeld.length})
            </button>
          </div>

          {saleTab === 'sales' && (
            <div className="relative flex flex-wrap items-center gap-1.5 text-xs">
              <input
                value={saleSearch}
                onChange={(e) => setSaleSearch(e.target.value)}
                placeholder="بحث برقم الفاتورة أو العميل أو الصنف..."
                className="px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 w-52 outline-none focus:border-cyan-500"
              />
              <select
                disabled={!isOwner && Boolean(currentAppUser?.todaySalesOnly)}
                value={effectivePeriod}
                onChange={(e) => setPeriodFilter(e.target.value as typeof periodFilter)}
                className="px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 font-bold"
              >
                <option value="today">اليوم</option>
                <option value="yesterday">أمس</option>
                <option value="week">آخر 7 أيام</option>
                <option value="month">هذا الشهر</option>
                <option value="all">كل الفترات</option>
              </select>
              <select
                value={payFilter}
                onChange={(e) => setPayFilter(e.target.value as typeof payFilter)}
                className="px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 font-bold"
              >
                <option value="all">كل طرق السداد</option>
                <option value="cash">مسدد بالكامل (نقدي)</option>
                <option value="credit">آجل / متبقي</option>
              </select>
              <select
                value={walletFilter}
                onChange={(e) => setWalletFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 font-bold"
              >
                <option value="all">كل الخزائن</option>
                {activeWallets.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                className="px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 font-bold"
              >
                <option value="all">كل الحالات</option>
                <option value="completed">مكتملة</option>
                <option value="returned">مرتجعات</option>
              </select>
            </div>
          )}
        </div>

        {saleTab === 'all_hub' && (
          <UnifiedInvoicesHub
            onShareSale={(s) => setPrintSale(s)}
            onShareTransaction={(t) => setPrintTx(t)}
          />
        )}

        {saleTab === 'sales' &&
          (() => {
            const payMethods = Array.from(new Set(completedAndReturned.map((s) => s.paymentMethod).filter(Boolean)));
            const walletOpts = Array.from(new Set([...activeWallets, ...completedAndReturned.map((s) => s.walletName).filter(Boolean)]));
            const salesColumns: SmartColumn<Sale>[] = [
              {
                key: 'invoiceNo',
                label: 'رقم الفاتورة',
                defaultWidth: 145,
                sortable: true,
                filterType: 'text',
                filterPlaceholder: 'فلتر الرقم...',
                filterValue: (s) => s.invoiceNo,
                sortValue: (s) => s.invoiceNo,
                render: (s) => (
                  <div>
                    <div className="font-mono font-bold text-cyan-600 dark:text-cyan-400 truncate">{s.invoiceNo}</div>
                    <div className="text-[10px] text-slate-400 truncate">{formatDateTimeAr(s.createdAt)}</div>
                  </div>
                ),
              },
              {
                key: 'customerName',
                label: 'العميل',
                defaultWidth: 145,
                sortable: true,
                filterType: 'text',
                filterPlaceholder: 'فلتر العميل...',
                filterValue: (s) => s.customerName,
                sortValue: (s) => s.customerName,
                render: (s) => <span className="font-extrabold truncate block">{s.customerName}</span>,
              },
              {
                key: 'itemsSummary',
                label: 'الأصناف',
                defaultWidth: 230,
                filterType: 'text',
                filterPlaceholder: 'فلتر صنف...',
                filterValue: (s) => s.itemsSummary,
                render: (s) => (
                  <span className="text-slate-600 dark:text-slate-300 truncate block" title={s.itemsSummary}>
                    {s.itemsSummary}
                  </span>
                ),
              },
              {
                key: 'paymentMethod',
                label: 'طريقة الدفع',
                defaultWidth: 115,
                filterType: 'select',
                filterOptions: payMethods.map((m) => ({ value: m, label: m })),
                filterValue: (s) => s.paymentMethod,
                sortValue: (s) => s.paymentMethod,
                render: (s) => (
                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-bold text-[11px]">
                    {s.paymentMethod}
                  </span>
                ),
              },
              {
                key: 'walletName',
                label: 'الخزينة / المحفظة',
                defaultWidth: 130,
                filterType: 'select',
                filterOptions: walletOpts.map((w) => ({ value: w, label: w })),
                filterValue: (s) => s.walletName,
                sortValue: (s) => s.walletName,
                render: (s) => <span className="text-slate-500 font-semibold truncate block">{s.walletName}</span>,
              },
              {
                key: 'discount',
                label: 'الخصم',
                defaultWidth: 95,
                defaultVisible: false,
                align: 'center',
                sortable: true,
                filterType: 'number',
                filterPlaceholder: 'من...',
                filterValue: (s) => s.discount,
                sortValue: (s) => s.discount,
                render: (s) => (
                  <span className="text-rose-500 font-bold">{s.discount > 0 ? formatEGP(s.discount) : '—'}</span>
                ),
              },
              {
                key: 'total',
                label: 'الإجمالي',
                defaultWidth: 115,
                align: 'center',
                sortable: true,
                filterType: 'number',
                filterPlaceholder: 'من...',
                filterValue: (s) => s.total,
                sortValue: (s) => s.total,
                render: (s) => <span className="font-black text-slate-900 dark:text-white">{formatEGP(s.total)}</span>,
              },
              {
                key: 'paidAmount',
                label: 'المدفوع',
                defaultWidth: 110,
                align: 'center',
                sortable: true,
                filterType: 'number',
                filterPlaceholder: 'من...',
                filterValue: (s) => s.paidAmount,
                sortValue: (s) => s.paidAmount,
                render: (s) => <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatEGP(s.paidAmount)}</span>,
              },
              {
                key: 'remaining',
                label: 'المتبقي (آجل)',
                defaultWidth: 110,
                defaultVisible: false,
                align: 'center',
                sortable: true,
                filterType: 'number',
                filterPlaceholder: '>0',
                filterValue: (s) => Math.max(0, s.total - s.paidAmount),
                sortValue: (s) => Math.max(0, s.total - s.paidAmount),
                render: (s) => {
                  const rem = Math.max(0, s.total - s.paidAmount);
                  return (
                    <span className={rem > 0 ? 'font-black text-amber-600 dark:text-amber-400' : 'text-slate-400'}>
                      {rem > 0 ? formatEGP(rem) : '—'}
                    </span>
                  );
                },
              },
              ...(canViewCosts
                ? [
                    {
                      key: 'costTotal',
                      label: 'التكلفة',
                      defaultWidth: 105,
                      defaultVisible: false,
                      align: 'center' as const,
                      sortable: true,
                      filterType: 'number' as const,
                      filterPlaceholder: 'من...',
                      filterValue: (s: Sale) => s.costTotal,
                      sortValue: (s: Sale) => s.costTotal,
                      render: (s: Sale) => <span className="text-slate-500 font-bold">{formatEGP(s.costTotal)}</span>,
                    },
                    {
                      key: 'profit',
                      label: 'ربح الفاتورة',
                      defaultWidth: 110,
                      align: 'center' as const,
                      sortable: true,
                      filterType: 'number' as const,
                      filterPlaceholder: 'من...',
                      filterValue: (s: Sale) => s.profit,
                      sortValue: (s: Sale) => s.profit,
                      render: (s: Sale) => (
                        <span className={`font-black ${s.profit < 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {formatEGP(s.profit)}
                        </span>
                      ),
                    },
                  ]
                : []),
              {
                key: 'status',
                label: 'الحالة',
                defaultWidth: 95,
                align: 'center',
                filterType: 'select',
                filterOptions: [
                  { value: 'completed', label: 'مكتملة' },
                  { value: 'returned', label: 'مرتجع' },
                ],
                filterValue: (s) => s.status,
                render: (s) => (
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                      s.status === 'completed'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/15 text-rose-500'
                    }`}
                  >
                    {s.status === 'completed' ? 'مكتملة' : s.status === 'partial_returned' ? 'مرتجعة جزئياً' : 'مرتجعة بالكامل'}
                  </span>
                ),
              },
              {
                key: 'deliveryFee',
                label: 'الإضافة / النوع',
                defaultWidth: 145,
                sortValue: (s) => s.deliveryFee || 0,
                filterType: 'text',
                filterPlaceholder: 'نوع أو قيمة الإضافة...',
                filterValue: (s) =>
                  s.deliveryFee > 0
                    ? `${s.deliveryFeeType?.trim() || 'رسوم إضافية'} ${s.deliveryFee}`
                    : '',
                render: (s) =>
                  s.deliveryFee > 0 ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                      <span>{s.deliveryFeeType?.trim() || 'رسوم إضافية'}:</span>
                      <span>+{formatEGP(s.deliveryFee)}</span>
                    </span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  ),
              },
              {
                key: 'note',
                label: 'ملاحظات',
                defaultWidth: 150,
                defaultVisible: false,
                filterType: 'text',
                filterPlaceholder: 'فلتر ملاحظة...',
                filterValue: (s) => s.note || '',
                render: (s) => <span className="text-slate-500 truncate block">{s.note || '—'}</span>,
              },
            ];

            return (
              <SmartDataTable<Sale>
                tableId="sales_invoices_review"
                title="مراجعة فواتير المبيعات"
                rows={completedAndReturned}
                getRowKey={(s) => s.id}
                columns={salesColumns}
                actionsWidth={135}
                renderActions={(s) => (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      onClick={() => setPrintSale(s)}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 text-[11px] font-extrabold"
                      title="طباعة ومشاركة الفاتورة (صورة / PDF / إكسل / واتساب)"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    {s.status === 'completed' && (
                      <button
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `تأكيد مرتجع كامل للفاتورة ${s.invoiceNo}؟\nالعميل: ${s.customerName}\nالقيمة: ${formatEGP(s.total)}\nسيتم إرجاع الأصناف للمخزن وعكس الأثر المالي.`
                            )
                          ) {
                            return;
                          }
                          const retTx = await returnSale(s);
                          if (retTx) setPrintTx(retTx);
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-600 dark:text-slate-300 hover:text-rose-500 border border-slate-200 dark:border-slate-700 text-[10px] font-bold inline-flex items-center gap-1"
                        title="مرتجع كامل وإصدار فاتورة مرتجع (يتطلب تأكيد)"
                      >
                        <RotateCcw className="w-3 h-3" /> مرتجع
                      </button>
                    )}
                  </div>
                )}
                renderMobileCard={(s) => (
                  <div className="p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-[11px] font-bold text-cyan-500">{s.invoiceNo}</div>
                        <div className="font-extrabold text-sm">{s.customerName}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatDateTimeAr(s.createdAt)} • {s.paymentMethod}
                          {s.paidAmount > 0 ? ` (${s.walletName})` : ' (بدون خزينة)'}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          s.status === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-rose-500/15 text-rose-500'
                        }`}
                      >
                        {s.status === 'completed' ? 'مكتملة' : s.status === 'partial_returned' ? 'مرتجعة جزئياً' : 'مرتجعة بالكامل'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 line-clamp-2">{s.itemsSummary}</div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800">
                      <div>
                        <span className="font-black text-sm">{formatEGP(s.total)}</span>
                        {canViewCosts && (
                          <span className="text-[11px] text-emerald-500 font-bold mr-2">
                            ربح {formatEGP(s.profit)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setPrintSale(s)}
                          className="px-3 py-1.5 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/25 text-xs font-extrabold inline-flex items-center gap-1"
                        >
                          <Share2 className="w-3.5 h-3.5" /> طباعة ومشاركة
                        </button>
                        {s.status === 'completed' && (
                          <button
                            onClick={async () => {
                              if (
                                !window.confirm(
                                  `تأكيد مرتجع كامل للفاتورة ${s.invoiceNo}؟\nالعميل: ${s.customerName}\nالقيمة: ${formatEGP(s.total)}`
                                )
                              ) {
                                return;
                              }
                              const retTx = await returnSale(s);
                              if (retTx) setPrintTx(retTx);
                            }}
                            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-rose-500 border border-slate-200 dark:border-slate-700"
                            title="مرتجع كامل وإصدار فاتورة مرتجع (يتطلب تأكيد)"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                renderFooterSummary={(rowsNow) => {
                  const sumTotal = rowsNow.reduce((a, b) => a + b.total, 0);
                  const sumPaid = rowsNow.reduce((a, b) => a + b.paidAmount, 0);
                  const sumProfit = rowsNow.reduce((a, b) => a + b.profit, 0);
                  return (
                    <div className="flex flex-wrap items-center gap-3">
                      <span>
                        الإجمالي: <strong className="text-cyan-600 dark:text-cyan-400">{formatEGP(sumTotal)}</strong>
                      </span>
                      <span>
                        المدفوع: <strong className="text-emerald-600 dark:text-emerald-400">{formatEGP(sumPaid)}</strong>
                      </span>
                      {canViewCosts && (
                        <span>
                          صافي الربح: <strong className="text-emerald-600 dark:text-emerald-400">{formatEGP(sumProfit)}</strong>
                        </span>
                      )}
                    </div>
                  );
                }}
              />
            );
          })()}

        {saleTab === 'quotes' && (
          <SmartDataTable<Sale>
            tableId="quotes_held_invoices"
            title="عروض الأسعار والفواتير المعلقة"
            rows={quotesAndHeld}
            getRowKey={(q) => q.id}
            enableGlobalSearch={true}
            globalSearchPlaceholder="بحث في عروض الأسعار والفواتير المعلقة..."
            emptyText="لا توجد عروض أسعار أو فواتير معلقة حالياً (يمكنك إنشاؤها من نقطة البيع POS)"
            columns={[
              {
                key: 'invoiceNo',
                label: 'الرقم المرجعي',
                defaultWidth: 145,
                sortable: true,
                filterType: 'text',
                filterValue: (q) => q.invoiceNo,
                sortValue: (q) => q.invoiceNo,
                render: (q) => (
                  <div>
                    <div className="font-mono font-bold text-amber-500">{q.invoiceNo}</div>
                    <div className="text-[10px] text-slate-400">{formatDateTimeAr(q.createdAt)}</div>
                  </div>
                ),
              },
              {
                key: 'customerName',
                label: 'العميل',
                defaultWidth: 150,
                sortable: true,
                filterType: 'text',
                filterValue: (q) => q.customerName,
                sortValue: (q) => q.customerName,
                render: (q) => <span className="font-extrabold">{q.customerName}</span>,
              },
              {
                key: 'itemsSummary',
                label: 'الأصناف',
                defaultWidth: 250,
                filterType: 'text',
                filterValue: (q) => q.itemsSummary,
                render: (q) => <span className="text-slate-600 dark:text-slate-300 truncate block" title={q.itemsSummary}>{q.itemsSummary}</span>,
              },
              {
                key: 'total',
                label: 'الإجمالي',
                defaultWidth: 120,
                align: 'center',
                sortable: true,
                filterType: 'number',
                filterValue: (q) => q.total,
                sortValue: (q) => q.total,
                render: (q) => <span className="font-black text-cyan-600 dark:text-cyan-400">{formatEGP(q.total)}</span>,
              },
              {
                key: 'status',
                label: 'النوع',
                defaultWidth: 115,
                align: 'center',
                filterType: 'select',
                filterOptions: [
                  { value: 'quote', label: 'عرض أسعار' },
                  { value: 'held', label: 'فاتورة معلقة' },
                ],
                filterValue: (q) => q.status,
                render: (q) => (
                  <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-bold">
                    {q.status === 'quote' ? 'عرض أسعار' : 'فاتورة معلقة'}
                  </span>
                ),
              },
            ]}
            actionsWidth={225}
            renderActions={(q) => (
              <div className="inline-flex items-center gap-1.5">
                <button
                  onClick={() => setPrintSale(q)}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 text-[11px] font-extrabold inline-flex items-center gap-1"
                  title="طباعة ومشاركة العرض (صورة / PDF / إكسل / واتساب)"
                >
                  <Share2 className="w-3.5 h-3.5" /> طباعة ومشاركة
                </button>
                <button
                  onClick={() => convertQuoteToSale(q, activeWallets[0] || 'خزينة المحل')}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> تحويل لبيع
                </button>
              </div>
            )}
            renderMobileCard={(q) => (
              <div className="p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-mono text-xs font-bold text-amber-500">{q.invoiceNo}</div>
                    <div className="font-extrabold text-sm">{q.customerName}</div>
                    <div className="text-[11px] text-slate-500">{formatDateTimeAr(q.createdAt)}</div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-500 text-[10px] font-bold">
                    {q.status === 'quote' ? 'عرض أسعار' : 'فاتورة معلقة'}
                  </span>
                </div>
                <div className="text-xs text-slate-500">{q.itemsSummary}</div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <span className="font-black text-base text-cyan-500">{formatEGP(q.total)}</span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setPrintSale(q)}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Printer className="w-3.5 h-3.5" /> طباعة
                    </button>
                    <button
                      onClick={() => convertQuoteToSale(q, activeWallets[0] || 'خزينة المحل')}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> تحويل لبيع
                    </button>
                  </div>
                </div>
              </div>
            )}
          />
        )}

        {/* Dedicated Tab: مرتجع البيع (Sales Return — Itemized from Invoice + Manual Product Return) */}
        {saleTab === 'sales_return' && (
          <div className="space-y-4">
            {/* Itemized or Full Return from an Existing Invoice */}
            <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-rose-500/30 p-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                <div className="font-extrabold text-sm text-rose-500 flex items-center gap-2">
                  <RotateCcw className="w-4 h-4" /> مرتجع جزئي أو كامل من فاتورة بيع سابقة (إعادة تلقائية للمخزن بسعر البيع الفعلي)
                </div>
                <input
                  value={retInvoiceSearch}
                  onChange={(e) => setRetInvoiceSearch(e.target.value)}
                  placeholder="ابحث برقم الفاتورة أو اسم العميل أو الصنف..."
                  className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 w-72 outline-none focus:border-rose-500"
                />
              </div>

              <div className="space-y-2 max-h-[380px] overflow-y-auto">
                {sales
                  .filter(
                    (s) =>
                      (s.status === 'completed' || s.status === 'partial_returned') &&
                      (!retInvoiceSearch.trim() ||
                        s.invoiceNo.toLowerCase().includes(retInvoiceSearch.trim().toLowerCase()) ||
                        s.customerName.toLowerCase().includes(retInvoiceSearch.trim().toLowerCase()) ||
                        s.itemsSummary.toLowerCase().includes(retInvoiceSearch.trim().toLowerCase()))
                  )
                  .slice(0, 15)
                  .map((s) => {
                    const hasItems = Boolean(s.items && s.items.length > 0);
                    const isExpanded = expandedReturnSaleId === s.id;
                    const selectedRefundTotal = isExpanded
                      ? (s.items || []).reduce((sum, it, idx) => {
                          const avail = getSaleLineAvailableQty(s, it, idx);
                          const q = Math.min(avail, Math.max(0, Number(returnItemQtys[`${it.productId}::${idx}`]) || 0));
                          return sum + q * it.unitPrice;
                        }, 0)
                      : 0;
                    const unpaidOnInvoice = Math.max(0, (s.total || 0) - (s.paidAmount || 0));
                    const excessOverDebt = Math.max(0, Math.round((selectedRefundTotal - unpaidOnInvoice) * 100) / 100);

                    return (
                      <div
                        key={s.id}
                        className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 overflow-hidden"
                      >
                        <div className="p-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-cyan-500">{s.invoiceNo}</span> —{' '}
                            <span className="font-extrabold">{s.customerName}</span>
                            {s.status === 'partial_returned' && (
                              <span className="mr-2 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-black">
                                مرتجعة جزئياً
                              </span>
                            )}
                            <span className="text-[11px] text-slate-400 mr-2">
                              ({formatDateTimeAr(s.createdAt)})
                            </span>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xl">
                              {s.itemsSummary}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-black text-sm">{formatEGP(s.total)}</span>
                            {hasItems ? (
                              <button
                                type="button"
                                onClick={() => toggleExpandReturnSale(s)}
                                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold inline-flex items-center gap-1"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>{isExpanded ? 'إغلاق' : 'تحديد أصناف المرتجع'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  if (
                                    !window.confirm(
                                      `تأكيد مرتجع كامل للفاتورة ${s.invoiceNo}؟\nالعميل: ${s.customerName}\nالقيمة: ${formatEGP(s.total)}`
                                    )
                                  ) {
                                    return;
                                  }
                                  void returnSale(s);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-600 dark:text-slate-300 hover:text-rose-500 border border-slate-200 dark:border-slate-700 font-bold"
                              >
                                مرتجع كامل للفاتورة
                              </button>
                            )}
                          </div>
                        </div>

                        {hasItems && isExpanded && (
                          <div className="p-3.5 bg-white dark:bg-[#0b1324] border-t border-slate-200 dark:border-slate-700 space-y-3">
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs text-right">
                                <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-500 font-bold">
                                  <tr>
                                    <th className="p-2">الصنف</th>
                                    <th className="p-2 text-center">المتاح للمرتجع</th>
                                    <th className="p-2 text-center">سعر البيع</th>
                                    <th className="p-2 text-center">الكمية المرتجعة</th>
                                    <th className="p-2 text-left">قيمة المرتجع</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {(s.items || []).map((it, idx) => {
                                    const key = `${it.productId}::${idx}`;
                                    const available = getSaleLineAvailableQty(s, it, idx);
                                    const alreadyRet = Math.max(0, Number(it.qty || 0) - available);
                                    const rq = Math.min(available, Math.max(0, Number(returnItemQtys[key] ?? 0)));
                                    const locked = available <= 0;
                                    return (
                                      <tr key={key} className={locked ? 'opacity-55 bg-slate-50/70 dark:bg-slate-900/40' : ''}>
                                        <td className="p-2 font-bold">
                                          {it.name}{' '}
                                          {it.sku && (
                                            <span className="font-mono text-[10px] text-slate-400">
                                              #{it.sku}
                                            </span>
                                          )}
                                          {alreadyRet > 0 && (
                                            <span className="mr-1.5 text-[10px] font-bold text-amber-600">
                                              (مرتجع سابقاً: {alreadyRet} من {it.qty})
                                            </span>
                                          )}
                                        </td>
                                        <td className="p-2 text-center font-black">
                                          {locked ? (
                                            <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-500 text-[10px]">
                                              0 (مرتجع بالكامل)
                                            </span>
                                          ) : (
                                            <span className="text-emerald-600 dark:text-emerald-400">{available}</span>
                                          )}
                                        </td>
                                        <td className="p-2 text-center font-semibold">
                                          {formatEGP(it.unitPrice)}
                                        </td>
                                        <td className="p-2 text-center">
                                          <input
                                            type="number"
                                            min={0}
                                            max={available}
                                            disabled={locked}
                                            value={rq}
                                            onChange={(e) =>
                                              setReturnItemQtys((prev) => ({
                                                ...prev,
                                                [key]: Math.min(
                                                  available,
                                                  Math.max(0, Number(e.target.value) || 0)
                                                ),
                                              }))
                                            }
                                            className="w-20 px-2 py-1 text-center rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-black disabled:opacity-40 disabled:cursor-not-allowed"
                                          />
                                        </td>
                                        <td className="p-2 text-left font-black text-rose-500">
                                          {formatEGP(rq * it.unitPrice)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {invRetRefundMode === 'credit' && excessOverDebt > 0 && (
                              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-xs space-y-2">
                                <div className="font-bold text-amber-800 dark:text-amber-300">
                                  متبقي المديونية على الفاتورة: {formatEGP(unpaidOnInvoice)} — قيمة المرتجع أكبر بـ {formatEGP(excessOverDebt)}. كيف تتصرف في الفرق؟
                                </div>
                                <div className="flex flex-wrap gap-3">
                                  <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                                    <input
                                      type="radio"
                                      name={`excess_${s.id}`}
                                      checked={invRetExcessMode === 'cash'}
                                      onChange={() => setInvRetExcessMode('cash')}
                                    />
                                    <span>رد الفرق ({formatEGP(excessOverDebt)}) نقدي من الخزينة المختارة</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                                    <input
                                      type="radio"
                                      name={`excess_${s.id}`}
                                      checked={invRetExcessMode === 'customer_credit'}
                                      onChange={() => setInvRetExcessMode('customer_credit')}
                                    />
                                    <span>تحويل الفرق لرصيد دائن للعميل</span>
                                  </label>
                                </div>
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                              <div>
                                <label className="block font-bold mb-1">طريقة رد المبلغ</label>
                                <select
                                  value={invRetRefundMode}
                                  onChange={(e) =>
                                    setInvRetRefundMode(e.target.value as 'cash' | 'credit')
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                                >
                                  <option value="cash">رد نقدي من الخزينة</option>
                                  <option value="credit">خصم من مديونية العميل</option>
                                </select>
                              </div>
                              <div>
                                <label className="block font-bold mb-1">الخزينة</label>
                                <select
                                  value={invRetWallet}
                                  onChange={(e) => setInvRetWallet(e.target.value)}
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                                >
                                  {activeWallets.map((w) => (
                                    <option key={w} value={w}>
                                      {w}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block font-bold mb-1">سبب المرتجع</label>
                                <input
                                  value={invRetNote}
                                  onChange={(e) => setInvRetNote(e.target.value)}
                                  placeholder="مثال: استبدال موديل..."
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={selectedRefundTotal <= 0}
                                onClick={() => handleItemizedReturn(s)}
                                className="py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-black inline-flex items-center justify-center gap-1.5"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                تأكيد المرتجع ({formatEGP(selectedRefundTotal)})
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                {sales.filter((s) => s.status === 'completed' || s.status === 'partial_returned').length === 0 && (
                  <div className="text-center py-6 text-slate-400">
                    لا توجد فواتير مبيعات مكتملة حالياً
                  </div>
                )}
              </div>
            </div>

            {/* Direct Manual Product Sales Return */}
            <form
              onSubmit={handleSalesReturn}
              className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                <div className="font-extrabold text-sm text-rose-500 flex items-center gap-2">
                  <RotateCcw className="w-4 h-4" /> تسجيل مرتجع بيع صنف مباشر (بدون رقم فاتورة)
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold mb-1">الصنف المرتجع للمخزن *</label>
                  <ProductPickerField
                    required
                    value={sretProdId}
                    onChange={(p) => {
                      setSretProdId(p ? p.id : '');
                      if (p) setSretPrice(p.retailPrice);
                    }}
                    placeholder="— اختر الصنف أو ابحث بالأعمدة —"
                    modalTitle="اختيار الصنف المرتجع للمخزن (مرتجع بيع)"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">الكمية المرتجعة</label>
                  <input
                    type="number"
                    min={1}
                    value={sretQty}
                    onChange={(e) => setSretQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">سعر الوحدة المرتجع (ج.م)</label>
                  <input
                    type="number"
                    min={0}
                    value={sretPrice}
                    onChange={(e) => setSretPrice(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">العميل</label>
                  <select
                    value={sretCustId}
                    onChange={(e) => setSretCustId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    <option value="">عميل نقدي</option>
                    {customers
                      .filter((c) => c.kind === 'customer' || c.kind === 'rep')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">طريقة رد القيمة</label>
                  <select
                    value={sretRefundMode}
                    onChange={(e) => setSretRefundMode(e.target.value as 'cash' | 'credit')}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    <option value="cash">رد نقدي من الخزينة</option>
                    <option value="credit">خصم من مديونية العميل (آجل)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">الخزينة / المحفظة</label>
                  <select
                    value={sretWallet}
                    onChange={(e) => setSretWallet(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    {activeWallets.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">سبب المرتجع / رقم الفاتورة</label>
                  <input
                    value={sretNote}
                    onChange={(e) => setSretNote(e.target.value)}
                    placeholder="اختياري..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" /> تأكيد مرتجع البيع ({formatEGP(sretQty * sretPrice)})
                </button>
              </div>
            </form>

            {/* Sales Returns Log */}
            <SmartDataTable<Transaction>
              tableId="sales_returns_log"
              title={`سجل مرتجعات البيع (${returnedSalesInvoices.length} فاتورة مرتجعة)`}
              rows={salesReturnTx}
              getRowKey={(t) => t.id}
              enableGlobalSearch={true}
              globalSearchPlaceholder="بحث برقم المرجع، العميل، أو التفاصيل..."
              emptyText="لا توجد مرتجعات بيع مسجلة حتى الآن"
              columns={[
                {
                  key: 'refNo',
                  label: 'المرجع',
                  defaultWidth: 135,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (t) => t.refNo,
                  sortValue: (t) => t.refNo,
                  render: (t) => <span className="font-mono font-bold text-rose-500">{t.refNo}</span>,
                },
                {
                  key: 'partyName',
                  label: 'العميل',
                  defaultWidth: 150,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (t) => t.partyName,
                  sortValue: (t) => t.partyName,
                  render: (t) => <span className="font-bold">{t.partyName}</span>,
                },
                {
                  key: 'note',
                  label: 'التفاصيل',
                  defaultWidth: 260,
                  filterType: 'text',
                  filterValue: (t) => t.note,
                  render: (t) => <span className="truncate block" title={t.note}>{t.note}</span>,
                },
                {
                  key: 'walletName',
                  label: 'الخزينة',
                  defaultWidth: 130,
                  filterType: 'select',
                  filterOptions: Array.from(new Set([...activeWallets, ...salesReturnTx.map((x) => x.walletName).filter(Boolean)])).map((w) => ({ value: w, label: w })),
                  filterValue: (t) => t.walletName,
                  render: (t) => <span className="text-slate-500 font-semibold">{t.walletName}</span>,
                },
                {
                  key: 'amount',
                  label: 'المبلغ المرتجع',
                  defaultWidth: 125,
                  align: 'center',
                  sortable: true,
                  filterType: 'number',
                  filterValue: (t) => t.amount,
                  sortValue: (t) => t.amount,
                  render: (t) => (
                    <span className="font-extrabold text-rose-500">
                      {t.amount > 0 ? formatEGP(t.amount) : 'خصم آجل'}
                    </span>
                  ),
                },
                {
                  key: 'createdAt',
                  label: 'التاريخ',
                  defaultWidth: 150,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (t) => formatDateTimeAr(t.createdAt),
                  sortValue: (t) => t.createdAt,
                  render: (t) => <span className="text-slate-500 text-[11px]">{formatDateTimeAr(t.createdAt)}</span>,
                },
              ]}
              actionsLabel="فاتورة المرتجع"
              actionsWidth={135}
              renderActions={(t) => (
                <button
                  type="button"
                  onClick={() => setPrintTx(t)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-extrabold"
                  title="طباعة ومشاركة فاتورة المرتجع (صورة / PDF / إكسل / واتساب)"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <Printer className="w-3.5 h-3.5" />
                  <span>الفاتورة</span>
                </button>
              )}
              renderFooterSummary={(rowsNow) => (
                <span>
                  إجمالي المرتجعات المعروضة:{' '}
                  <strong className="text-rose-500">{formatEGP(rowsNow.reduce((s, x) => s + x.amount, 0))}</strong>
                </span>
              )}
            />
          </div>
        )}

        {/* Dedicated Tab: الشراء والتوريد (Multi-Item Purchase Invoice Cart — Cash / Credit / Partial) */}
        {saleTab === 'purchases' && (
          <div className="space-y-4">
            <form
              onSubmit={handleCompletePurchase}
              className="bg-white dark:bg-[#0f172a] rounded-2xl border border-emerald-500/30 p-5 space-y-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <div className="font-extrabold text-sm text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
                  <PackagePlus className="w-4 h-4" /> فاتورة شراء / توريد بضاعة متعددة الأصناف (نقدي / آجل / سداد جزئي)
                </div>
                <button
                  type="button"
                  onClick={() => setPurPickerOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-extrabold inline-flex items-center gap-1.5 shadow-sm"
                >
                  <Search className="w-4 h-4" /> بحث بالأعمدة وإضافة أصناف للفاتورة
                </button>
              </div>

              {/* Quick Dropdown + Search Icon Picker Bar */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 items-end">
                <div className="lg:col-span-2">
                  <label className="block font-bold mb-1">
                    إضافة سريعة من القائمة أو البحث التفصيلي بالأعمدة والفلترة:
                  </label>
                  <ProductPickerField
                    value={purQuickId}
                    onChange={(p) => {
                      if (p) {
                        addToPurchaseCart(p);
                        setPurQuickId('');
                      }
                    }}
                    allowServices={false}
                    placeholder="— اختر صنفاً لإضافته لفاتورة الشراء —"
                    modalTitle="البحث المتقدم وإضافة أصناف لفاتورة الشراء"
                  />
                </div>
                <div className="flex items-center justify-between lg:justify-end gap-2 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                  <span className="font-bold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1.5">
                    <ShoppingCart className="w-4 h-4" /> أصناف الفاتورة: {purCart.length}
                  </span>
                  {purCart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPurCart([])}
                      className="text-[11px] font-bold text-rose-500 hover:underline"
                    >
                      تفريغ السلة
                    </button>
                  )}
                </div>
              </div>

              {/* Multi-Item Purchase Cart Table */}
              {purCart.length > 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 font-bold">
                      <tr>
                        <th className="p-2.5">الكود</th>
                        <th className="p-2.5">الصنف</th>
                        <th className="p-2.5 text-center">الرصيد الحالي</th>
                        <th className="p-2.5 text-center">الكمية الموردة</th>
                        <th className="p-2.5 text-center">سعر شراء الوحدة (ج.م)</th>
                        <th className="p-2.5 text-left">إجمالي السطر</th>
                        <th className="p-2.5 text-center">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {purCart.map((item) => (
                        <tr key={item.productId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="p-2.5 font-mono text-[11px] text-cyan-500 font-bold">
                            {item.sku}
                          </td>
                          <td className="p-2.5 font-bold">
                            <div>{item.name}</div>
                            <div className="text-[10px] text-slate-400">{item.category}</div>
                          </td>
                          <td className="p-2.5 text-center text-slate-500 font-bold">
                            {item.currentQty}
                          </td>
                          <td className="p-2.5 text-center">
                            <input
                              type="number"
                              min={1}
                              value={item.qty}
                              onChange={(e) => {
                                const q = Math.max(1, Number(e.target.value) || 1);
                                setPurCart((prev) =>
                                  prev.map((x) =>
                                    x.productId === item.productId ? { ...x, qty: q } : x
                                  )
                                );
                              }}
                              className="w-20 px-2 py-1 text-center rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-black"
                            />
                          </td>
                          <td className="p-2.5 text-center">
                            <input
                              type="number"
                              min={0}
                              value={item.unitCost}
                              onChange={(e) => {
                                const c = Math.max(0, Number(e.target.value) || 0);
                                setPurCart((prev) =>
                                  prev.map((x) =>
                                    x.productId === item.productId ? { ...x, unitCost: c } : x
                                  )
                                );
                              }}
                              className="w-28 px-2 py-1 text-center rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-black"
                            />
                          </td>
                          <td className="p-2.5 text-left font-black text-emerald-600 dark:text-emerald-400">
                            {formatEGP(item.qty * item.unitCost)}
                          </td>
                          <td className="p-2.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setPurCart((prev) =>
                                  prev.filter((x) => x.productId !== item.productId)
                                )
                              }
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-7 px-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
                  <div className="text-slate-500 font-bold">
                    فاتورة الشراء فارغة حالياً — أضف أصنافاً من القائمة أعلاه أو افتح شاشة البحث بالأعمدة والفلترة
                  </div>
                  <button
                    type="button"
                    onClick={() => setPurPickerOpen(true)}
                    className="px-4 py-2 rounded-xl bg-cyan-600/15 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-600/25 font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" /> فتح البحث المتقدم بالأعمدة
                  </button>
                </div>
              )}

              {/* Supplier, Discount, Payment Mode, Wallet & Totals */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block font-bold mb-1">المورد</label>
                  <select
                    value={purSupplierId}
                    onChange={(e) => setPurSupplierId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    <option value="">مورد نقدي</option>
                    {customers
                      .filter((c) => c.kind === 'supplier')
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">خصم مكتسب (ج.م)</label>
                  <input
                    type="number"
                    min={0}
                    value={purDiscount}
                    onChange={(e) => setPurDiscount(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">طريقة السداد</label>
                  <select
                    value={purPayMode}
                    onChange={(e) => {
                      const m = e.target.value as 'cash' | 'credit' | 'partial';
                      setPurPayMode(m);
                      if (m === 'partial' && purPaidAmount === 0) {
                        setPurPaidAmount(Math.round(purNetTotal / 2));
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    <option value="cash">نقدي بالكامل (خصم من الخزينة)</option>
                    <option value="credit">آجل بالكامل (على حساب المورد)</option>
                    <option value="partial">سداد جزئي (دفعة + متبقي آجل)</option>
                  </select>
                </div>
                {purPayMode === 'partial' ? (
                  <div>
                    <label className="block font-bold mb-1">الدفعة المدفوعة الآن (ج.م)</label>
                    <input
                      type="number"
                      min={0}
                      max={purNetTotal}
                      value={purPaidAmount}
                      onChange={(e) => setPurPaidAmount(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-400/50 font-black"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-bold mb-1">الخزينة / المحفظة</label>
                    <select
                      value={purWallet}
                      onChange={(e) => setPurWallet(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    >
                      {activeWallets.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block font-bold mb-1">ملاحظة / رقم فاتورة المورد</label>
                  <input
                    value={purNote}
                    onChange={(e) => setPurNote(e.target.value)}
                    placeholder="مثال: فاتورة رقم 445..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                {purPayMode === 'partial' && (
                  <div>
                    <label className="block font-bold mb-1">الخزينة / المحفظة</label>
                    <select
                      value={purWallet}
                      onChange={(e) => setPurWallet(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                    >
                      {activeWallets.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {([0, 1] as const).map((idx) =>
                  purCalcLabels[idx] ? (
                    <div key={`pcalc-${idx}`}>
                      <label className="block font-bold mb-1 text-sky-600 dark:text-sky-400">
                        {purCalcLabels[idx]} (إضافة للشراء)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={purExtraAmounts[idx]}
                        onChange={(e) => {
                          const next: [number, number] = [purExtraAmounts[0], purExtraAmounts[1]];
                          next[idx] = Math.max(0, Number(e.target.value) || 0);
                          setPurExtraAmounts(next);
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-sky-50/50 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800 font-black"
                      />
                    </div>
                  ) : null
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold">
                    الإجمالي: {formatEGP(purSubtotal)}
                  </span>
                  {purExtraTotal > 0 && (
                    <span className="px-3 py-1.5 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 font-bold">
                      إضافات: +{formatEGP(purExtraTotal)}
                    </span>
                  )}
                  {purDiscount > 0 && (
                    <span className="px-3 py-1.5 rounded-xl bg-rose-500/10 text-rose-500 font-bold">
                      خصم: -{formatEGP(purDiscount)}
                    </span>
                  )}
                  <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-black">
                    الصافي: {formatEGP(purNetTotal)}
                  </span>
                  <span className="px-3 py-1.5 rounded-xl bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 font-bold">
                    مدفوع: {formatEGP(purEffectivePaid)}
                  </span>
                  {purRemainingCredit > 0 && (
                    <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 font-extrabold">
                      متبقي آجل للمورد: {formatEGP(purRemainingCredit)}
                    </span>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={purCart.length === 0}
                  className="py-2.5 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-black inline-flex items-center gap-1.5 shadow"
                >
                  <Plus className="w-4 h-4" /> حفظ فاتورة الشراء ({formatEGP(purNetTotal)})
                </button>
              </div>
            </form>

            <ProductPickerModal
              open={purPickerOpen}
              onClose={() => setPurPickerOpen(false)}
              onSelect={(p) => addToPurchaseCart(p)}
              title="البحث المتقدم بالأعمدة — إضافة أصناف لفاتورة الشراء"
              multiAdd={true}
              allowServices={false}
              selectedCounts={purSelectedCounts}
            />

            <SmartDataTable<Transaction>
              tableId="purchases_invoices_review"
              title="مراجعة فواتير الشراء والتوريد"
              rows={purchases}
              getRowKey={(p) => p.id}
              enableGlobalSearch={true}
              globalSearchPlaceholder="بحث برقم الفاتورة، المورد، أو التفاصيل..."
              emptyText="لا توجد فواتير شراء مسجلة حتى الآن"
              columns={[
                {
                  key: 'refNo',
                  label: 'المرجع',
                  defaultWidth: 135,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (p) => p.refNo,
                  sortValue: (p) => p.refNo,
                  render: (p) => <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">{p.refNo}</span>,
                },
                {
                  key: 'partyName',
                  label: 'المورد',
                  defaultWidth: 155,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (p) => p.partyName,
                  sortValue: (p) => p.partyName,
                  render: (p) => <span className="font-extrabold">{p.partyName}</span>,
                },
                {
                  key: 'note',
                  label: 'التفاصيل والأصناف',
                  defaultWidth: 270,
                  filterType: 'text',
                  filterValue: (p) => p.note,
                  render: (p) => <span className="truncate block" title={p.note}>{p.note}</span>,
                },
                {
                  key: 'walletName',
                  label: 'الخزينة',
                  defaultWidth: 130,
                  filterType: 'select',
                  filterOptions: Array.from(new Set([...activeWallets, ...purchases.map((x) => x.walletName).filter(Boolean)])).map((w) => ({ value: w, label: w })),
                  filterValue: (p) => p.walletName,
                  render: (p) => <span className="text-slate-500 font-semibold">{p.walletName}</span>,
                },
                {
                  key: 'amount',
                  label: 'المدفوع',
                  defaultWidth: 125,
                  align: 'center',
                  sortable: true,
                  filterType: 'number',
                  filterValue: (p) => p.amount,
                  sortValue: (p) => p.amount,
                  render: (p) => (
                    <span className="font-extrabold text-rose-500">
                      {p.amount > 0 ? formatEGP(p.amount) : 'آجل للمورد'}
                    </span>
                  ),
                },
                {
                  key: 'createdAt',
                  label: 'التاريخ',
                  defaultWidth: 150,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (p) => formatDateTimeAr(p.createdAt),
                  sortValue: (p) => p.createdAt,
                  render: (p) => <span className="text-slate-500 text-[11px]">{formatDateTimeAr(p.createdAt)}</span>,
                },
              ]}
              actionsLabel="فاتورة الشراء"
              actionsWidth={135}
              renderActions={(p) => (
                <button
                  type="button"
                  onClick={() => setPrintTx(p)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-[11px] font-extrabold"
                  title="طباعة ومشاركة فاتورة الشراء (صورة / PDF / إكسل / واتساب)"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <Printer className="w-3.5 h-3.5" />
                  <span>الفاتورة</span>
                </button>
              )}
              renderFooterSummary={(rowsNow) => (
                <span>
                  إجمالي المدفوع للموردين:{' '}
                  <strong className="text-rose-500">{formatEGP(rowsNow.reduce((s, x) => s + x.amount, 0))}</strong>
                </span>
              )}
            />
          </div>
        )}

        {/* Dedicated Tab: مرتجع الشراء للمورد (Purchase Return) */}
        {saleTab === 'purchase_return' && (
          <div className="space-y-4">
            <form
              onSubmit={handlePurchaseReturn}
              className="bg-white dark:bg-[#0f172a] rounded-2xl border border-orange-500/30 p-5 space-y-3 text-xs"
            >
              <div className="font-extrabold text-sm text-orange-500 flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                <RotateCcw className="w-4 h-4" /> تسجيل مرتجع شراء للمورد (خصم من المخزن + استرداد نقدي أو خصم من حساب المورد)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold mb-1">الصنف المرتجع للمورد *</label>
                  <ProductPickerField
                    required
                    onlyInStock={true}
                    allowServices={false}
                    value={pretProdId}
                    onChange={(p) => {
                      setPretProdId(p ? p.id : '');
                      if (p) setPretCost(p.costPrice);
                    }}
                    placeholder="— اختر الصنف المتوفر أو ابحث بالأعمدة —"
                    modalTitle="اختيار الصنف المرتجع للمورد (مرتجع شراء)"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">الكمية المرتجعة للمورد</label>
                  <input
                    type="number"
                    min={1}
                    value={pretQty}
                    onChange={(e) => setPretQty(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">سعر شراء الوحدة (ج.م)</label>
                  <input
                    type="number"
                    min={0}
                    value={pretCost}
                    onChange={(e) => setPretCost(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">المورد</label>
                  <select
                    value={pretSupplierId}
                    onChange={(e) => setPretSupplierId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    <option value="">مورد نقدي</option>
                    {customers
                      .filter((c) => c.kind === 'supplier')
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">طريقة تسوية المرتجع</label>
                  <select
                    value={pretRefundMode}
                    onChange={(e) => setPretRefundMode(e.target.value as 'cash' | 'credit')}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    <option value="cash">استرداد نقدي للخزينة</option>
                    <option value="credit">خصم من حساب المورد الآجل</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">الخزينة المستلمة</label>
                  <select
                    value={pretWallet}
                    onChange={(e) => setPretWallet(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    {activeWallets.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">سبب الإرجاع للمورد</label>
                  <input
                    value={pretNote}
                    onChange={(e) => setPretNote(e.target.value)}
                    placeholder="مثال: قطعة تالفة / ضمان مورد..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="py-2.5 px-5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-black inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" /> تأكيد مرتجع الشراء ({formatEGP(pretQty * pretCost)})
                </button>
              </div>
            </form>

            <SmartDataTable<Transaction>
              tableId="purchase_returns_log"
              title="سجل مرتجعات الشراء للموردين"
              rows={purchaseReturns}
              getRowKey={(p) => p.id}
              enableGlobalSearch={true}
              globalSearchPlaceholder="بحث برقم المرجع، المورد، أو التفاصيل..."
              emptyText="لا توجد مرتجعات شراء مسجلة حتى الآن"
              columns={[
                {
                  key: 'refNo',
                  label: 'المرجع',
                  defaultWidth: 135,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (p) => p.refNo,
                  sortValue: (p) => p.refNo,
                  render: (p) => <span className="font-mono font-bold text-orange-500">{p.refNo}</span>,
                },
                {
                  key: 'partyName',
                  label: 'المورد',
                  defaultWidth: 155,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (p) => p.partyName,
                  sortValue: (p) => p.partyName,
                  render: (p) => <span className="font-extrabold">{p.partyName}</span>,
                },
                {
                  key: 'note',
                  label: 'التفاصيل',
                  defaultWidth: 260,
                  filterType: 'text',
                  filterValue: (p) => p.note,
                  render: (p) => <span className="truncate block" title={p.note}>{p.note}</span>,
                },
                {
                  key: 'walletName',
                  label: 'الخزينة',
                  defaultWidth: 130,
                  filterType: 'select',
                  filterOptions: Array.from(new Set([...activeWallets, ...purchaseReturns.map((x) => x.walletName).filter(Boolean)])).map((w) => ({ value: w, label: w })),
                  filterValue: (p) => p.walletName,
                  render: (p) => <span className="text-slate-500 font-semibold">{p.walletName}</span>,
                },
                {
                  key: 'amount',
                  label: 'المبلغ المسترد',
                  defaultWidth: 130,
                  align: 'center',
                  sortable: true,
                  filterType: 'number',
                  filterValue: (p) => p.amount,
                  sortValue: (p) => p.amount,
                  render: (p) => (
                    <span className="font-extrabold text-emerald-500">
                      {p.amount > 0 ? `+ ${formatEGP(p.amount)}` : 'خصم من حساب المورد'}
                    </span>
                  ),
                },
                {
                  key: 'createdAt',
                  label: 'التاريخ',
                  defaultWidth: 150,
                  sortable: true,
                  filterType: 'text',
                  filterValue: (p) => formatDateTimeAr(p.createdAt),
                  sortValue: (p) => p.createdAt,
                  render: (p) => <span className="text-slate-500 text-[11px]">{formatDateTimeAr(p.createdAt)}</span>,
                },
              ]}
              actionsLabel="فاتورة المرتجع"
              actionsWidth={135}
              renderActions={(p) => (
                <button
                  type="button"
                  onClick={() => setPrintTx(p)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-orange-500/10 hover:bg-orange-500/20 text-orange-600 dark:text-orange-400 text-[11px] font-extrabold"
                  title="طباعة ومشاركة فاتورة مرتجع الشراء (صورة / PDF / إكسل / واتساب)"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <Printer className="w-3.5 h-3.5" />
                  <span>الفاتورة</span>
                </button>
              )}
              renderFooterSummary={(rowsNow) => (
                <span>
                  إجمالي المسترد من الموردين:{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">
                    {formatEGP(rowsNow.reduce((s, x) => s + x.amount, 0))}
                  </strong>
                </span>
              )}
            />
          </div>
        )}
        <InvoicePrintModal
          sale={printSale}
          transaction={printTx}
          onClose={() => {
            setPrintSale(null);
            setPrintTx(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {hideTreasuryBalance ? (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold">
          وضع تسليم العهدة فقط — أرصدة وحركة الخزينة الرئيسية مخفية وفق صلاحيات حسابك؛ يمكنك تحويل/تسليم عهدتك للخزينة المستلمة من النموذج أدناه.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
          {walletBalances.map((w) => (
            <div
              key={w.name}
              className={`p-4 rounded-2xl bg-white dark:bg-[#0f172a] border space-y-1.5 ${
                w.disabled ? 'border-amber-500/50 opacity-90' : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold text-slate-500 truncate">
                  {w.name}
                </span>
                {w.disabled ? (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[9px] font-black shrink-0">
                    معطّلة
                  </span>
                ) : (
                  <Wallet className="w-4 h-4 text-cyan-500 shrink-0" />
                )}
              </div>
              <div className="text-lg font-black text-slate-900 dark:text-white">{formatEGP(w.balance)}</div>
              <div className="text-[10px] flex items-center justify-between text-slate-500">
                <span className="text-emerald-500">+{formatEGP(w.totalIn)}</span>
                <span className="text-rose-500">-{formatEGP(w.totalOut)}</span>
              </div>
              {w.fees > 0 && (
                <div className="text-[10px] font-bold text-cyan-500">عمولات: {formatEGP(w.fees)}</div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Sahl Wallet-to-Wallet Transfer Bar (تحويل من خزينة لأخرى) */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (trfAmount <= 0) return;
          await transferBetweenWallets({
            fromWallet: trfFrom,
            toWallet: trfTo,
            amount: trfAmount,
            fee: trfFee,
            note: trfNote,
          });
          setTrfAmount(0);
          setTrfFee(0);
          setTrfNote('');
        }}
        className="bg-gradient-to-l from-cyan-600/10 via-sky-600/5 to-emerald-600/10 rounded-2xl border border-cyan-500/25 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end text-xs"
      >
        <div>
          <label className="block font-bold mb-1">تحويل من خزينة / عهدة</label>
          <select
            value={trfFrom}
            onChange={(e) => setTrfFrom(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
          >
            {activeWallets.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block font-bold mb-1">
            إلى خزينة / محفظة
            {forcedTransferTarget && (
              <span className="mr-1.5 text-[10px] text-amber-600 dark:text-amber-400 font-black">
                (إجبارية)
              </span>
            )}
          </label>
          <select
            value={forcedTransferTarget || trfTo}
            disabled={Boolean(forcedTransferTarget)}
            onChange={(e) => setTrfTo(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold disabled:bg-amber-50 dark:disabled:bg-amber-950/30 disabled:border-amber-400"
          >
            {(forcedTransferTarget
              ? Array.from(new Set([forcedTransferTarget, ...allActiveWallets]))
              : allActiveWallets
            ).map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block font-bold mb-1">المبلغ (ج.م)</label>
          <input
            type="number"
            min={1}
            required
            value={trfAmount}
            onChange={(e) => setTrfAmount(Math.max(0, Number(e.target.value) || 0))}
            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-black"
          />
        </div>
        <div>
          <label className="block font-bold mb-1">رسوم تحويل (إن وجدت)</label>
          <input
            type="number"
            min={0}
            value={trfFee}
            onChange={(e) => setTrfFee(Math.max(0, Number(e.target.value) || 0))}
            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
          />
        </div>
        <div>
          <label className="block font-bold mb-1">ملاحظة</label>
          <input
            value={trfNote}
            onChange={(e) => setTrfNote(e.target.value)}
            placeholder="تقفيل عهدة / تغذية خزينة..."
            className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          />
        </div>
        <button
          type="submit"
          className="py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black flex items-center justify-center gap-1.5"
        >
          <ArrowLeftRight className="w-4 h-4" /> تحويل بين الخزائن
        </button>
      </form>

      <form
        onSubmit={handleAddTx}
        className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs"
      >
        <div className="font-extrabold text-sm flex items-center gap-2">
          <ArrowLeftRight className="w-4 h-4 text-cyan-500" /> تسجيل تحويل محفظة / سند قبض أو صرف / مصروف
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block font-bold mb-1">نوع العملية</label>
            <select
              value={txType}
              onChange={(e) => setTxType(e.target.value as Transaction['type'])}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
            >
              <option value="transfer">تحويل محفظة إلكترونية</option>
              <option value="debt_payment">سند قبض / صرف</option>
              <option value="expense">مصروف تشغيل</option>
              <option value="salary">راتب / عمولة موظف</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">الاتجاه</label>
            <select
              disabled={txType === 'expense' || txType === 'salary'}
              value={txType === 'expense' || txType === 'salary' ? 'out' : txDir}
              onChange={(e) => setTxDir(e.target.value as 'in' | 'out')}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
            >
              <option value="in">قبض / وارد (+)</option>
              <option value="out">صرف / منصرف (-)</option>
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">الخزينة / المحفظة</label>
            <select
              value={txWallet}
              onChange={(e) => setTxWallet(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            >
              {activeWallets.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-bold mb-1">المبلغ (ج.م)</label>
            <input
              type="number"
              required
              min={1}
              value={txAmount}
              onChange={(e) => setTxAmount(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">العمولة / الربح</label>
            <input
              type="number"
              disabled={txType !== 'transfer'}
              value={txFee}
              onChange={(e) => setTxFee(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
            />
          </div>
          <div>
            <label className="block font-bold mb-1">البيان / الطرف</label>
            <input
              value={txParty}
              onChange={(e) => setTxParty(e.target.value)}
              placeholder="مثال: كهرباء، تحويل 010..."
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <input
            value={txNote}
            onChange={(e) => setTxNote(e.target.value)}
            placeholder="ملاحظة إضافية..."
            className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          />
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold"
          >
            تسجيل الحركة المالية
          </button>
        </div>
      </form>

      {!hideTreasuryBalance && (
        <SmartDataTable<Transaction>
          tableId="treasury_transactions_log"
          title="سجل حركات الخزينة والمحافظ والتحويلات"
          rows={transactions}
          getRowKey={(t) => t.id}
          enableGlobalSearch={true}
          globalSearchPlaceholder="بحث بالمرجع، المحفظة، البيان، أو التصنيف..."
          emptyText="لا توجد حركات مالية مسجلة حتى الآن"
          columns={[
            {
              key: 'refNo',
              label: 'المرجع',
              defaultWidth: 130,
              sortable: true,
              filterType: 'text',
              filterValue: (t) => t.refNo,
              sortValue: (t) => t.refNo,
              render: (t) => <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">{t.refNo}</span>,
            },
            {
              key: 'walletName',
              label: 'المحفظة / الخزينة',
              defaultWidth: 140,
              filterType: 'select',
              filterOptions: Array.from(new Set([...activeWallets, ...transactions.map((x) => x.walletName).filter(Boolean)])).map((w) => ({ value: w, label: w })),
              filterValue: (t) => t.walletName,
              sortValue: (t) => t.walletName,
              render: (t) => <span className="font-bold">{t.walletName}</span>,
            },
            {
              key: 'partyName',
              label: 'البيان / الطرف',
              defaultWidth: 210,
              sortable: true,
              filterType: 'text',
              filterValue: (t) => `${t.partyName} ${t.note || ''}`,
              sortValue: (t) => t.partyName,
              render: (t) => (
                <div className="min-w-0">
                  <div className="font-bold truncate">{t.partyName}</div>
                  {t.note && <div className="text-[10px] text-slate-500 truncate">{t.note}</div>}
                </div>
              ),
            },
            {
              key: 'category',
              label: 'التصنيف',
              defaultWidth: 130,
              filterType: 'select',
              filterOptions: Array.from(new Set(transactions.map((x) => x.category).filter(Boolean))).map((c) => ({ value: c, label: c })),
              filterValue: (t) => t.category,
              render: (t) => (
                <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold">
                  {t.category}
                </span>
              ),
            },
            {
              key: 'direction',
              label: 'الاتجاه',
              defaultWidth: 95,
              align: 'center',
              filterType: 'select',
              filterOptions: [
                { value: 'in', label: 'وارد (+)' },
                { value: 'out', label: 'صادر (-)' },
              ],
              filterValue: (t) => t.direction,
              render: (t) => (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    t.direction === 'in' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-rose-500/15 text-rose-500'
                  }`}
                >
                  {t.direction === 'in' ? 'وارد' : 'صادر'}
                </span>
              ),
            },
            {
              key: 'amount',
              label: 'المبلغ',
              defaultWidth: 120,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterValue: (t) => t.amount,
              sortValue: (t) => t.amount,
              render: (t) => (
                <span
                  className={`inline-flex items-center gap-1 font-extrabold ${
                    t.direction === 'in' ? 'text-emerald-500' : 'text-rose-500'
                  }`}
                >
                  {t.direction === 'in' ? (
                    <ArrowDownLeft className="w-3.5 h-3.5" />
                  ) : (
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  )}
                  {formatEGP(t.amount)}
                </span>
              ),
            },
            {
              key: 'fee',
              label: 'العمولة',
              defaultWidth: 95,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterValue: (t) => t.fee,
              sortValue: (t) => t.fee,
              render: (t) => <span className="font-bold text-cyan-500">{t.fee > 0 ? formatEGP(t.fee) : '—'}</span>,
            },
            {
              key: 'createdAt',
              label: 'التاريخ',
              defaultWidth: 150,
              sortable: true,
              filterType: 'text',
              filterValue: (t) => formatDateTimeAr(t.createdAt),
              sortValue: (t) => t.createdAt,
              render: (t) => <span className="text-slate-500 text-[11px]">{formatDateTimeAr(t.createdAt)}</span>,
            },
          ]}
          actionsLabel="إجراءات"
          actionsWidth={115}
          renderActions={(t) => (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPrintTx(t)}
                className="p-1.5 rounded-lg text-sky-600 dark:text-sky-400 hover:bg-sky-500/15"
                title="طباعة ومشاركة السند / الفاتورة (صورة / PDF / إكسل / واتساب)"
              >
                <Share2 className="w-3.5 h-3.5" />
              </button>
              {!t.voided && !t.reversesRefNo ? (
                (isOwner || currentAppUser?.role === 'manager') &&
                !['sale', 'purchase', 'sale_return', 'purchase_return', 'installment'].includes(t.type) ? (
                  <button
                    onClick={() => {
                      const reason = window.prompt(`اكتب سبب إلغاء الحركة المالية ${t.refNo} (سيتم إنشاء قيد عكسي بدون حذف):`);
                      if (reason && reason.trim()) {
                        void voidTransaction(t.id, reason.trim());
                      }
                    }}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                    title="إلغاء الحركة (قيد عكسي)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ) : null
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] font-bold text-slate-500">
                  {t.voided ? 'ملغاة' : 'عكسي'}
                </span>
              )}
            </div>
          )}
          renderFooterSummary={(rowsNow) => {
            const activeRows = rowsNow.filter(
              (x) => !x.voided && !x.reversesRefNo && !(x.refNo || '').startsWith('VOID-')
            );
            const sumIn = Math.round(activeRows.filter((x) => x.direction === 'in').reduce((s, x) => s + x.amount + (x.fee || 0), 0) * 100) / 100;
            const sumOut = Math.round(activeRows.filter((x) => x.direction === 'out').reduce((s, x) => s + x.amount + (x.fee || 0), 0) * 100) / 100;
            return (
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  الوارد: <strong className="text-emerald-600 dark:text-emerald-400">{formatEGP(sumIn)}</strong>
                </span>
                <span>
                  الصادر: <strong className="text-rose-500">{formatEGP(sumOut)}</strong>
                </span>
                <span>
                  الصافي: <strong className="text-cyan-600 dark:text-cyan-400">{formatEGP(sumIn - sumOut)}</strong>
                </span>
              </div>
            );
          }}
        />
      )}
      <InvoicePrintModal transaction={printTx} onClose={() => setPrintTx(null)} />
    </div>
  );
}
