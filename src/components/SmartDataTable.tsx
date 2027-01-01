import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Columns3,
  FilterX,
  GripVertical,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useDragScroll } from '../hooks/useDragScroll';
import { BarcodeScanButton } from './BarcodeScannerModal';

export interface SmartColumn<T> {
  key: string;
  label: string;
  defaultWidth?: number;
  defaultVisible?: boolean;
  align?: 'right' | 'center' | 'left';
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  filterType?: 'text' | 'select' | 'number' | 'none';
  filterPlaceholder?: string;
  filterOptions?: { value: string; label: string }[];
  filterValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

interface TablePrefs {
  visible: Record<string, boolean>;
  order: string[];
  widths: Record<string, number>;
}

function buildDefaultPrefs<T>(columns: SmartColumn<T>[]): TablePrefs {
  const visible: Record<string, boolean> = {};
  const widths: Record<string, number> = {};
  const order: string[] = [];
  for (const col of columns) {
    order.push(col.key);
    visible[col.key] = col.defaultVisible !== false;
    widths[col.key] = col.defaultWidth ?? 135;
  }
  return { visible, order, widths };
}

function normalizePrefs<T>(
  parsed: Partial<TablePrefs> | null | undefined,
  columns: SmartColumn<T>[]
): TablePrefs {
  const defaults = buildDefaultPrefs(columns);
  if (!parsed || typeof parsed !== 'object') return defaults;
  const validKeys = new Set(columns.map((c) => c.key));

  const visible: Record<string, boolean> = { ...defaults.visible };
  if (parsed.visible && typeof parsed.visible === 'object') {
    for (const key of validKeys) {
      if (typeof parsed.visible[key] === 'boolean') {
        visible[key] = parsed.visible[key];
      }
    }
  }

  const widths: Record<string, number> = { ...defaults.widths };
  if (parsed.widths && typeof parsed.widths === 'object') {
    for (const key of validKeys) {
      const w = Number(parsed.widths[key]);
      if (Number.isFinite(w) && w >= 64 && w <= 560) {
        widths[key] = Math.round(w);
      }
    }
  }

  const seen = new Set<string>();
  const order: string[] = [];
  if (Array.isArray(parsed.order)) {
    for (const k of parsed.order) {
      if (validKeys.has(k) && !seen.has(k)) {
        seen.add(k);
        order.push(k);
      }
    }
  }
  for (const col of columns) {
    if (!seen.has(col.key)) order.push(col.key);
  }

  return { visible, order, widths };
}

function loadPrefs<T>(
  storageKey: string,
  columns: SmartColumn<T>[],
  cloudRaw?: Partial<TablePrefs> | null,
  legacyOwnerKey?: string
): TablePrefs {
  if (cloudRaw && typeof cloudRaw === 'object') {
    return normalizePrefs(cloudRaw, columns);
  }
  try {
    const raw =
      localStorage.getItem(storageKey) ||
      (legacyOwnerKey ? localStorage.getItem(legacyOwnerKey) : null);
    if (!raw) return buildDefaultPrefs(columns);
    return normalizePrefs(JSON.parse(raw) as Partial<TablePrefs>, columns);
  } catch {
    return buildDefaultPrefs(columns);
  }
}

export interface SmartDataTableProps<T> {
  tableId: string;
  title?: string;
  rows: T[];
  getRowKey: (row: T) => string;
  columns: SmartColumn<T>[];
  renderActions?: (row: T) => React.ReactNode;
  actionsLabel?: string;
  actionsWidth?: number;
  renderMobileCard?: (row: T) => React.ReactNode;
  enableGlobalSearch?: boolean;
  globalSearchPlaceholder?: string;
  globalSearchValue?: (row: T) => string;
  enableBarcodeScan?: boolean;
  emptyText?: string;
  maxRows?: number;
  maxHeightClass?: string;
  headerExtra?: React.ReactNode;
  renderFooterSummary?: (filteredRows: T[]) => React.ReactNode;
  onRowClick?: (row: T) => void;
  onVisibleColumnsChange?: (visibleKeys: string[]) => void;
}

export function SmartDataTable<T>({
  tableId,
  title,
  rows,
  getRowKey,
  columns,
  renderActions,
  actionsLabel = 'إجراءات',
  actionsWidth = 130,
  renderMobileCard,
  enableGlobalSearch = false,
  globalSearchPlaceholder = 'بحث سريع في كل الأعمدة...',
  globalSearchValue,
  enableBarcodeScan = true,
  emptyText = 'لا توجد بيانات مطابقة لمعايير البحث والفلترة الحالية',
  maxRows = 250,
  maxHeightClass = 'max-h-[66vh]',
  headerExtra,
  renderFooterSummary,
  onRowClick,
  onVisibleColumnsChange,
}: SmartDataTableProps<T>) {
  const { workspaceOwnerId, user, isOwner, currentAppUser, userTablePrefs, saveUserTablePrefs } =
    useStore();
  const dragScroll = useDragScroll<HTMLDivElement>();
  const userScopeId = user?.uid || 'guest';
  const storageKey = `erp_smart_table_v2_${workspaceOwnerId || 'default'}_${userScopeId}_${tableId}`;
  const legacyOwnerKey = isOwner
    ? `erp_smart_table_v1_${workspaceOwnerId || 'default'}_${tableId}`
    : undefined;
  const cloudPrefs = userTablePrefs[tableId];
  const cloudSig = cloudPrefs ? JSON.stringify(cloudPrefs) : '';
  const accountLabel = isOwner
    ? user?.displayName || 'مدير النظام'
    : currentAppUser?.displayName || (currentAppUser?.username ? `@${currentAppUser.username}` : 'حسابك');
  const columnKeySig = columns.map((c) => c.key).join('|');

  const [prefs, setPrefs] = useState<TablePrefs>(() =>
    loadPrefs(storageKey, columns, cloudPrefs, legacyOwnerKey)
  );
  const [globalQ, setGlobalQ] = useState('');
  const [colFilters, setColFilters] = useState<Record<string, string>>({});
  const [sortBy, setSortBy] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [mobileView, setMobileView] = useState<'cards' | 'table'>(renderMobileCard ? 'cards' : 'table');

  const [dragCol, setDragCol] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [resizingCol, setResizingCol] = useState<string | null>(null);
  const justResizedRef = useRef(false);

  useEffect(() => {
    const next = loadPrefs(storageKey, columns, cloudPrefs, legacyOwnerKey);
    setPrefs(next);
    if (cloudPrefs) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, columnKeySig, cloudSig]);

  const colMap = useMemo(() => {
    const map = new Map<string, SmartColumn<T>>();
    for (const c of columns) map.set(c.key, c);
    return map;
  }, [columns]);

  const updatePrefs = (updater: (prev: TablePrefs) => TablePrefs) => {
    const next = updater(prefs);
    setPrefs(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
    saveUserTablePrefs(tableId, next);
  };

  const resetPrefs = () => {
    const fresh = buildDefaultPrefs(columns);
    setPrefs(fresh);
    try {
      localStorage.setItem(storageKey, JSON.stringify(fresh));
    } catch {
      // ignore
    }
    saveUserTablePrefs(tableId, fresh);
  };

  const orderedAllColumns = useMemo(() => {
    const list: SmartColumn<T>[] = [];
    for (const k of prefs.order) {
      const c = colMap.get(k);
      if (c) list.push(c);
    }
    for (const c of columns) {
      if (!prefs.order.includes(c.key)) list.push(c);
    }
    return list;
  }, [prefs.order, colMap, columns]);

  const activeColumns = useMemo(
    () => orderedAllColumns.filter((c) => prefs.visible[c.key] !== false),
    [orderedAllColumns, prefs.visible]
  );

  const activeColKeysSig = useMemo(
    () => activeColumns.map((c) => c.key).join('|'),
    [activeColumns]
  );
  useEffect(() => {
    if (!onVisibleColumnsChange) return;
    onVisibleColumnsChange(activeColumns.map((c) => c.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeColKeysSig, onVisibleColumnsChange]);

  const totalTableWidth = useMemo(() => {
    const sum = activeColumns.reduce((acc, col) => acc + (prefs.widths[col.key] || col.defaultWidth || 135), 0);
    return sum + (renderActions ? actionsWidth : 0);
  }, [activeColumns, prefs.widths, renderActions, actionsWidth]);

  const activeFilterCount = useMemo(() => {
    let n = globalQ.trim() ? 1 : 0;
    for (const v of Object.values(colFilters)) {
      if (v && v !== 'all' && v.trim() !== '') n += 1;
    }
    return n;
  }, [globalQ, colFilters]);

  const resetAllFilters = () => {
    setGlobalQ('');
    setColFilters({});
  };

  const filteredRows = useMemo(() => {
    const gq = globalQ.trim().toLowerCase();
    const list = rows.filter((row) => {
      if (gq) {
        if (globalSearchValue) {
          if (!globalSearchValue(row).toLowerCase().includes(gq)) return false;
        } else {
          const combined = columns
            .map((c) => (c.filterValue ? String(c.filterValue(row) ?? '') : c.sortValue ? String(c.sortValue(row) ?? '') : ''))
            .join(' ')
            .toLowerCase();
          if (!combined.includes(gq)) return false;
        }
      }

      for (const col of columns) {
        const rawFilter = (colFilters[col.key] || '').trim();
        if (!rawFilter || rawFilter === 'all') continue;
        const val = col.filterValue ? col.filterValue(row) : col.sortValue ? col.sortValue(row) : '';
        const fType = col.filterType || 'text';
        if (fType === 'select') {
          if (String(val ?? '') !== rawFilter) return false;
        } else if (fType === 'number') {
          const num = Number(val);
          const trimmed = rawFilter.replace(/\s+/g, '');
          if (trimmed.startsWith('>=')) {
            const target = Number(trimmed.slice(2));
            if (Number.isFinite(target) && !(num >= target)) return false;
          } else if (trimmed.startsWith('<=')) {
            const target = Number(trimmed.slice(2));
            if (Number.isFinite(target) && !(num <= target)) return false;
          } else if (trimmed.startsWith('>')) {
            const target = Number(trimmed.slice(1));
            if (Number.isFinite(target) && !(num > target)) return false;
          } else if (trimmed.startsWith('<')) {
            const target = Number(trimmed.slice(1));
            if (Number.isFinite(target) && !(num < target)) return false;
          } else if (trimmed.startsWith('=')) {
            const target = Number(trimmed.slice(1));
            if (Number.isFinite(target) && num !== target) return false;
          } else {
            const target = Number(trimmed);
            if (Number.isFinite(target)) {
              if (!(num >= target)) return false;
            } else if (!String(val ?? '').toLowerCase().includes(rawFilter.toLowerCase())) {
              return false;
            }
          }
        } else {
          if (!String(val ?? '').toLowerCase().includes(rawFilter.toLowerCase())) return false;
        }
      }
      return true;
    });

    if (sortBy) {
      const sortCol = colMap.get(sortBy);
      if (sortCol) {
        const mult = sortDir === 'asc' ? 1 : -1;
        list.sort((a, b) => {
          const av = sortCol.sortValue ? sortCol.sortValue(a) : sortCol.filterValue ? sortCol.filterValue(a) : '';
          const bv = sortCol.sortValue ? sortCol.sortValue(b) : sortCol.filterValue ? sortCol.filterValue(b) : '';
          if (typeof av === 'number' && typeof bv === 'number') {
            return (av - bv) * mult;
          }
          return String(av ?? '').localeCompare(String(bv ?? ''), 'ar') * mult;
        });
      }
    }

    return list;
  }, [rows, globalQ, globalSearchValue, columns, colFilters, sortBy, sortDir, colMap]);

  const toggleSort = (key: string) => {
    if (justResizedRef.current) return;
    if (sortBy === key) {
      if (sortDir === 'asc') setSortDir('desc');
      else {
        setSortBy('');
        setSortDir('asc');
      }
    } else {
      setSortBy(key);
      setSortDir('asc');
    }
  };

  const toggleVisibility = (key: string) => {
    updatePrefs((prev) => {
      const visibleCount = columns.filter((c) => prev.visible[c.key] !== false).length;
      if (prev.visible[key] !== false && visibleCount <= 1) return prev;
      return {
        ...prev,
        visible: { ...prev.visible, [key]: prev.visible[key] === false },
      };
    });
  };

  const reorderColumns = (srcKey: string, targetKey: string) => {
    if (srcKey === targetKey) return;
    updatePrefs((prev) => {
      const nextOrder = orderedAllColumns.map((c) => c.key);
      const fromIdx = nextOrder.indexOf(srcKey);
      const toIdx = nextOrder.indexOf(targetKey);
      if (fromIdx < 0 || toIdx < 0) return prev;
      nextOrder.splice(fromIdx, 1);
      nextOrder.splice(toIdx, 0, srcKey);
      return { ...prev, order: nextOrder };
    });
  };

  const moveColumnStep = (key: string, dir: -1 | 1) => {
    updatePrefs((prev) => {
      const nextOrder = orderedAllColumns.map((c) => c.key);
      const idx = nextOrder.indexOf(key);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= nextOrder.length) return prev;
      [nextOrder[idx], nextOrder[target]] = [nextOrder[target], nextOrder[idx]];
      return { ...prev, order: nextOrder };
    });
  };

  const startResizeColumn = (e: React.PointerEvent, key: string, fallbackWidth: number) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startW = prefs.widths[key] || fallbackWidth;
    setResizingCol(key);
    justResizedRef.current = true;

    const onMove = (ev: PointerEvent) => {
      // RTL: dragging left edge leftward (smaller clientX) widens the column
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

  const hasAnyColumnFilter = columns.some((c) => c.filterType && c.filterType !== 'none');

  return (
    <div className="bg-white dark:bg-[#0f172a] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden text-xs">
      {/* ================= SMART TABLE TOOLBAR ================= */}
      <div className="px-3.5 py-2.5 bg-slate-50/90 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {title && <span className="font-black text-xs sm:text-sm">{title}</span>}
          <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-700 dark:text-cyan-400 text-[11px] font-extrabold">
            {filteredRows.length === rows.length
              ? `${rows.length} سجل`
              : `${filteredRows.length} من ${rows.length}`}
          </span>
          {headerExtra}
        </div>

        <div className="relative flex flex-wrap items-center gap-1.5">
          {enableGlobalSearch && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={globalQ}
                onChange={(e) => setGlobalQ(e.target.value)}
                placeholder={globalSearchPlaceholder}
                className="w-full pr-8 pl-14 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold outline-none focus:border-cyan-500"
              />
              <div className="absolute left-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                {globalQ && (
                  <button
                    type="button"
                    onClick={() => setGlobalQ('')}
                    className="p-0.5 text-slate-400 hover:text-rose-500"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                {enableBarcodeScan && (
                  <BarcodeScanButton
                    onScan={(code) => setGlobalQ(code)}
                    title="لقط باركود أو رقم بالكاميرا"
                    className="p-1 rounded-lg bg-emerald-600/15 text-emerald-700 dark:text-emerald-400"
                    iconClassName="w-3.5 h-3.5"
                  />
                )}
              </div>
            </div>
          )}

          {renderMobileCard && (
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
          )}

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-400 font-extrabold text-[11px] transition"
              title="مسح كل فلاتر الأعمدة"
            >
              <FilterX className="w-3.5 h-3.5" />
              <span>مسح الفلاتر ({activeFilterCount})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setColMenuOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-extrabold text-[11px] border transition ${
              colMenuOpen
                ? 'bg-cyan-600 text-white border-cyan-600 shadow'
                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-cyan-500/60'
            }`}
            title="إظهار وإخفاء وترتيب الأعمدة"
          >
            <Columns3 className="w-3.5 h-3.5" />
            <span>الأعمدة</span>
          </button>

          {colMenuOpen && (
            <div className="absolute left-0 top-10 z-40 w-64 p-3 rounded-2xl bg-white dark:bg-[#0b1324] border border-slate-200 dark:border-slate-700 shadow-2xl space-y-2 max-h-[68vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-800">
                <span className="font-extrabold text-[11px] text-slate-500">
                  تخصيص وترتيب الأعمدة
                </span>
                <button
                  type="button"
                  onClick={resetPrefs}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-cyan-600 dark:text-cyan-400 hover:underline"
                  title="استعادة الأعمدة الافتراضية"
                >
                  <RotateCcw className="w-3 h-3" /> افتراضي
                </button>
              </div>
              <div className="px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
                تخصيص محفوظ لحساب: {accountLabel}
              </div>
              <div className="space-y-1">
                {orderedAllColumns.map((col, idx) => (
                  <div
                    key={col.key}
                    className="flex items-center justify-between gap-1.5 py-1 px-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70"
                  >
                    <label className="flex items-center gap-2 cursor-pointer font-bold flex-1 min-w-0">
                      <input
                        type="checkbox"
                        checked={prefs.visible[col.key] !== false}
                        onChange={() => toggleVisibility(col.key)}
                        className="accent-cyan-500 w-3.5 h-3.5 shrink-0"
                      />
                      <span className="truncate">{col.label}</span>
                    </label>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveColumnStep(col.key, -1)}
                        className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 disabled:opacity-30 text-[10px] font-bold"
                        title="تحريك لليمين"
                      >
                        →
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedAllColumns.length - 1}
                        onClick={() => moveColumnStep(col.key, 1)}
                        className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 disabled:opacity-30 text-[10px] font-bold"
                        title="تحريك لليسار"
                      >
                        ←
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="text-[10px] text-slate-400 pt-1.5 border-t border-slate-200 dark:border-slate-800">
                اسحب رؤوس الأعمدة لإعادة الترتيب أو اسحب الحد الأيسر لتغيير العرض — يُحفظ تلقائياً.
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ================= MOBILE CARDS VIEW (< md when mobileView === 'cards') ================= */}
      {renderMobileCard && mobileView === 'cards' && (
        <div className="md:hidden p-2.5 space-y-2.5">
          {filteredRows.slice(0, maxRows).map((row) => (
            <React.Fragment key={getRowKey(row)}>{renderMobileCard(row)}</React.Fragment>
          ))}
          {filteredRows.length === 0 && (
            <div className="py-10 text-center text-slate-400 font-bold">{emptyText}</div>
          )}
        </div>
      )}

      {/* ================= EXCEL-LIKE RESIZABLE, REORDERABLE, FILTERABLE TABLE ================= */}
      <div
        ref={dragScroll.ref}
        {...dragScroll.dragScrollProps}
        className={`overflow-auto ${maxHeightClass} ${dragScroll.dragScrollClassName} ${
          renderMobileCard && mobileView === 'cards' ? 'hidden md:block' : ''
        }`}
      >
        <table
          className="text-right border-collapse table-fixed"
          style={{ width: `${totalTableWidth}px`, minWidth: '100%' }}
        >
          <colgroup>
            {activeColumns.map((col) => (
              <col
                key={col.key}
                style={{ width: `${prefs.widths[col.key] || col.defaultWidth || 135}px` }}
              />
            ))}
            {renderActions && <col style={{ width: `${actionsWidth}px` }} />}
          </colgroup>

          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 select-none">
            {/* Row 1: Draggable, Resizable, Sortable Column Headers */}
            <tr className="text-[11px] font-extrabold text-slate-600 dark:text-slate-200">
              {activeColumns.map((col) => {
                const isDragging = dragCol === col.key;
                const isDragOver = dragOverCol === col.key && dragCol !== col.key;
                const canSort = col.sortable !== false && Boolean(col.sortValue || col.filterValue);
                return (
                  <th
                    key={col.key}
                    draggable
                    onDragStart={(e) => {
                      setDragCol(col.key);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', col.key);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverCol !== col.key) setDragOverCol(col.key);
                    }}
                    onDragLeave={() => {
                      if (dragOverCol === col.key) setDragOverCol(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const src = dragCol || e.dataTransfer.getData('text/plain');
                      if (src && colMap.has(src)) reorderColumns(src, col.key);
                      setDragCol(null);
                      setDragOverCol(null);
                    }}
                    onDragEnd={() => {
                      setDragCol(null);
                      setDragOverCol(null);
                    }}
                    onClick={() => canSort && toggleSort(col.key)}
                    className={`relative p-2.5 border-l border-slate-200/80 dark:border-slate-700/80 whitespace-nowrap overflow-hidden transition ${
                      canSort ? 'cursor-pointer hover:text-cyan-600 dark:hover:text-cyan-400' : 'cursor-grab'
                    } ${isDragging ? 'opacity-40 bg-cyan-500/10' : ''} ${
                      isDragOver ? 'bg-cyan-500/15 ring-2 ring-inset ring-cyan-500' : ''
                    }`}
                    title="اسحب لإعادة ترتيب العمود • اسحب الحد الأيسر لتغيير العرض"
                  >
                    <div
                      className={`flex items-center gap-1 overflow-hidden pl-2 ${
                        col.align === 'center'
                          ? 'justify-center'
                          : col.align === 'left'
                          ? 'justify-end'
                          : 'justify-start'
                      }`}
                    >
                      <GripVertical className="w-3 h-3 text-slate-400 shrink-0 cursor-grab" />
                      <span className="truncate">{col.label}</span>
                      {canSort && (
                        <ArrowUpDown
                          className={`w-3 h-3 shrink-0 ${
                            sortBy === col.key ? 'text-cyan-500' : 'text-slate-400'
                          }`}
                        />
                      )}
                    </div>

                    {/* RTL Column Resize Handle (left edge) */}
                    <div
                      onPointerDown={(e) => startResizeColumn(e, col.key, col.defaultWidth || 135)}
                      onClick={(e) => e.stopPropagation()}
                      draggable={false}
                      className={`absolute left-0 top-0 bottom-0 w-2.5 cursor-col-resize z-20 flex items-center justify-center group ${
                        resizingCol === col.key ? 'bg-cyan-500/30' : 'hover:bg-cyan-500/20'
                      }`}
                      title="اسحب لتغيير عرض العمود"
                    >
                      <span
                        className={`w-0.5 h-4 rounded-full transition ${
                          resizingCol === col.key
                            ? 'bg-cyan-500'
                            : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-cyan-500'
                        }`}
                      />
                    </div>
                  </th>
                );
              })}
              {renderActions && (
                <th className="p-2.5 text-center whitespace-nowrap">{actionsLabel}</th>
              )}
            </tr>

            {/* Row 2: Dynamic Per-Column Inline Filters */}
            {hasAnyColumnFilter && (
              <tr className="bg-slate-50 dark:bg-[#0b1324] border-b border-slate-200 dark:border-slate-800">
                {activeColumns.map((col) => {
                  const fType = col.filterType || 'none';
                  const fVal = colFilters[col.key] || '';
                  return (
                    <th
                      key={col.key}
                      className="p-1.5 border-l border-slate-200/60 dark:border-slate-800/70 overflow-hidden font-normal"
                    >
                      {fType === 'select' && col.filterOptions ? (
                        <select
                          value={fVal || 'all'}
                          onChange={(e) =>
                            setColFilters((prev) => ({ ...prev, [col.key]: e.target.value }))
                          }
                          className="w-full px-1.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold outline-none focus:border-cyan-500"
                        >
                          <option value="all">الكل</option>
                          {col.filterOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : fType === 'number' ? (
                        <input
                          value={fVal}
                          onChange={(e) =>
                            setColFilters((prev) => ({ ...prev, [col.key]: e.target.value }))
                          }
                          placeholder={col.filterPlaceholder || 'أكبر من...'}
                          className="w-full px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono outline-none focus:border-cyan-500"
                          title="اكتب رقم (مثلاً 100) أو <=5 أو =0"
                        />
                      ) : fType === 'text' ? (
                        <input
                          value={fVal}
                          onChange={(e) =>
                            setColFilters((prev) => ({ ...prev, [col.key]: e.target.value }))
                          }
                          placeholder={col.filterPlaceholder || `فلتر ${col.label}...`}
                          className="w-full px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] outline-none focus:border-cyan-500"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-300 dark:text-slate-700">—</span>
                      )}
                    </th>
                  );
                })}
                {renderActions && <th className="p-1.5" />}
              </tr>
            )}
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredRows.slice(0, maxRows).map((row) => (
              <tr
                key={getRowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition ${
                  onRowClick ? 'cursor-pointer' : ''
                }`}
              >
                {activeColumns.map((col) => (
                  <td
                    key={col.key}
                    className={`p-2.5 border-l border-slate-100 dark:border-slate-800/50 overflow-hidden ${
                      col.align === 'center'
                        ? 'text-center'
                        : col.align === 'left'
                        ? 'text-left'
                        : 'text-right'
                    }`}
                  >
                    {col.render(row)}
                  </td>
                ))}
                {renderActions && (
                  <td
                    className="p-2 text-center whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {renderActions(row)}
                  </td>
                )}
              </tr>
            ))}
            {filteredRows.length === 0 && (
              <tr>
                <td
                  colSpan={activeColumns.length + (renderActions ? 1 : 0)}
                  className="p-10 text-center text-slate-400 font-bold"
                >
                  {emptyText}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ================= FOOTER SUMMARY BAR ================= */}
      {(renderFooterSummary || filteredRows.length > maxRows) && (
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900/60 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-500">
          <div>
            {filteredRows.length > maxRows
              ? `يُعرض أول ${maxRows} سجل من ${filteredRows.length} — استخدم فلاتر الأعمدة للتصفية الدقيقة`
              : `إجمالي المعروض: ${filteredRows.length} سجل`}
          </div>
          {renderFooterSummary && <div>{renderFooterSummary(filteredRows)}</div>}
        </div>
      )}
    </div>
  );
}
