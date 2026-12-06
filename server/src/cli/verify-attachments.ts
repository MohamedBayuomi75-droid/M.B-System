/* eslint-disable no-console */
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import ds from '../database/data-source';
import { verifyAttachments } from '../files/attachments-verify';

/**
 * 12.6 — التحقق من المرفقات. **قراءة بس** (مابيكتبش ولا بيعدّل حاجة في القاعدة ولا في المجلد).
 *   npm run verify-attachments                         → أعداد بس (ينفع تتحط في تقرير)
 *   npm run verify-attachments -- --deep               → + كل ملف بيعدّي فاحص الملفات تاني ونوعه زي المسجّل
 *   npm run verify-attachments -- --dir <مجلد قديم>    → + مفيش ملف على الديسك مالوش سجل، ومفيش سجل قديم ملفه مش موجود
 *   npm run verify-attachments -- --out <ملف>          → + معرّفات المرفقات اللي فيها مشكلة في ملف محلي (**برا المستودع**)
 * كود الخروج: 0 = كله سليم، 1 = فيه مشكلة، 2 = خطأ في التشغيل.
 */
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
async function main() {
  await ds.initialize();
  try {
    const r = await verifyAttachments(ds, { deep: process.argv.includes('--deep'), dir: arg('dir') });
    const { details, ...summary } = r;
    console.log(JSON.stringify({ at: new Date().toISOString(), ...summary }, null, 2));
    const out = arg('out');
    if (out) { writeFileSync(out, JSON.stringify(details, null, 2)); console.log('✓ التفاصيل (معرّفات بس) اتكتبت في ملف محلي — ماتتحطش في المستودع'); }
    process.exitCode = r.ok ? 0 : 1;
  } finally { await ds.destroy(); }
}
main().catch((e) => { console.error('✗', e instanceof Error ? e.message : e); process.exit(2); });
