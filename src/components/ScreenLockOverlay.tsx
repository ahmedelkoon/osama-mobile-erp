import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Delete,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  Unlock,
  UserCircle2,
} from 'lucide-react';
import { currentUserHasPasswordProvider, verifyCurrentUserPassword } from '../firebase';
import { normalizePinDigits, verifyQuickPin } from '../utils/pinHash';

interface ScreenLockOverlayProps {
  shopName: string;
  userName: string;
  userSubtitle: string;
  lockedAtIso: string;
  pinHash?: string;
  pinSalt?: string;
  onUnlock: () => void;
  onSwitchUser: () => void;
}

const MAX_PIN_ATTEMPTS = 5;

export function ScreenLockOverlay({
  shopName,
  userName,
  userSubtitle,
  lockedAtIso,
  pinHash,
  pinSalt,
  onUnlock,
  onSwitchUser,
}: ScreenLockOverlayProps) {
  const hasPin = Boolean(pinHash && pinSalt);
  const hasPasswordLogin = currentUserHasPasswordProvider();

  const attemptsStorageKey = `erp_pin_attempts_${encodeURIComponent(shopName)}_${encodeURIComponent(userSubtitle)}`;
  const [mode, setMode] = useState<'pin' | 'password'>(() => (hasPin ? 'pin' : 'password'));
  const [pinDigits, setPinDigits] = useState('');
  const [failedAttempts, setFailedAttempts] = useState<number>(() => {
    try {
      return Math.max(0, Number(localStorage.getItem(attemptsStorageKey)) || 0);
    } catch {
      return 0;
    }
  });
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [shake, setShake] = useState(false);

  // Full password unlock state
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const pinLockedOut = failedAttempts >= MAX_PIN_ATTEMPTS;

  useEffect(() => {
    if (pinLockedOut && mode === 'pin') {
      setMode('password');
    }
  }, [pinLockedOut, mode]);

  const triggerShake = () => {
    setShake(true);
    window.setTimeout(() => setShake(false), 420);
  };

  const verifyEnteredPin = useCallback(
    async (candidate: string) => {
      if (!hasPin || pinLockedOut || verifying) return;
      setVerifying(true);
      setErrorMsg('');
      try {
        const ok = await verifyQuickPin(candidate, pinHash, pinSalt);
        if (ok) {
          setPinDigits('');
          setFailedAttempts(0);
          try {
            localStorage.removeItem(attemptsStorageKey);
          } catch {
            // ignore
          }
          onUnlock();
        } else {
          const nextAttempts = failedAttempts + 1;
          setFailedAttempts(nextAttempts);
          try {
            localStorage.setItem(attemptsStorageKey, String(nextAttempts));
          } catch {
            // ignore
          }
          setPinDigits('');
          triggerShake();
          if (nextAttempts >= MAX_PIN_ATTEMPTS) {
            setMode('password');
            setErrorMsg(
              `تم إدخال رمز PIN خاطئ ${MAX_PIN_ATTEMPTS} مرات متتالية — يرجى إدخال كلمة المرور الكاملة أو تسجيل الدخول من جديد.`
            );
          } else {
            const left = MAX_PIN_ATTEMPTS - nextAttempts;
            setErrorMsg(`رمز PIN غير صحيح — متبقي ${left} ${left === 1 ? 'محاولة' : 'محاولات'}.`);
          }
        }
      } finally {
        setVerifying(false);
      }
    },
    [hasPin, pinLockedOut, verifying, pinHash, pinSalt, failedAttempts, onUnlock, attemptsStorageKey]
  );

  const appendDigit = useCallback(
    (digit: string) => {
      if (mode !== 'pin' || pinLockedOut || verifying) return;
      const clean = normalizePinDigits(digit);
      if (!clean) return;
      setErrorMsg('');
      setPinDigits((prev) => {
        if (prev.length >= 4) return prev;
        const next = (prev + clean).slice(0, 4);
        if (next.length === 4) {
          void verifyEnteredPin(next);
        }
        return next;
      });
    },
    [mode, pinLockedOut, verifying, verifyEnteredPin]
  );

  const backspaceDigit = useCallback(() => {
    if (mode !== 'pin' || verifying) return;
    setErrorMsg('');
    setPinDigits((prev) => prev.slice(0, -1));
  }, [mode, verifying]);

  const clearDigits = useCallback(() => {
    if (mode !== 'pin' || verifying) return;
    setErrorMsg('');
    setPinDigits('');
  }, [mode, verifying]);

  // Keyboard support for quick PIN entry
  useEffect(() => {
    if (mode !== 'pin' || pinLockedOut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const d = normalizePinDigits(e.key);
      if (d.length === 1) {
        e.preventDefault();
        appendDigit(d);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        backspaceDigit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        clearDigits();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, pinLockedOut, appendDigit, backspaceDigit, clearDigits]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasPasswordLogin || verifying) return;
    setVerifying(true);
    setErrorMsg('');
    try {
      const res = await verifyCurrentUserPassword(password);
      if (res.ok) {
        setPassword('');
        setFailedAttempts(0);
        onUnlock();
      } else {
        triggerShake();
        setErrorMsg(res.errorMessage || 'كلمة المرور غير صحيحة.');
      }
    } finally {
      setVerifying(false);
    }
  };

  const lockedTimeText = (() => {
    try {
      return new Date(lockedAtIso).toLocaleTimeString('ar-EG-u-nu-latn', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  })();

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[95] bg-slate-950/90 backdrop-blur-xl flex items-center justify-center p-3 sm:p-6 overflow-y-auto select-none"
    >
      <div
        className={`w-full max-w-md rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-700/80 shadow-2xl overflow-hidden transition-transform ${
          shake ? 'translate-x-1.5 ring-2 ring-rose-500/60' : ''
        }`}
      >
        {/* Top Security Header */}
        <div className="px-6 py-5 bg-gradient-to-l from-slate-900 via-slate-800 to-emerald-950 text-white text-center space-y-2.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold text-emerald-300">
            <Lock className="w-3.5 h-3.5" />
            <span>الشاشة مقفلة مؤقتاً{lockedTimeText ? ` • ${lockedTimeText}` : ''}</span>
          </div>

          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-emerald-500 to-cyan-500 flex items-center justify-center shadow-lg shadow-emerald-500/25">
            <UserCircle2 className="w-8 h-8 text-white" />
          </div>

          <div>
            <h2 className="text-lg font-black tracking-tight">{userName}</h2>
            <p className="text-xs text-slate-300 font-bold">
              {userSubtitle} • {shopName}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-[11px] font-bold text-emerald-200">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>الفواتير المفتوحة وسلة المبيعات محفوظة بأمان</span>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-extrabold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === 'pin' && hasPin && !pinLockedOut ? (
            <div className="space-y-4">
              <div className="text-center space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-black text-slate-700 dark:text-slate-200">
                  <KeyRound className="w-4 h-4 text-amber-500" />
                  <span>أدخل رمز الـ PIN السريع (4 أرقام) لمتابعة العمل</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  يمكنك الكتابة من الكيبورد أو الضغط على لوحة الأرقام بالأسفل
                </p>
              </div>

              {/* 4-Digit Masked PIN Indicator */}
              <div dir="ltr" className="flex items-center justify-center gap-3.5 py-1">
                {[0, 1, 2, 3].map((idx) => {
                  const filled = idx < pinDigits.length;
                  return (
                    <div
                      key={idx}
                      className={`w-12 h-12 rounded-2xl border-2 flex items-center justify-center transition-all ${
                        filled
                          ? 'border-emerald-500 bg-emerald-500/10 scale-105'
                          : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-full transition-all ${
                          filled ? 'bg-emerald-600 dark:bg-emerald-400 scale-100' : 'bg-transparent scale-0'
                        }`}
                      />
                    </div>
                  );
                })}
              </div>

              {verifying && (
                <div className="text-center text-xs font-extrabold text-emerald-600 animate-pulse">
                  جاري التحقق من رمز الـ PIN...
                </div>
              )}

              {/* Quick Numeric Keypad (LTR 1-9 / Clear / 0 / Backspace) */}
              <div dir="ltr" className="grid grid-cols-3 gap-2.5 max-w-[270px] mx-auto">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    disabled={verifying}
                    onClick={() => appendDigit(digit)}
                    className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 active:scale-95 border border-slate-200 dark:border-slate-700 text-lg font-black text-slate-800 dark:text-slate-100 transition"
                  >
                    {digit}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={verifying}
                  onClick={clearDigits}
                  className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 border border-slate-200 dark:border-slate-700 text-xs font-extrabold text-slate-600 dark:text-slate-300 transition"
                >
                  مسح
                </button>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => appendDigit('0')}
                  className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 active:scale-95 border border-slate-200 dark:border-slate-700 text-lg font-black text-slate-800 dark:text-slate-100 transition"
                >
                  0
                </button>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={backspaceDigit}
                  className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/40 active:scale-95 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 transition"
                  title="حذف رقم"
                >
                  <Delete className="w-5 h-5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {hasPasswordLogin ? (
                <form onSubmit={handlePasswordSubmit} className="space-y-3">
                  <div>
                    <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-200 mb-1.5">
                      أدخل كلمة المرور الكاملة لمتابعة العمل
                    </label>
                    <div className="relative">
                      <input
                        dir="ltr"
                        autoFocus
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setErrorMsg('');
                        }}
                        placeholder="كلمة مرور الحساب"
                        className="w-full px-3.5 py-2.5 pl-10 rounded-xl bg-slate-50 dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700 focus:border-emerald-500 font-mono font-bold text-left outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        title={showPassword ? 'إخفاء' : 'إظهار'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={verifying || !password}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition"
                  >
                    <Unlock className="w-4 h-4" />
                    <span>{verifying ? 'جاري التحقق...' : 'فتح الشاشة والمتابعة'}</span>
                  </button>
                </form>
              ) : (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1.5 text-center">
                  <div className="font-black text-slate-800 dark:text-slate-100">
                    {pinLockedOut
                      ? 'تم تعطيل رمز الـ PIN مؤقتاً لتجاوز المحاولات المسموحة'
                      : 'لم يتم تعيين رمز PIN سريع لهذا الحساب بعد'}
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    اضغط على زر إعادة تسجيل الدخول بالأسفل للمتابعة بأمان (الفاتورة المفتوحة محفوظة تلقائياً وستظهر فور عودتك). يمكنك تعيين رمز PIN من 4 أرقام من <strong>الإعدادات ← الأمان</strong> للفتح الفوري مستقبلاً.
                  </p>
                </div>
              )}

              {hasPin && !pinLockedOut && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg('');
                    setMode('pin');
                  }}
                  className="w-full py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>العودة للفتح السريع برمز الـ PIN (4 أرقام)</span>
                </button>
              )}
            </div>
          )}

          {/* Footer Action: Switch Mode / Switch User */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col gap-2">
            {mode === 'pin' && hasPasswordLogin && (
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setMode('password');
                }}
                className="w-full py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-extrabold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>الفتح بكلمة المرور الكاملة</span>
              </button>
            )}

            <button
              type="button"
              onClick={onSwitchUser}
              className="w-full py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/25 font-black text-xs flex items-center justify-center gap-1.5 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>تسجيل الدخول بكلمة السر / تبديل المستخدم</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
