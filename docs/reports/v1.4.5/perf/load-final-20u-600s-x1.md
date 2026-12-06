# اختبار الحِمل: final-20u-600s-x1

- **الوقت:** 2026-12-06T10:52:47.029Z · **السيرفر:** http://127.0.0.1:3102 · **المستخدمين:** 20 · **المدة:** 601 ثانية · **وقت التفكير:** 1000 ms ± 50% · **الكتابة:** 20%
- **الجهاز اللي شغّل الأداة:** Linux 6.18.44-fc-v1252، 4 CPU (Intel(R) Xeon(R) Processor @ 2.10GHz)، 16 GB، Node v22.23.4
- **الحجم:** x1 (2635 سجل تجريبي) · المرئي: projects 31، workers 185، supplier-invoices 300، warehouses 41
- **الأدوار:** accountant (10 من 27 شاشة، بيكتب: invoice وpayment)، hr (26 من 27 شاشة، بيكتب: daily)، keeper (8 من 27 شاشة، بيكتب: transfer)، safety (14 من 27 شاشة، بيكتب: fieldItem)، finance (24 من 27 شاشة)، viewer (26 من 27 شاشة)
- **الإجمالي:** 11750 طلب (19.5/ثانية)، منهم 2297 كتابة · **الأخطاء:** 0 (0%) · **النتيجة:** ✅ ناجح

| المجموعة | الطلبات | الأخطاء | p50 | p95 | p99 | الأقصى | الهدف p95 | النتيجة |
|---|---|---|---|---|---|---|---|---|
| screen | 6102 | 0 | 11 | 40 | 100 | 163 | < 1000 | ✅ |
| save | 2297 | 0 | 29 | 77 | 164 | 237 | < 1000 | ✅ |
| dashboard | 221 | 0 | 144 | 227 | 282 | 299 | < 2000 | ✅ |
| report | 3130 | 0 | 25 | 68 | 138 | 234 | < 2000 | ✅ |

| الـ endpoint | الطلبات | الأخطاء | p50 | p95 | الأقصى |
|---|---|---|---|---|---|
| approvals.inbox | 570 | 0 | 7 | 36 | 132 |
| dailies.grid | 322 | 0 | 11 | 33 | 160 |
| dailies.list | 298 | 0 | 9 | 41 | 155 |
| dashboard | 221 | 0 | 144 | 227 | 299 |
| dues | 232 | 0 | 16 | 38 | 115 |
| employees | 323 | 0 | 13 | 52 | 163 |
| equipment | 302 | 0 | 11 | 49 | 153 |
| equipment.daily | 277 | 0 | 9 | 33 | 139 |
| field-items | 212 | 0 | 13 | 29 | 119 |
| leaves | 115 | 0 | 9 | 51 | 119 |
| notifications | 651 | 0 | 7 | 34 | 121 |
| project-cost | 610 | 0 | 21 | 44 | 154 |
| projects | 630 | 0 | 9 | 47 | 138 |
| reports.equipment | 309 | 0 | 12 | 48 | 173 |
| reports.finance | 189 | 0 | 55 | 110 | 234 |
| reports.labor | 295 | 0 | 22 | 58 | 159 |
| reports.projects | 640 | 0 | 29 | 60 | 184 |
| reports.suppliers | 351 | 0 | 39 | 73 | 176 |
| reports.warehouses | 347 | 0 | 24 | 71 | 209 |
| save.daily | 651 | 0 | 26 | 82 | 215 |
| save.fieldItem | 475 | 0 | 26 | 71 | 237 |
| save.invoice | 331 | 0 | 38 | 71 | 178 |
| save.payment | 353 | 0 | 29 | 78 | 227 |
| save.transfer | 487 | 0 | 29 | 80 | 229 |
| stock-adjustments | 333 | 0 | 7 | 32 | 118 |
| supplier-balances | 389 | 0 | 16 | 44 | 178 |
| supplier-invoices | 392 | 0 | 20 | 51 | 139 |
| supplier-payments | 363 | 0 | 15 | 46 | 146 |
| suppliers | 394 | 0 | 11 | 41 | 131 |
| warehouses | 376 | 0 | 17 | 42 | 123 |
| workers | 312 | 0 | 13 | 44 | 120 |
