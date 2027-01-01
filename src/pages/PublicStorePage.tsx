import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  CheckCircle2,
  ExternalLink,
  Lock,
  MessageCircle,
  Package,
  Phone,
  Search,
  ShoppingBag,
  Smartphone,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { db } from '../firebase';
import type { PublicStoreInfo, PublicStoreItem } from '../types';
import { DEFAULT_SETTINGS, formatEGP, buildWhatsAppUrl } from '../utils/format';

interface PublicStorePageProps {
  onGoToLogin: () => void;
}

export function PublicStorePage({ onGoToLogin }: PublicStorePageProps) {
  const [info, setInfo] = useState<PublicStoreInfo>({
    ownerId: '',
    shopName: DEFAULT_SETTINGS.shopName,
    shopNameEn: DEFAULT_SETTINGS.shopNameEn,
    tagline: DEFAULT_SETTINGS.tagline,
    orderPhone: DEFAULT_SETTINGS.orderPhone,
    address: DEFAULT_SETTINGS.address,
    storeOpen: true,
    hideStorePrices: false,
    facebookUrl: '',
    instagramUrl: '',
    updatedAt: '',
  });
  const [items, setItems] = useState<PublicStoreItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('all');
  const [bag, setBag] = useState<{ item: PublicStoreItem; qty: number }[]>([]);
  const [bagOpen, setBagOpen] = useState(false);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const requestedShopId = params.get('shop')?.trim() || '';
        let resolvedOwnerId = requestedShopId;

        let resolvedHidePrices = false;
        if (requestedShopId) {
          const infoDoc = await getDoc(doc(db, 'publicStoreInfo', requestedShopId));
          if (!mounted) return;
          if (infoDoc.exists()) {
            const loadedInfo = infoDoc.data() as PublicStoreInfo;
            setInfo(loadedInfo);
            resolvedHidePrices = Boolean(loadedInfo.hideStorePrices);
          }
        } else {
          const infoSnap = await getDocs(query(collection(db, 'publicStoreInfo'), limit(1)));
          if (!mounted) return;
          if (!infoSnap.empty) {
            const first = infoSnap.docs[0].data() as PublicStoreInfo;
            setInfo(first);
            resolvedHidePrices = Boolean(first.hideStorePrices);
            resolvedOwnerId = first.ownerId || infoSnap.docs[0].id;
          }
        }

        if (!resolvedOwnerId) {
          setItems([]);
          return;
        }

        const itemsSnap = await getDocs(
          query(collection(db, 'publicStoreItems'), where('ownerId', '==', resolvedOwnerId))
        );
        if (!mounted) return;
        const loaded = itemsSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PublicStoreItem, 'id'>) }))
          .filter((it) => it.inStock && (resolvedHidePrices || Number(it.price) > 0));
        loaded.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
        setItems(loaded);
      } catch (err) {
        console.error('Public store load error:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, []);

  const categories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category))).sort((a, b) => a.localeCompare(b, 'ar')),
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (cat !== 'all' && it.category !== cat) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.sku.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        it.brand.toLowerCase().includes(q)
      );
    });
  }, [items, cat, search]);

  const addToBag = (item: PublicStoreItem) => {
    setBag((prev) => {
      const idx = prev.findIndex((b) => b.item.id === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: next[idx].qty + 1 };
        return next;
      }
      return [...prev, { item, qty: 1 }];
    });
  };

  const bagCount = bag.reduce((s, b) => s + b.qty, 0);
  const bagTotal = bag.reduce((s, b) => s + b.item.price * b.qty, 0);

  const sendBagWhatsApp = () => {
    if (bag.length === 0) return;
    const lines = bag.map(
      (b, idx) =>
        `${idx + 1}. ${b.item.name} (كود #${b.item.sku}) × ${b.qty}${
          info.hideStorePrices ? '' : ` — ${formatEGP(b.item.price * b.qty)}`
        }`
    );
    const msg = `مرحباً ${info.shopName}، أرغب في طلب الأصناف التالية من المتجر الإلكتروني:\n${lines.join('\n')}${
      info.hideStorePrices ? '' : `\n\nالإجمالي التقديري: ${formatEGP(bagTotal)}`
    }`;
    window.open(buildWhatsAppUrl(info.orderPhone, msg), '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070d19] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Sticky Storefront Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0b1324]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500 via-sky-500 to-emerald-500 flex items-center justify-center shadow-lg shadow-cyan-500/20 shrink-0">
              <Smartphone className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="font-black text-sm sm:text-base truncate">{info.shopName}</h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {info.tagline}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setBagOpen(true)}
              className="relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow"
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="hidden sm:inline">سلة الطلب</span>
              {bagCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-white text-emerald-700 text-[10px] font-black">
                  {bagCount}
                </span>
              )}
            </button>
            <button
              onClick={onGoToLogin}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold"
              title="بوابة الإدارة والموظفين"
            >
              <Lock className="w-3.5 h-3.5 text-cyan-500" />
              <span className="hidden sm:inline">دخول الإدارة</span>
            </button>
          </div>
        </div>
      </header>

      {/* Hero Banner */}
      <section className="max-w-6xl w-full mx-auto px-4 pt-6 pb-4">
        <div className="rounded-3xl bg-gradient-to-l from-cyan-600 via-sky-600 to-emerald-600 text-white p-6 sm:p-8 shadow-xl relative overflow-hidden">
          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-bold backdrop-blur-sm">
                <Store className="w-3.5 h-3.5" />
                {info.storeOpen ? 'المتجر مفتوح ويستقبل الطلبات الآن' : 'المتجر مغلق مؤقتاً'}
              </div>
              <h2 className="text-xl sm:text-2xl font-black">{info.shopName} — المتجر الإلكتروني</h2>
              <p className="text-xs sm:text-sm text-cyan-50 max-w-xl">
                {info.tagline} • اطلب مباشرة عبر واتساب ويتم تأكيد وتجهيز طلبك فوراً.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={`tel:${info.orderPhone}`}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-slate-900 font-extrabold text-xs shadow"
              >
                <Phone className="w-4 h-4 text-cyan-600" /> {info.orderPhone}
              </a>
              <a
                href={buildWhatsAppUrl(info.orderPhone, `مرحباً ${info.shopName}، أرغب في الاستفسار عن المنتجات المتاحة.`)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-xs shadow"
              >
                <MessageCircle className="w-4 h-4" /> تواصل واتساب
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Main Catalog */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 pb-12 space-y-5">
        {!info.storeOpen ? (
          <div className="p-10 rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center space-y-3">
            <Store className="w-12 h-12 mx-auto text-amber-500" />
            <h3 className="font-black text-lg">المتجر الإلكتروني مغلق مؤقتاً للتحديث</h3>
            <p className="text-xs text-slate-500">
              يمكنك التواصل معنا مباشرة على رقم الطلبات: {info.orderPhone}
            </p>
          </div>
        ) : (
          <>
            {/* Search & Categories */}
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث باسم الجهاز، قطعة الغيار، الشاشة، البطارية، أو الماركة..."
                  className="w-full pr-10 pl-4 py-3 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-cyan-500 shadow-sm"
                />
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <button
                  onClick={() => setCat('all')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold shrink-0 transition ${
                    cat === 'all'
                      ? 'bg-cyan-600 text-white shadow'
                      : 'bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  الكل ({items.length})
                </button>
                {categories.map((c) => (
                  <button
                    key={c}
                    onClick={() => setCat(c)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold shrink-0 transition ${
                      cat === c
                        ? 'bg-cyan-600 text-white shadow'
                        : 'bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div
                    key={n}
                    className="h-44 rounded-2xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse"
                  />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 text-center space-y-2">
                <Package className="w-10 h-10 mx-auto text-slate-400" />
                <div className="font-extrabold text-sm">لا توجد منتجات معروضة حالياً مطابقة للبحث</div>
                <p className="text-xs text-slate-500">
                  تواصل معنا عبر واتساب وسنوفر لك الصنف المطلوب فوراً.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filtered.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3 hover:border-cyan-500/40 transition shadow-sm"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 font-bold">
                          {item.category}
                        </span>
                        <span className="inline-flex items-center gap-1 text-emerald-500 font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> متوفر
                        </span>
                      </div>
                      <h3 className="font-extrabold text-sm leading-snug">{item.name}</h3>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span className="font-mono">#{item.sku}</span>
                        {item.brand && <span>• {item.brand}</span>}
                        {item.condition && <span>• {item.condition}</span>}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                      <div className="font-black text-lg text-cyan-600 dark:text-cyan-400">
                        {info.hideStorePrices ? 'اسأل عن السعر' : formatEGP(item.price)}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => addToBag(item)}
                          className="py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-cyan-600 hover:text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <ShoppingBag className="w-3.5 h-3.5" /> أضف للسلة
                        </button>
                        <a
                          href={buildWhatsAppUrl(
                            info.orderPhone,
                            `مرحباً ${info.shopName}، أريد طلب:\n${item.name} (كود #${item.sku})${
                              info.hideStorePrices ? '' : `\nالسعر: ${formatEGP(item.price)}`
                            }`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <MessageCircle className="w-3.5 h-3.5" /> اطلب واتساب
                        </a>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b1324] py-5 px-4 text-xs text-slate-500">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div>
            <span className="font-extrabold text-slate-700 dark:text-slate-300">{info.shopName}</span>
            {info.address && <span> • {info.address}</span>}
          </div>
          <div className="flex items-center gap-3">
            {info.facebookUrl && (
              <a
                href={info.facebookUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-cyan-500 font-bold"
              >
                فيسبوك <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {info.instagramUrl && (
              <a
                href={info.instagramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-cyan-500 font-bold"
              >
                إنستجرام <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button onClick={onGoToLogin} className="hover:text-cyan-500 font-bold">
              بوابة الإدارة والموظفين
            </button>
          </div>
        </div>
      </footer>

      {/* Shopping Bag Drawer */}
      {bagOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-white dark:bg-[#0f172a] h-full flex flex-col shadow-2xl border-r border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-800">
              <div className="font-extrabold text-sm flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-emerald-500" /> سلة طلباتك ({bagCount})
              </div>
              <button onClick={() => setBagOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {bag.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-500">السلة فارغة حالياً</div>
              ) : (
                bag.map((b) => (
                  <div
                    key={b.item.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold truncate">{b.item.name}</div>
                      <div className="text-slate-500">
                        {b.qty} × {info.hideStorePrices ? 'اسأل عن السعر' : formatEGP(b.item.price)}
                      </div>
                    </div>
                    <button
                      onClick={() => setBag((prev) => prev.filter((x) => x.item.id !== b.item.id))}
                      className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              {!info.hideStorePrices && bag.length > 0 && (
                <div className="flex justify-between font-black text-sm">
                  <span>الإجمالي التقديري</span>
                  <span className="text-cyan-500">{formatEGP(bagTotal)}</span>
                </div>
              )}
              <button
                disabled={bag.length === 0}
                onClick={sendBagWhatsApp}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black text-sm flex items-center justify-center gap-2"
              >
                <MessageCircle className="w-4 h-4" /> إرسال الطلب عبر واتساب
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
