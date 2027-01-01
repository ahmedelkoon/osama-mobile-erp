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
import { useOperationId } from '../utils/operationId';
import { manualPurchaseUnitCost } from '../utils/accounting';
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
  const operationId = useOperationId();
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
  const [txExpenseCategory, setTxExpenseCategory] = useState('إيجار');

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
          unitCost: manualPurchaseUnitCost(p),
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
      operationId: operationId.current(),
    });
    if (savedPurTx) {
      operationId.reset();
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
      operationId: operationId.current(),
    });
    if (retTx) {
      operationId.reset();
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
      partyName: txParty.trim() || (txType === 'transfer' ? 'تحويل محفظة' : txExpenseCategory),
      category:
        txType === 'transfer' ? 'تحويلات محافظ إلكترونية' : txExpenseCategory,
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
            operationId: operationId.current(),
          });
          operationId.reset();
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
              <option value="expense">مصروف تشغيل</option>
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
        {txType === 'expense' && (
          <div>
            <label className="block font-bold mb-1">بند المصروف</label>
            <select
              value={txExpenseCategory}
              onChange={(e) => setTxExpenseCategory(e.target.value)}
              className="w-full sm:w-64 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
            >
              {['إيجار', 'كهرباء ومياه', 'مرتبات', 'مواصلات', 'أدوات ومستلزمات', 'صيانة', 'مصروفات تشغيل'].map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>
        )}
        <p className="text-[11px] text-slate-500">
          سندات القبض/الصرف للعملاء والموردين من شاشة السندات (لربطها بالفواتير)، وصرف الرواتب من بطاقة الموظف (لربطه بالموظف).
          {onOpenVoucher && (
            <>
              {' '}
              <button type="button" className="font-bold text-cyan-600 underline" onClick={() => onOpenVoucher('in')}>سند قبض</button>
              {' / '}
              <button type="button" className="font-bold text-cyan-600 underline" onClick={() => onOpenVoucher('out')}>سند صرف</button>
            </>
          )}
        </p>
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
