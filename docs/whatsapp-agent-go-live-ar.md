# دليل التفعيل الكامل لواتساب الرسمي والوكيل الشخصي (جاهز للتنفيذ)

> **الوضع الحالي للفرع `feat/whatsapp-agent-service`:**
> - كل الإصلاحات البرمجية والتحصينات مكتملة ومختبرة (`30/30` واتساب والوكيل + `14/14` الأساسية + `tsc` + `vite build`).
> - الفرع `main` ما زال على `53b9f17` (`v2.48`) — **لا دمج ولا نشر ولا إرسال حقيقي حتى موافقة أحمد**.
> - `WHATSAPP_DRY_RUN=true` افتراضياً ولا يُغلق إلا بقيمة `false` صريحة في بيئة اختبار منفصلة أولاً.

---

## الخطوة 1: تقديم قوالب Meta السبعة للاعتماد (اللغة: `ar`)

تُقدَّم داخل **Meta Business Manager → WhatsApp Manager → Message Templates**. هذه الخطوة آمنة تماماً ولا ترسل أي رسالة:

| المفتاح في النظام | اسم القالب في Meta | الفئة | النص المقترح | مثال المتغيرات |
| --- | --- | --- | --- | --- |
| `order_confirmed` | `order_confirmed_ar` | `UTILITY` | `تم تأكيد طلبك رقم {{1}} بنجاح من أسامة موبايل بإجمالي {{2}} ج.م. سنقوم بإبلاغك فور تجهيز الطلب. لإيقاف الرسائل أرسل إيقاف.` | `ORD-1024`, `1450` |
| `repair_ready` | `repair_ready_ar` | `UTILITY` | `عزيزنا العميل، أمر صيانة رقم {{1}} لجهازك {{2}} جاهز للاستلام الآن من أسامة موبايل. لإيقاف الرسائل أرسل إيقاف.` | `R-305`, `iPhone 13` |
| `installment_reminder` | `installment_reminder_ar` | `UTILITY` | `تذكير ودي من أسامة موبايل: {{1}}، القسط المستحق بقيمة {{2}} ج.م موعده {{3}}. نتشرف بزيارتك. لإيقاف الرسائل أرسل إيقاف.` | `أحمد علي`, `650`, `2027-01-05` |
| `payment_confirmed` | `payment_confirmed_ar` | `UTILITY` | `تم تسجيل دفعتك بنجاح لدى أسامة موبايل للمستند رقم {{1}} بقيمة {{2}} ج.م. شكراً لتعاملك معنا. لإيقاف الرسائل أرسل إيقاف.` | `PAY-881`, `650` |
| `invoice_followup` | `invoice_followup_ar` | `MARKETING` | `مرحباً، نتابع معك بخصوص الفاتورة/العرض رقم {{1}} من أسامة موبايل. يسعدنا الرد على أي استفسار أو تأكيد الطلب. لإيقاف الرسائل أرسل إيقاف.` | `INV-2612-110` |
| `owner_morning_report` | `owner_morning_report_ar` | `UTILITY` | `تقرير أسامة موبايل الصباحي ليوم {{1}}: {{2}}` | `2026-12-29`, `تقرير صباحي (2026-12-29) \| مبيعات: 12500 ج.م (14 فاتورة) \| صافي ربح: 2800 ج.م \| مشتريات: 4000 ج.م \| مديونيات العملاء: 6200 ج.م \| نواقص مخزون: 5 \| واتساب بانتظار رد: 2` |
| `owner_evening_report` | `owner_evening_report_ar` | `UTILITY` | `تقرير أسامة موبايل المسائي ليوم {{1}}: {{2}}` | `2026-12-30`, `تقرير مسائي (2026-12-30) \| مبيعات: 9800 ج.م (11 فاتورة) \| صافي ربح: 2100 ج.م \| مشتريات: 3500 ج.م \| مديونيات العملاء: 5900 ج.م \| نواقص مخزون: 4 \| واتساب بانتظار رد: 1` |

> **ضوابط القوالب المعتمدة:**
> - `invoice_followup_ar` (`MARKETING`): لا يُرسل إلا بموافقة صريحة مسجلة من العميل (مقفولة برمجياً بكود `CONSENT_REQUIRED` والموافقة لا تُعدّل إلا من المالك مع إثبات موثّق).
> - `owner_morning_report_ar` و`owner_evening_report_ar`: يُرسلان لرقم المالك وحده لاحتوائهما على صافي الربح، وملخص التقرير يُبنى في متغير واحد وسطر واحد بفواصل `|` بدون أسطر جديدة (`09:00` و`23:30` بتوقيت القاهرة).

**ملاحظة مهمة:** بعد موافقة Meta على أي قالب، يجب تسجيل اعتماده داخل النظام (نفّذ أمر الاعتماد الخاص بكل قالب تتم الموافقة عليه) وإلا سيُرفض الإرسال بكود `APPROVAL_REQUIRED`:
```bash
# قوالب العملاء
curl -X POST "$SERVICE_URL/api/whatsapp/templates/order_confirmed/approve" \
  -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"
curl -X POST "$SERVICE_URL/api/whatsapp/templates/repair_ready/approve" \
  -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"
curl -X POST "$SERVICE_URL/api/whatsapp/templates/installment_reminder/approve" \
  -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"
curl -X POST "$SERVICE_URL/api/whatsapp/templates/payment_confirmed/approve" \
  -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"
curl -X POST "$SERVICE_URL/api/whatsapp/templates/invoice_followup/approve" \
  -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"

# قوالب تقارير المالك (09:00 و 23:30 بتوقيت القاهرة)
curl -X POST "$SERVICE_URL/api/whatsapp/templates/owner_morning_report/approve" \
  -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"
curl -X POST "$SERVICE_URL/api/whatsapp/templates/owner_evening_report/approve" \
  -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"
```

---

## الخطوة 2: تجهيز الأسرار ومتغيرات البيئة (Secret Manager — بدون لصق في الشات)

- `OWNER_ADMIN_KEY` (مفتاح عشوائي قوي ≥ 32 حرفاً).
- `ERP_WORKSPACE_OWNER_ID` (Firebase UID الخاص بحساب المالك).
- `WHATSAPP_PHONE_NUMBER_ID` (رقم الاختبار أولاً).
- `WHATSAPP_ACCESS_TOKEN` (System User Token بصلاحيات واتساب فقط).
- `WHATSAPP_APP_SECRET` (لتوقيع `X-Hub-Signature-256`).
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (لتأكيد `GET /api/whatsapp/webhook`).
- `WHATSAPP_RECIPIENT_PHONE` (رقم المالك بصيغة `2010XXXXXXXX`).
- `WA_AGENT_STORE_BACKEND=firestore` (تلقائي على Cloud Run).
- `WA_MORNING_REPORT_TIME=09:00` و`WA_EVENING_REPORT_TIME=23:30` و`WA_REPORT_CATCHUP_DAYS=3`.
- **صلاحية IAM لحساب خدمة Cloud Run:**
  - قراءة فقط على مجموعات ERP (`sales`, `transactions`, `customers`, `products`, `repairs`, `installments`, `settings`, `appUsers`).
  - قراءة/كتابة **مقصورة** على مجموعة `whatsappAgentState` فقط (قواعد `firestore.rules` تحجب المتصفحات كلياً عن هذه المجموعة).

---

## الخطوة 3: بذر الجدولة واختبار رقم الاختبار المنفصل

1. فحص الصحة والتأكد من التخزين السحابي والحجم:
   ```bash
   curl "$SERVICE_URL/api/health"
   ```
   المطلوب: `status: "ok"`, `storeBackend: "firestore"`, `erpDataProviderConfigured: true`, `cloudStateSize.warning: false`.
2. بذر مفاتيح الجدولة لمنع إرسال تقارير تاريخية متراكمة في أول تشغيل:
   ```bash
   curl -X POST "$SERVICE_URL/api/reports/seed" \
     -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY"
   ```
3. تسجيل مفتاح **الوكيل الشخصي قراءة فقط** (بدون صلاحيات تكلفة أو بيانات عملاء إلا إذا رغبت صراحة):
   ```bash
   curl -X POST "$SERVICE_URL/api/agent/keys" \
     -H "Content-Type: application/json" \
     -H "X-Owner-Admin-Key: $OWNER_ADMIN_KEY" \
     -d '{"name":"المساعد الشخصي","role":"read_only","scopes":["sales","purchases","returns","treasury","debts","inventory","repairs","installments","whatsapp"]}'
   ```
4. قائمة اختبارات رقم الاختبار المنفصل (قبل لمس رقم المحل):
   - رسالة واردة من هاتفك → تظهر في لوحة `صندوق وارد واتساب`.
   - رد حر داخل نافذة 24 ساعة → يصل بـ `wamid` حقيقي.
   - قالب معتمد خارج نافذة 24 ساعة → يصل بـ `wamid` حقيقي (ونص حر خارجها مرفوض).
   - إرسال `إيقاف` / `STOP` → يوقف كل الرسائل فوراً.
   - فشل توكن (`401`) وحد معدل (`429`) → لا تُعلّم الرسالة كمرسلة ويُحفظ التقرير الاحتياطي.
   - تجربة `POST /api/reports/scheduled-tick` ومطابقة الأرقام مع شاشة المبيعات والخزينة والديون.
   - تجربة لوحة الصندوق بـ 3 حسابات: **المالك** (`200` + تعديل موافقة بإثبات)، **المشرف** (`200` + تعديل حالة/إسناد فقط، محجوب عن الموافقة `403 OWNER_ONLY_CONSENT`)، **الكاشير** (محجوب `403`).

---

## الخطوة 4: Cloud Scheduler (توقيت القاهرة `Africa/Cairo`)

- `morning-report`: `0 9 * * *` (بتوقيت `Africa/Cairo`) → `POST $SERVICE_URL/api/reports/scheduled-tick` بهيدر `X-Owner-Admin-Key`.
- `evening-report`: `30 23 * * *` (بتوقيت `Africa/Cairo`) → نفس النقطة.

---

## الخطوة 5: نسخ احتياطي لرقم المحل وتأكيد التعايش ثم التدرّج

1. نسخ احتياطي يدوي من تطبيق واتساب الأعمال للمحادثات والكتالوج والتصنيفات والردود السريعة.
2. التحقق من أهلية **Coexistence** لدى المزوّد وقبول قيوده (قوائم البث للقراءة فقط، توقف بعض المزايا، عدم مزامنة المجموعات، إعادة ربط الأجهزة).
3. بعد نجاح رقم الاختبار وموافقتك: دمج `feat/whatsapp-agent-service` في `main` والنشر على Cloud Run.
4. التفعيل التدريجي على رقم المحل: **ردود يدوية فقط ← قوالب معتمدة ← أتمتة محدودة ← تقارير المالك اليومية**.
5. مراقبة `cloudStateSize` في `/api/health`: عند ظهور `warning: true` (`≥ 700 KB`) نخطط لتقسيم المحادثات والرسائل إلى مجموعات فرعية.

---

## خطة التراجع السريع (Rollback)

- لإيقاف أي إرسال فوري دون إيقاف النظام الأساسي: اضبط `WHATSAPP_DRY_RUN=true` على Cloud Run (يعيد كل المسارات لوضع المحاكاة فوراً).
- لإيقاف أي وكيل فوراً: `POST /api/agent/keys/:id/revoke` بهيدر `X-Owner-Admin-Key`.
- للعودة لإصدار سابق مستقر: توجيه ترافيك Cloud Run إلى المراجعة السابقة (`osama-mobile-erp-00066-wjt` على `v2.48`).
