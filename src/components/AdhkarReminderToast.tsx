import React from 'react';
import { Sparkles, X } from 'lucide-react';
import type { AdhkarItemWithGroup } from '../utils/adhkar';

interface AdhkarReminderToastProps {
  item: AdhkarItemWithGroup | null;
  onClose: () => void;
}

export function AdhkarReminderToast({ item, onClose }: AdhkarReminderToastProps) {
  if (!item) return null;

  return (
    <div
      dir="rtl"
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-20 lg:bottom-5 left-4 right-4 sm:right-auto sm:w-[380px] z-[85] rounded-2xl bg-emerald-950/95 text-emerald-50 border border-emerald-400/50 shadow-2xl backdrop-blur-md px-4 py-3.5"
    >
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0 mt-0.5">
          <Sparkles className="w-4 h-4 text-emerald-300" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-bold text-emerald-300 mb-0.5">
            تذكير — {item.groupTitle}
          </div>
          <div className="text-sm sm:text-base font-black leading-relaxed text-white">
            {item.text}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/10 text-emerald-200 hover:text-white transition shrink-0"
          aria-label="إغلاق التذكير"
          title="إغلاق التذكير"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
