import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Columns3,
  FilterX,
  GripVertical,
  Info,
  Package,
  Plus,
  RotateCcw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatEGP } from '../utils/format';
import { BarcodeScanButton } from './BarcodeScannerModal';
import type { Product, WarehouseType } from '../types';

const WAREHOUSE_LABELS: Record<WarehouseType, string> = {
  devices: 'الأجهزة',
  parts: 'قطع الغيار',
  accessories: 'الإكسسوارات',
  assets: 'الأصول',
};

export type PickerColumnKey =
  | 'sku'
  | 'name'
  | 'alternatives'
  | 'brand'
  | 'category'
  | 'warehouse'
  | 'unit'
  | 'qty'
  | 'retailPrice'
  | 'wholesalePrice'
  | 'minPrice'
  | 'costPrice';

type SortKey = 'name' | 'sku' | 'qty' | 'retailPrice' | 'wholesalePrice' | 'costPrice';

const DEFAULT_COLUMN_ORDER: PickerColumnKey[] = [
  'sku',
  'name',
  'alternatives',
  'brand',
  'category',
  'warehouse',
  'unit',
  'qty',
  'retailPrice',
  'wholesalePrice',
  'minPrice',
  'costPrice',
];

const DEFAULT_VISIBLE_COLS: Record<PickerColumnKey, boolean> = {
  sku: true,
  name: true,
  alternatives: true,
  brand: true,
  category: true,
  warehouse: true,
  unit: false,
  qty: true,
  retailPrice: true,
  wholesalePrice: true,
  minPrice: false,
  costPrice: true,
};

const DEFAULT_COL_WIDTHS: Record<PickerColumnKey, number> = {
  sku: 120,
  name: 240,
  alternatives: 170,
  brand: 125,
  category: 135,
  warehouse: 115,
  unit: 85,
  qty: 95,
  retailPrice: 115,
  wholesalePrice: 115,
  minPrice: 105,
  costPrice: 115,
};

const COLUMN_META: Record<
  PickerColumnKey,
  { label: string; sortKey?: SortKey; requiresCost?: boolean }
> = {
  sku: { label: 'الكود / الباركود', sortKey: 'sku' },
  name: { label: 'اسم الصنف', sortKey: 'name' },
  alternatives: { label: 'البدائل / IMEI' },
  brand: { label: 'الموديل / الماركة' },
  category: { label: 'التصنيف' },
  warehouse: { label: 'المخزن' },
  unit: { label: 'الوحدة' },
  qty: { label: 'الكمية', sortKey: 'qty' },
  retailPrice: { label: 'سعر القطاعي', sortKey: 'retailPrice' },
  wholesalePrice: { label: 'سعر الجملة', sortKey: 'wholesalePrice' },
  minPrice: { label: 'أقل سعر بيع' },
  costPrice: { label: 'سعر الشراء', sortKey: 'costPrice', requiresCost: true },
};

interface TablePrefs {
  visible: Record<PickerColumnKey, boolean>;
  order: PickerColumnKey[];
  widths: Record<PickerColumnKey, number>;
}

function normalizeTablePrefs(parsed?: Partial<TablePrefs> | null): TablePrefs {
  const visible: Record<PickerColumnKey, boolean> = { ...DEFAULT_VISIBLE_COLS };
  if (parsed?.visible && typeof parsed.visible === 'object') {
    for (const key of DEFAULT_COLUMN_ORDER) {
      if (typeof parsed.visible[key] === 'boolean') {
        visible[key] = parsed.visible[key];
      }
    }
  }
  const widths: Record<PickerColumnKey, number> = { ...DEFAULT_COL_WIDTHS };
  if (parsed?.widths && typeof parsed.widths === 'object') {
    for (const key of DEFAULT_COLUMN_ORDER) {
      const w = Number(parsed.widths[key]);
      if (Number.isFinite(w) && w >= 68 && w <= 560) {
        widths[key] = Math.round(w);
      }
    }
  }
  const seen = new Set<PickerColumnKey>();
  const order: PickerColumnKey[] = [];
  if (Array.isArray(parsed?.order)) {
    for (const k of parsed.order) {
      if (DEFAULT_COLUMN_ORDER.includes(k as PickerColumnKey) && !seen.has(k as PickerColumnKey)) {
        seen.add(k as PickerColumnKey);
        order.push(k as PickerColumnKey);
      }
    }
  }
  for (const k of DEFAULT_COLUMN_ORDER) {
    if (!seen.has(k)) order.push(k);
  }
  return { visible, order, widths };
}

function loadTablePrefs(
  storageKey: string,
  cloudRaw?: Partial<TablePrefs> | null,
  legacyOwnerKey?: string
): TablePrefs {
  if (cloudRaw && typeof cloudRaw === 'object') {
    return normalizeTablePrefs(cloudRaw);
  }
  try {
    const raw =
      localStorage.getItem(storageKey) ||
      (legacyOwnerKey ? localStorage.getItem(legacyOwnerKey) : null);
    if (!raw) return normalizeTablePrefs(null);
    return normalizeTablePrefs(JSON.parse(raw) as Partial<TablePrefs>);
  } catch {
    return normalizeTablePrefs(null);
  }
}

export interface ProductPickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (product: Product) => void;
  title?: string;
  multiAdd?: boolean;
  onlyInStock?: boolean;
  allowServices?: boolean;
  defaultWarehouse?: 'all' | WarehouseType;
  selectedCounts?: Record<string, number>;
  initialQuery?: string;
  onInspectProduct?: (product: Product) => void;
}

export function ProductPickerModal({
  open,
  onClose,
  onSelect,
  title = 'البحث المتقدم واختيار الأصناف (بالأعمدة والتفاصيل)',
  multiAdd = false,
  onlyInStock = false,
  allowServices = true,
  defaultWarehouse = 'all',
  selectedCounts,
  initialQuery = '',
  onInspectProduct,
}: ProductPickerModalProps) {
  const {
    products,
    canViewCosts,
    workspaceOwnerId,
    user,
    isOwner,
    currentAppUser,
    userTablePrefs,
    saveUserTablePrefs,
  } = useStore();
  const tableKey = 'product_picker';
  const userScopeId = user?.uid || 'guest';
  const storageKey = `erp_product_picker_prefs_v2_${workspaceOwnerId || 'default'}_${userScopeId}`;
  const legacyOwnerKey = isOwner
    ? `erp_product_picker_prefs_v1_${workspaceOwnerId || 'default'}`
    : undefined;
  const cloudPrefs = userTablePrefs[tableKey] as Partial<TablePrefs> | undefined;
  const cloudSig = cloudPrefs ? JSON.stringify(cloudPrefs) : '';
  const accountLabel = isOwner
    ? user?.displayName || 'مدير النظام'
    : currentAppUser?.displayName || (currentAppUser?.username ? `@${currentAppUser.username}` : 'حسابك');

  const [prefs, setPrefs] = useState<TablePrefs>(() =>
    loadTablePrefs(storageKey, cloudPrefs, legacyOwnerKey)
  );

  useEffect(() => {
    const next = loadTablePrefs(storageKey, cloudPrefs, legacyOwnerKey);
    setPrefs(next);
    if (cloudPrefs) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, cloudSig]);

  const updatePrefs = (updater: (prev: TablePrefs) => TablePrefs) => {
    setPrefs((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      saveUserTablePrefs(tableKey, {
        visible: { ...next.visible },
        order: [...next.order],
        widths: { ...next.widths },
      });
      return next;
    });
  };

  const resetColumnPrefs = () => {
    const fresh: TablePrefs = {
      visible: { ...DEFAULT_VISIBLE_COLS },
      order: [...DEFAULT_COLUMN_ORDER],
      widths: { ...DEFAULT_COL_WIDTHS },
    };
    setPrefs(fresh);
    try {
      localStorage.setItem(storageKey, JSON.stringify(fresh));
    } catch {
      // ignore
    }
    saveUserTablePrefs(tableKey, {
      visible: { ...fresh.visible },
      order: [...fresh.order],
      widths: { ...fresh.widths },
    });
  };

  // Search & per-column filters
  const [globalQ, setGlobalQ] = useState('');
  const [skuFilter, setSkuFilter] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const [altFilter, setAltFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState<'all' | WarehouseType>(defaultWarehouse);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low' | 'zero' | 'service'>(
    onlyInStock ? 'in_stock' : 'all'
  );
  const [minPriceFilter, setMinPriceFilter] = useState('');
  const [maxPriceFilter, setMaxPriceFilter] = useState('');

  const [sortBy, setSortBy] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [activeRowIdx, setActiveRowIdx] = useState(0);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [mobileView, setMobileView] = useState<'cards' | 'table'>('cards');

  // Drag & Drop column reorder state
  const [dragCol, setDragCol] = useState<PickerColumnKey | null>(null);
  const [dragOverCol, setDragOverCol] = useState<PickerColumnKey | null>(null);

  // Column resize active indicator
  const [resizingCol, setResizingCol] = useState<PickerColumnKey | null>(null);
  const justResizedRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setWarehouseFilter(defaultWarehouse);
      setStockFilter(onlyInStock ? 'in_stock' : 'all');
      setActiveRowIdx(0);
      setColMenuOpen(false);
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
    }
  }, [open, defaultWarehouse, onlyInStock]);

  // Keep the picker search in sync with the POS search box while open, so
  // Enter can never act on a stale, unfiltered list.
  useEffect(() => {
    if (open) {
      setGlobalQ(initialQuery || '');
      setActiveRowIdx(0);
    }
  }, [open, initialQuery]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort(),
    [products]
  );
  const brands = useMemo(
    () => Array.from(new Set(products.map((p) => p.brand).filter(Boolean))).sort(),
    [products]
  );

  const activeColumns = useMemo(() => {
    return prefs.order.filter((key) => {
      if (COLUMN_META[key].requiresCost && !canViewCosts) return false;
      return prefs.visible[key];
    });
  }, [prefs.order, prefs.visible, canViewCosts]);

  const totalTableWidth = useMemo(() => {
    const colsSum = activeColumns.reduce((sum, key) => sum + (prefs.widths[key] || 110), 0);
    return colsSum + 115; // + action column
  }, [activeColumns, prefs.widths]);

  const filtered = useMemo(() => {
    const gq = globalQ.trim().toLowerCase();
    const sq = skuFilter.trim().toLowerCase();
    const nq = nameFilter.trim().toLowerCase();
    const aq = altFilter.trim().toLowerCase();
    const minP = minPriceFilter !== '' ? Number(minPriceFilter) : null;
    const maxP = maxPriceFilter !== '' ? Number(maxPriceFilter) : null;

    const list = products.filter((p) => {
      if (p.inactive) return false;
      if (!allowServices && p.isService) return false;
      if (onlyInStock && !p.isService && p.qty <= 0) return false;

      if (warehouseFilter !== 'all' && p.warehouse !== warehouseFilter) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (brandFilter !== 'all' && p.brand !== brandFilter) return false;

      if (stockFilter === 'in_stock' && !p.isService && p.qty <= 0) return false;
      if (stockFilter === 'low' && (p.isService || p.qty > p.minQty)) return false;
      if (stockFilter === 'zero' && (p.isService || p.qty > 0)) return false;
      if (stockFilter === 'service' && !p.isService) return false;

      if (sq && !p.sku.toLowerCase().includes(sq) && !(p.barcode2 || '').toLowerCase().includes(sq)) {
        return false;
      }
      if (
        nq &&
        !p.name.toLowerCase().includes(nq) &&
        !(p.notes || '').toLowerCase().includes(nq)
      ) {
        return false;
      }
      if (
        aq &&
        !(p.alternatives || '').toLowerCase().includes(aq) &&
        !(p.imei || '').toLowerCase().includes(aq) &&
        !(p.notes || '').toLowerCase().includes(aq)
      ) {
        return false;
      }

      if (minP !== null && Number.isFinite(minP) && p.retailPrice < minP) return false;
      if (maxP !== null && Number.isFinite(maxP) && p.retailPrice > maxP) return false;

      if (gq) {
        const hay = [
          p.name,
          p.sku,
          p.barcode2 || '',
          p.imei || '',
          p.alternatives || '',
          p.category,
          p.brand,
          p.condition,
          p.unit || '',
          p.notes || '',
          WAREHOUSE_LABELS[p.warehouse] || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(gq)) return false;
      }

      return true;
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'ar') * mult;
      if (sortBy === 'sku') return a.sku.localeCompare(b.sku) * mult;
      return ((a[sortBy] || 0) - (b[sortBy] || 0)) * mult;
    });
    return list;
  }, [
    products,
    globalQ,
    skuFilter,
    nameFilter,
    altFilter,
    warehouseFilter,
    categoryFilter,
    brandFilter,
    stockFilter,
    minPriceFilter,
    maxPriceFilter,
    onlyInStock,
    allowServices,
    sortBy,
    sortDir,
  ]);

  const toggleSort = (key: SortKey) => {
    if (justResizedRef.current) return;
    if (sortBy === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(key);
      setSortDir('asc');
    }
  };

  const toggleColumnVisibility = (key: PickerColumnKey) => {
    updatePrefs((prev) => {
      const currentlyVisibleCount = prev.order.filter(
        (k) => (!COLUMN_META[k].requiresCost || canViewCosts) && prev.visible[k]
      ).length;
      if (prev.visible[key] && currentlyVisibleCount <= 1) return prev;
      return {
        ...prev,
        visible: { ...prev.visible, [key]: !prev.visible[key] },
      };
    });
  };

  const reorderColumns = (sourceKey: PickerColumnKey, targetKey: PickerColumnKey) => {
    if (sourceKey === targetKey) return;
    updatePrefs((prev) => {
      const nextOrder = [...prev.order];
      const fromIdx = nextOrder.indexOf(sourceKey);
      const toIdx = nextOrder.indexOf(targetKey);
      if (fromIdx < 0 || toIdx < 0) return prev;
      nextOrder.splice(fromIdx, 1);
      nextOrder.splice(toIdx, 0, sourceKey);
      return { ...prev, order: nextOrder };
    });
  };

  const moveColumnStep = (key: PickerColumnKey, dir: -1 | 1) => {
    updatePrefs((prev) => {
      const nextOrder = [...prev.order];
      const idx = nextOrder.indexOf(key);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= nextOrder.length) return prev;
      [nextOrder[idx], nextOrder[target]] = [nextOrder[target], nextOrder[idx]];
      return { ...prev, order: nextOrder };
    });
  };

  const startResizeColumn = (e: React.PointerEvent, key: PickerColumnKey) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startW = prefs.widths[key] || DEFAULT_COL_WIDTHS[key];
    setResizingCol(key);
    justResizedRef.current = true;

    const onMove = (ev: PointerEvent) => {
      // RTL layout: dragging left edge leftward (smaller clientX) widens the column
      const delta = startX - ev.clientX;
      const nextW = Math.min(540, Math.max(68, Math.round(startW + delta)));
      setPrefs((prev) => ({
        ...prev,
        widths: { ...prev.widths, [key]: nextW },
      }));
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const delta = startX - ev.clientX;
      const finalW = Math.min(540, Math.max(68, Math.round(startW + delta)));
      updatePrefs((prev) => ({
        ...prev,
        widths: { ...prev.widths, [key]: finalW },
      }));
      setResizingCol(null);
      setTimeout(() => {
        justResizedRef.current = false;
      }, 120);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetFilters = () => {
    setGlobalQ('');
    setSkuFilter('');
    setNameFilter('');
    setAltFilter('');
    setWarehouseFilter(defaultWarehouse);
    setCategoryFilter('all');
    setBrandFilter('all');
    setStockFilter(onlyInStock ? 'in_stock' : 'all');
    setMinPriceFilter('');
    setMaxPriceFilter('');
  };

  const handlePick = (p: Product) => {
    onSelect(p);
    if (!multiAdd) onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveRowIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveRowIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'BUTTON' && tag !== 'SELECT') {
          e.preventDefault();
          // Enter (e.g. from a barcode scanner) may only add an exact
          // barcode/SKU/IMEI match or the single visible result. It must
          // never add an unrelated highlighted row.
          const q = globalQ.trim().toLowerCase();
          const exact = q
            ? filtered.find(
                (p) =>
                  p.sku.toLowerCase() === q ||
                  (p.barcode2 || '').toLowerCase() === q ||
                  (p.imei || '').toLowerCase() === q
              )
            : undefined;
          if (exact) handlePick(exact);
          else if (filtered.length === 1) handlePick(filtered[0]);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, activeRowIdx, multiAdd, globalQ]);

  if (!open) return null;

  const renderFilterCell = (key: PickerColumnKey) => {
    switch (key) {
      case 'sku':
        return (
          <input
            value={skuFilter}
            onChange={(e) => {
              setSkuFilter(e.target.value);
              setActiveRowIdx(0);
            }}
            placeholder="فلتر كود..."
            className="w-full px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono font-normal outline-none focus:border-cyan-500"
          />
        );
      case 'name':
        return (
          <input
            value={nameFilter}
            onChange={(e) => {
              setNameFilter(e.target.value);
              setActiveRowIdx(0);
            }}
            placeholder="فلتر اسم الصنف..."
            className="w-full px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-normal outline-none focus:border-cyan-500"
          />
        );
      case 'alternatives':
        return (
          <input
            value={altFilter}
            onChange={(e) => {
              setAltFilter(e.target.value);
              setActiveRowIdx(0);
            }}
            placeholder="فلتر بدائل / IMEI..."
            className="w-full px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-normal outline-none focus:border-cyan-500"
          />
        );
      case 'warehouse':
        return (
          <select
            value={warehouseFilter}
            onChange={(e) => {
              setWarehouseFilter(e.target.value as 'all' | WarehouseType);
              setActiveRowIdx(0);
            }}
            className="w-full px-1.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
          >
            <option value="all">الكل</option>
            <option value="parts">قطع الغيار</option>
            <option value="devices">الأجهزة</option>
            <option value="accessories">الإكسسوارات</option>
            <option value="assets">الأصول</option>
          </select>
        );
      case 'category':
        return (
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setActiveRowIdx(0);
            }}
            className="w-full px-1.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
          >
            <option value="all">الكل</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        );
      case 'brand':
        return (
          <select
            value={brandFilter}
            onChange={(e) => {
              setBrandFilter(e.target.value);
              setActiveRowIdx(0);
            }}
            className="w-full px-1.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
          >
            <option value="all">الكل</option>
            {brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        );
      case 'qty':
        return (
          <select
            value={stockFilter}
            onChange={(e) => {
              setStockFilter(e.target.value as typeof stockFilter);
              setActiveRowIdx(0);
            }}
            className="w-full px-1.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
          >
            <option value="all">الكل</option>
            <option value="in_stock">متوفر فقط</option>
            <option value="low">نواقص</option>
            <option value="zero">صفرية</option>
            {allowServices && <option value="service">خدمات</option>}
          </select>
        );
      default:
        return null;
    }
  };

  const renderDataCell = (key: PickerColumnKey, p: Product, countInCart: number) => {
    switch (key) {
      case 'sku':
        return (
          <div className="font-mono text-[11px] text-slate-500 truncate">
            <div>#{p.sku}</div>
            {p.barcode2 && <div className="text-[10px] text-cyan-500 truncate">{p.barcode2}</div>}
          </div>
        );
      case 'name':
        return (
          <div className="min-w-0">
            <div className="font-extrabold text-slate-900 dark:text-white flex items-center gap-1 truncate">
              {p.isQuickItem && <Star className="w-3 h-3 text-amber-400 shrink-0" />}
              <span className="truncate" title={p.name}>
                {p.name}
              </span>
              {countInCart > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black shrink-0">
                  ×{countInCart}
                </span>
              )}
            </div>
            {!prefs.visible.alternatives && (p.alternatives || p.imei) && (
              <div className="text-[10px] text-slate-400 truncate">
                {p.alternatives ? `بدائل: ${p.alternatives}` : ''}
                {p.alternatives && p.imei ? ' • ' : ''}
                {p.imei ? `IMEI: ${p.imei}` : ''}
              </div>
            )}
          </div>
        );
      case 'alternatives':
        return (
          <div className="text-[11px] truncate space-y-0.5">
            {p.alternatives && (
              <div className="text-amber-600 dark:text-amber-400 font-bold truncate" title={p.alternatives}>
                {p.alternatives}
              </div>
            )}
            {p.imei && (
              <div className="font-mono text-[10px] text-cyan-500 truncate" title={p.imei}>
                IMEI: {p.imei}
              </div>
            )}
            {!p.alternatives && !p.imei && <span className="text-slate-400">—</span>}
          </div>
        );
      case 'warehouse':
        return (
          <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold inline-block truncate max-w-full">
            {WAREHOUSE_LABELS[p.warehouse]}
          </span>
        );
      case 'category':
        return (
          <span className="text-cyan-600 dark:text-cyan-400 font-bold block truncate" title={p.category}>
            {p.category}
          </span>
        );
      case 'brand':
        return (
          <span className="text-slate-600 dark:text-slate-300 font-semibold block truncate" title={p.brand}>
            {p.brand || '—'}
          </span>
        );
      case 'unit':
        return <span className="text-slate-500 block truncate">{p.unit || 'قطعة'}</span>;
      case 'qty':
        return (
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black inline-block ${
              p.isService
                ? 'bg-sky-500/15 text-sky-500'
                : p.qty === 0
                ? 'bg-rose-500/15 text-rose-500'
                : p.qty <= p.minQty
                ? 'bg-amber-500/15 text-amber-500'
                : 'bg-emerald-500/15 text-emerald-500'
            }`}
          >
            {p.isService ? 'خدمة' : p.qty}
          </span>
        );
      case 'retailPrice':
        return (
          <span className="font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
            {formatEGP(p.retailPrice)}
          </span>
        );
      case 'wholesalePrice':
        return (
          <span className="font-bold text-violet-500 whitespace-nowrap">
            {formatEGP(p.wholesalePrice)}
          </span>
        );
      case 'minPrice':
        return (
          <span className="font-bold text-rose-500 whitespace-nowrap">
            {p.minPrice ? formatEGP(p.minPrice) : '—'}
          </span>
        );
      case 'costPrice':
        return (
          <span className="font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
            {formatEGP(p.costPrice)}
          </span>
        );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-0 md:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl bg-white dark:bg-[#0b1324] rounded-none md:rounded-2xl border-0 md:border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col h-[100dvh] md:h-auto md:max-h-[92vh] overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-3 md:px-4 py-2.5 md:py-3 bg-slate-50 dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Package className="w-5 h-5 text-cyan-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="font-black text-xs sm:text-sm truncate">{title}</h3>
              <p className="text-[10px] sm:text-[11px] text-slate-500">
                النتائج: <strong className="text-cyan-500">{filtered.length}</strong> / {products.length} صنف
                <span className="hidden md:inline">
                  {' '}• اسحب رؤوس الأعمدة لإعادة الترتيب واسحب حد العمود لتغيير عرضه (يُحفظ تلقائياً)
                </span>
              </p>
            </div>
          </div>

          <div className="relative flex items-center gap-1.5 shrink-0">
            {/* Mobile Cards/Table Switcher (< md) */}
            <div className="md:hidden flex items-center bg-slate-200/80 dark:bg-slate-800 p-0.5 rounded-xl text-[10px] font-extrabold">
              <button
                type="button"
                onClick={() => setMobileView('cards')}
                className={`px-2 py-1 rounded-lg transition ${
                  mobileView === 'cards' ? 'bg-cyan-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                بطاقات
              </button>
              <button
                type="button"
                onClick={() => setMobileView('table')}
                className={`px-2 py-1 rounded-lg transition ${
                  mobileView === 'table' ? 'bg-cyan-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                جدول
              </button>
            </div>

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 hover:bg-rose-500/15 hover:text-rose-500 font-bold"
              title="مسح كل الفلاتر"
            >
              <FilterX className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">مسح الفلاتر</span>
            </button>
            <button
              type="button"
              onClick={() => setColMenuOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-xl font-extrabold border transition ${
                colMenuOpen
                  ? 'bg-cyan-600 text-white border-cyan-500 shadow'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-cyan-500/50'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>الأعمدة</span>
            </button>
            {colMenuOpen && (
              <div className="absolute left-0 sm:left-8 top-10 z-40 w-64 p-3 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 shadow-2xl space-y-2 max-h-[70vh] overflow-y-auto">
                <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="font-extrabold text-[11px] text-slate-500">
                    إظهار / إخفاء وترتيب الأعمدة
                  </span>
                  <button
                    type="button"
                    onClick={resetColumnPrefs}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-cyan-600 dark:text-cyan-400 hover:underline"
                    title="استعادة الترتيب والعرض الافتراضي"
                  >
                    <RotateCcw className="w-3 h-3" /> افتراضي
                  </button>
                </div>
                <div className="px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
                  تخصيص محفوظ لحساب: {accountLabel}
                </div>
                <div className="space-y-1">
                  {prefs.order
                    .filter((k) => !COLUMN_META[k].requiresCost || canViewCosts)
                    .map((k, i, arr) => (
                      <div
                        key={k}
                        className="flex items-center justify-between gap-1.5 py-1 px-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70"
                      >
                        <label className="flex items-center gap-2 cursor-pointer font-bold flex-1 min-w-0">
                          <input
                            type="checkbox"
                            checked={prefs.visible[k]}
                            onChange={() => toggleColumnVisibility(k)}
                            className="accent-cyan-500 w-3.5 h-3.5 shrink-0"
                          />
                          <span className="truncate">{COLUMN_META[k].label}</span>
                        </label>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={i === 0}
                            onClick={() => moveColumnStep(k, -1)}
                            className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 disabled:opacity-30 text-[10px] font-bold"
                            title="تحريك لليمين"
                          >
                            →
                          </button>
                          <button
                            type="button"
                            disabled={i === arr.length - 1}
                            onClick={() => moveColumnStep(k, 1)}
                            className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 disabled:opacity-30 text-[10px] font-bold"
                            title="تحريك لليسار"
                          >
                            ←
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
                <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-800">
                  يتم حفظ الإظهار والترتيب وعرض الأعمدة تلقائياً في المتصفح.
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-slate-200/70 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Comprehensive Global Search + Quick Filters */}
        <div className="p-2.5 md:p-3 bg-white dark:bg-[#0b1324] border-b border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-cyan-500 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                autoFocus
                value={globalQ}
                onChange={(e) => {
                  setGlobalQ(e.target.value);
                  setActiveRowIdx(0);
                }}
                placeholder="بحث شامل: اسم الصنف، الكود، الباركود، IMEI، البدائل، الموديل..."
                className="w-full pr-9 pl-16 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-cyan-500/40 font-bold outline-none focus:border-cyan-500"
              />
              <div className="absolute left-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {globalQ && (
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalQ('');
                      searchInputRef.current?.focus();
                    }}
                    className="p-1 rounded-full text-slate-400 hover:text-rose-500"
                    title="مسح نص البحث"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <BarcodeScanButton
                  onScan={(code) => {
                    const lower = code.trim().toLowerCase();
                    const exact = products.find(
                      (p) =>
                        !p.inactive &&
                        (p.sku.toLowerCase() === lower ||
                          (p.barcode2 || '').toLowerCase() === lower ||
                          (p.imei && p.imei.toLowerCase() === lower))
                    );
                    if (exact && (!onlyInStock || exact.isService || exact.qty > 0)) {
                      handlePick(exact);
                    } else {
                      setGlobalQ(code);
                      setActiveRowIdx(0);
                    }
                  }}
                  title="لقط باركود أو IMEI بالكاميرا"
                />
              </div>
            </div>
            <input
              type="number"
              value={minPriceFilter}
              onChange={(e) => setMinPriceFilter(e.target.value)}
              placeholder="السعر من"
              className="hidden sm:block w-24 px-2.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
            />
            <input
              type="number"
              value={maxPriceFilter}
              onChange={(e) => setMaxPriceFilter(e.target.value)}
              placeholder="السعر إلى"
              className="hidden sm:block w-24 px-2.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-bold"
            />
          </div>

          {/* Compact Mobile Quick Filters (Warehouse + Category + Stock) */}
          {mobileView === 'cards' && (
            <div className="md:hidden grid grid-cols-3 gap-1.5">
              <select
                value={warehouseFilter}
                onChange={(e) => setWarehouseFilter(e.target.value as 'all' | WarehouseType)}
                className="px-2 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
              >
                <option value="all">كل المخازن</option>
                <option value="devices">الأجهزة</option>
                <option value="accessories">الإكسسوارات</option>
                <option value="parts">قطع الغيار</option>
                <option value="assets">الأصول</option>
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
              >
                <option value="all">كل التصنيفات</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={stockFilter}
                onChange={(e) =>
                  setStockFilter(e.target.value as 'all' | 'in_stock' | 'low' | 'zero' | 'service')
                }
                className="px-2 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold"
              >
                <option value="all">كل الكميات</option>
                <option value="in_stock">المتوفر</option>
                <option value="low">نواقص</option>
                <option value="zero">منتهي</option>
                <option value="service">خدمات</option>
              </select>
            </div>
          )}
        </div>

        {/* Mobile Touch Cards View (< md when mobileView === 'cards') */}
        {mobileView === 'cards' && (
          <div className="md:hidden flex-1 overflow-y-auto p-2.5 space-y-2">
            {filtered.slice(0, 120).map((p) => {
              const countInCart = selectedCounts?.[p.id] || 0;
              return (
                <div
                  key={p.id}
                  onClick={() => handlePick(p)}
                  className={`p-3 rounded-2xl border transition active:scale-[0.99] cursor-pointer space-y-2 ${
                    countInCart > 0
                      ? 'bg-cyan-50/70 dark:bg-cyan-950/30 border-cyan-500'
                      : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-black text-sm text-slate-900 dark:text-white leading-snug flex items-center gap-1.5 flex-wrap">
                        <span>{p.name}</span>
                        {countInCart > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-cyan-600 text-white text-[10px] font-black">
                            في السلة: {countInCart}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-500 font-bold">
                        {prefs.visible.sku && (
                          <span className="font-mono text-cyan-600 dark:text-cyan-400">#{p.sku}</span>
                        )}
                        {prefs.visible.brand && p.brand && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{p.brand}</span>
                        )}
                        {prefs.visible.category && p.category && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">{p.category}</span>
                        )}
                        {prefs.visible.warehouse && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                            {WAREHOUSE_LABELS[p.warehouse]}
                          </span>
                        )}
                        {prefs.visible.alternatives && (p.alternatives || p.imei) && (
                          <span className="text-indigo-500">{p.alternatives || p.imei}</span>
                        )}
                      </div>
                    </div>

                    {prefs.visible.qty && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-black shrink-0 ${
                          p.isService
                            ? 'bg-sky-500/15 text-sky-600'
                            : p.qty <= 0
                            ? 'bg-rose-500/15 text-rose-600'
                            : p.qty <= p.minQty
                            ? 'bg-amber-500/15 text-amber-600'
                            : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {p.isService ? 'خدمة' : `متاح ${p.qty}`}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {prefs.visible.retailPrice && (
                        <span className="font-black text-emerald-600 dark:text-emerald-400">
                          قطاعي: {formatEGP(p.retailPrice)}
                        </span>
                      )}
                      {prefs.visible.wholesalePrice && (
                        <span className="font-bold text-violet-600 dark:text-violet-400">
                          جملة: {formatEGP(p.wholesalePrice)}
                        </span>
                      )}
                      {canViewCosts && prefs.visible.costPrice && (
                        <span className="font-bold text-amber-600">
                          شراء: {formatEGP(p.costPrice)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {onInspectProduct && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectProduct(p);
                          }}
                          className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
                        >
                          <Info className="w-4 h-4" />
                        </button>
                      )}
                      <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-cyan-600 text-white font-black text-[11px]">
                        {multiAdd ? <Plus className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                        <span>{multiAdd ? 'إضافة' : 'اختيار'}</span>
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div className="py-12 text-center text-slate-400 font-bold">
                لا توجد أصناف مطابقة لمعايير البحث الحالية
              </div>
            )}
          </div>
        )}

        {/* Excel-Like Resizable & Reorderable Multi-Column Filterable Table */}
        <div className={`flex-1 overflow-auto ${mobileView === 'cards' ? 'hidden md:block' : ''}`}>
          <table
            className="text-right border-collapse table-fixed"
            style={{ width: `${totalTableWidth}px`, minWidth: '100%' }}
          >
            <colgroup>
              {activeColumns.map((key) => (
                <col key={key} style={{ width: `${prefs.widths[key] || DEFAULT_COL_WIDTHS[key]}px` }} />
              ))}
              <col style={{ width: '115px' }} />
            </colgroup>

            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-800 select-none">
              {/* Row 1: Draggable, Resizable, Sortable Headers */}
              <tr className="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                {activeColumns.map((key) => {
                  const meta = COLUMN_META[key];
                  const isDragging = dragCol === key;
                  const isDragOver = dragOverCol === key && dragCol !== key;
                  return (
                    <th
                      key={key}
                      draggable
                      onDragStart={(e) => {
                        setDragCol(key);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', key);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverCol !== key) setDragOverCol(key);
                      }}
                      onDragLeave={() => {
                        if (dragOverCol === key) setDragOverCol(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const src = (dragCol || e.dataTransfer.getData('text/plain')) as PickerColumnKey;
                        if (src && DEFAULT_COLUMN_ORDER.includes(src)) {
                          reorderColumns(src, key);
                        }
                        setDragCol(null);
                        setDragOverCol(null);
                      }}
                      onDragEnd={() => {
                        setDragCol(null);
                        setDragOverCol(null);
                      }}
                      onClick={() => meta.sortKey && toggleSort(meta.sortKey)}
                      className={`relative p-2.5 border-l border-slate-200/70 dark:border-slate-800/80 whitespace-nowrap overflow-hidden transition ${
                        meta.sortKey ? 'cursor-pointer hover:text-cyan-500' : 'cursor-grab'
                      } ${isDragging ? 'opacity-40 bg-cyan-500/10' : ''} ${
                        isDragOver ? 'bg-cyan-500/15 ring-2 ring-inset ring-cyan-500' : ''
                      }`}
                      title="اسحب لإعادة ترتيب العمود • اسحب الحد الأيسر لتغيير العرض"
                    >
                      <div className="flex items-center gap-1 overflow-hidden pl-2">
                        <GripVertical className="w-3 h-3 text-slate-400 shrink-0 cursor-grab" />
                        <span className="truncate">{meta.label}</span>
                        {meta.sortKey && (
                          <ArrowUpDown
                            className={`w-3 h-3 shrink-0 ${
                              sortBy === meta.sortKey ? 'text-cyan-500' : 'text-slate-400'
                            }`}
                          />
                        )}
                      </div>
                      {/* Excel-style Column Resize Handle (left edge in RTL) */}
                      <div
                        onPointerDown={(e) => startResizeColumn(e, key)}
                        onClick={(e) => e.stopPropagation()}
                        draggable={false}
                        className={`absolute left-0 top-0 bottom-0 w-2.5 cursor-col-resize z-20 flex items-center justify-center group ${
                          resizingCol === key ? 'bg-cyan-500/30' : 'hover:bg-cyan-500/20'
                        }`}
                        title="اسحب لتغيير عرض العمود"
                      >
                        <span
                          className={`w-0.5 h-4 rounded-full transition ${
                            resizingCol === key
                              ? 'bg-cyan-500'
                              : 'bg-slate-300 dark:bg-slate-700 group-hover:bg-cyan-500'
                          }`}
                        />
                      </div>
                    </th>
                  );
                })}
                <th className="p-2.5 text-center whitespace-nowrap">اختيار</th>
              </tr>

              {/* Row 2: Per-Column Inline Filters (Dynamic in column order!) */}
              <tr className="bg-slate-50 dark:bg-[#09101f] border-b border-slate-200 dark:border-slate-800">
                {activeColumns.map((key) => (
                  <th
                    key={key}
                    className="p-1.5 border-l border-slate-200/50 dark:border-slate-800/60 overflow-hidden"
                  >
                    {renderFilterCell(key)}
                  </th>
                ))}
                <th className="p-1.5" />
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.slice(0, 150).map((p, idx) => {
                const countInCart = selectedCounts?.[p.id] || 0;
                const isActiveRow = idx === activeRowIdx;
                return (
                  <tr
                    key={p.id}
                    onClick={() => {
                      setActiveRowIdx(idx);
                      handlePick(p);
                    }}
                    className={`cursor-pointer transition ${
                      isActiveRow
                        ? 'bg-cyan-500/10'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    {activeColumns.map((key) => (
                      <td
                        key={key}
                        className="p-2.5 border-l border-slate-100 dark:border-slate-800/50 overflow-hidden"
                      >
                        {renderDataCell(key, p, countInCart)}
                      </td>
                    ))}
                    <td className="p-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {onInspectProduct && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectProduct(p);
                            }}
                            className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-cyan-500"
                            title="بطاقة كشف الصنف (F7)"
                          >
                            <Info className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePick(p);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-extrabold text-[11px] shadow-sm"
                        >
                          {multiAdd ? <Plus className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                          <span>{multiAdd ? 'إضافة' : 'اختيار'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={activeColumns.length + 1} className="p-10 text-center text-slate-400 font-bold">
                    لا توجد أصناف مطابقة لمعايير البحث والفلترة الحالية
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#0f172a] border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {filtered.length > 150
              ? `يُعرض أول 150 صنف من ${filtered.length} — استخدم فلاتر الأعمدة للتصفية الدقيقة`
              : `إجمالي النتائج المعروضة: ${filtered.length} صنف • اضغط على أي صنف أو Enter للإضافة الفورية`}
          </span>
          {multiAdd && (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl bg-emerald-600 text-white font-extrabold"
            >
              إنهاء الاختيار والعودة للفاتورة
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Drop-in Product Selector Field:
 * Combines a quick dropdown list + a prominent Search Icon button that opens ProductPickerModal (with full columns, drag-reorder, resize, & per-column filters).
 */
export function ProductPickerField({
  value,
  onChange,
  placeholder = '— اختر صنفاً من القائمة أو ابحث بالأعمدة —',
  onlyInStock = false,
  allowServices = true,
  defaultWarehouse = 'all',
  modalTitle,
  required = false,
}: {
  value: string;
  onChange: (product: Product | null) => void;
  placeholder?: string;
  onlyInStock?: boolean;
  allowServices?: boolean;
  defaultWarehouse?: 'all' | WarehouseType;
  modalTitle?: string;
  required?: boolean;
}) {
  const { products } = useStore();
  const [open, setOpen] = useState(false);

  const options = useMemo(
    () =>
      products.filter((p) => {
        if (p.inactive) return false;
        if (!allowServices && p.isService) return false;
        if (onlyInStock && !p.isService && p.qty <= 0) return false;
        if (defaultWarehouse !== 'all' && p.warehouse !== defaultWarehouse) return false;
        return true;
      }),
    [products, onlyInStock, allowServices, defaultWarehouse]
  );

  return (
    <>
      <div className="flex items-center gap-1.5">
        <select
          required={required}
          value={value}
          onChange={(e) => {
            const p = products.find((x) => x.id === e.target.value) || null;
            onChange(p);
          }}
          className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold"
        >
          <option value="">{placeholder}</option>
          {options.slice(0, 250).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} — #{p.sku} (متاح {p.isService ? 'خدمة' : p.qty})
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-extrabold shrink-0 shadow-sm"
          title="بحث متقدم بالأعمدة والفلترة"
        >
          <Search className="w-4 h-4" />
          <span className="hidden sm:inline">بحث بالأعمدة</span>
        </button>
      </div>

      <ProductPickerModal
        open={open}
        onClose={() => setOpen(false)}
        onSelect={(p) => onChange(p)}
        onlyInStock={onlyInStock}
        allowServices={allowServices}
        defaultWarehouse={defaultWarehouse}
        title={modalTitle}
      />
    </>
  );
}
