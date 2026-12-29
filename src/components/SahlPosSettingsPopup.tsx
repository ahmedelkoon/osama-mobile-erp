import React from 'react';
import {
  Calculator,
  Gauge,
  LayoutGrid,
  Printer,
  Repeat2,
  Settings,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';

export interface SahlPosUiPrefs {
  addOnSelect: boolean;
  showQuickShelf: boolean;
  autoShowMoreOnAdd: boolean;
  fields: {
    salePrice: boolean;
    reference: boolean;
    addition: boolean;
    discount: boolean;
    expense: boolean;
    orderStatus: boolean;
    shippingCompany: boolean;
  };
}

export const DEFAULT_SAHL_POS_UI_PREFS: SahlPosUiPrefs = {
  addOnSelect: false,
  showQuickShelf: true,
  autoShowMoreOnAdd: false,
  fields: {
    salePrice: true,
    reference: false,
    addition: true,
    discount: true,
    expense: false,
    orderStatus: false,
    shippingCompany: false,
  },
};

export function loadSahlPosUiPrefs(ownerId: string | null | undefined): SahlPosUiPrefs {
  try {
    const key = `osama_sahl_pos_prefs_v1_${ownerId || 'default'}`;
    const raw = localStorage.getItem(key);
    if (!raw) return DEFAULT_SAHL_POS_UI_PREFS;
    const parsed = JSON.parse(raw) as Partial<SahlPosUiPrefs>;
    return {
      ...DEFAULT_SAHL_POS_UI_PREFS,
      ...parsed,
      fields: {
        ...DEFAULT_SAHL_POS_UI_PREFS.fields,
        ...(parsed.fields || {}),
      },
    };
  } catch {
    return DEFAULT_SAHL_POS_UI_PREFS;
  }
}

export function saveSahlPosUiPrefs(ownerId: string | null | undefined, prefs: SahlPosUiPrefs): void {
  try {
    const key = `osama_sahl_pos_prefs_v1_${ownerId || 'default'}`;
    localStorage.setItem(key, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

interface SahlPosSettingsPopupProps {
  open: boolean;
  onClose: () => void;
  behavior: {
    posAutoPrint: boolean;
    posInstantScanSave: boolean;
    posOpenCashDialog: boolean;
    posAllowDuplicateRows: boolean;
  };
  onToggleBehavior: (
    key: 'posAutoPrint' | 'posInstantScanSave' | 'posOpenCashDialog' | 'posAllowDuplicateRows'
  ) => void;
  uiPrefs: SahlPosUiPrefs;
  onUpdateUiPrefs: (next: SahlPosUiPrefs) => void;
  canOpenSystemSettings?: boolean;
  onOpenSystemSettings?: () => void;
}

export function SahlPosSettingsPopup({
  open,
  onClose,
  behavior,
  onToggleBehavior,
  uiPrefs,
  onUpdateUiPrefs,
  canOpenSystemSettings,
  onOpenSystemSettings,
}: SahlPosSettingsPopupProps) {
  if (!open) return null;

  const setField = (key: keyof SahlPosUiPrefs['fields'], val: boolean) => {
    onUpdateUiPrefs({
      ...uiPrefs,
      fields: {
        ...uiPrefs.fields,
        [key]: val,
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 sm:p-4 bg-slate-950/60 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl bg-slate-100 dark:bg-[#0f172a] border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-300 dark:border-slate-700 flex items-center justify-between">
          <div className="font-black text-sm flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
            <Settings className="w-4 h-4" />
            <span>إعدادات شاشة البيع (سهل)</span>
          </div>
          <div className="flex items-center gap-2">
            {canOpenSystemSettings && onOpenSystemSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSystemSettings();
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 border border-slate-300 dark:border-slate-700 font-bold text-[11px]"
              >
                إعدادات السيستم الكاملة
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-rose-500 hover:text-white font-bold transition"
            >
              <X className="w-3.5 h-3.5" /> إغلاق
            </button>
          </div>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-12 gap-4 max-h-[75vh] overflow-y-auto">
          {/* Right (4 cols): Invoice Fields Checklist */}
          <div className="md:col-span-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <div className="font-black text-sky-600 dark:text-sky-400 pb-1.5 border-b border-slate-200 dark:border-slate-800">
              حقول الفاتورة
            </div>
            {(
              [
                ['salePrice', 'سعر البيع'],
                ['reference', 'المرجع'],
                ['addition', 'إضافة'],
                ['discount', 'خصم'],
                ['expense', 'مصروف'],
                ['orderStatus', 'حالة الطلب'],
                ['shippingCompany', 'شركة الشحن'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={uiPrefs.fields[k]}
                  onChange={(e) => setField(k, e.target.checked)}
                  className="w-4 h-4 accent-sky-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          {/* Left (9 cols): 7 Sahl Behavior Options */}
          <div className="md:col-span-9 space-y-2.5">
            {(
              [
                {
                  checked: behavior.posAutoPrint,
                  onChange: () => onToggleBehavior('posAutoPrint'),
                  icon: Printer,
                  title: 'طباعة المستند بعد حفظه تلقائياً',
                  desc: 'لطباعة الفاتورة مباشرة بعد الحفظ تلقائياً.',
                },
                {
                  checked: uiPrefs.addOnSelect,
                  onChange: () => onUpdateUiPrefs({ ...uiPrefs, addOnSelect: !uiPrefs.addOnSelect }),
                  icon: Gauge,
                  title: 'إضافة الصنف للفاتورة بمجرد اختياره',
                  desc: 'إضافة الصنف للفاتورة بكمية 1 وسعر البيع الرسمي مباشرة بمجرد اختياره لتسجيل الفواتير بسرعة.',
                },
                {
                  checked: uiPrefs.showQuickShelf,
                  onChange: () => onUpdateUiPrefs({ ...uiPrefs, showQuickShelf: !uiPrefs.showQuickShelf }),
                  icon: LayoutGrid,
                  title: 'إظهار قائمة الأصناف السريعة',
                  desc: 'إظهار قائمة ثابتة بالأصناف السريعة والأقسام أسفل الجدول لاختيارها بسرعة بالماوس أو اللمس.',
                },
                {
                  checked: behavior.posAllowDuplicateRows,
                  onChange: () => onToggleBehavior('posAllowDuplicateRows'),
                  icon: Repeat2,
                  title: 'تكرار نفس الصنف في الفاتورة',
                  desc: 'بدل تجميع الكمية في سطر واحد، يضيف كل مرة سطراً مستقلاً لنفس الصنف.',
                },
                {
                  checked: behavior.posOpenCashDialog,
                  onChange: () => onToggleBehavior('posOpenCashDialog'),
                  icon: Calculator,
                  title: 'إظهار صفحة السداد عند حفظ الفاتورة النقدية تلقائياً',
                  desc: 'تفتح نافذة السداد وحاسبة الباقي تلقائياً عند حفظ الفاتورة الكاش.',
                },
                {
                  checked: uiPrefs.autoShowMoreOnAdd,
                  onChange: () => onUpdateUiPrefs({ ...uiPrefs, autoShowMoreOnAdd: !uiPrefs.autoShowMoreOnAdd }),
                  icon: SlidersHorizontal,
                  title: 'إظهار شاشة (المزيد F7) عند إضافة صنف تلقائياً',
                  desc: 'تفتح تفاصيل الصنف والسيريال والخصم تلقائياً بعد كل إضافة.',
                },
                {
                  checked: behavior.posInstantScanSave,
                  onChange: () => onToggleBehavior('posInstantScanSave'),
                  icon: Zap,
                  title: 'حفظ المستند بعد إضافة الصنف تلقائياً',
                  desc: 'وضع البيع السريع بالباركود — يحفظ الفاتورة مباشرة بعد مسح الصنف.',
                },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <label
                  key={opt.title}
                  className="flex items-start gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-400 cursor-pointer transition"
                >
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    onChange={opt.onChange}
                    className="w-4 h-4 mt-0.5 accent-emerald-600 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-black text-slate-800 dark:text-slate-100">{opt.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                  </div>
                  <Icon className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
