#!/usr/bin/env node
// استعادة ملف النسخة اليدوية (.mbbak) اللي بينزل من «حالة النظام والنسخ الاحتياطي».
//
//   BACKUP_FILE_PASSWORD=...  node tools/ops/restore-backup-file.js --file <نسخة.mbbak> --db <postgres://...قاعدة-جديدة>
//   BACKUP_FILE_PASSWORD=...  node tools/ops/restore-backup-file.js --file <نسخة.mbbak> --check      ← فحص الملف بس، من غير أي كتابة
//
// القاعدة الهدف: جديدة، ومتطبّق عليها نفس الـ migrations (npm run migration:run)، ومفيهاش ولا مستخدم. أي قاعدة فيها شغل بترفض.
// المستخدم المتصل لازم يكون صاحب القاعدة (superuser): الاستعادة بتوقف الـ triggers في جلستها بس.
// كل الكتابة في معاملة واحدة: ملف ناقص أو متعدّل أو كلمة مرور غلط = مفيش أي حاجة بتتكتب.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { pipeline } = require('stream');
const { StringDecoder } = require('string_decoder');
const { Client } = require(path.resolve(__dirname, '../../server/node_modules/pg'));

const MAGIC = Buffer.from('MBBACKUP1');
const HEAD = MAGIC.length + 16 + 12;
const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
const fail = (m) => { throw new Error(m); };

function open(file, password) {
  const size = fs.statSync(file).size;
  if (size < HEAD + 16) fail('الملف مش نسخة من البرنامج');
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(HEAD), tag = Buffer.alloc(16);
  fs.readSync(fd, head, 0, HEAD, 0); fs.readSync(fd, tag, 0, 16, size - 16); fs.closeSync(fd);
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) fail('الملف مش نسخة من البرنامج');
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(password.normalize('NFC'), head.subarray(MAGIC.length, MAGIC.length + 16), 32), head.subarray(MAGIC.length + 16));
  d.setAuthTag(tag);
  return { src: fs.createReadStream(file, { start: HEAD, end: size - 17, highWaterMark: 1 << 20 }), d };
}

/** فحص الملف كله (كلمة المرور والبصمة) قبل أي كتابة */
async function verify(file, password) {
  const { src, d } = open(file, password);
  try { for await (const c of src) d.update(c); d.final(); } catch { fail('كلمة المرور غلط أو الملف ناقص أو متعدّل'); }
}

/** سطور الملف بعد فك التشفير والضغط. القراية بتبدأ مع أول سطر بيتطلب، فمفيش سطر بيضيع وإحنا بنتصل بالقاعدة، وأي خطأ في القراية بيوقف الاستعادة */
async function* linesOf(file, password) {
  const { src, d } = open(file, password), gz = zlib.createGunzip(), dec = new StringDecoder('utf8');
  pipeline(src, d, gz, () => undefined);
  let rest = [];
  for await (const chunk of gz) {
    const parts = dec.write(chunk).split('\n');
    rest.push(parts[0]);
    if (parts.length === 1) continue;
    yield rest.join('');
    for (let i = 1; i < parts.length - 1; i++) yield parts[i];
    rest = [parts[parts.length - 1]];
  }
  const last = rest.join('') + dec.end();
  if (last) yield last;
}

async function run({ file, password, db, check, log = console.log }) {
  if (!password) fail('كلمة مرور الملف في BACKUP_FILE_PASSWORD');
  await verify(file, password);
  const c = check ? null : new Client({ connectionString: db });
  let header, table, end; const got = {};
  if (c) await c.connect();
  try {
    if (c) { await c.query('BEGIN'); await c.query(`SET LOCAL session_replication_role = 'replica'`); await c.query(`SET LOCAL TimeZone = 'UTC'`); }
    let batch = [], bytes = 0;
    const flush = async () => {
      if (!batch.length) return;
      if (c) {
        const cols = table.columns;
        await c.query(`INSERT INTO ${q(table.table)} (${cols.map((x) => q(x.name)).join(', ')}) OVERRIDING SYSTEM VALUE SELECT ${cols.map((x, i) => `(r->>${i})::${x.type}`).join(', ')} FROM json_array_elements($1::json) AS r`, [`[${batch.join(',')}]`]);
      }
      got[table.table] += batch.length; batch = []; bytes = 0;
    };
    for await (const l of linesOf(file, password)) {
      if (!l) continue;
      if (l[0] === '[') { batch.push(l); bytes += l.length; if (batch.length >= 500 || bytes > 8e6) await flush(); continue; }
      if (table) await flush();
      const j = JSON.parse(l);
      if (j.format) {
        header = j; if (j.format !== 1) fail('إصدار ملف النسخة مش مدعوم');
        if (!c) continue;
        const have = (await c.query('SELECT name FROM typeorm_migrations ORDER BY id').catch(() => fail('القاعدة الهدف من غير migrations — شغّل npm run migration:run عليها الأول'))).rows.map((r) => r.name);
        if (JSON.stringify(have) !== JSON.stringify(j.migrations)) fail('إصدار القاعدة الهدف غير إصدار النسخة — استخدم نفس إصدار البرنامج اللي النسخة اتعملت بيه');
        if (Number((await c.query('SELECT count(*) AS n FROM users')).rows[0].n)) fail('القاعدة الهدف فيها مستخدمين — الاستعادة على قاعدة جديدة بس');
        const all = (await c.query(`SELECT r.relname AS n FROM pg_class r JOIN pg_namespace s ON s.oid = r.relnamespace WHERE s.nspname = 'public' AND r.relkind = 'r' AND r.relname NOT IN ('typeorm_migrations', 'typeorm_metadata')`)).rows.map((r) => q(r.n));
        await c.query(`TRUNCATE ${all.join(', ')}`);
      } else if (j.table) { table = j; got[j.table] = 0; } else if (j.end) end = j;
    }
    if (!header || !end) fail('الملف ناقص');
    for (const [t, n] of Object.entries(end.rows)) if (got[t] !== n) fail(`عدد صفوف ${t} مش مطابق`);
    if (c) {
      for (const s of end.sequences) await c.query('SELECT setval($1::regclass, $2::bigint, $3)', [`public.${q(s.name)}`, s.last, s.called]);
      await c.query('COMMIT');
    }
    const rows = Object.values(got).reduce((a, b) => a + b, 0);
    log(`${check ? 'الملف سليم' : 'الاستعادة تمت'}: ${Object.keys(got).length} جدول، ${rows} صف، من نسخة ${header.createdAt}`);
    return { tables: Object.keys(got).length, rows, createdAt: header.createdAt };
  } catch (e) { if (c) await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { if (c) await c.end(); }
}

module.exports = { run };
if (require.main === module) {
  const a = process.argv.slice(2), val = (k) => { const i = a.indexOf(k); return i < 0 ? undefined : a[i + 1]; };
  const file = val('--file'), db = val('--db'), check = a.includes('--check');
  if (!file || (!db && !check)) { console.error('usage: BACKUP_FILE_PASSWORD=... node restore-backup-file.js --file <x.mbbak> (--db <postgres://...> | --check)'); process.exit(2); }
  run({ file, password: process.env.BACKUP_FILE_PASSWORD, db, check }).catch((e) => { console.error(e.message); process.exit(1); });
}
