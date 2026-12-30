import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Flashlight, RefreshCw, ScanBarcode, X } from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

function playScanBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, ctx.currentTime);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 250);
  } catch {
    // ignore audio block
  }
}

export interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (code: string) => void;
  title?: string;
}

const SUPPORTED_FORMATS = [
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
];

export function BarcodeScannerModal({
  open,
  onClose,
  onScan,
  title = 'قارئ الباركود بالكاميرا (باركود / QR / IMEI)',
}: BarcodeScannerModalProps) {
  const rawId = useId();
  const readerId = `barcode-reader-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const handledRef = useRef(false);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState('');
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    if (!open) return;
    handledRef.current = false;
    setStatus('starting');
    setErrorMsg('');
    setTorchOn(false);
    setTorchSupported(false);

    let cancelled = false;
    let html5Qr: Html5Qrcode | null = null;

    const startCamera = async () => {
      const targetEl = document.getElementById(readerId);
      if (!targetEl || cancelled) return;

      try {
        html5Qr = new Html5Qrcode(readerId, {
          formatsToSupport: SUPPORTED_FORMATS,
          verbose: false,
        });
        scannerRef.current = html5Qr;

        const config = {
          fps: 12,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const w = Math.min(Math.round(viewfinderWidth * 0.84), 320);
            const h = Math.min(Math.round(viewfinderHeight * 0.52), 190);
            return { width: Math.max(160, w), height: Math.max(100, h) };
          },
          aspectRatio: 1.333,
        };

        const onSuccess = (decodedText: string) => {
          if (handledRef.current || cancelled || !html5Qr) return;
          const cleaned = decodedText.trim();
          if (!cleaned) return;
          handledRef.current = true;
          playScanBeep();
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            try {
              navigator.vibrate(75);
            } catch {
              // ignore
            }
          }
          void html5Qr
            .stop()
            .catch(() => {})
            .finally(() => {
              onScan(cleaned);
              onClose();
            });
        };

        try {
          await html5Qr.start({ facingMode }, config, onSuccess, () => {});
        } catch {
          // Fallback: enumerate cameras (helps on laptops/desktops/webcams where facingMode constraint fails)
          const cams = await Html5Qrcode.getCameras();
          if (!cams || cams.length === 0) {
            throw new Error('notfound');
          }
          const preferred =
            facingMode === 'environment'
              ? cams.find((c) => /back|rear|environment/i.test(c.label)) || cams[cams.length - 1]
              : cams.find((c) => /front|user/i.test(c.label)) || cams[0];
          await html5Qr.start(preferred.id, config, onSuccess, () => {});
        }

        if (cancelled) {
          await html5Qr.stop().catch(() => {});
          return;
        }
        setStatus('scanning');

        try {
          const caps = html5Qr.getRunningTrackCameraCapabilities();
          if (caps && typeof caps.torchFeature === 'function') {
            const torch = caps.torchFeature();
            if (torch && torch.isSupported()) {
              setTorchSupported(true);
            }
          }
        } catch {
          // torch capability optional
        }
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        const msg = err instanceof Error ? err.message : String(err || '');
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setErrorMsg('لم يتم السماح بالوصول للكاميرا — يرجى تفعيل إذن الكاميرا للمتصفح وإعادة المحاولة.');
        } else if (msg.toLowerCase().includes('notfound') || msg.toLowerCase().includes('device')) {
          setErrorMsg('لم يتم العثور على كاميرا متاحة على هذا الجهاز.');
        } else {
          setErrorMsg('تعذّر تشغيل الكاميرا. تأكد من فتح الرابط عبر HTTPS والسماح بإذن الكاميرا.');
        }
      }
    };

    const timer = setTimeout(() => {
      void startCamera();
    }, 100);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      const inst = scannerRef.current;
      scannerRef.current = null;
      if (inst) {
        try {
          const state = inst.getState();
          // State 2 = SCANNING, 3 = PAUSED
          if (state === 2 || state === 3) {
            void inst
              .stop()
              .then(() => inst.clear())
              .catch(() => {});
          } else {
            inst.clear();
          }
        } catch {
          // ignore cleanup error
        }
      }
    };
  }, [open, facingMode, readerId]);

  const toggleTorch = async () => {
    const inst = scannerRef.current;
    if (!inst) return;
    try {
      const caps = inst.getRunningTrackCameraCapabilities();
      const torch = caps?.torchFeature?.();
      if (torch && torch.isSupported()) {
        const next = !torchOn;
        await torch.apply(next);
        setTorchOn(next);
      }
    } catch {
      // ignore
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      className="no-print fixed inset-0 z-[120] bg-slate-950/90 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto bg-white dark:bg-[#0b1324] rounded-t-3xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-700 shadow-2xl text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-slate-50 dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ScanBarcode className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-black text-sm truncate">{title}</div>
              <div className="text-[10px] text-slate-500">وجّه الكاميرا نحو الباركود أو QR أو IMEI</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Camera Viewport */}
        <div className="p-3 space-y-3">
          <div className="relative rounded-2xl overflow-hidden bg-slate-950 min-h-[260px] flex items-center justify-center border border-slate-800">
            <div id={readerId} className="w-full" />

            {status === 'starting' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 text-white">
                <Camera className="w-8 h-8 text-emerald-400 animate-pulse" />
                <span className="font-bold text-xs">جاري فتح الكاميرا...</span>
              </div>
            )}

            {status === 'error' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center bg-slate-950/95 text-white">
                <Camera className="w-9 h-9 text-rose-400" />
                <p className="text-xs font-bold text-rose-200 leading-relaxed">{errorMsg}</p>
                <button
                  type="button"
                  onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-extrabold text-xs"
                >
                  تجربة الكاميرا الأخرى
                </button>
              </div>
            )}
          </div>

          {/* Camera Controls (Torch + Switch Camera) */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
              className="flex-1 py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-extrabold text-xs inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
              <span>{facingMode === 'environment' ? 'تبديل للأمامية' : 'تبديل للخلفية'}</span>
            </button>

            {torchSupported && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`py-2.5 px-4 rounded-xl font-extrabold text-xs inline-flex items-center justify-center gap-1.5 border transition ${
                  torchOn
                    ? 'bg-amber-400 text-slate-950 border-amber-500'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                }`}
              >
                <Flashlight className="w-3.5 h-3.5" />
                <span>{torchOn ? 'إطفاء الفلاش' : 'فلاش'}</span>
              </button>
            )}
          </div>

          {/* Quick Manual Code Entry Fallback */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const val = manualCode.trim();
              if (!val) return;
              onScan(val);
              setManualCode('');
              onClose();
            }}
            className="flex items-center gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800"
          >
            <input
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="أو اكتب الكود / IMEI يدوياً..."
              className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-xs font-bold outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-black text-xs shrink-0"
            >
              إدخال
            </button>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Compact drop-in Camera Barcode Scan Icon Button for any search or SKU/IMEI input.
 */
export function BarcodeScanButton({
  onScan,
  title = 'مسح باركود بالكاميرا',
  className = '',
  iconClassName = 'w-4 h-4',
}: {
  onScan: (code: string) => void;
  title?: string;
  className?: string;
  iconClassName?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={title}
        aria-label={title}
        className={
          className ||
          'p-1.5 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-400 transition shrink-0 flex items-center justify-center'
        }
      >
        <ScanBarcode className={iconClassName} />
      </button>

      <BarcodeScannerModal
        open={open}
        onClose={() => setOpen(false)}
        onScan={onScan}
        title={title}
      />
    </>
  );
}
