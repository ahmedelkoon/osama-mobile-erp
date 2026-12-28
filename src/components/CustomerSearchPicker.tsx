import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Phone, Search, UserCheck, Users, X } from 'lucide-react';
import { formatEGP } from '../utils/format';
import type { Customer } from '../types';

interface CustomerSearchPickerProps {
  customers: Customer[];
  value: string;
  onChange: (customerId: string) => void;
  placeholder?: string;
  requiredHighlight?: boolean;
  hideBalances?: boolean;
  compact?: boolean;
  allowClear?: boolean;
}

export function CustomerSearchPicker({
  customers,
  value,
  onChange,
  placeholder = 'ابحث عن عميل أو اضغط للعرض...',
  requiredHighlight = false,
  hideBalances = false,
  compact = false,
  allowClear = true,
}: CustomerSearchPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === value) || null,
    [customers, value]
  );

  const filteredCustomers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        (c.notes || '').toLowerCase().includes(q)
    );
  }, [customers, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 40);
    }
  }, [open]);

  // Close desktop dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const selectCustomer = (id: string) => {
    onChange(id);
    setOpen(false);
    setQuery('');
  };

  const kindBadge = (kind?: Customer['kind']) => {
    if (kind === 'supplier') return 'مورد';
    if (kind === 'rep') return 'مندوب';
    if (kind === 'other') return 'أخرى';
    return 'عميل';
  };

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      {/* Trigger Field — Empty by default (only placeholder) */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className={`w-full flex items-center justify-between gap-2 cursor-pointer transition select-none ${
          compact
            ? 'h-8 px-2 rounded border text-xs'
            : 'h-10 px-3 rounded-xl border text-xs'
        } ${
          requiredHighlight
            ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-500 ring-1 ring-rose-500/30'
            : open
            ? 'bg-white dark:bg-slate-900 border-emerald-500 ring-2 ring-emerald-500/20'
            : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          {selectedCustomer ? (
            <span className="font-extrabold text-slate-900 dark:text-slate-100 truncate">
              {selectedCustomer.name}
              {selectedCustomer.phone ? (
                <span className="text-[10px] font-mono text-slate-500 mr-1.5">
                  ({selectedCustomer.phone})
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-slate-400 font-semibold truncate">{placeholder}</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {selectedCustomer && allowClear && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="p-0.5 rounded-md hover:bg-rose-500/15 text-slate-400 hover:text-rose-500 transition"
              title="مسح اختيار العميل"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </div>
      </div>

      {/* Responsive Searchable Customer Picker: Modal Sheet on Mobile, Floating Popover on Desktop */}
      {open && (
        <>
          {/* Mobile backdrop */}
          <div
            onClick={() => setOpen(false)}
            className="sm:hidden fixed inset-0 z-[75] bg-slate-950/60 backdrop-blur-xs"
          />

          <div
            dir="rtl"
            className="fixed inset-x-3 bottom-3 top-16 sm:inset-auto sm:top-full sm:right-0 sm:mt-1.5 z-[80] sm:w-[340px] md:w-[380px] sm:max-h-[380px] bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header + Live Search Input */}
            <div className="p-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-black text-emerald-700 dark:text-emerald-400">
                  <Users className="w-4 h-4" />
                  <span>كل العملاء والحسابات ({filteredCustomers.length})</span>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                  title="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="ابحث بالاسم، رقم الهاتف، أو العنوان..."
                  className="w-full pr-9 pl-8 py-2 rounded-xl bg-white dark:bg-slate-800 border-2 border-emerald-400/70 focus:border-emerald-500 text-xs font-bold outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Customers List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
              {selectedCustomer && allowClear && (
                <button
                  type="button"
                  onClick={() => selectCustomer('')}
                  className="w-full text-right px-3 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-between transition"
                >
                  <span>مسح اختيار العميل (ترك الخانة فارغة)</span>
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              {filteredCustomers.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-400 font-bold">
                  لا يوجد عميل مطابق للبحث «{query}»
                </div>
              ) : (
                filteredCustomers.map((c) => {
                  const isSelected = c.id === value;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => selectCustomer(c.id)}
                      className={`w-full text-right px-3 py-2.5 flex items-center justify-between gap-2 transition ${
                        isSelected
                          ? 'bg-emerald-50 dark:bg-emerald-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-extrabold text-xs text-slate-900 dark:text-slate-100 truncate">
                            {c.name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[9px] font-bold text-slate-500 shrink-0">
                            {kindBadge(c.kind)}
                          </span>
                          {c.blacklisted && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 text-[9px] font-black shrink-0">
                              بلاك ليست
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[10.5px] text-slate-500">
                          {c.phone && (
                            <span className="inline-flex items-center gap-0.5 font-mono">
                              <Phone className="w-2.5 h-2.5" />
                              {c.phone}
                            </span>
                          )}
                          {c.address && <span className="truncate">{c.address}</span>}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!hideBalances && c.balance !== 0 && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                              c.balance > 0
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {c.balance > 0 ? `عليه ${formatEGP(c.balance)}` : `له ${formatEGP(Math.abs(c.balance))}`}
                          </span>
                        )}
                        {isSelected && <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
