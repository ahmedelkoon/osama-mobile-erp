import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Info,
  MessageCircle,
  Package,
  Percent,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { buildWhatsAppUrl, DEFAULT_CATEGORIES, formatEGP, roundUpTo5 } from '../utils/format';
import { generateBarcodeSvgString } from '../utils/barcodeSvg';
import { ProductPickerField } from '../components/ProductPickerModal';
import { BarcodeScanButton } from '../components/BarcodeScannerModal';
import { BarcodeSettingsModal } from '../components/BarcodeSettingsModal';
import { SmartDataTable, type SmartColumn } from '../components/SmartDataTable';
import type { Product, WarehouseType } from '../types';
import { canApproveStocktake, summarizeStocktakeLines } from '../utils/resetStocktakePolicy';

export function InventoryAndStorePage({ mode }: { mode: 'inventory' | 'storefront' }) {
  const {
    products,
    sales,
    transactions,
    settings,
    workspaceOwnerId,
    isOwner,
    currentAppUser,
    canViewCosts,
    canEditCosts,
    addProduct,
    updateProduct,
    deleteProduct,
    bulkImportProducts,
    applyStocktakeAdjustments,
    bulkUpdateCategoryPrices,
    transferStockBetweenWarehouses,
    syncPublicStore,
    pushToast,
  } = useStore();
  const canPrintBarcodes = isOwner
    ? true
    : currentAppUser?.perms?.printBarcodeLabels !== false;
  const canSeeInventorySummary = isOwner || Boolean(currentAppUser?.perms?.viewInventorySummary);
  const [showInventorySummary, setShowInventorySummary] = useState(false);
  const publicStoreHref = workspaceOwnerId ? `/store?shop=${encodeURIComponent(workspaceOwnerId)}` : '/store';
  const publicStoreFullUrl = `${window.location.origin}${publicStoreHref}`;

  const [warehouseFilter, setWarehouseFilter] = useState<'all' | WarehouseType>('all');
  const [catFilter, setCatFilter] = useState('all');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [hideZeroQty, setHideZeroQty] = useState(false);
  const [onlyZeroPrice, setOnlyZeroPrice] = useState(false);
  const [onlyWithBarcode, setOnlyWithBarcode] = useState(false);
  const [q, setQ] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [itemCardTab, setItemCardTab] = useState<'basic' | 'more' | 'units' | 'history'>('basic');
  const [itemCardSnapshot, setItemCardSnapshot] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const [importing, setImporting] = useState(false);
  const [storePreviewMode, setStorePreviewMode] = useState(false);
  const [showBulkStore, setShowBulkStore] = useState(false);
  const [bulkStoreCat, setBulkStoreCat] = useState('all');
  const [bulkStoreWh, setBulkStoreWh] = useState<'all' | WarehouseType>('all');
  const [bulkStoreMinQty, setBulkStoreMinQty] = useState(1);
  const [bulkStoreExcludedIds, setBulkStoreExcludedIds] = useState<string[]>([]);
  const [bulkStoreBusy, setBulkStoreBusy] = useState(false);

  // Sahl power tools state
  const [stocktakeMode, setStocktakeMode] = useState(false);
  const [countedMap, setCountedMap] = useState<Record<string, number>>({});
  const [stocktakeReason, setStocktakeReason] = useState('');
  const [stocktakeBlind, setStocktakeBlind] = useState(false);
  const [savingStocktake, setSavingStocktake] = useState(false);
  const canStocktake = canApproveStocktake({
    isOwner,
    role: currentAppUser?.role,
    perms: currentAppUser?.perms,
  });
  const [showBulkPrice, setShowBulkPrice] = useState(false);
  const [bulkScope, setBulkScope] = useState<'screen' | 'selected' | 'category' | 'warehouse' | 'all'>('screen');
  const [bulkCat, setBulkCat] = useState('all');
  const [bulkWh, setBulkWh] = useState<WarehouseType>('parts');
  const [bulkTarget, setBulkTarget] = useState<'retail' | 'wholesale' | 'both'>('both');
  const [bulkMode, setBulkMode] = useState<'percent' | 'fixed'>('percent');
  const [bulkBase, setBulkBase] = useState<'current' | 'cost'>('current');
  const [bulkPct, setBulkPct] = useState(5);
  const [showBarcodes, setShowBarcodes] = useState(false);
  const [barcodePrintScope, setBarcodePrintScope] = useState<'screen' | 'selected'>('screen');
  const [barcodeMenuOpen, setBarcodeMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [visibleColumnKeys, setVisibleColumnKeys] = useState<string[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [historyProduct, setHistoryProduct] = useState<Product | null>(null);
  const [autoCalcPriceFromCost, setAutoCalcPriceFromCost] = useState(false);

  // Warehouse stock transfer modal state (تحويل بين المخازن)
  const [showTransfer, setShowTransfer] = useState(false);
  const [trfProdId, setTrfProdId] = useState('');
  const [trfTargetWh, setTrfTargetWh] = useState<WarehouseType>('devices');
  const [trfQty, setTrfQty] = useState(1);
  const [trfNote, setTrfNote] = useState('');

  const fileRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    sku: '',
    barcode2: '',
    name: '',
    warehouse: 'parts' as WarehouseType,
    category: 'شاشات',
    brand: 'Apple',
    imei: '',
    condition: 'أصلي',
    unit: 'قطعة',
    alternatives: '',
    monthlyTarget: 4,
    qty: 1,
    minQty: 2,
    costPrice: 0,
    minPrice: 0,
    retailPrice: 0,
    wholesalePrice: 0,
    superWholesalePrice: 0,
    defaultDiscountPercent: 0,
    isService: false,
    isQuickItem: false,
    inactive: false,
    showInStore: false,
    storePrice: 0,
    notes: '',
    customFields: {} as Record<string, string>,
  });

  const activeProductCustomFields = useMemo(
    () =>
      (settings.customFields?.productFields || [])
        .map((x) => x.trim())
        .filter(Boolean),
    [settings.customFields?.productFields]
  );

  const categories = useMemo(() => {
    const set = new Set<string>([...DEFAULT_CATEGORIES]);
    products.forEach((p) => p.category && set.add(p.category));
    return Array.from(set);
  }, [products]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return products.filter((p) => {
      if (mode === 'storefront' && storePreviewMode && (!p.showInStore || p.qty <= 0 || p.inactive)) return false;
      if (warehouseFilter !== 'all' && p.warehouse !== warehouseFilter) return false;
      if (catFilter !== 'all' && p.category !== catFilter) return false;
      if (onlyLowStock && p.qty > p.minQty) return false;
      if (hideZeroQty && p.qty <= 0 && !p.isService) return false;
      if (onlyZeroPrice && (p.retailPrice || 0) > 0) return false;
      if (onlyWithBarcode && !(p.barcode2 || '').trim()) return false;
      if (!term) return true;
      return (
        p.name.toLowerCase().includes(term) ||
        p.sku.toLowerCase().includes(term) ||
        (p.barcode2 || '').toLowerCase().includes(term) ||
        p.imei.toLowerCase().includes(term) ||
        (p.alternatives || '').toLowerCase().includes(term) ||
        p.category.toLowerCase().includes(term)
      );
    });
  }, [products, mode, storePreviewMode, warehouseFilter, catFilter, onlyLowStock, hideZeroQty, onlyZeroPrice, onlyWithBarcode, q]);

  const totalCapital = products.reduce((s, p) => s + Math.max(0, p.qty) * p.costPrice, 0);
  const totalQty = products.reduce((s, p) => s + Math.max(0, p.qty), 0);
  const lowCount = products.filter((p) => !p.isService && !p.inactive && p.qty <= p.minQty).length;
  const zeroPriceCount = products.filter((p) => !p.inactive && (p.retailPrice || 0) <= 0).length;
  const publishedCount = products.filter((p) => !p.inactive && p.showInStore && p.qty > 0 && (p.retailPrice || 0) > 0).length;
  const canManageStore = isOwner || currentAppUser?.role === 'manager';

  const bulkStoreStats = useMemo(() => {
    const scope = products.filter(
      (p) =>
        (bulkStoreWh === 'all' || p.warehouse === bulkStoreWh) &&
        (bulkStoreCat === 'all' || p.category === bulkStoreCat)
    );
    const minQ = Math.max(1, Number(bulkStoreMinQty) || 1);
    const ready = scope.filter((p) => !p.inactive && p.qty >= minQ && (p.retailPrice || 0) > 0);
    const selectedReady = ready.filter((p) => !bulkStoreExcludedIds.includes(p.id));
    const skippedZeroQty = scope.filter((p) => !p.inactive && p.qty < minQ).length;
    const skippedZeroPrice = scope.filter((p) => !p.inactive && p.qty >= minQ && (p.retailPrice || 0) <= 0).length;
    const skippedInactive = scope.filter((p) => p.inactive).length;
    return { scope, ready, selectedReady, skippedZeroQty, skippedZeroPrice, skippedInactive };
  }, [products, bulkStoreWh, bulkStoreCat, bulkStoreMinQty, bulkStoreExcludedIds]);

  const generateAutoBarcode = () =>
    `622${String(Math.floor(100000000 + Math.random() * 899999999))}`;

  const blankProductForm = () => ({
    sku: '',
    barcode2: '',
    name: '',
    warehouse: 'parts' as WarehouseType,
    category: 'شاشات',
    brand: '',
    imei: '',
    condition: '',
    unit: 'قطعة',
    alternatives: '',
    monthlyTarget: 0,
    qty: 0,
    minQty: 0,
    costPrice: 0,
    minPrice: 0,
    retailPrice: 0,
    wholesalePrice: 0,
    superWholesalePrice: 0,
    defaultDiscountPercent: 0,
    isService: false,
    isQuickItem: false,
    inactive: false,
    showInStore: false,
    storePrice: 0,
    notes: '',
    customFields: {} as Record<string, string>,
  });

  const openAdd = () => {
    const next = blankProductForm();
    setEditing(null);
    setForm(next);
    setAutoCalcPriceFromCost(false);
    setProductSaveError(null);
    setItemCardTab('basic');
    setItemCardSnapshot(JSON.stringify(next));
    setShowModal(true);
  };

  const openEdit = (p: Product, initialTab: 'basic' | 'more' | 'units' | 'history' = 'basic') => {
    const next = {
      sku: p.sku,
      barcode2: p.barcode2 || '',
      name: p.name,
      warehouse: p.warehouse,
      category: p.category,
      brand: p.brand,
      imei: p.imei,
      condition: p.condition,
      unit: p.unit || 'قطعة',
      alternatives: p.alternatives || '',
      monthlyTarget: p.monthlyTarget ?? 4,
      qty: p.qty,
      minQty: p.minQty,
      costPrice: p.costPrice,
      minPrice: p.minPrice ?? 0,
      retailPrice: p.retailPrice,
      wholesalePrice: p.wholesalePrice,
      superWholesalePrice: p.superWholesalePrice ?? 0,
      defaultDiscountPercent: p.defaultDiscountPercent ?? 0,
      isService: Boolean(p.isService),
      isQuickItem: Boolean(p.isQuickItem),
      inactive: Boolean(p.inactive),
      showInStore: p.showInStore,
      storePrice: p.storePrice,
      notes: p.notes,
      customFields: { ...(p.customFields || {}) },
    };
    setEditing(p);
    setForm(next);
    setAutoCalcPriceFromCost(false);
    setProductSaveError(null);
    setItemCardTab(initialTab);
    setItemCardSnapshot(JSON.stringify(next));
    setShowModal(true);
  };

  const isItemCardDirty = showModal && itemCardSnapshot !== '' && JSON.stringify(form) !== itemCardSnapshot;

  const tryCloseItemCard = () => {
    if (isItemCardDirty) {
      const ok = window.confirm('لديك تغييرات غير محفوظة في بطاقة الصنف — هل تريد الخروج دون حفظ؟');
      if (!ok) return;
    }
    setShowModal(false);
  };

  const flipEditingProduct = (dir: -1 | 1) => {
    if (!editing || filtered.length === 0) return;
    const idx = filtered.findIndex((x) => x.id === editing.id);
    if (idx < 0) return;
    const nextIdx = (idx + dir + filtered.length) % filtered.length;
    openEdit(filtered[nextIdx]);
  };

  const getAutoMarkupPct = (wh: WarehouseType) =>
    wh === 'devices'
      ? settings.autoMarkupDevices
      : wh === 'accessories'
      ? settings.autoMarkupAccessories
      : settings.autoMarkupParts;

  const applyAutoMarkup = (cost: number, wh: WarehouseType) => {
    const pct = getAutoMarkupPct(wh);
    const retail = roundUpTo5(cost * (1 + pct / 100));
    const wholesale = roundUpTo5(cost * (1 + pct / 200));
    setForm((prev) => ({
      ...prev,
      costPrice: cost,
      retailPrice: retail,
      wholesalePrice: wholesale,
      storePrice: retail,
    }));
  };

  const [savingProduct, setSavingProduct] = useState(false);
  const [productSaveError, setProductSaveError] = useState<string | null>(null);
  const [barcodeSettingsOpen, setBarcodeSettingsOpen] = useState(false);
  const [barcodePrintProduct, setBarcodePrintProduct] = useState<Product | null>(null);

  const saveProductWithMode = async (after: 'close' | 'new' | 'duplicate') => {
    if (savingProduct) return;
    setProductSaveError(null);
    if (!form.name.trim()) {
      const msg = 'يرجى إدخال اسم الصنف أولاً قبل الحفظ.';
      setProductSaveError(msg);
      pushToast(msg, 'error');
      return;
    }
    setSavingProduct(true);
    try {
      const ok = editing ? await updateProduct(editing.id, form) : await addProduct(form);
      if (!ok) {
        setProductSaveError('تعذّر حفظ بيانات الصنف — لم يتم تأكيد الحفظ من قاعدة البيانات. راجع الصلاحيات أو البيانات وأعد المحاولة.');
        return;
      }

      if (after === 'close') {
        setShowModal(false);
      } else if (after === 'new') {
        const nextBlank = blankProductForm();
        setEditing(null);
        setForm(nextBlank);
        setAutoCalcPriceFromCost(false);
        setItemCardTab('basic');
        setItemCardSnapshot(JSON.stringify(nextBlank));
      } else {
        setEditing(null);
        setForm((prev) => ({
          ...prev,
          sku: String(Math.floor(1000 + Math.random() * 8999)),
          barcode2: '',
          name: '',
          imei: '',
        }));
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err || '');
      const isPerm = /permission|insufficient|unauthorized/i.test(raw);
      const msg = isPerm
        ? 'فشل حفظ الصنف: صلاحية الحساب غير كافية لتعديل هذا الصنف في قاعدة البيانات (Missing or insufficient permissions).'
        : `فشل حفظ الصنف: ${raw.slice(0, 180) || 'حدث خطأ غير متوقع، أعد المحاولة.'}`;
      setProductSaveError(msg);
      pushToast(msg, 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveProductWithMode('close');
  };

  const [undoDeleted, setUndoDeleted] = useState<{ product: Product; secondsLeft: number } | null>(null);

  useEffect(() => {
    if (!undoDeleted) return;
    if (undoDeleted.secondsLeft <= 0) {
      setUndoDeleted(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setUndoDeleted((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [undoDeleted]);

  const handleDeleteProduct = async (p: Product) => {
    if (p.qty > 0) {
      pushToast(`لا يمكن حذف "${p.name}" لأن رصيده في المخزن (${p.qty}) أكبر من صفر`, 'error');
      return;
    }
    if (!window.confirm(`هل أنت متأكد من حذف الصنف "${p.name}"؟`)) return;
    const ok = await deleteProduct(p.id);
    if (ok) {
      setUndoDeleted({ product: p, secondsLeft: 10 });
    }
  };

  const handleUndoDelete = async () => {
    if (!undoDeleted) return;
    const { id: _id, ownerId: _o, updatedAt: _u, ...rest } = undoDeleted.product;
    setUndoDeleted(null);
    await addProduct(rest);
  };

  const stocktakeSummary = summarizeStocktakeLines(
    Object.entries(countedMap)
      .map(([id, countedQty]) => {
        const p = products.find((x) => x.id === id);
        return p && !p.isService ? { systemQty: p.qty, countedQty } : null;
      })
      .filter(Boolean) as { systemQty: number; countedQty: number }[]
  );

  const handleSaveStocktake = async () => {
    const adjustments = Object.entries(countedMap)
      .filter(([id, val]) => {
        const p = products.find((x) => x.id === id);
        return p && !p.isService && p.qty !== val;
      })
      .map(([productId, actualQty]) => {
        const p = products.find((x) => x.id === productId)!;
        return { productId, actualQty, expectedQty: p.qty };
      });
    if (adjustments.length === 0) {
      pushToast('لا توجد فروقات جرد لتسويتها', 'info');
      return;
    }
    if (stocktakeReason.trim().length < 3) {
      pushToast('اكتب سبب الجرد قبل الاعتماد', 'error');
      return;
    }
    const ok = window.confirm(
      `اعتماد مستند جرد جديد؟\nالأصناف ذات الفروقات: ${stocktakeSummary.varianceLineCount}\nالعجز: ${stocktakeSummary.shortageQty} قطعة\nالزيادة: ${stocktakeSummary.surplusQty} قطعة\nالسبب: ${stocktakeReason.trim()}`
    );
    if (!ok) return;
    setSavingStocktake(true);
    try {
      const id = await applyStocktakeAdjustments(adjustments, {
        reason: stocktakeReason,
        warehouse: warehouseFilter,
        category: catFilter === 'all' ? 'الكل' : catFilter,
        blindCount: stocktakeBlind,
      });
      if (id) {
        setCountedMap({});
        setStocktakeReason('');
        setStocktakeBlind(false);
        setStocktakeMode(false);
      }
    } finally {
      setSavingStocktake(false);
    }
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1 });
      const headerIdx = rows.findIndex((r) =>
        r.some((c) => String(c || '').includes('اسم الصنف') || String(c || '').toLowerCase().includes('name'))
      );
      const start = headerIdx >= 0 ? headerIdx + 1 : 1;
      const parsed: Omit<Product, 'id' | 'ownerId' | 'updatedAt'>[] = [];

      for (let i = start; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 3) continue;
        const hasIndexCol = row.length >= 6 && String(rows[headerIdx]?.[1] || '').includes('رقم');
        const sku = String(hasIndexCol ? row[1] : row[0] || i).trim();
        const name = String(hasIndexCol ? row[2] : row[1] || '').trim();
        const qty = Number(hasIndexCol ? row[3] : row[2]) || 0;
        const cost = Number(hasIndexCol ? row[4] : row[3]) || 0;
        const cat = String(hasIndexCol ? row[5] : row[4] || 'قطع غيار').trim() || 'قطع غيار';
        const alt = String(row[6] || '').trim();
        if (!name) continue;

        const wh: WarehouseType =
          cat === 'الأجهزة'
            ? 'devices'
            : cat.includes('إكسسوار') || cat.includes('أدوات')
            ? 'accessories'
            : 'parts';
        const pct =
          wh === 'devices'
            ? settings.autoMarkupDevices
            : wh === 'accessories'
            ? settings.autoMarkupAccessories
            : settings.autoMarkupParts;
        const retail = cost > 0 ? roundUpTo5(cost * (1 + pct / 100)) : 0;
        const wholesale = cost > 0 ? roundUpTo5(cost * (1 + pct / 200)) : 0;

        parsed.push({
          sku: sku.slice(0, 60),
          name: name.slice(0, 190),
          warehouse: wh,
          category: cat.slice(0, 75),
          brand: 'متعدد',
          imei: '',
          condition: wh === 'devices' ? 'جديد' : 'أصلي',
          alternatives: alt.slice(0, 190),
          monthlyTarget: 4,
          qty: Math.max(0, Math.round(qty)),
          minQty: 2,
          costPrice: cost,
          retailPrice: retail,
          wholesalePrice: wholesale,
          showInStore: wh === 'devices' && qty > 0,
          storePrice: retail,
          notes: 'مستورد من ملف Excel',
        });
      }

      if (parsed.length === 0) {
        pushToast('لم يتم العثور على أصناف صالحة داخل الملف', 'warning');
        return;
      }
      const slice = parsed.slice(0, 500);
      await bulkImportProducts(slice);
      if (parsed.length > 500) {
        pushToast(`تم استيراد أول 500 صنف من أصل ${parsed.length.toLocaleString('en-US')}`, 'info');
      }
    } catch {
      pushToast('حدث خطأ أثناء قراءة ملف Excel', 'error');
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleExcelExport = (scope: 'screen' | 'selected' | 'all' = 'screen') => {
    const source =
      scope === 'selected'
        ? products.filter((p) => selectedIds.includes(p.id))
        : scope === 'all'
        ? products
        : filtered;
    if (source.length === 0) {
      pushToast('لا توجد أصناف لتصديرها بهذا الاختيار', 'warning');
      return;
    }

    const colExtractors: Record<
      string,
      { header: string; getValue: (p: Product) => string | number }
    > = {
      sku: { header: 'رقم الصنف', getValue: (p) => p.sku },
      name: { header: 'اسم الصنف', getValue: (p) => p.name },
      alternatives: {
        header: 'البدائل / IMEI',
        getValue: (p) =>
          [p.alternatives || '', p.imei ? `IMEI: ${p.imei}` : ''].filter(Boolean).join(' | '),
      },
      warehouse: {
        header: 'المخزن',
        getValue: (p) => {
          const names: Record<WarehouseType, string> = {
            devices: 'الأجهزة',
            accessories: 'الإكسسوارات',
            parts: 'قطع الغيار',
            assets: 'الأصول الثابتة',
          };
          return names[p.warehouse] || p.warehouse;
        },
      },
      category: { header: 'التصنيف', getValue: (p) => p.category },
      brand: { header: 'الموديل / الماركة', getValue: (p) => p.brand || '' },
      condition: { header: 'الحالة', getValue: (p) => p.condition || 'جديد' },
      unit: { header: 'الوحدة', getValue: (p) => p.unit || 'قطعة' },
      qty: { header: 'الكمية المتاحة', getValue: (p) => (p.isService ? 'خدمة' : p.qty) },
      monthlyTarget: {
        header: 'يكفي شهر / النواقص',
        getValue: (p) => p.monthlyTarget ?? 4,
      },
      ...(stocktakeMode
        ? {
            stocktake: {
              header: 'الجرد الفعلي',
              getValue: (p: Product) => countedMap[p.id] ?? p.qty,
            },
          }
        : {}),
      ...(canViewCosts
        ? {
            costPrice: { header: 'سعر الشراء', getValue: (p: Product) => p.costPrice },
            stockValue: {
              header: 'قيمة المخزون',
              getValue: (p: Product) => (p.isService ? 0 : p.costPrice * p.qty),
            },
          }
        : {}),
      retailPrice: {
        header: (settings.priceList1 || '').trim() || 'سعر البيع',
        getValue: (p) => p.retailPrice,
      },
      wholesalePrice: {
        header: (settings.priceList2 || '').trim() || 'سعر الجملة',
        getValue: (p) => p.wholesalePrice,
      },
      minPrice: {
        header: (settings.priceList4 || '').trim() || 'أقل سعر بيع',
        getValue: (p) => p.minPrice || 0,
      },
    };

    const defaultVisibleKeys = [
      'sku',
      'name',
      'alternatives',
      ...(warehouseFilter === 'all' ? ['warehouse'] : []),
      'category',
      'brand',
      ...(warehouseFilter === 'devices' ? ['condition'] : []),
      'qty',
      'monthlyTarget',
      ...(stocktakeMode ? ['stocktake'] : []),
      ...(canViewCosts ? ['costPrice'] : []),
      'retailPrice',
      'wholesalePrice',
    ];

    const activeExportKeys = (visibleColumnKeys ?? defaultVisibleKeys).filter(
      (key) => key !== 'select' && Boolean(colExtractors[key])
    );

    if (activeExportKeys.length === 0) {
      pushToast('لا توجد أعمدة ظاهرة للتصدير حالياً', 'warning');
      return;
    }

    const data = source.map((p, idx) => {
      const row: Record<string, string | number> = { '#': idx + 1 };
      for (const key of activeExportKeys) {
        const col = colExtractors[key];
        row[col.header] = col.getValue(p);
      }
      return row;
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'المخزون');
    const tag = scope === 'selected' ? 'selected' : scope === 'all' ? 'all' : 'filtered';
    XLSX.writeFile(wb, `osama-inventory-${tag}-${new Date().toISOString().slice(0, 10)}.xlsx`);
    pushToast(
      `تم تصدير ${source.length} صنف (${activeExportKeys.length} عمود ظاهر فقط) إلى Excel بنجاح`,
      'success'
    );
    setExportMenuOpen(false);
  };

  return (
    <div className="space-y-4 lg:space-y-5">
      {mode === 'inventory' ? (
        <>
          {canSeeInventorySummary && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowInventorySummary((v) => !v)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white dark:bg-[#0f172a] hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-xs font-black text-slate-700 dark:text-slate-200 shadow-sm transition"
              >
                <span>{showInventorySummary ? 'إخفاء ملخص المخزون ورأس المال' : 'ملخص المخزون ورأس المال المخزني'}</span>
                {showInventorySummary ? <ChevronUp className="w-4 h-4 text-cyan-500" /> : <ChevronDown className="w-4 h-4 text-cyan-500" />}
              </button>

              {showInventorySummary && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 lg:gap-3">
                  <div className="p-3.5 lg:p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-slate-500">رأس المال المخزني</div>
                    <div className="text-base lg:text-xl font-black text-cyan-500 mt-1">
                      {canViewCosts ? formatEGP(totalCapital) : '••••••'}
                    </div>
                  </div>
                  <div className="p-3.5 lg:p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-slate-500">إجمالي الأصناف</div>
                    <div className="text-base lg:text-xl font-black mt-1">{products.length.toLocaleString('en-US')}</div>
                  </div>
                  <div className="p-3.5 lg:p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-slate-500">إجمالي القطع</div>
                    <div className="text-base lg:text-xl font-black text-emerald-500 mt-1">{totalQty.toLocaleString('en-US')}</div>
                  </div>
                  <div className="p-3.5 lg:p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] font-bold text-slate-500">نواقص التوريد</div>
                    <div className="text-base lg:text-xl font-black text-rose-500 mt-1">{lowCount} صنف</div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Compact Selection Action Bar (shown only when rows are checked) */}
          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-cyan-50 dark:bg-cyan-950/35 border border-cyan-300 dark:border-cyan-800 text-xs">
              <span className="font-black text-cyan-800 dark:text-cyan-200">
                تم تحديد {selectedIds.length} صنف
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBulkScope('selected');
                    setShowBulkPrice(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-bold"
                >
                  تعديل أسعار المحدد
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!canPrintBarcodes) {
                      pushToast('صلاحية حسابك لا تسمح بطباعة ملصقات الباركود', 'error');
                      return;
                    }
                    setBarcodePrintScope('selected');
                    setShowBarcodes(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black"
                >
                  طباعة باركود المحدد
                </button>
                <button
                  type="button"
                  onClick={() => handleExcelExport('selected')}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
                >
                  تصدير المحدد
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 font-bold"
                >
                  إلغاء التحديد
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="p-4 lg:p-5 rounded-2xl bg-gradient-to-l from-cyan-600/15 via-sky-600/10 to-emerald-600/10 border border-cyan-500/30 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-black text-base lg:text-lg flex items-center gap-2">
                <Store className="w-5 h-5 text-cyan-500" /> ستور {settings.shopName} أونلاين
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    settings.storeOpen ? 'bg-emerald-500/20 text-emerald-500' : 'bg-rose-500/20 text-rose-500'
                  }`}
                >
                  {settings.storeOpen ? 'مفتوح للزبائن' : 'متوقف مؤقتاً'}
                </span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {publishedCount} منتج معروض حالياً • {settings.hideStorePrices ? 'الأسعار مخفية (اسأل عن السعر)' : 'الأسعار ظاهرة للزبائن'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => syncPublicStore()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow"
              >
                <RefreshCw className="w-4 h-4" /> نشر ومزامنة المتجر الآن
              </button>
              <button
                onClick={() => setStorePreviewMode((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-lg shadow-cyan-500/20"
              >
                {storePreviewMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                {storePreviewMode ? 'العودة لإدارة الستور' : 'معاينة داخلية'}
              </button>
            </div>
          </div>

          {/* Dedicated Shareable Customer Store URL */}
          <div className="p-3 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-bold text-slate-500 shrink-0">رابط المتجر العام للعملاء:</span>
              <code
                dir="ltr"
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-cyan-600 dark:text-cyan-400 font-mono font-bold truncate"
              >
                {publicStoreFullUrl}
              </code>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(publicStoreFullUrl);
                  pushToast('تم نسخ رابط المتجر بنجاح! يمكنك إرساله للعملاء الآن.', 'success');
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-600 hover:text-white font-bold transition"
              >
                <Copy className="w-3.5 h-3.5" /> نسخ الرابط
              </button>
              <a
                href={publicStoreHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold transition"
              >
                <ExternalLink className="w-3.5 h-3.5" /> فتح المتجر
              </a>
              <a
                href={buildWhatsAppUrl(
                  '',
                  `تصفح جميع الأجهزة وقطع الغيار المتاحة في ${settings.shopName} واطلب مباشرة أونلاين:\n${publicStoreFullUrl}`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition"
              >
                <MessageCircle className="w-3.5 h-3.5" /> مشاركة واتساب
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Filters & Actions Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="بحث بالاسم، الكود، البدائل (M12)، أو IMEI..."
              className="w-full pr-9 pl-11 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-cyan-500"
            />
            <div className="absolute left-1.5 top-1/2 -translate-y-1/2">
              <BarcodeScanButton
                onScan={(code) => setQ(code)}
                title="لقط باركود أو IMEI بالكاميرا للبحث"
              />
            </div>
          </div>

          <select
            value={warehouseFilter}
            onChange={(e) => setWarehouseFilter(e.target.value as 'all' | WarehouseType)}
            className="px-3 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-xs font-bold"
          >
            <option value="all">كل المخازن</option>
            <option value="devices">الأجهزة</option>
            <option value="accessories">الإكسسوارات</option>
            <option value="parts">قطع الغيار</option>
            <option value="assets">الأصول الثابتة</option>
          </select>

          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="px-3 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-xs font-bold"
          >
            <option value="all">كل التصنيفات</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          {mode === 'inventory' && (
            <>
              <button
                onClick={() => setOnlyLowStock((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border ${
                  onlyLowStock
                    ? 'bg-rose-500 text-white border-rose-500'
                    : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-rose-500'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" /> النواقص ({lowCount})
              </button>
              <button
                onClick={() => setHideZeroQty((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border ${
                  hideZeroQty
                    ? 'bg-cyan-600 text-white border-cyan-500'
                    : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {hideZeroQty ? '✓ إخفاء الصفرية' : 'إخفاء الصفرية'}
              </button>
              <button
                onClick={() => setOnlyZeroPrice((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border ${
                  onlyZeroPrice
                    ? 'bg-amber-500 text-white border-amber-500'
                    : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-amber-600 dark:text-amber-400'
                }`}
                title="عرض الأصناف التي سعر بيعها 0 لمراجعتها"
              >
                {onlyZeroPrice ? '✓ ' : ''}بدون سعر ({zeroPriceCount})
              </button>
              <button
                onClick={() => setOnlyWithBarcode((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border ${
                  onlyWithBarcode
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
                title="عرض الأصناف المسجل لها باركود فعلي فقط"
              >
                {onlyWithBarcode ? '✓ لها باركود' : 'لها باركود'}
              </button>
            </>
          )}
          {mode === 'storefront' && canManageStore && (
            <button
              type="button"
              onClick={() => {
                setBulkStoreCat(catFilter);
                setShowBulkStore(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-black shadow-sm"
            >
              نشر/إخفاء قسم بالكامل
            </button>
          )}
        </div>

        {mode === 'inventory' && (
          <div className="flex flex-wrap items-center justify-end gap-1.5 w-full lg:w-auto">
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleExcelImport} className="hidden" />
            <button
              type="button"
              disabled={!canStocktake}
              title={canStocktake ? 'فتح مستند جرد وتسوية' : 'الجرد للمالك أو المدير أو من له صلاحية الجرد'}
              onClick={() => {
                setStocktakeMode((v) => !v);
                setCountedMap({});
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition disabled:opacity-40 disabled:cursor-not-allowed ${
                stocktakeMode
                  ? 'bg-amber-600 text-white border-amber-500'
                  : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              {stocktakeMode ? 'إلغاء الجرد' : 'جرد وتسوية'}
            </button>
            {stocktakeMode && (
              <button
                type="button"
                disabled={savingStocktake}
                onClick={handleSaveStocktake}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black"
              >
                {savingStocktake ? 'جاري الاعتماد...' : `اعتماد مستند الجرد (${stocktakeSummary.varianceLineCount} فرق)`}
              </button>
            )}

            {stocktakeMode && (
              <div className="w-full order-first rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className="font-black text-amber-600 dark:text-amber-400">مستند جرد جديد</span>
                  <span>المخزن: {warehouseFilter === 'all' ? 'الكل' : { devices: 'الأجهزة', accessories: 'الإكسسوارات', parts: 'قطع الغيار', assets: 'الأصول الثابتة' }[warehouseFilter]}</span>
                  <span>التصنيف: {catFilter === 'all' ? 'الكل' : catFilter}</span>
                  <span>فروقات: {stocktakeSummary.varianceLineCount}</span>
                  <span className="text-rose-500">عجز {stocktakeSummary.shortageQty}</span>
                  <span className="text-emerald-500">زيادة {stocktakeSummary.surplusQty}</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={stocktakeBlind} onChange={(e) => setStocktakeBlind(e.target.checked)} />
                    جرد أعمى (إخفاء كمية النظام والفرق أثناء العد)
                  </label>
                </div>
                <input
                  value={stocktakeReason}
                  onChange={(e) => setStocktakeReason(e.target.value)}
                  placeholder="سبب الجرد إلزامي — مثال: جرد دوري نهاية الشهر / مراجعة عجز شاشات"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/40 text-xs font-bold"
                />
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  الاعتماد ينشئ مستند جرد مرقماً ببنود كمية النظام والفعلي والفرق، ويوقف الاعتماد إذا تغيّرت كمية أي صنف أثناء العد. الخدمات لا تدخل الجرد.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setBulkScope(selectedIds.length > 0 ? 'selected' : 'screen');
                setShowBulkPrice(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 hover:border-violet-400 text-xs font-bold"
            >
              <Percent className="w-3.5 h-3.5 text-violet-500" />
              <span>تعديل أسعار البيع</span>
            </button>

            {/* Barcode Print Dropdown (includes Barcode Settings inside!) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  setBarcodeMenuOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black shadow-sm"
              >
                <Barcode className="w-3.5 h-3.5" />
                <span>طباعة باركود</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {barcodeMenuOpen && (
                <div className="absolute left-0 top-10 z-30 w-56 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-xl p-1.5 space-y-1 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setBarcodeMenuOpen(false);
                      if (!canPrintBarcodes) {
                        pushToast('صلاحية حسابك لا تسمح بطباعة ملصقات الباركود', 'error');
                        return;
                      }
                      setBarcodePrintScope('screen');
                      setShowBarcodes(true);
                    }}
                    className="w-full text-right px-3 py-2 rounded-lg hover:bg-amber-50 dark:hover:bg-slate-800"
                  >
                    المعروض على الشاشة ({filtered.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedIds.length === 0}
                    onClick={() => {
                      setBarcodeMenuOpen(false);
                      if (!canPrintBarcodes) {
                        pushToast('صلاحية حسابك لا تسمح بطباعة ملصقات الباركود', 'error');
                        return;
                      }
                      setBarcodePrintScope('selected');
                      setShowBarcodes(true);
                    }}
                    className="w-full text-right px-3 py-2 rounded-lg hover:bg-amber-50 dark:hover:bg-slate-800 disabled:opacity-40"
                  >
                    الأصناف المحددة ({selectedIds.length})
                  </button>
                  <div className="border-t border-slate-200 dark:border-slate-800 my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      setBarcodeMenuOpen(false);
                      setBarcodePrintProduct(null);
                      setBarcodeSettingsOpen(true);
                    }}
                    className="w-full text-right px-3 py-2 rounded-lg text-cyan-600 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-slate-800"
                  >
                    إعدادات مقاسات الباركود
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setTrfProdId('');
                setTrfQty(1);
                setTrfNote('');
                setShowTransfer(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-sm"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" /> تحويل بين المخازن
            </button>
            <button
              disabled={importing}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
            >
              <Upload className="w-3.5 h-3.5" /> {importing ? 'جاري الاستيراد...' : 'استيراد Excel'}
            </button>

            {/* Scoped Export Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setBarcodeMenuOpen(false);
                  setExportMenuOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 hover:border-emerald-400 text-xs font-bold"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>تصدير</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {exportMenuOpen && (
                <div className="absolute left-0 top-10 z-30 w-52 rounded-xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-xl p-1.5 space-y-1 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => handleExcelExport('screen')}
                    className="w-full text-right px-3 py-2 rounded-lg hover:bg-emerald-50 dark:hover:bg-slate-800"
                  >
                    تصدير المعروض ({filtered.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedIds.length === 0}
                    onClick={() => handleExcelExport('selected')}
                    className="w-full text-right px-3 py-2 rounded-lg hover:bg-emerald-50 dark:hover:bg-slate-800 disabled:opacity-40"
                  >
                    تصدير المحدد ({selectedIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExcelExport('all')}
                    className="w-full text-right px-3 py-2 rounded-lg hover:bg-emerald-50 dark:hover:bg-slate-800"
                  >
                    تصدير البضاعة بالكامل ({products.length})
                  </button>
                </div>
              )}
            </div>

            <button
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-lg shadow-cyan-500/20"
            >
              <Plus className="w-3.5 h-3.5" /> صنف جديد
            </button>
          </div>
        )}
      </div>

      {/* Storefront Customer Preview */}
      {mode === 'storefront' && storePreviewMode ? (
        !settings.storeOpen ? (
          <div className="p-10 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center space-y-2">
            <Store className="w-10 h-10 text-amber-500 mx-auto" />
            <h3 className="font-extrabold text-base">الستور متوقف مؤقتاً</h3>
            <p className="text-xs text-slate-500">يمكنك إعادة فتحه للزبائن من «الإعدادات ← ستور المحل»</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {filtered.map((p) => (
              <div
                key={p.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3 hover:border-cyan-500/50 transition"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="px-2 py-0.5 rounded-lg bg-cyan-500/10 text-cyan-500 text-[10px] font-bold">
                      {p.category}
                    </span>
                    <span className="text-[10px] font-bold text-emerald-500">متوفر ({p.qty})</span>
                  </div>
                  <div className="font-extrabold text-sm">{p.name}</div>
                  {p.alternatives && (
                    <div className="text-[10px] text-amber-500 mt-0.5">متوافق مع: {p.alternatives}</div>
                  )}
                </div>
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <div className="text-sm font-black text-cyan-500">
                    {settings.hideStorePrices ? 'اسأل عن السعر' : formatEGP(p.storePrice || p.retailPrice)}
                  </div>
                  <a
                    href={buildWhatsAppUrl(
                      settings.orderPhone,
                      `مرحباً ${settings.shopName}، أرغب في حجز المنتج: ${p.name} (كود ${p.sku})`
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" /> واتساب
                  </a>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        (() => {
          const WAREHOUSE_NAMES: Record<WarehouseType, string> = {
            devices: 'الأجهزة',
            accessories: 'الإكسسوارات',
            parts: 'قطع الغيار',
            assets: 'الأصول الثابتة',
          };
          const uniqueBrands = Array.from(new Set(products.map((x) => x.brand).filter(Boolean))).sort();
          const uniqueConditions = Array.from(new Set(products.map((x) => x.condition || 'جديد').filter(Boolean)));
          const whTitle =
            mode === 'storefront'
              ? 'إدارة منتجات الستور أونلاين'
              : warehouseFilter === 'all'
              ? 'جدول كل المخازن'
              : `مخزن ${WAREHOUSE_NAMES[warehouseFilter]}`;

          const allVisibleSelected =
            filtered.length > 0 && filtered.slice(0, 250).every((p) => selectedIds.includes(p.id));
          const invColumns: SmartColumn<Product>[] = [
            {
              key: 'select',
              label: (
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={() => {
                    const visibleIds = filtered.slice(0, 250).map((p) => p.id);
                    if (allVisibleSelected) {
                      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
                    } else {
                      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                    }
                  }}
                  className="w-4 h-4 accent-cyan-600 cursor-pointer"
                  title="تحديد / إلغاء تحديد كل الظاهر"
                />
              ) as unknown as string,
              defaultWidth: 46,
              align: 'center',
              render: (p) => (
                <input
                  type="checkbox"
                  checked={selectedIds.includes(p.id)}
                  onChange={() =>
                    setSelectedIds((prev) =>
                      prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                    )
                  }
                  onClick={(e) => e.stopPropagation()}
                  className="w-4 h-4 accent-cyan-600 cursor-pointer"
                />
              ),
            },
            {
              key: 'sku',
              label: 'رقم الصنف',
              defaultWidth: 120,
              sortable: true,
              filterType: 'text',
              filterPlaceholder: 'فلتر كود...',
              filterValue: (p) => `${p.sku} ${p.barcode2 || ''}`,
              sortValue: (p) => p.sku,
              render: (p) => (
                <div className="font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">
                  #{p.sku}
                  {p.barcode2 && <div className="text-[9px] text-slate-400 truncate">{p.barcode2}</div>}
                </div>
              ),
            },
            {
              key: 'barcode',
              label: 'الباركود',
              defaultWidth: 145,
              sortable: true,
              filterType: 'text',
              filterPlaceholder: 'بحث بالباركود...',
              filterValue: (p) => p.barcode2 || '',
              sortValue: (p) => p.barcode2 || '',
              render: (p) => (
                <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200" dir="ltr">
                  {p.barcode2 || '—'}
                </span>
              ),
            },
            {
              key: 'name',
              label: 'اسم الصنف',
              defaultWidth: 230,
              sortable: true,
              filterType: 'text',
              filterPlaceholder: 'فلتر الاسم...',
              filterValue: (p) => `${p.name} ${p.notes || ''}`,
              sortValue: (p) => p.name,
              render: (p) => (
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openEdit(p, 'history');
                    }}
                    className="font-extrabold text-slate-900 dark:text-white hover:text-cyan-500 dark:hover:text-cyan-400 hover:underline truncate block max-w-full text-right cursor-pointer"
                    title={`${p.name} — اضغط لعرض سجل الحركة`}
                  >
                    {p.name}
                  </button>
                  {p.notes && <div className="text-[10px] text-slate-400 truncate">{p.notes}</div>}
                </div>
              ),
            },
            {
              key: 'alternatives',
              label: 'البدائل / IMEI',
              defaultWidth: 160,
              filterType: 'text',
              filterPlaceholder: 'فلتر بدائل / IMEI...',
              filterValue: (p) => `${p.alternatives || ''} ${p.imei || ''}`,
              render: (p) => (
                <div className="min-w-0 space-y-0.5">
                  {p.alternatives && (
                    <div className="text-[10px] text-amber-600 dark:text-amber-400 font-bold truncate" title={p.alternatives}>
                      {p.alternatives}
                    </div>
                  )}
                  {p.imei && (
                    <div className="text-[10px] font-mono text-cyan-600 dark:text-cyan-400 truncate" title={p.imei}>
                      IMEI: {p.imei}
                    </div>
                  )}
                  {!p.alternatives && !p.imei && <span className="text-slate-400">—</span>}
                </div>
              ),
            },
            {
              key: 'warehouse',
              label: 'المخزن',
              defaultWidth: 115,
              defaultVisible: warehouseFilter === 'all',
              filterType: 'select',
              filterOptions: [
                { value: 'devices', label: 'الأجهزة' },
                { value: 'accessories', label: 'الإكسسوارات' },
                { value: 'parts', label: 'قطع الغيار' },
                { value: 'assets', label: 'الأصول الثابتة' },
              ],
              filterValue: (p) => p.warehouse,
              sortValue: (p) => WAREHOUSE_NAMES[p.warehouse] || p.warehouse,
              render: (p) => (
                <span className="px-2 py-0.5 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold whitespace-nowrap">
                  {WAREHOUSE_NAMES[p.warehouse] || p.warehouse}
                </span>
              ),
            },
            {
              key: 'category',
              label: 'التصنيف',
              defaultWidth: 130,
              filterType: 'select',
              filterOptions: categories.map((c) => ({ value: c, label: c })),
              filterValue: (p) => p.category,
              sortValue: (p) => p.category,
              render: (p) => (
                <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold truncate inline-block max-w-full">
                  {p.category}
                </span>
              ),
            },
            {
              key: 'brand',
              label: 'الموديل / الماركة',
              defaultWidth: 120,
              filterType: 'select',
              filterOptions: uniqueBrands.map((b) => ({ value: b, label: b })),
              filterValue: (p) => p.brand || '',
              sortValue: (p) => p.brand || '',
              render: (p) => <span className="font-bold text-slate-600 dark:text-slate-300 truncate block">{p.brand || '—'}</span>,
            },
            {
              key: 'condition',
              label: 'الحالة',
              defaultWidth: 95,
              defaultVisible: warehouseFilter === 'devices',
              filterType: 'select',
              filterOptions: uniqueConditions.map((c) => ({ value: c, label: c })),
              filterValue: (p) => p.condition || 'جديد',
              render: (p) => <span className="text-[11px] font-bold">{p.condition || 'جديد'}</span>,
            },
            {
              key: 'unit',
              label: 'الوحدة',
              defaultWidth: 85,
              defaultVisible: false,
              align: 'center',
              filterType: 'text',
              filterValue: (p) => p.unit || 'قطعة',
              render: (p) => <span className="text-slate-500 font-bold">{p.unit || 'قطعة'}</span>,
            },
            {
              key: 'qty',
              label: 'الكمية المتاحة',
              defaultWidth: 105,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterPlaceholder: 'مثل <=5',
              filterValue: (p) => p.qty,
              sortValue: (p) => p.qty,
              render: (p) => (
                <span
                  className={`px-2.5 py-0.5 rounded-full font-black text-[11px] ${
                    p.isService
                      ? 'bg-sky-500/15 text-sky-600'
                      : p.qty === 0
                      ? 'bg-rose-500/15 text-rose-500'
                      : p.qty <= p.minQty
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {p.isService ? 'خدمة' : stocktakeMode && stocktakeBlind ? '•••' : p.qty}
                </span>
              ),
            },
            {
              key: 'monthlyTarget',
              label: 'يكفي شهر / النواقص',
              defaultWidth: 120,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterPlaceholder: 'أكبر من...',
              filterValue: (p) => p.monthlyTarget ?? 4,
              sortValue: (p) => Math.max(0, (p.monthlyTarget ?? 4) - p.qty),
              render: (p) => {
                const target = p.monthlyTarget ?? 4;
                const need = Math.max(0, target - p.qty);
                return (
                  <div className="text-[11px]">
                    <span className="text-slate-400">{target} شهرياً</span>
                    {need > 0 && !p.isService && (
                      <div className="text-[10px] font-black text-amber-500">ناقص {need}</div>
                    )}
                  </div>
                );
              },
            },
            ...(stocktakeMode
              ? [
                  {
                    key: 'stocktake',
                    label: 'الجرد الفعلي',
                    defaultWidth: 135,
                    align: 'center' as const,
                    sortable: false,
                    filterType: 'none' as const,
                    render: (p: Product) => {
                      const counted = countedMap[p.id] ?? p.qty;
                      const diff = counted - p.qty;
                      return (
                        <div className="flex items-center justify-center gap-1.5">
                          <input
                            type="number"
                            value={counted}
                            onChange={(e) =>
                              setCountedMap((prev) => ({
                                ...prev,
                                [p.id]: Math.max(0, Number(e.target.value) || 0),
                              }))
                            }
                            className="w-16 px-1.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/40 font-black text-center"
                          />
                          {!stocktakeBlind && diff !== 0 && (
                            <span
                              className={`text-[10px] font-black ${
                                diff > 0 ? 'text-emerald-500' : 'text-rose-500'
                              }`}
                            >
                              {diff > 0 ? `+${diff}` : diff}
                            </span>
                          )}
                        </div>
                      );
                    },
                  },
                ]
              : []),
            ...(canViewCosts
              ? [
                  {
                    key: 'costPrice',
                    label: 'سعر الشراء',
                    defaultWidth: 110,
                    align: 'center' as const,
                    sortable: true,
                    filterType: 'number' as const,
                    filterPlaceholder: 'من...',
                    filterValue: (p: Product) => p.costPrice,
                    sortValue: (p: Product) => p.costPrice,
                    render: (p: Product) => (
                      <span className="font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                        {formatEGP(p.costPrice)}
                      </span>
                    ),
                  },
                ]
              : []),
            {
              key: 'retailPrice',
              label: (settings.priceList1 || '').trim() || 'سعر البيع',
              defaultWidth: 115,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterPlaceholder: 'من...',
              filterValue: (p) => p.retailPrice,
              sortValue: (p) => p.retailPrice,
              render: (p) => (
                <span className="font-extrabold text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
                  {formatEGP(p.retailPrice)}
                </span>
              ),
            },
            {
              key: 'wholesalePrice',
              label: (settings.priceList2 || '').trim() || 'سعر الجملة',
              defaultWidth: 110,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterPlaceholder: 'من...',
              filterValue: (p) => p.wholesalePrice,
              sortValue: (p) => p.wholesalePrice,
              render: (p) => (
                <span className="font-bold text-violet-600 dark:text-violet-400 whitespace-nowrap">
                  {formatEGP(p.wholesalePrice)}
                </span>
              ),
            },
            {
              key: 'minPrice',
              label: (settings.priceList4 || '').trim() || 'أقل سعر بيع',
              defaultWidth: 105,
              defaultVisible: false,
              align: 'center',
              sortable: true,
              filterType: 'number',
              filterPlaceholder: 'من...',
              filterValue: (p) => p.minPrice || 0,
              sortValue: (p) => p.minPrice || 0,
              render: (p) => (
                <span className="font-bold text-rose-500 whitespace-nowrap">
                  {p.minPrice ? formatEGP(p.minPrice) : '—'}
                </span>
              ),
            },
            ...(canViewCosts
              ? [
                  {
                    key: 'stockValue',
                    label: 'قيمة المخزون',
                    defaultWidth: 120,
                    defaultVisible: false,
                    align: 'center' as const,
                    sortable: true,
                    filterType: 'number' as const,
                    filterPlaceholder: 'من...',
                    filterValue: (p: Product) => (p.isService ? 0 : p.costPrice * p.qty),
                    sortValue: (p: Product) => (p.isService ? 0 : p.costPrice * p.qty),
                    render: (p: Product) => (
                      <span className="font-extrabold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                        {p.isService ? '—' : formatEGP(p.costPrice * p.qty)}
                      </span>
                    ),
                  },
                ]
              : []),
          ];

          return (
            <SmartDataTable<Product>
              tableId={mode === 'storefront' ? 'storefront_manage' : `warehouse_${warehouseFilter}`}
              title={whTitle}
              rows={filtered}
              getRowKey={(p) => p.id}
              columns={invColumns}
              onVisibleColumnsChange={setVisibleColumnKeys}
              actionsLabel={mode === 'storefront' ? 'الستور' : 'إجراءات'}
              actionsWidth={mode === 'storefront' ? 140 : 155}
              maxRows={250}
              renderActions={(p) =>
                mode === 'storefront' ? (
                  <button
                    disabled={p.qty <= 0}
                    onClick={() => updateProduct(p.id, { showInStore: !p.showInStore, storePrice: p.retailPrice })}
                    className={`px-3 py-1.5 rounded-xl font-bold text-[11px] transition ${
                      p.showInStore && p.qty > 0
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {p.qty <= 0 ? 'نفد تلقائياً' : p.showInStore ? 'معروض أونلاين ✓' : 'مخفي'}
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1">
                    <button
                      onClick={() => setHistoryProduct(p)}
                      className="px-2 py-1 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/20 font-bold"
                      title="تقرير حركة الصنف"
                    >
                      حركة
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBarcodePrintProduct(p);
                        setBarcodeSettingsOpen(true);
                      }}
                      className="p-1.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25"
                      title="طباعة ملصق باركود للصنف"
                    >
                      <Barcode className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => openEdit(p)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:text-cyan-500 font-bold"
                    >
                      تعديل
                    </button>
                    <button
                      disabled={!isOwner || p.qty > 0}
                      onClick={() => void handleDeleteProduct(p)}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 disabled:cursor-not-allowed"
                      title={!isOwner ? 'حذف الصنف للمالك فقط' : p.qty > 0 ? 'غير متاح الحذف — الصنف له كمية في المخزن' : 'حذف الصنف'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )
              }
              renderMobileCard={(p) => {
                const target = p.monthlyTarget ?? 4;
                const reorderNeeded = Math.max(0, target - p.qty);
                const counted = countedMap[p.id] ?? p.qty;
                return (
                  <div className="p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm leading-snug">{p.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          <span className="font-mono">#{p.sku}</span> • {p.category} •{' '}
                          {WAREHOUSE_NAMES[p.warehouse]}
                        </div>
                        {p.alternatives && (
                          <div className="text-[10px] text-amber-500 font-bold mt-0.5">بدائل: {p.alternatives}</div>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          p.qty === 0
                            ? 'bg-rose-500/15 text-rose-500'
                            : p.qty <= p.minQty
                            ? 'bg-amber-500/15 text-amber-500'
                            : 'bg-emerald-500/15 text-emerald-500'
                        }`}
                      >
                        {p.isService ? 'خدمة' : stocktakeMode && stocktakeBlind ? 'جرد أعمى' : p.qty === 0 ? 'نفد' : `متاح ${p.qty}`}
                      </span>
                    </div>

                    {stocktakeMode && (
                      <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs">
                        <span className="font-bold text-amber-500">الجرد الفعلي:</span>
                        <input
                          type="number"
                          value={counted}
                          onChange={(e) =>
                            setCountedMap((prev) => ({
                              ...prev,
                              [p.id]: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-24 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-500/40 text-center font-black"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 text-center bg-white dark:bg-slate-800/70 p-2 rounded-xl text-[11px]">
                      <div>
                        <div className="text-slate-400 text-[10px]">الشراء</div>
                        <div className="font-bold">{canViewCosts ? formatEGP(p.costPrice) : '••••'}</div>
                      </div>
                      <div>
                        <div className="text-slate-400 text-[10px]">قطاعي</div>
                        <div className="font-extrabold text-cyan-500">{formatEGP(p.retailPrice)}</div>
                      </div>
                      <div>
                        <div className="text-slate-400 text-[10px]">للتوريد</div>
                        <div className="font-bold text-amber-500">{reorderNeeded > 0 ? `+${reorderNeeded}` : 'كافي'}</div>
                      </div>
                    </div>

                    {mode === 'storefront' ? (
                      <button
                        disabled={p.qty <= 0}
                        onClick={() => updateProduct(p.id, { showInStore: !p.showInStore, storePrice: p.retailPrice })}
                        className={`w-full py-2 rounded-xl font-bold text-xs ${
                          p.showInStore && p.qty > 0
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                        }`}
                      >
                        {p.qty <= 0 ? 'نفد تلقائياً' : p.showInStore ? 'معروض بالستور ✓' : 'إظهار في الستور أونلاين'}
                      </button>
                    ) : (
                      <div className="flex gap-2">
                        <button
                          onClick={() => setHistoryProduct(p)}
                          className="px-3 py-2 rounded-xl bg-cyan-500/10 text-cyan-600 text-xs font-bold"
                        >
                          حركة
                        </button>
                        <button
                          onClick={() => openEdit(p)}
                          className="flex-1 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold"
                        >
                          تعديل الصنف
                        </button>
                        <button
                          disabled={!isOwner || p.qty > 0}
                          onClick={() => void handleDeleteProduct(p)}
                          className="px-3.5 py-2 rounded-xl bg-rose-500/10 text-rose-500 disabled:opacity-30 disabled:cursor-not-allowed"
                          title={!isOwner ? 'حذف الصنف للمالك فقط' : p.qty > 0 ? 'غير متاح الحذف — الصنف له كمية في المخزن' : 'حذف الصنف'}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              }}
              renderFooterSummary={(rowsNow) => {
                const totalQtyNow = rowsNow.reduce((s, x) => s + (x.isService ? 0 : x.qty), 0);
                const totalCostNow = rowsNow.reduce((s, x) => s + (x.isService ? 0 : x.costPrice * x.qty), 0);
                return (
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      إجمالي الكمية: <strong className="text-cyan-600 dark:text-cyan-400">{totalQtyNow}</strong>
                    </span>
                    {canViewCosts && (
                      <span>
                        قيمة المعروض بالتكلفة:{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400">{formatEGP(totalCostNow)}</strong>
                      </span>
                    )}
                  </div>
                );
              }}
            />
          );
        })()
      )}

      {/* Bulk Price Update Modal (تعديل أسعار البيع) */}
      {showBulkPrice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (bulkScope === 'category' || bulkScope === 'all') {
                await bulkUpdateCategoryPrices(
                  bulkScope === 'all' ? 'all' : bulkCat,
                  bulkTarget,
                  bulkPct,
                  bulkMode,
                  bulkBase
                );
              } else {
                const targets =
                  bulkScope === 'selected'
                    ? products.filter((p) => selectedIds.includes(p.id))
                    : bulkScope === 'warehouse'
                    ? products.filter((p) => p.warehouse === bulkWh)
                    : filtered;
                if (targets.length === 0) {
                  pushToast('لا توجد أصناف في النطاق المحدد', 'warning');
                  return;
                }
                for (const p of targets) {
                  const baseRetail = bulkBase === 'cost' ? p.costPrice : p.retailPrice;
                  const baseWhole = bulkBase === 'cost' ? p.costPrice : p.wholesalePrice;
                  const calc = (v: number) =>
                    Math.max(0, roundUpTo5(bulkMode === 'fixed' ? v + bulkPct : v * (1 + bulkPct / 100)));
                  const patch: Partial<Product> = {};
                  if (bulkTarget === 'retail' || bulkTarget === 'both') {
                    const nextRetail = calc(baseRetail);
                    patch.retailPrice = nextRetail;
                    if (p.showInStore) patch.storePrice = nextRetail;
                  }
                  if (bulkTarget === 'wholesale' || bulkTarget === 'both') patch.wholesalePrice = calc(baseWhole);
                  await updateProduct(p.id, patch);
                }
                pushToast(`تم تعديل أسعار ${targets.length} صنف بنجاح ✓`, 'success');
              }
              setShowBulkPrice(false);
            }}
            className="w-full max-w-md bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 text-xs"
          >
            <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-extrabold text-sm flex items-center gap-2">
                <Percent className="w-4 h-4 text-violet-500" /> تعديل أسعار البيع
              </h3>
              <button type="button" onClick={() => setShowBulkPrice(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-bold mb-1">نطاق التعديل</label>
              <select
                value={bulkScope}
                onChange={(e) => setBulkScope(e.target.value as 'screen' | 'selected' | 'category' | 'warehouse' | 'all')}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
              >
                <option value="screen">الأصناف المعروضة حالياً على الشاشة ({filtered.length})</option>
                <option value="selected" disabled={selectedIds.length === 0}>
                  الأصناف المحددة فقط ({selectedIds.length})
                </option>
                <option value="category">قسم / تصنيف معيّن</option>
                <option value="warehouse">مخزن معيّن</option>
                <option value="all">كل البضاعة ({products.length})</option>
              </select>
            </div>
            {bulkScope === 'category' && (
              <div>
                <label className="block font-bold mb-1">التصنيف المستهدف</label>
                <select
                  value={bulkCat}
                  onChange={(e) => setBulkCat(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  <option value="all">كل الأقسام ({products.length})</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {bulkScope === 'warehouse' && (
              <div>
                <label className="block font-bold mb-1">المخزن المستهدف</label>
                <select
                  value={bulkWh}
                  onChange={(e) => setBulkWh(e.target.value as WarehouseType)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  <option value="devices">الأجهزة</option>
                  <option value="accessories">الإكسسوارات</option>
                  <option value="parts">قطع الغيار</option>
                  <option value="assets">الأصول الثابتة</option>
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold mb-1">طريقة الحساب</label>
                <select
                  value={bulkMode}
                  onChange={(e) => setBulkMode(e.target.value as 'percent' | 'fixed')}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="percent">إضافة نسبة مئوية (%)</option>
                  <option value="fixed">إضافة قيمة ثابتة (ج.م)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">يحسب بناءً على</label>
                <select
                  value={bulkBase}
                  onChange={(e) => setBulkBase(e.target.value as 'current' | 'cost')}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="current">سعر البيع الحالي</option>
                  {canViewCosts && <option value="cost">سعر الشراء (التكلفة)</option>}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-bold mb-1">تطبيق التعديل على</label>
              <select
                value={bulkTarget}
                onChange={(e) => setBulkTarget(e.target.value as 'retail' | 'wholesale' | 'both')}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                <option value="both">سعر القطاعي + الجملة معاً</option>
                <option value="retail">سعر القطاعي فقط</option>
                <option value="wholesale">سعر الجملة فقط</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">
                {bulkMode === 'fixed'
                  ? 'القيمة بالجنيه (موجب للزيادة أو سالب للتخفيض)'
                  : 'نسبة التعديل % (موجب للزيادة أو سالب للتخفيض)'}
              </label>
              <input
                type="number"
                value={bulkPct}
                onChange={(e) => setBulkPct(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black text-base"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold"
            >
              تطبيق التعديل والتقريب لأقرب 5 ج.م
            </button>
          </form>
        </div>
      )}

      {/* Item Movement Report Modal (تقرير حركة الصنف from Sahl) */}
      {historyProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-2xl bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 max-h-[85vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="font-extrabold text-sm">تقرير حركة الصنف: {historyProduct.name}</h3>
                <p className="text-[11px] text-slate-500">
                  كود #{historyProduct.sku} • الرصيد الحالي: {historyProduct.qty} • سعر البيع:{' '}
                  {formatEGP(historyProduct.retailPrice)}
                </p>
              </div>
              <button onClick={() => setHistoryProduct(null)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            {(() => {
              const relatedSales = sales.filter((s) => s.itemsSummary.includes(historyProduct.name));
              const relatedPurchases = transactions.filter(
                (t) => t.type === 'purchase' && t.note.includes(historyProduct.name)
              );
              return (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                      <div className="text-slate-500 font-bold">مرات البيع المسجلة</div>
                      <div className="text-lg font-black text-emerald-500">{relatedSales.length} فاتورة</div>
                    </div>
                    <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/20">
                      <div className="text-slate-500 font-bold">مرات التوريد والشراء</div>
                      <div className="text-lg font-black text-cyan-500">{relatedPurchases.length} حركة</div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="font-extrabold">فواتير المبيعات المرتبطة:</div>
                    {relatedSales.length === 0 ? (
                      <div className="text-slate-400">لا توجد فواتير بيع مسجلة لهذا الصنف حتى الآن.</div>
                    ) : (
                      relatedSales.slice(0, 20).map((s) => (
                        <div
                          key={s.id}
                          className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-bold">
                              {s.invoiceNo} — {s.customerName}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate max-w-md">{s.itemsSummary}</div>
                          </div>
                          <div className="text-left shrink-0">
                            <div className="font-black text-emerald-500">{formatEGP(s.total)}</div>
                            <div className="text-[10px] text-slate-400">{s.createdAt.slice(0, 10)}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  {relatedPurchases.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="font-extrabold">حركات التوريد والمشتريات:</div>
                      {relatedPurchases.slice(0, 20).map((t) => (
                        <div
                          key={t.id}
                          className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-bold">{t.partyName}</div>
                            <div className="text-[11px] text-slate-500">{t.note}</div>
                          </div>
                          <div className="text-left shrink-0">
                            <div className="font-black text-rose-500">{formatEGP(t.amount)}</div>
                            <div className="text-[10px] text-slate-400">{t.createdAt.slice(0, 10)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Printable Barcode Labels Sheet Modal */}
      {showBarcodes && (() => {
        const printList =
          barcodePrintScope === 'selected' && selectedIds.length > 0
            ? products.filter((p) => selectedIds.includes(p.id))
            : filtered;
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
          <div className="w-full max-w-3xl bg-white text-slate-900 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="no-print flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-100 border-b border-slate-200">
              <div className="font-extrabold text-sm">
                طباعة ملصقات الباركود — {barcodePrintScope === 'selected' ? 'المحدد' : 'المعروض على الشاشة'} ({Math.min(printList.length, 48)} من {printList.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBarcodePrintProduct(printList[0] || null);
                    setBarcodeSettingsOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black"
                >
                  <Barcode className="w-4 h-4" /> إعدادات الباركود
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-cyan-600 text-white text-xs font-bold"
                >
                  <Printer className="w-4 h-4" /> طباعة الملصقات
                </button>
                <button type="button" onClick={() => setShowBarcodes(false)} className="p-1.5 rounded-lg hover:bg-slate-200">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-3">
              {printList.map((p) => {
                const codeVal = p.barcode2 || p.sku;
                return (
                  <div
                    key={p.id}
                    className="p-3 rounded-xl border border-dashed border-slate-400 text-center space-y-1"
                  >
                    <div className="text-[10px] font-black truncate">{settings.shopName}</div>
                    <div className="text-xs font-bold truncate">{p.name}</div>
                    <div
                      className="mx-auto max-w-[160px] bg-white px-1 py-0.5"
                      dangerouslySetInnerHTML={{ __html: generateBarcodeSvgString(codeVal, 9) }}
                    />
                    <div className="text-[9px] font-mono text-slate-600">{codeVal}</div>
                    <div className="flex items-center justify-between text-[10px] font-mono pt-1 border-t border-slate-200">
                      <span>#{p.sku}</span>
                      <span className="font-black">{formatEGP(p.retailPrice)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        );
      })()}

      {/* Add / Edit Product Modal — Calm Deep-Navy 4-Tab Item Card */}
      {showModal && (() => {
        // Deduplicate custom fields that duplicate built-in fields (الماركة، بدائل، كمية تكفي شهر)
        const dupNorm = (s: string) => s.trim().toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
        const builtInDupKeys = ['الماركه', 'ماركه', 'brand', 'بدائل', 'كميه تكفي شهر', 'كميه تكفي'];
        const extraCustomFields = activeProductCustomFields.filter((lbl) => {
          const n = dupNorm(lbl);
          return !builtInDupKeys.some((k) => n === k || n.includes(k));
        });
        const relatedSales = editing
          ? sales.filter((s) => s.itemsSummary?.includes(editing.name) || s.items?.some((it) => it.productId === editing.id))
          : [];
        const relatedTx = editing
          ? transactions.filter((t) => (t.note || '').includes(editing.name))
          : [];
        const activeBarcodeVal = (form.barcode2 || form.sku || '').trim();

        const ToggleSwitch = ({
          checked,
          onChange,
          label,
        }: {
          checked: boolean;
          onChange: (next: boolean) => void;
          label: string;
        }) => (
          <button
            type="button"
            onClick={() => onChange(!checked)}
            className="w-full flex items-center justify-between gap-3 py-2.5 border-b border-slate-700/40 last:border-b-0 text-right transition"
          >
            <span className="text-sm font-bold text-slate-100">{label}</span>
            <span
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${
                checked ? 'bg-blue-500' : 'bg-slate-600/80'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform mt-0.5 ${
                  checked ? '-translate-x-5 mr-0.5' : 'mr-0.5'
                }`}
              />
            </span>
          </button>
        );

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-sm"
            onClick={tryCloseItemCard}
          >
            <form
              onSubmit={handleSave}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  tryCloseItemCard();
                } else if (e.key === 'Enter' && e.ctrlKey) {
                  e.preventDefault();
                  void saveProductWithMode('new');
                }
              }}
              className="w-full max-w-6xl rounded-3xl bg-[#071120] text-slate-100 border border-slate-700/70 shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
            >
              {/* Top Calm Header */}
              <div className="px-5 sm:px-7 py-4 bg-[#0b172a] border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={tryCloseItemCard}
                    className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-700 flex items-center justify-center text-slate-300 shrink-0 transition"
                    title="إغلاق"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <h3 className="font-black text-lg sm:text-xl text-white truncate">
                    {editing ? `بطاقة الصنف — ${editing.name}` : 'إضافة صنف جديد'}
                  </h3>
                  {editing && filtered.length > 1 && (
                    <div className="hidden sm:flex items-center gap-1 mr-1">
                      <button
                        type="button"
                        onClick={() => flipEditingProduct(-1)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-black"
                        title="الصنف السابق"
                      >
                        &raquo;
                      </button>
                      <button
                        type="button"
                        onClick={() => flipEditingProduct(1)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-black"
                        title="الصنف التالي"
                      >
                        &laquo;
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {editing && (
                    <button
                      type="button"
                      onClick={() => {
                        setBarcodePrintProduct(editing);
                        setBarcodeSettingsOpen(true);
                      }}
                      className="p-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
                      title="طباعة باركود الصنف"
                    >
                      <Printer className="w-4 h-4" />
                    </button>
                  )}
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black border ${
                      form.inactive
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${form.inactive ? 'bg-rose-400' : 'bg-emerald-400'}`} />
                    {form.inactive ? 'غير نشط' : 'نشط'}
                  </span>
                </div>
              </div>

              {/* 4 Clean Tabs Strip */}
              <div className="px-5 sm:px-7 bg-[#091526] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1 overflow-x-auto">
                  {(
                    [
                      ['basic', 'الأساسي'],
                      ['more', 'المزيد'],
                      ['units', 'وحدات القياس'],
                      ['history', 'سجل الحركة'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setItemCardTab(id)}
                      className={`px-5 py-3 text-sm font-black border-b-2 transition whitespace-nowrap ${
                        itemCardTab === id
                          ? 'border-blue-500 text-white bg-blue-500/10'
                          : 'border-transparent text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {editing && (
                  <button
                    type="button"
                    onClick={() => setItemCardTab('history')}
                    className="hidden md:inline-flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-blue-400 transition"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>اضغط على «سجل الحركة» لعرض جميع عمليات الصنف</span>
                  </button>
                )}
              </div>

              {/* Scrollable Tab Body */}
              <div className="flex-1 overflow-y-auto p-5 sm:p-6">
                {itemCardTab === 'basic' && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Column 1 (5 cols): بيانات الصنف */}
                    <div className="lg:col-span-5 p-5 rounded-2xl bg-[#0c1a2e] border border-slate-700/60 space-y-4">
                      <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
                        <Package className="w-5 h-5 text-blue-400" />
                        <h4 className="font-black text-base text-white">بيانات الصنف</h4>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-300 mb-1.5">اسم الصنف *</label>
                        <input
                          required
                          autoFocus
                          value={form.name}
                          onChange={(e) => setForm({ ...form, name: e.target.value })}
                          placeholder="اكتب اسم الصنف..."
                          className="w-full px-3.5 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-sm font-bold text-white outline-none focus:border-blue-500"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-slate-300 mb-1.5">كود الصنف</label>
                          <input
                            value={form.sku}
                            readOnly
                            placeholder="تلقائي عند الحفظ"
                            className="w-full px-3.5 py-2.5 rounded-xl bg-[#071120]/70 border border-slate-700/80 font-mono text-sm font-black text-emerald-400 cursor-not-allowed"
                          />
                          <div className="text-[10px] text-slate-500 mt-1">ترقيم تلقائي ثابت لا يقبل التعديل</div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="text-xs font-bold text-slate-300">الباركود</label>
                            <button
                              type="button"
                              onClick={() => setForm((prev) => ({ ...prev, barcode2: generateAutoBarcode() }))}
                              className="text-[10px] font-bold text-blue-400 hover:text-blue-300"
                            >
                              توليد
                            </button>
                          </div>
                          <div className="relative">
                            <input
                              value={form.barcode2}
                              onChange={(e) => setForm({ ...form, barcode2: e.target.value })}
                              placeholder="اختياري..."
                              className="w-full pr-3 pl-9 py-2.5 rounded-xl bg-[#071120] border border-slate-700 font-mono text-xs font-bold text-white outline-none focus:border-blue-500"
                            />
                            <div className="absolute left-1 top-1/2 -translate-y-1/2">
                              <BarcodeScanButton
                                onScan={(code) => setForm((prev) => ({ ...prev, barcode2: code }))}
                                title="مسح الباركود بالكاميرا"
                              />
                            </div>
                          </div>
                          {activeBarcodeVal && (
                            <div
                              className="mt-1.5 rounded-lg overflow-hidden bg-white px-2 py-1"
                              dangerouslySetInnerHTML={{
                                __html: generateBarcodeSvgString(activeBarcodeVal, 6),
                              }}
                            />
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-slate-300 mb-1.5">التصنيف</label>
                          <select
                            value={form.category}
                            onChange={(e) => setForm({ ...form, category: e.target.value })}
                            className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-xs font-bold text-white outline-none focus:border-blue-500"
                          >
                            {categories.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-300 mb-1.5">الماركة</label>
                          <input
                            value={form.brand}
                            onChange={(e) => setForm({ ...form, brand: e.target.value })}
                            placeholder="Samsung / Apple..."
                            className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-xs font-bold text-white outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-300 mb-1.5">وحدة القياس</label>
                        <select
                          value={form.unit}
                          onChange={(e) => setForm({ ...form, unit: e.target.value })}
                          className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-xs font-bold text-white outline-none focus:border-blue-500"
                        >
                          <option value="قطعة">قطعة</option>
                          <option value="علبة">علبة</option>
                          <option value="كرتونة">كرتونة</option>
                          <option value="متر">متر</option>
                          <option value="خدمة">خدمة</option>
                        </select>
                      </div>
                    </div>

                    {/* Column 2 (4 cols): الأسعار */}
                    <div className="lg:col-span-4 p-5 rounded-2xl bg-[#0c1a2e] border border-slate-700/60 space-y-4">
                      <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
                        <Percent className="w-5 h-5 text-blue-400" />
                        <h4 className="font-black text-base text-white">الأسعار</h4>
                      </div>

                      <div className="space-y-3.5">
                        {canViewCosts && (
                          <div className="flex items-center justify-between gap-3">
                            <label className="text-sm font-bold text-slate-300 shrink-0 inline-flex items-center gap-1.5">
                              <span>سعر التكلفة</span>
                              {!canEditCosts && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                                  قراءة فقط
                                </span>
                              )}
                            </label>
                            <div className="relative w-36">
                              <input
                                type="number"
                                value={form.costPrice}
                                disabled={!canEditCosts}
                                onChange={(e) => {
                                  if (!canEditCosts) return;
                                  const nextCost = Math.max(0, Number(e.target.value) || 0);
                                  if (autoCalcPriceFromCost) {
                                    applyAutoMarkup(nextCost, form.warehouse);
                                  } else {
                                    setForm((prev) => ({ ...prev, costPrice: nextCost }));
                                  }
                                }}
                                className="w-full pr-3 pl-9 py-2.5 rounded-xl bg-[#071120] border border-slate-700 font-mono font-black text-sm text-white text-left outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                              />
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-bold">
                                ج.م
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-3">
                          <label className="text-sm font-bold text-slate-200 shrink-0">سعر البيع</label>
                          <div className="relative w-36">
                            <input
                              type="number"
                              value={form.retailPrice}
                              onChange={(e) => setForm({ ...form, retailPrice: Math.max(0, Number(e.target.value) || 0) })}
                              className="w-full pr-3 pl-9 py-2.5 rounded-xl bg-[#071120] border-2 border-blue-500/80 font-mono font-black text-base text-white text-left outline-none focus:border-blue-400"
                            />
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-blue-300 font-bold">
                              ج.م
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <label className="text-sm font-bold text-slate-300 shrink-0">أقل سعر بيع</label>
                          <div className="relative w-36">
                            <input
                              type="number"
                              value={form.minPrice}
                              onChange={(e) => setForm({ ...form, minPrice: Math.max(0, Number(e.target.value) || 0) })}
                              className="w-full pr-3 pl-9 py-2.5 rounded-xl bg-[#071120] border border-slate-700 font-mono font-black text-sm text-white text-left outline-none focus:border-blue-500"
                            />
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-bold">
                              ج.م
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <label className="text-sm font-bold text-slate-300 shrink-0">نسبة الخصم</label>
                          <div className="relative w-36">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={form.defaultDiscountPercent}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  defaultDiscountPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                })
                              }
                              className="w-full pr-3 pl-7 py-2.5 rounded-xl bg-[#071120] border border-slate-700 font-mono font-black text-sm text-white text-left outline-none focus:border-blue-500"
                            />
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">
                              %
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-800 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-[11px] text-slate-300 font-bold cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={autoCalcPriceFromCost}
                              onChange={(e) => setAutoCalcPriceFromCost(e.target.checked)}
                              className="w-3.5 h-3.5 rounded accent-blue-500 cursor-pointer"
                            />
                            <span>حساب سعر البيع تلقائياً من التكلفة (+{getAutoMarkupPct(form.warehouse)}%)</span>
                          </label>
                          {form.costPrice > 0 && (
                            <button
                              type="button"
                              onClick={() => applyAutoMarkup(form.costPrice, form.warehouse)}
                              className="shrink-0 px-2 py-1 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-[10px] font-black text-blue-300 transition"
                              title="احسب سعر البيع الآن مرة واحدة من سعر التكلفة"
                            >
                              احسب الآن
                            </button>
                          )}
                        </div>
                        <div className="flex items-start gap-2 text-[11px] text-slate-400">
                          <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                          <span>قوائم أسعار إضافية (مثل الجملة وفئات العملاء) تُنشأ وتُفعّل من الإعدادات.</span>
                        </div>
                      </div>
                    </div>

                    {/* Column 3 (3 cols): المخزون والإعدادات */}
                    <div className="lg:col-span-3 p-5 rounded-2xl bg-[#0c1a2e] border border-slate-700/60 space-y-4">
                      <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
                        <ClipboardCheck className="w-5 h-5 text-blue-400" />
                        <h4 className="font-black text-base text-white">المخزون والإعدادات</h4>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1.5">الكمية المتاحة</label>
                          <input
                            type="number"
                            disabled={form.isService || Boolean(editing)}
                            value={form.qty}
                            onChange={(e) => setForm({ ...form, qty: Math.max(0, Number(e.target.value) || 0) })}
                            title={editing ? 'لتعديل الكمية استخدم «جرد وتسوية المخزن» لتوثيق السبب والمستخدم والتاريخ' : ''}
                            className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 font-mono font-black text-base text-center text-white disabled:opacity-75 disabled:cursor-not-allowed"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1.5">أقل كمية للتنبيه</label>
                          <input
                            type="number"
                            value={form.minQty}
                            onChange={(e) => setForm({ ...form, minQty: Math.max(0, Number(e.target.value) || 0) })}
                            className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 font-mono font-black text-base text-center text-white outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>
                      {editing && (
                        <div className="text-[10px] text-amber-300/90 font-bold">
                          الكمية لا تُعدّل مباشرة هنا؛ تُغيّر من «جرد وتسوية المخزن».
                        </div>
                      )}

                      <div className="pt-1">
                        <ToggleSwitch
                          label="خدمة بلا كمية"
                          checked={form.isService}
                          onChange={(next) =>
                            setForm({
                              ...form,
                              isService: next,
                              unit: next ? 'خدمة' : form.unit,
                            })
                          }
                        />
                        <ToggleSwitch
                          label="صنف سريع"
                          checked={form.isQuickItem}
                          onChange={(next) => setForm({ ...form, isQuickItem: next })}
                        />
                        <ToggleSwitch
                          label="عرض في المتجر"
                          checked={form.showInStore}
                          onChange={(next) => setForm({ ...form, showInStore: next })}
                        />
                        <ToggleSwitch
                          label="صنف غير نشط"
                          checked={form.inactive}
                          onChange={(next) => setForm({ ...form, inactive: next })}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {itemCardTab === 'more' && (
                  <div className="p-5 rounded-2xl bg-[#0c1a2e] border border-slate-700/60 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">المخزن</label>
                      <select
                        value={form.warehouse}
                        onChange={(e) => setForm({ ...form, warehouse: e.target.value as WarehouseType })}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-xs font-bold text-white"
                      >
                        <option value="devices">الأجهزة</option>
                        <option value="accessories">الإكسسوارات</option>
                        <option value="parts">قطع الغيار</option>
                        <option value="assets">الأصول الثابتة</option>
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">
                        الأصناف البديلة والموديلات المتوافقة
                      </label>
                      <input
                        value={form.alternatives}
                        onChange={(e) => setForm({ ...form, alternatives: e.target.value })}
                        placeholder="مثال: M12 / A02 / M02..."
                        className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-xs font-bold text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">IMEI / السيريال / كود إضافي</label>
                      <div className="relative">
                        <input
                          value={form.imei}
                          onChange={(e) => setForm({ ...form, imei: e.target.value })}
                          className="w-full pr-3 pl-9 py-2.5 rounded-xl bg-[#071120] border border-slate-700 font-mono text-xs text-white"
                        />
                        <div className="absolute left-1 top-1/2 -translate-y-1/2">
                          <BarcodeScanButton
                            onScan={(code) => setForm((prev) => ({ ...prev, imei: code }))}
                            title="لقط IMEI بالكاميرا"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">كمية تكفي شهر</label>
                      <input
                        type="number"
                        value={form.monthlyTarget}
                        onChange={(e) => setForm({ ...form, monthlyTarget: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-xs font-bold text-white"
                      />
                    </div>

                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">ملاحظات</label>
                      <textarea
                        rows={2}
                        value={form.notes}
                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                        placeholder="مكان التخزين، مدة الضمان، أو أي ملاحظات إضافية..."
                        className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-xs font-bold text-white"
                      />
                    </div>

                    {extraCustomFields.length > 0 && (
                      <div className="sm:col-span-2 lg:col-span-3 pt-3 border-t border-slate-800 space-y-2.5">
                        <div className="text-xs font-black text-blue-400">حقول إضافية من الإعدادات</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {extraCustomFields.map((fieldLabel) => (
                            <div key={fieldLabel}>
                              <label className="block text-xs font-bold text-slate-300 mb-1">{fieldLabel}</label>
                              <input
                                value={form.customFields?.[fieldLabel] || ''}
                                onChange={(e) =>
                                  setForm({
                                    ...form,
                                    customFields: {
                                      ...(form.customFields || {}),
                                      [fieldLabel]: e.target.value,
                                    },
                                  })
                                }
                                placeholder={fieldLabel}
                                className="w-full px-3 py-2 rounded-xl bg-[#071120] border border-slate-700 text-xs text-white"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {itemCardTab === 'units' && (
                  <div className="p-6 rounded-2xl bg-[#0c1a2e] border border-slate-700/60 space-y-4">
                    <h4 className="font-black text-base text-white">وحدات القياس</h4>
                    <div className="max-w-sm">
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">الوحدة الأساسية للصنف</label>
                      <select
                        value={form.unit}
                        onChange={(e) => setForm({ ...form, unit: e.target.value })}
                        className="w-full px-3 py-2.5 rounded-xl bg-[#071120] border border-slate-700 text-sm font-bold text-white"
                      >
                        <option value="قطعة">قطعة</option>
                        <option value="علبة">علبة</option>
                        <option value="كرتونة">كرتونة</option>
                        <option value="متر">متر</option>
                        <option value="خدمة">خدمة</option>
                      </select>
                    </div>
                    <p className="text-xs text-slate-400">
                      الوحدة الأساسية حالياً: <strong className="text-white">{form.unit}</strong>. سيتم ربط وحدات التحويل المتعددة (مثل كرتونة = 12 قطعة) عند تفعيلها من إعدادات المخزون.
                    </p>
                  </div>
                )}

                {itemCardTab === 'history' && (
                  <div className="p-5 rounded-2xl bg-[#0c1a2e] border border-slate-700/60 space-y-4">
                    {!editing ? (
                      <div className="p-8 text-center text-sm font-bold text-slate-400">
                        احفظ الصنف أولاً لعرض سجل الحركة الخاص به.
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="p-3.5 rounded-xl bg-[#071120] border border-slate-800">
                            <div className="text-xs text-slate-400 font-bold">الرصيد الحالي</div>
                            <div className="text-xl font-black text-cyan-400 mt-1">{editing.qty} {editing.unit || 'قطعة'}</div>
                          </div>
                          <div className="p-3.5 rounded-xl bg-[#071120] border border-slate-800">
                            <div className="text-xs text-slate-400 font-bold">فواتير البيع</div>
                            <div className="text-xl font-black text-emerald-400 mt-1">{relatedSales.length}</div>
                          </div>
                          <div className="p-3.5 rounded-xl bg-[#071120] border border-slate-800">
                            <div className="text-xs text-slate-400 font-bold">حركات التوريد والمرتجع والتسوية</div>
                            <div className="text-xl font-black text-amber-400 mt-1">{relatedTx.length}</div>
                          </div>
                        </div>
                        <div className="space-y-2 max-h-72 overflow-y-auto">
                          {relatedSales.length === 0 && relatedTx.length === 0 ? (
                            <div className="p-6 text-center text-xs font-bold text-slate-400">
                              لا توجد حركات مسجلة لهذا الصنف حتى الآن.
                            </div>
                          ) : (
                            <>
                              {relatedSales.slice(0, 20).map((s) => (
                                <div key={s.id} className="p-3 rounded-xl bg-[#071120] border border-slate-800 flex items-center justify-between gap-2 text-xs">
                                  <div>
                                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-bold ml-2">بيع</span>
                                    <span className="font-bold text-white">{s.invoiceNo} — {s.customerName}</span>
                                  </div>
                                  <div className="text-left font-mono">
                                    <span className="text-emerald-400 font-black">{formatEGP(s.total)}</span>
                                    <span className="text-slate-500 mr-2">{s.createdAt.slice(0, 10)}</span>
                                  </div>
                                </div>
                              ))}
                              {relatedTx.slice(0, 20).map((t) => (
                                <div key={t.id} className="p-3 rounded-xl bg-[#071120] border border-slate-800 flex items-center justify-between gap-2 text-xs">
                                  <div>
                                    <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 font-bold ml-2">{t.type}</span>
                                    <span className="font-bold text-white">{t.partyName} — {t.note}</span>
                                  </div>
                                  <div className="text-left font-mono">
                                    <span className="text-sky-400 font-black">{formatEGP(t.amount)}</span>
                                    <span className="text-slate-500 mr-2">{t.createdAt.slice(0, 10)}</span>
                                  </div>
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Persistent Save Error Banner (never fail silently) */}
              {productSaveError && (
                <div className="mx-6 mb-3 px-4 py-3 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-start justify-between gap-3">
                  <span>{productSaveError}</span>
                  <button
                    type="button"
                    onClick={() => setProductSaveError(null)}
                    className="shrink-0 p-1 rounded-lg hover:bg-rose-500/20 text-rose-300"
                    aria-label="إغلاق رسالة الخطأ"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Clean Footer: Last Updated + ONLY 3 Buttons (إلغاء / حفظ / حفظ وجديد) */}
              <div className="px-5 sm:px-7 py-3.5 bg-[#0b172a] border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <span className="text-xs text-slate-400 font-bold">
                  {editing?.updatedAt
                    ? `آخر تحديث: ${editing.updatedAt.slice(0, 16).replace('T', ' ')}`
                    : 'صنف جديد غير محفوظ'}
                  {isItemCardDirty && (
                    <span className="mr-2 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px]">
                      توجد تغييرات غير محفوظة
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={tryCloseItemCard}
                    className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-bold transition"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingProduct}
                    className="px-6 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white text-sm font-black transition"
                  >
                    {savingProduct ? 'جاري الحفظ...' : 'حفظ'}
                  </button>
                  <button
                    type="button"
                    disabled={savingProduct}
                    onClick={() => void saveProductWithMode('new')}
                    className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-black shadow-lg shadow-blue-600/25 transition"
                  >
                    حفظ وجديد
                  </button>
                </div>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Warehouse Stock Transfer Modal (تحويل بضاعة بين المخازن) */}
      {showTransfer && (() => {
        const selectedProd = products.find((p) => p.id === trfProdId) || null;
        const WH_NAMES: Record<WarehouseType, string> = {
          devices: 'مخزن الأجهزة',
          parts: 'مخزن قطع الغيار',
          accessories: 'مخزن الإكسسوارات',
          assets: 'مخزن الأصول الثابتة',
        };
        const availableTargets = (['devices', 'parts', 'accessories', 'assets'] as WarehouseType[]).filter(
          (w) => !selectedProd || w !== selectedProd.warehouse
        );
        const effectiveTarget =
          selectedProd && trfTargetWh === selectedProd.warehouse
            ? availableTargets[0] || 'devices'
            : trfTargetWh;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!selectedProd || trfQty <= 0) return;
                const ok = await transferStockBetweenWarehouses({
                  productId: selectedProd.id,
                  toWarehouse: effectiveTarget,
                  qty: Math.min(trfQty, selectedProd.qty),
                  note: trfNote.trim(),
                });
                if (ok) {
                  setShowTransfer(false);
                  setTrfProdId('');
                  setTrfQty(1);
                  setTrfNote('');
                }
              }}
              className="w-full max-w-lg bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-200 dark:border-slate-800">
                <h3 className="font-extrabold text-sm flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
                  <ArrowLeftRight className="w-4 h-4" /> تحويل بضاعة بين المخازن
                </h3>
                <button type="button" onClick={() => setShowTransfer(false)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>

              <div>
                <label className="block font-bold mb-1">اختر الصنف المراد نقله *</label>
                <ProductPickerField
                  required
                  onlyInStock={true}
                  allowServices={false}
                  value={trfProdId}
                  onChange={(p) => {
                    setTrfProdId(p ? p.id : '');
                    if (p) {
                      setTrfQty(1);
                      const nextWh = (['devices', 'parts', 'accessories', 'assets'] as WarehouseType[]).find(
                        (w) => w !== p.warehouse
                      );
                      if (nextWh) setTrfTargetWh(nextWh);
                    }
                  }}
                  placeholder="— اختر صنفاً متوفراً أو ابحث بالأعمدة —"
                  modalTitle="اختيار صنف للتحويل بين المخازن"
                />
              </div>

              {selectedProd && (
                <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-slate-900 dark:text-white">{selectedProd.name}</div>
                    <div className="text-[11px] text-slate-500">
                      المخزن الحالي:{' '}
                      <strong className="text-indigo-600 dark:text-indigo-400">
                        {WH_NAMES[selectedProd.warehouse]}
                      </strong>
                    </div>
                  </div>
                  <div className="px-3 py-1 rounded-lg bg-white dark:bg-slate-900 font-black">
                    الرصيد المتاح: {selectedProd.qty}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">المخزن المحوَّل إليه *</label>
                  <select
                    value={effectiveTarget}
                    onChange={(e) => setTrfTargetWh(e.target.value as WarehouseType)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
                  >
                    {availableTargets.map((w) => (
                      <option key={w} value={w}>
                        {WH_NAMES[w]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">
                    الكمية المحولة {selectedProd ? `(الحد الأقصى ${selectedProd.qty})` : ''}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={selectedProd?.qty || 9999}
                    required
                    value={trfQty}
                    onChange={(e) =>
                      setTrfQty(
                        Math.min(
                          selectedProd?.qty || 9999,
                          Math.max(1, Number(e.target.value) || 1)
                        )
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-black"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold mb-1">ملاحظة / سبب التحويل (اختياري)</label>
                <input
                  value={trfNote}
                  onChange={(e) => setTrfNote(e.target.value)}
                  placeholder="مثال: نقل شاشات لفرع الصيانة أو تقسيم مخزون..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowTransfer(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={!selectedProd || trfQty <= 0}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white font-black inline-flex items-center gap-1.5"
                >
                  <ArrowLeftRight className="w-4 h-4" /> تأكيد التحويل المخزني
                </button>
              </div>
            </form>
          </div>
        );
      })()}
      {undoDeleted && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-2xl border border-slate-700 text-xs font-bold">
          <span>
            تم حذف الصنف «{undoDeleted.product.name}» — تراجع خلال{' '}
            <span className="font-mono font-black text-amber-400">{undoDeleted.secondsLeft}</span> ث
          </span>
          <button
            type="button"
            onClick={() => void handleUndoDelete()}
            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black transition"
          >
            تراجع عن الحذف
          </button>
        </div>
      )}
      <BarcodeSettingsModal
        open={barcodeSettingsOpen}
        onClose={() => {
          setBarcodeSettingsOpen(false);
          setBarcodePrintProduct(null);
        }}
        product={barcodePrintProduct}
        shopName={settings.shopName}
        vatRate={settings.vatRate}
        onSaved={() => pushToast('تم حفظ إعدادات الباركود بنجاح', 'success')}
      />

      {/* Integrated Store Publishing Policy Modal (Individual / Partial / Bulk) */}
      {showBulkStore && canManageStore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm"
          onClick={() => !bulkStoreBusy && setShowBulkStore(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-2xl p-5 space-y-4 text-xs max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3 shrink-0">
              <div>
                <h3 className="text-sm font-black">سياسة نشر البضاعة في المتجر (فردي / جزئي / جماعي)</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  للنشر الفردي استخدم زر «معروض/مخفي» بجانب كل صنف. وللنشر الجزئي أو الجماعي حدد المخزن والقسم والحد الأدنى للكمية ثم استثنِ أي صنف قبل التأكيد.
                </p>
              </div>
              <button
                type="button"
                disabled={bulkStoreBusy}
                onClick={() => setShowBulkStore(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 shrink-0">
              <div>
                <label className="block font-bold mb-1">المخزن</label>
                <select
                  value={bulkStoreWh}
                  onChange={(e) => {
                    setBulkStoreWh(e.target.value as 'all' | WarehouseType);
                    setBulkStoreExcludedIds([]);
                  }}
                  disabled={bulkStoreBusy}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="all">كل المخازن</option>
                  <option value="devices">الأجهزة</option>
                  <option value="accessories">الإكسسوارات</option>
                  <option value="parts">قطع الغيار</option>
                  <option value="assets">الأصول الثابتة</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">القسم / التصنيف</label>
                <select
                  value={bulkStoreCat}
                  onChange={(e) => {
                    setBulkStoreCat(e.target.value);
                    setBulkStoreExcludedIds([]);
                  }}
                  disabled={bulkStoreBusy}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                >
                  <option value="all">كل الأقسام</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">الحد الأدنى للكمية للنشر</label>
                <input
                  type="number"
                  min={1}
                  value={bulkStoreMinQty}
                  onChange={(e) => setBulkStoreMinQty(Math.max(1, Number(e.target.value) || 1))}
                  disabled={bulkStoreBusy}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center shrink-0">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-base font-black">{bulkStoreStats.scope.length}</div>
                <div className="text-[10px] text-slate-500 font-bold">إجمالي النطاق</div>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
                <div className="text-base font-black text-emerald-600 dark:text-emerald-400">
                  {bulkStoreStats.selectedReady.length} / {bulkStoreStats.ready.length}
                </div>
                <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-bold">محدد للنشر</div>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
                <div className="text-base font-black text-amber-600 dark:text-amber-400">
                  {bulkStoreStats.skippedZeroPrice}
                </div>
                <div className="text-[10px] text-amber-700 dark:text-amber-300 font-bold">مستبعد: سعر 0</div>
              </div>
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60">
                <div className="text-base font-black text-rose-600 dark:text-rose-400">
                  {bulkStoreStats.skippedZeroQty + bulkStoreStats.skippedInactive}
                </div>
                <div className="text-[10px] text-rose-700 dark:text-rose-300 font-bold">أقل من الحد / غير نشط</div>
              </div>
            </div>

            {/* Partial Publish Exception Checklist */}
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col border border-slate-200 dark:border-slate-800 rounded-xl">
              <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] font-bold">
                <span>معاينة الأصناف الجاهزة (ألغِ تحديد أي صنف للاستثناء الجزئي — أول 100 صنف)</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkStoreExcludedIds([])}
                    className="text-teal-600 hover:underline"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkStoreExcludedIds(bulkStoreStats.ready.map((p) => p.id))}
                    className="text-rose-500 hover:underline"
                  >
                    إلغاء الكل
                  </button>
                </div>
              </div>
              <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 max-h-56">
                {bulkStoreStats.ready.length === 0 ? (
                  <div className="p-6 text-center text-slate-400 font-bold">
                    لا توجد أصناف جاهزة للنشر بهذا الفلتر
                  </div>
                ) : (
                  bulkStoreStats.ready.slice(0, 100).map((p) => {
                    const checked = !bulkStoreExcludedIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setBulkStoreExcludedIds((prev) =>
                                checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)
                              )
                            }
                            className="w-4 h-4 accent-teal-600 shrink-0"
                          />
                          <span className="font-bold truncate">{p.name}</span>
                          {p.showInStore && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 shrink-0">
                              منشور بالفعل
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 font-mono shrink-0">
                          {p.retailPrice} ج • كمية {p.qty}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 shrink-0">
              <button
                type="button"
                disabled={bulkStoreBusy || bulkStoreStats.scope.length === 0}
                onClick={async () => {
                  const targets = bulkStoreStats.scope.filter((p) => p.showInStore);
                  if (targets.length === 0) {
                    pushToast('لا توجد أصناف منشورة في هذا النطاق لإخفائها', 'info');
                    return;
                  }
                  const ok = window.confirm(
                    `إخفاء ${targets.length} صنف منشور من النطاق المحدد في المتجر؟`
                  );
                  if (!ok) return;
                  setBulkStoreBusy(true);
                  try {
                    for (const p of targets) {
                      await updateProduct(p.id, { showInStore: false });
                    }
                    if (syncPublicStore) await syncPublicStore();
                    pushToast(`تم إخفاء ${targets.length} صنف من المتجر`, 'info');
                    setShowBulkStore(false);
                  } finally {
                    setBulkStoreBusy(false);
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold disabled:opacity-50"
              >
                إخفاء المنشور في النطاق
              </button>
              <button
                type="button"
                disabled={bulkStoreBusy || bulkStoreStats.selectedReady.length === 0}
                onClick={async () => {
                  const targets = bulkStoreStats.selectedReady.filter((p) => !p.showInStore);
                  if (targets.length === 0) {
                    pushToast('كل الأصناف المحددة منشورة بالفعل', 'info');
                    return;
                  }
                  const ok = window.confirm(
                    `نشر ${targets.length} صنف محدد في المتجر بأسعار البيع الحالية؟`
                  );
                  if (!ok) return;
                  setBulkStoreBusy(true);
                  try {
                    for (const p of targets) {
                      await updateProduct(p.id, { showInStore: true, storePrice: p.retailPrice });
                    }
                    if (syncPublicStore) await syncPublicStore();
                    pushToast(`تم نشر ${targets.length} صنف في المتجر بنجاح`, 'success');
                    setShowBulkStore(false);
                  } finally {
                    setBulkStoreBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-black disabled:opacity-50"
              >
                {bulkStoreBusy
                  ? 'جاري التنفيذ...'
                  : `نشر المحدد (${bulkStoreStats.selectedReady.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
