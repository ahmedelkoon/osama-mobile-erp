import React, { useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  ShieldCheck,
  Smartphone,
  Store,
  User,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';

interface LoginPageProps {
  onOpenPublicStore: () => void;
}

export function LoginPage({ onOpenPublicStore }: LoginPageProps) {
  const { signIn, signInStaff, authNotice, clearAuthNotice } = useStore();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const handleStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    clearAuthNotice();
    setSubmitting(true);
    try {
      await signInStaff(username, password);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    clearAuthNotice();
    setGoogleBusy(true);
    try {
      await signIn();
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#060b16] text-slate-100 px-4 py-8 relative overflow-hidden">
      {/* Subtle Ambient Background */}
      <div className="pointer-events-none absolute -top-32 -right-32 w-96 h-96 rounded-full bg-cyan-500/15 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -left-32 w-96 h-96 rounded-full bg-emerald-500/15 blur-3xl" />

      <div className="w-full max-w-md relative z-10 space-y-5">
        {/* Brand Header */}
        <div className="text-center space-y-2.5">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-cyan-500 via-sky-500 to-emerald-500 flex items-center justify-center shadow-2xl shadow-cyan-500/30">
            <Smartphone className="w-8 h-8 text-white" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
              نظام إدارة محلات الهاتف المحمول
            </h1>
            <p className="text-xs font-bold text-cyan-400 mt-1">
              MOBILE ERP &amp; POS • بوابة الإدارة ونقاط البيع
            </p>
          </div>
        </div>

        {/* Main Login Card */}
        <div className="rounded-3xl bg-[#0d1629]/95 border border-slate-800 shadow-2xl p-6 sm:p-7 space-y-5 backdrop-blur-xl">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <span className="font-extrabold text-sm text-white">تسجيل الدخول للنظام</span>
            </div>
            <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
              بيانات محمية ومشفرة
            </span>
          </div>

          {authNotice && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs space-y-2">
              <div className="flex items-start gap-2 font-bold">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{authNotice.message}</span>
              </div>
              {authNotice.needsExternalBrowser && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px]"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> فتح في المتصفح لتسجيل الدخول
                </a>
              )}
            </div>
          )}

          {/* Username & Password Form (Staff / Users) */}
          <form onSubmit={handleStaffSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                اسم المستخدم (للموظفين والمستخدمين)
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  dir="ltr"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="مثال: ahmed أو ali"
                  className="w-full pr-10 pl-3.5 py-3 rounded-xl bg-slate-900/90 border border-slate-700 focus:border-cyan-500 focus:outline-none text-sm text-white placeholder:text-slate-500 text-left font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">كلمة المرور</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPass ? 'text' : 'password'}
                  dir="ltr"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pr-10 pl-10 py-3 rounded-xl bg-slate-900/90 border border-slate-700 focus:border-cyan-500 focus:outline-none text-sm text-white placeholder:text-slate-500 text-left font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-cyan-400"
                  aria-label="إظهار أو إخفاء كلمة المرور"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-gradient-to-l from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 disabled:opacity-60 text-white font-black text-sm shadow-lg shadow-cyan-500/20 flex items-center justify-center gap-2 transition"
            >
              <KeyRound className="w-4 h-4" />
              {submitting ? 'جاري التحقق من الحساب...' : 'دخول باسم المستخدم وكلمة المرور'}
            </button>
          </form>

          {/* Divider */}
          <div className="flex items-center gap-3 text-[11px] text-slate-500 font-bold">
            <div className="flex-1 h-px bg-slate-800" />
            <span>أو دخول الإدارة</span>
            <div className="flex-1 h-px bg-slate-800" />
          </div>

          {/* Owner Google Sign-In */}
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={googleBusy}
            className="w-full py-3 px-4 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 font-extrabold text-sm shadow flex items-center justify-center gap-2.5 transition"
          >
            <LogIn className="w-4 h-4 text-cyan-600" />
            {googleBusy ? 'جاري فتح نافذة Google...' : 'دخول مدير المؤسسة بحساب Google'}
          </button>
        </div>

        {/* Public Storefront Link Card */}
        <button
          type="button"
          onClick={onOpenPublicStore}
          className="w-full p-4 rounded-2xl bg-gradient-to-l from-emerald-500/15 via-cyan-500/10 to-sky-500/15 border border-emerald-500/30 hover:border-emerald-400/60 flex items-center justify-between gap-3 transition group"
        >
          <div className="flex items-center gap-3 text-right">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <div className="font-extrabold text-sm text-white group-hover:text-emerald-300 transition">
                زيارة المتجر الإلكتروني للعملاء
              </div>
              <div className="text-[11px] text-slate-400">
                تصفح الأجهزة وقطع الغيار المتاحة والطلب المباشر عبر واتساب
              </div>
            </div>
          </div>
          <span className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shrink-0">
            فتح المتجر
          </span>
        </button>

        <p className="text-center text-[11px] text-slate-500">
          جميع بيانات الحسابات والمبيعات والمخازن خاصة ومحمية ولا تظهر إلا بعد تسجيل الدخول.
        </p>
      </div>
    </div>
  );
}
