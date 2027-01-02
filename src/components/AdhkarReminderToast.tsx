import React from 'react';
import { Sparkles, X } from 'lucide-react';
import type { AdhkarItemWithGroup } from '../utils/adhkar';

interface AdhkarReminderToastProps {
  item: AdhkarItemWithGroup | null;
  durationSeconds?: number;
  shownKey?: number;
  onClose: () => void;
}

export function AdhkarReminderToast({
  item,
  durationSeconds = 5,
  shownKey = 0,
  onClose,
}: AdhkarReminderToastProps) {
  if (!item) return null;

  const safeSeconds = Math.max(3, Math.min(15, Number(durationSeconds) || 5));

  return (
    <div
      dir="rtl"
      role="status"
      aria-live="polite"
      className="no-print fixed top-16 lg:top-[72px] inset-x-0 z-[85] pointer-events-none overflow-hidden py-1"
    >
      <div
        key={`${item.id}-${shownKey}`}
        className="adhkar-glide-card pointer-events-auto inline-flex items-center gap-2.5 max-w-[92vw] sm:max-w-[440px] rounded-2xl bg-emerald-950/95 text-emerald-50 border border-emerald-400/60 shadow-2xl shadow-emerald-950/40 backdrop-blur-md px-4 py-2.5"
        style={{
          animationName: 'adhkarGlideFade',
          animationDuration: `${safeSeconds}s`,
        }}
      >
        <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4 text-emerald-300" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold text-emerald-300 leading-none mb-1">
            {item.groupTitle}
          </div>
          <div className="text-sm font-black leading-snug text-white whitespace-nowrap overflow-hidden text-ellipsis">
            {item.text}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/15 text-emerald-200 hover:text-white transition shrink-0"
          aria-label="إغلاق التذكير"
          title="إغلاق التذكير"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
