/* eslint-disable no-console */
import 'reflect-metadata';
import { readFileSync, writeFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../database/typeorm-options';
import { finalReconcileDb } from '../cutover/final-reconcile';

/**
 * 12.8 (د-6) — جزء القاعدة في المطابقة النهائية. **قراءة بس**: الاتصال نفسه READ ONLY (أي كتابة بترفضها القاعدة).
 *   npm run final-reconcile -- --out <ملف.json برّه المستودع> [--expect <تقرير قديم.json>] [--deep] [--dir <مجلد المرفقات القديم>]
 * المخرج أعداد وبصمات بس. كود الخروج: 0 = متطابق وسليم، 1 = فيه فرق أو مشكلة، 2 = خطأ في التشغيل.
 * بيتشغّل عادةً من tools/ops/final-reconcile.js (اللي بيجمع معاه المؤشرات والمحاسبة).
 */
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };

export function readOnlyDataSource(env: NodeJS.ProcessEnv = process.env): DataSource {
  const o = buildDataSourceOptions(env);
  return new DataSource({ ...o, applicationName: 'final-reconcile', migrations: [], subscribers: [], extra: { options: '-c default_transaction_read_only=on' } } as typeof o);
}

async function main() {
  const out = arg('out');
  if (!out) throw new Error('--out مطلوب (ملف JSON برّه المستودع)');
  const exp = arg('expect');
  const ds = readOnlyDataSource();
  await ds.initialize();
  try {
    const r = await finalReconcileDb(ds, { expect: exp ? JSON.parse(readFileSync(exp, 'utf8')) : undefined, deep: process.argv.includes('--deep'), attachmentsDir: arg('dir') });
    writeFileSync(out, JSON.stringify(r, null, 2));
    console.log(`${r.ok ? '✓' : '✗'} القاعدة: ${r.modules.length} موديول، ${r.legacy.count} سجل بالشكل القديم، المرفقات ${r.attachments.ok ? 'سليمة' : 'فيها مشكلة'}${r.compare ? `، المقارنة: ${r.compare.matched} متطابق و${r.compare.mismatches.length} فرق` : ''}`);
    process.exitCode = r.ok ? 0 : 1;
  } finally { await ds.destroy(); }
}
if (require.main === module) main().catch((e) => { console.error('✗', e instanceof Error ? e.message : e); process.exit(2); });
