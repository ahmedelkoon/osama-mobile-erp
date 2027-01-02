import React from 'react';
import { Bell, BellOff, CheckSquare, Sparkles, Square } from 'lucide-react';
import {
  ADHKAR_GROUPS,
  ALL_ADHKAR_ITEMS,
  MAX_ADHKAR_INTERVAL_MINUTES,
  MIN_ADHKAR_INTERVAL_MINUTES,
  clampIntervalMinutes,
  toggleAdhkarGroup,
  toggleDhikrItem,
  type AdhkarConfig,
} from '../utils/adhkar';

interface AdhkarPageProps {
  config: AdhkarConfig;
  onChangeConfig: (next: AdhkarConfig) => void;
  onShowNow: () => void;
}

const INTERVAL_PRESETS = [1, 2, 5, 10, 15, 30, 60];

export function AdhkarPage({ config, onChangeConfig, onShowNow }: AdhkarPageProps) {
  const totalCount = ALL_ADHKAR_ITEMS.length;
  const enabledCount = config.enabledIds.length;

  return (
    <div dir="rtl" className="space-y-4 pb-6">
      {/* Header & Global Reminder Controls */}
      <div className="p-5 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-black text-slate-900 dark:text-white">
                الأذكار والتذكير
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                تذكير دوري يظهر لكل موظف فاتح النظام بدون تكرار نفس الذكر مرتين متتاليتين قدر الإمكان.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onShowNow}
              disabled={enabledCount === 0}
              className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 font-black text-xs transition disabled:opacity-40"
            >
              عرض تذكير الآن
            </button>
            <button
              type="button"
              onClick={() => onChangeConfig({ ...config, enabled: !config.enabled })}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-black text-xs transition ${
                config.enabled
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              {config.enabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
              <span>{config.enabled ? 'التذكير مفعّل' : 'التذكير متوقف'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-2">
            <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
              المدة بين كل تذكير (بالدقائق)
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {INTERVAL_PRESETS.map((minutes) => {
                const active = config.intervalMinutes === minutes;
                return (
                  <button
                    key={minutes}
                    type="button"
                    onClick={() => onChangeConfig({ ...config, intervalMinutes: minutes })}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black transition border ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                    }`}
                  >
                    {minutes} د
                  </button>
                );
              })}
              <input
                type="number"
                min={MIN_ADHKAR_INTERVAL_MINUTES}
                max={MAX_ADHKAR_INTERVAL_MINUTES}
                value={config.intervalMinutes}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    intervalMinutes: clampIntervalMinutes(e.target.value),
                  })
                }
                aria-label="المدة بالدقائق"
                className="w-20 px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono font-black text-xs text-center"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
              مدة ظهور الذكر ثم اختفاؤه
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[3, 5].map((seconds) => {
                  const active = config.displayDurationSeconds === seconds;
                  return (
                    <button
                      key={seconds}
                      type="button"
                      onClick={() => onChangeConfig({ ...config, displayDurationSeconds: seconds })}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition border ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                      }`}
                    >
                      {seconds} ثوانٍ
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-black">
                  المفعّل: {enabledCount} / {totalCount}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold">
                  كل {config.intervalMinutes} د • لمدة {config.displayDurationSeconds} ث
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Adhkar Groups */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {ADHKAR_GROUPS.map((group) => {
          const groupEnabledCount = group.items.filter((item) =>
            config.enabledIds.includes(item.id)
          ).length;
          const allGroupEnabled = groupEnabledCount === group.items.length;

          return (
            <section
              key={group.id}
              className="rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-emerald-500/10 border-b border-emerald-500/20">
                <div>
                  <h2 className="text-sm font-black text-emerald-800 dark:text-emerald-300">
                    {group.title}
                  </h2>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    {groupEnabledCount} من {group.items.length} مفعّل
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig(toggleAdhkarGroup(config, group.id, !allGroupEnabled))
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition ${
                    allGroupEnabled
                      ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                >
                  {allGroupEnabled ? (
                    <>
                      <Square className="w-3.5 h-3.5" />
                      <span>إيقاف المجموعة</span>
                    </>
                  ) : (
                    <>
                      <CheckSquare className="w-3.5 h-3.5" />
                      <span>تفعيل المجموعة</span>
                    </>
                  )}
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {group.items.map((item) => {
                  const checked = config.enabledIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onChangeConfig(toggleDhikrItem(config, item.id))}
                        className="w-4 h-4 accent-emerald-600 rounded shrink-0"
                      />
                      <span
                        className={`text-sm font-bold leading-relaxed ${
                          checked
                            ? 'text-slate-900 dark:text-white'
                            : 'text-slate-400 dark:text-slate-500 line-through'
                        }`}
                      >
                        {item.text}
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
