# دليل اختبار دفعة واتساب وخدمة الوكيل الشخصي (على فرع `feat/whatsapp-agent-service`)

> **تنبيه مهم:** هذه الدفعة على فرع منفصل **`feat/whatsapp-agent-service`** ومتوقفة افتراضياً على **`WHATSAPP_DRY_RUN=true`** — **لا يوجد دمج على `main` ولا نشر ولا ربط لرقم المحل ولا إرسال رسائل حقيقية**.

## 1. تشغيل اختبارات القبول الآلية (6 / 6)

```bash
node --test tests/whatsapp-agent.test.mjs
```

تتحقق الاختبارات من:
1. التحقق من توقيع الويب هوك (`X-Hub-Signature-256`) ومنع تكرار الرسائل عند إعادة الإرسال.
2. منع النص الحر خارج نافذة الـ 24 ساعة، والسماح بالقالب المعتمد خارجها، والسماح بالنص الحر داخلها.
3. مطابقة التقرير اليومي (`buildDailyReport` بتوقيت `Africa/Cairo`) للفواتير والخزائن والديون والمرتجعات والمخزون والصيانة والأقساط والفروق رقماً برقم.
4. منع الوكيل من التعديل أو الحذف أو الإرسال دون موافقة صريحة مسجلة، وإخفاء التكلفة/الربح ما لم يُمنح نطاق `costs_profit`، وإيقاف الوصول فوراً عند إلغاء المفتاح.
5. عدم ظهور أي توكن واتساب أو مفتاح وكيل في الاستجابات أو التقارير أو سجلات التدقيق.
6. ظهور رسائل واتساب غير المجاب عليها في التقرير اليومي، وتفعيل التنبيهات الفورية عند تجاوز الحدود، وحفظ نسخة احتياطية عند فشل إرسال تقرير المالك.

## 2. اختبار الويب هوك محلياً برقم اختبار / محاكاة

عيّن متغيرات بيئة تجريبية محلية فقط (لا تضعها في الكود أو Git):

```bash
export WHATSAPP_DRY_RUN=true
export WHATSAPP_WEBHOOK_VERIFY_TOKEN="test-verify-token"
export WHATSAPP_APP_SECRET="test-app-secret"
node server.js
```

### أ) تحقق Meta (`GET /api/whatsapp/webhook`)
```bash
curl "http://127.0.0.1:8080/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345"
# المتوقع: 12345
```

### ب) محاكاة رسالة واردة موقّعة (`POST /api/whatsapp/webhook`)
1. أنشئ توقيع `sha256=<hmac>` باستخدام `WHATSAPP_APP_SECRET` وأرسل رسالة اختبار.
2. أعد إرسال الطلب نفسه: المتوقع `ingestedMessages: 0` و`duplicateMessages: 1`.
3. أي طلب بلا توقيع أو بتوقيع خاطئ يرجع `401 Invalid webhook signature`.

## 3. ما قبل الربط الحقيقي (بعد قرار أحمد فقط)
- ربط رقم اختبار في Meta Developers واعتماد قوالب `UTILITY`:
  `order_confirmed_ar`، `repair_ready_ar`، `installment_reminder_ar`، `payment_confirmed_ar`، `invoice_followup_ar`، `owner_morning_report_ar`، `owner_evening_report_ar`.
- حفظ الأسرار في Cloud Run Secrets فقط (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`).
- إنشاء Cloud Scheduler يومياً بتوقيت `Africa/Cairo` للتقرير الصباحي والمسائي.
