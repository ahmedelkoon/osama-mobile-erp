# Osama Mobile ERP

نظام إدارة محلات الهاتف المحمول (عربي، RTL، أرقام `0-9`) — البيع السريع، المخزون، الصيانة، الأقساط، الخزينة، الفواتير الموحدة، المتجر الإلكتروني، وتكامل واتساب/الوكيل الذكي.

## التقنيات

- **Frontend:** React 18 + TypeScript + Vite + Tailwind CSS
- **Backend / Hosting:** Express (`server.js`) على Cloud Run
- **Data / Auth:** Firebase Auth + Cloud Firestore (`firestore.rules`)
- **Extras:** `html5-qrcode` (باركود/QR)، `recharts` (تقارير)، `xlsx` (استيراد/تصدير)

## التشغيل والتحقق محلياً

```bash
npm ci
npm run dev            # وضع التطوير
npm run build          # tsc -b && vite build
npm start              # تشغيل السيرفر على PORT أو 8080
```

### الاختبارات والفحوصات

```bash
npx tsc --noEmit
npm run lint:rules
npm test               # tests/core-phase1.test.mjs
npm run test:whatsapp  # tests/whatsapp-agent.test.mjs
npm run test:audit     # tests/audit-fixes.test.mjs
```

## هيكل المشروع

```text
src/
  App.tsx                  # التوجيه، الصلاحيات، وقفل الشاشة بالـ PIN
  main.tsx                 # نقطة الدخول + ErrorBoundary
  firebase.ts              # تهيئة Auth وFirestore
  types.ts                 # تعريفات البيانات
  context/StoreContext.tsx # الحالة المركزية وعمليات الكتابة الذرية
  components/              # مكونات مشتركة (Layout, ErrorBoundary, UnifiedInvoicesHub...)
  pages/                   # صفحات النظام (PosPage, InventoryAndStorePage, RepairsPage...)
  utils/                   # تنسيق، PIN، باركود، تصدير فواتير
server.js                  # سيرفر Express للإنتاج وخدمة واتساب/الوكيل
server/                    # persistentStore, firestoreStore, erpDataProvider, whatsappService, agentService
firestore.rules            # قواعد الأمان والصلاحيات على مستوى الخادم
tests/                     # اختبارات الحسابات والقواعد والأمان
```

## الصلاحيات والأمان

- **المالك:** صلاحيات كاملة على مساحة عمله.
- **الموظفون:** مرتبطون بـ `appUsers/{uid}` مع `role`, `allowedTabs`, `perms`, وحدود الخصم والخزائن والمخازن.
- **قفل الشاشة (PIN):** مشفر بـ `PBKDF2-HMAC-SHA256` مع salt عشوائي (`Ctrl/Cmd + L`).
- **خدمة واتساب والوكيل:** تعمل بوضع المحاكاة `WHATSAPP_DRY_RUN=true` افتراضياً، بدون أي أسرار في الواجهة الأمامية.

> **ملاحظة:** لا يتم دمج أو نشر قواعد Firestore أو الخادم على الإنتاج إلا بعد المراجعة والاختبار الكامل. بعد تعديل القواعد: `firebase deploy --only firestore:rules`.
