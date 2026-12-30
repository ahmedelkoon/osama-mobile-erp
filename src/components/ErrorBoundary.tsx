import React from 'react';
import { AlertTriangle, RefreshCw, Home, ChevronDown } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack?: string;
  showDetails: boolean;
}

/**
 * يمنع انهيار التطبيق بالكامل عند حدوث خطأ وقت التشغيل في أي واجهة.
 * يدعم الوضعين الفاتح والداكن ويُخفي التفاصيل التقنية خلف زر قابل للطي.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '', showDetails: false };
  }

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : 'حدث خطأ غير متوقع';
    const stack = error instanceof Error ? error.stack : undefined;
    return { hasError: true, errorMessage: message, errorStack: stack };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info?.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    window.location.href = '/';
  };

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '', errorStack: undefined, showDetails: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = this.props.fallbackTitle || 'حدث خطأ غير متوقع في الواجهة';

    return (
      <div
        dir="rtl"
        className="min-h-[100dvh] flex items-center justify-center bg-slate-100 text-slate-900 dark:bg-[#060b16] dark:text-slate-100 p-4"
      >
        <div className="w-full max-w-md rounded-3xl border border-rose-300 dark:border-rose-500/30 bg-white dark:bg-slate-900/95 shadow-2xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-400/40 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-6 h-6 text-rose-600 dark:text-rose-300" />
            </div>
            <div>
              <h1 className="text-lg font-black text-rose-700 dark:text-rose-200">{title}</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                التطبيق لم يتوقف بالكامل — يمكنك إعادة المحاولة بأمان
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            تعذّر عرض هذه الشاشة حالياً. بياناتك المحفوظة في قاعدة البيانات آمنة. جرّب إعادة تحميل الصفحة أو العودة للرئيسية.
          </p>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-black/30 overflow-hidden">
            <button
              type="button"
              onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60"
            >
              <span>عرض التفاصيل التقنية</span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${this.state.showDetails ? 'rotate-180' : ''}`}
              />
            </button>
            {this.state.showDetails && (
              <div className="px-3.5 pb-3 text-[11px] font-mono text-rose-700 dark:text-rose-300 break-words max-h-32 overflow-auto" dir="ltr">
                {this.state.errorMessage || 'Unknown error'}
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={this.handleReload}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-sm shadow transition"
            >
              <RefreshCw className="w-4 h-4" />
              إعادة تحميل الصفحة
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-900 dark:bg-white/10 dark:hover:bg-white/15 dark:text-slate-100 font-bold text-sm transition"
            >
              <Home className="w-4 h-4" />
              الصفحة الرئيسية
            </button>
          </div>

          <button
            type="button"
            onClick={this.handleReset}
            className="w-full text-center text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 font-bold py-1 transition"
          >
            محاولة الاستمرار بدون إعادة تحميل
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
