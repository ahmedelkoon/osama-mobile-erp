# خطة الدمج المرحلي ونشر القواعد والترحيل والرجوع الآمن

> **ملاحظة:** لا يتم تنفيذ أي دمج أو نشر أو ترحيل على الإنتاج إلا بعد مراجعة زين وموافقة أحمد الصريحة.

## الترتيب الإلزامي للدمج والنشر (حتى لا تنكسر النسخة الحية `v2.48`)

| المرحلة | النطاق | ما يُنشر / يُدمج أولاً | شرط الانتقال للمرحلة التالية | خطة الرجوع (Rollback) |
|---|---|---|---|---|
| **1** | خدمة واتساب والوكيل (`166cf57..5d70dc0`، ثم `feat/agent-read-write-confirmation`) | اختبار على `osama-wa-staging` مع `WHATSAPP_DRY_RUN=true` | مراجعة زين + نجاح اختبارات `test:agent-rw` و`test:whatsapp` | الرجوع لمراجعة Cloud Run السابقة؛ لا أثر على بيانات ERP |
| **2** | قواعد Firestore الانتقالية (متوافقة مع `v2.48` و`v2.49-rc1` معاً) | نشر `firestore.rules` فقط أولاً (الحقول القديمة اختيارية ومسموحة مؤقتاً + تفعيل `productFinancials` / `saleFinancials` / `repairFinancials` / `salePrivateNotes`) | نجاح `npm run test:rules` على المحاكي بصفر أخطاء `1000 expressions` | إعادة نشر قواعد `53b9f17` (`v2.48`) فوراً |
| **3** | تطبيق الويب `v2.49-rc1` (`fix/deep-audit-all-batches`) | نشر نسخة اختبارية منفصلة أولاً، فحص اللابتوب (`1280px+`) والجوال (`360px`) وطباعة `58mm`/`80mm`، ثم الإنتاج بعد قرار أحمد | نجاح الفحص البصري والعمليات اليومية (بيع، شراء، صيانة، مرتجع) | الرجوع لمراجعة Cloud Run `v2.48` — تبقى القواعد الانتقالية متوافقة معه |
| **4** | ترحيل البيانات القديمة لمرة واحدة ([migrate-financials.mjs](file:///home/antigravity/scripts/migrate-financials.mjs)) | 1) تشغيل `--dry-run` ومراجعة تقرير الأعداد والفروق.<br>2) أخذ نسخة احتياطية كاملة (`--backup-out`).<br>3) تشغيل `--apply --confirm-owner <id> --backup-out <file>` (ينسخ → يتحقق من كل قيمة → يحذف الحقول المضمنة القديمة). | `mismatches.length === 0` + فحص عينات في التطبيق لكل من المالك والكاشير | تشغيل `--rollback <backup.json>` لاستعادة الحقول المضمنة القديمة فوراً |
| **5** | تشديد قواعد Firestore (خطوة مستقبلية منفصلة) | منع وجود `costPrice` / `costTotal` / `profit` / `partsCost` / `internalNote` نهائياً داخل المستندات العامة `products` / `sales` / `repairs` | تأكيد صفر مستندات قديمة + إغلاق تسريب `transactions` كذلك | إعادة قواعد المرحلة 2 |

## نقطة اللاعودة (Point of No Return)
- المراحل `1` و`2` و`3` قابلة للرجوع الكامل دون أي فقد بيانات.
- **المرحلة `4` (خطوة حذف الحقول المضمنة القديمة `stripDoc`) هي نقطة اللاعودة الوحيدة**: بعد حذف الحقول المضمنة من `products`/`sales`/`repairs`، لا يمكن الرجوع لنسخة `v2.48` إلا بعد استعادة البيانات من ملف النسخة الاحتياطية المؤرشف (`--rollback <backup.json>`). **لذلك يُحظر تشغيل `--apply` دون أرشفة النسخة الاحتياطية في مكان آمن خارج الجهاز والتحقق منها أولاً.**

## طريقة إعادة تشغيل اختبار المحاكي من نسخة نظيفة
```bash
# مع تثبيت @firebase/rules-unit-testing في المسار المحلي أو تمرير RULES_UNIT_TESTING_MODULE
npm run test:rules
```
الإعداد مضمّن داخل المستودع في [firebase.json](file:///home/antigravity/firebase.json) و[run-rules-emulator.mjs](file:///home/antigravity/scripts/run-rules-emulator.mjs) و[firestore-rules-emulator.test.mjs](file:///home/antigravity/tests/firestore-rules-emulator.test.mjs).
