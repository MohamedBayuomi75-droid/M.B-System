// المرحلة 12 (الحزمة 12.1 — DEC-0152): قدرات الديسكتوب (Electron main) اللي ماكانش ليها اختبار (TRACEABILITY_MATRIX §3).
// البرنامج الديسكتوب هو اللي شغّال لحد التشغيل الفعلي، فسلوكه بيتثبّت هنا زي ما هو (مفيش تعديل في الكود).
// Node بس، وبنحاكي electron (زي tools/test-security.js). كل الملفات في مجلد مؤقت، ومفيش بيانات حقيقية.
//   loadData / saveDataSync / snapshotData / backupNow          (src/main/storage.js)
//   saveAttachmentBuffer / readAttachmentDataUrl / deleteAttachment / cleanupOrphans / scanWindows  (src/main/attachments.js)
//   getAppVersion                                                (src/main/updater.js)
//   safetyBackup / scanAttachment: الواجهة بتناديهم ومش متعرّفين في preload — بنثبّت إن الواجهة بتتعامل مع غيابهم بأمان
// التشغيل: node tests-desktop/desktop-main.js
'use strict';
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');

const PROJ = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-desktop-test-'));
let pass = 0, fail = 0;
function T(name, cond, detail) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); } }

/* ---- electron stub ---- */
const handlers = {}, listeners = {};
const noop = () => {};
const electronStub = new Proxy({
  app: new Proxy({ getPath: () => TMP, getVersion: () => '9.8.7', getName: () => 'unified-system', isPackaged: false, on: noop, whenReady: () => Promise.resolve(), setPath: noop },
    { get: (t, k) => (k in t ? t[k] : noop) }),
  ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; }, on: (ch, fn) => { listeners[ch] = fn; } },
  dialog: { showOpenDialog: async () => ({ canceled: true }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 0 }) },
  shell: { openPath: async () => '', openExternal: noop },
}, { get: (t, k) => (k in t ? t[k] : new Proxy({}, { get: () => noop })) });
const origLoad = Module._load;
Module._load = function (req) { if (req === 'electron') return electronStub; return origLoad.apply(this, arguments); };

const old = (p, ms) => { const t = (Date.now() - ms) / 1000; fs.utimesSync(p, t, t); };

(async () => {
  const storage = require(PROJ + '/src/main/storage.js');
  require(PROJ + '/src/main/attachments.js');
  require(PROJ + '/src/main/updater.js');
  const DATA_FILE = path.join(storage.getDataDir(), 'data.json');
  const BACKUPS = path.join(storage.getDataDir(), 'backups-تلقائية');
  const ATT = storage.getAttachDir();

  console.log('[1] loadData / saveDataSync (data:load, data:save, data:saveSync)');
  T('loadData: no file yet → null', (await handlers['data:load']()) === null);
  const ev = {}; listeners['data:saveSync'](ev, { projects: [{ id: 'p1', name: 'مشروع تجريبي' }], v: 1 });
  T('saveDataSync: writes the file and returns ok', ev.returnValue && ev.returnValue.ok === true && JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')).v === 1, ev.returnValue);
  T('loadData: returns what was saved', (await handlers['data:load']()).projects[0].id === 'p1');
  const evBad = {}; listeners['data:saveSync'](evBad, [1, 2]);
  T('saveDataSync: rejects an array (file untouched)', evBad.returnValue.ok === false && JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')).v === 1, evBad.returnValue);
  const evBad2 = {}; listeners['data:saveSync'](evBad2, null);
  T('saveDataSync: rejects null', evBad2.returnValue.ok === false);
  T('save: daily dated backup kept in the backups folder', fs.readdirSync(BACKUPS).some((f) => /^backup-\d{4}-\d\d-\d\d\.json$/.test(f)));
  const r2 = await handlers['data:save']({}, { v: 2 });
  T('save (queued): ok, and the previous good copy kept as .prev', r2.ok === true && JSON.parse(fs.readFileSync(DATA_FILE + '.prev', 'utf8')).v === 1);
  fs.writeFileSync(DATA_FILE, '{ broken json');
  const rec = await handlers['data:load']();
  T('loadData: corrupt file → recovers the last good copy (.prev)', rec && rec.v === 1, rec);
  T('loadData: the corrupt file is kept aside (not overwritten)', fs.readdirSync(storage.getDataDir()).some((f) => f.startsWith('data.json.corrupt-')));
  fs.writeFileSync(DATA_FILE, '{ broken'); fs.unlinkSync(DATA_FILE + '.prev');
  const rec2 = await handlers['data:load']();
  T('loadData: corrupt and no .prev → newest dated backup', rec2 && rec2.v === 2, rec2);
  await handlers['data:save']({}, { v: 3 });

  console.log('[2] snapshotData (data:snapshot)');
  const s1 = await handlers['data:snapshot']({}, { label: '../wipe all' });
  T('snapshotData: copy named before-<safe label>-<time>.json in the backups folder', s1.ok && /before-___wipe_all-.*\.json$/.test(path.basename(s1.path)) && path.dirname(s1.path) === BACKUPS, s1);
  T('snapshotData: the copy equals the current data', JSON.parse(fs.readFileSync(s1.path, 'utf8')).v === 3);
  for (let i = 0; i < 12; i++) { await handlers['data:snapshot']({}, { label: 'n' + i }); await new Promise((r) => setTimeout(r, 2)); }
  T('snapshotData: at most 10 safety copies kept', fs.readdirSync(BACKUPS).filter((f) => f.startsWith('before-')).length === 10);
  T('snapshotData: daily backups not touched by the rotation', fs.readdirSync(BACKUPS).some((f) => /^backup-/.test(f)));

  console.log('[3] backupNow (backup:runNow)');
  const b0 = await handlers['backup:runNow']();
  T('backupNow: no extra place chosen → clear error', b0.ok === false && /مكان إضافي/.test(b0.error), b0);
  const EXTRA = path.join(TMP, 'usb-drive');
  fs.writeFileSync(path.join(storage.APP_CONFIG_DIR, 'backup-extra.json'), JSON.stringify({ dir: EXTRA }));
  const b1 = await handlers['backup:runNow']();
  T('backupNow: copies the current data to the extra place', b1.ok && fs.existsSync(b1.path) && JSON.parse(fs.readFileSync(b1.path, 'utf8')).v === 3, b1);
  T('backupNow: no temp copy left in the backups folder', !fs.readdirSync(BACKUPS).some((f) => /^backup-\d{4}-\d\d-\d\d_\d{4}\.json$/.test(f)));
  fs.writeFileSync(path.join(storage.APP_CONFIG_DIR, 'backup-extra.json'), JSON.stringify({ dir: path.join(DATA_FILE, 'not-a-dir') }));
  const b2 = await handlers['backup:runNow']();
  T('backupNow: unwritable place → error, nothing crashes', b2.ok === false && !!b2.error, b2);
  fs.unlinkSync(path.join(storage.APP_CONFIG_DIR, 'backup-extra.json'));

  console.log('[4] saveAttachmentBuffer (attachment:saveBuffer)');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const a1 = await handlers['attachment:saveBuffer']({}, { ownerId: '../../etc', fileName: 'scan.png', base64: 'data:image/png;base64,' + png.toString('base64'), mime: 'image/png' });
  T('saveAttachmentBuffer: saved inside the attachments folder (owner id cannot escape it)', a1.ok && path.dirname(path.dirname(a1.file.path)) === ATT && path.resolve(a1.file.path) === a1.file.path, a1);
  T('saveAttachmentBuffer: data URL prefix stripped, bytes identical', a1.ok && fs.readFileSync(a1.file.path).equals(png));
  T('saveAttachmentBuffer: record has id, name, storedName, type, addedAt', a1.ok && /^att_/.test(a1.file.id) && a1.file.type === 'png' && !!a1.file.addedAt && a1.file.storedName === path.basename(a1.file.path));
  const p1 = await handlers['attachment:saveBuffer']({}, { ownerId: 'w1', base64: png.toString('base64'), mime: 'application/pdf', preferredName: 'بطاقة رقم قومي' });
  const p2 = await handlers['attachment:saveBuffer']({}, { ownerId: 'w1', base64: png.toString('base64'), mime: 'application/pdf', preferredName: 'بطاقة رقم قومي' });
  T('saveAttachmentBuffer: preferred name used (spaces → _), extension from mime', p1.ok && p1.file.name === 'بطاقة_رقم_قومي.pdf', p1.file);
  T('saveAttachmentBuffer: same name again → a new file, the first one kept', p2.ok && p2.file.path !== p1.file.path && fs.existsSync(p1.file.path) && fs.existsSync(p2.file.path));
  const j1 = await handlers['attachment:saveBuffer']({}, { ownerId: 'w2', base64: 'AAAA' });
  T('saveAttachmentBuffer: no name / mime → .jpg', j1.ok && j1.file.type === 'jpg');

  console.log('[5] readAttachmentDataUrl (attachment:readDataUrl)');
  const r1 = await handlers['attachment:readDataUrl']({}, a1.file.path);
  T('readAttachmentDataUrl: data URL with the mime from the extension', r1.ok && r1.mime === 'image/png' && r1.dataUrl === 'data:image/png;base64,' + png.toString('base64'));
  const noExt = path.join(ATT, 'w1', 'noext'); fs.writeFileSync(noExt, Buffer.from('%PDF-1.4 x'));
  T('readAttachmentDataUrl: no extension → type from the content (PDF)', (await handlers['attachment:readDataUrl']({}, noExt)).mime === 'application/pdf');
  const moved = path.join('/old/data/attachments', 'w1', path.basename(p1.file.path));
  T('readAttachmentDataUrl: old path after moving the data folder → found in the current folder', (await handlers['attachment:readDataUrl']({}, moved)).ok === true);
  const miss = await handlers['attachment:readDataUrl']({}, path.join(ATT, 'w1', 'nothing.png'));
  T('readAttachmentDataUrl: missing file → error', miss.ok === false && /غير موجود/.test(miss.error));
  const big = path.join(ATT, 'w1', 'big.bin'); fs.writeFileSync(big, Buffer.alloc(15 * 1024 * 1024 + 1));
  T('readAttachmentDataUrl: over 15 MB → refused', (await handlers['attachment:readDataUrl']({}, big)).ok === false);
  fs.unlinkSync(big);

  console.log('[6] deleteAttachment (attachment:delete)');
  const outside = path.join(TMP, 'outside.txt'); fs.writeFileSync(outside, 'keep');
  const d1 = await handlers['attachment:delete']({}, { filePath: outside });
  T('deleteAttachment: a file outside the attachments folder is never deleted', d1.ok && fs.existsSync(outside));
  const d2 = await handlers['attachment:delete']({}, { filePath: p2.file.path });
  T('deleteAttachment: deletes a file inside the attachments folder', d2.ok && !fs.existsSync(p2.file.path));
  T('deleteAttachment: missing file → ok (nothing to do)', (await handlers['attachment:delete']({}, { filePath: path.join(ATT, 'zz', 'none') })).ok === true);

  console.log('[7] cleanupOrphans (storage:cleanupOrphans)');
  const orphan = path.join(ATT, 'gone-person', 'old.jpg'); fs.mkdirSync(path.dirname(orphan), { recursive: true }); fs.writeFileSync(orphan, 'x'); old(orphan, 10 * 60000);
  const young = path.join(ATT, 'gone-person2', 'new.jpg'); fs.mkdirSync(path.dirname(young), { recursive: true }); fs.writeFileSync(young, 'x');
  old(a1.file.path, 10 * 60000); old(p1.file.path, 10 * 60000); old(noExt, 10 * 60000);
  const scanTmp = path.join(TMP, 'mb-scan-1.bmp'); fs.writeFileSync(scanTmp, 'x'); old(scanTmp, 5 * 60000);
  const c = await handlers['storage:cleanupOrphans']({}, { referencedPaths: [a1.file.path, p1.file.path, noExt] });
  T('cleanupOrphans: an old unreferenced file is removed (and its empty folder)', c.ok && !fs.existsSync(orphan) && !fs.existsSync(path.dirname(orphan)), c);
  T('cleanupOrphans: referenced files are kept', fs.existsSync(a1.file.path) && fs.existsSync(p1.file.path) && fs.existsSync(noExt));
  T('cleanupOrphans: a file younger than 2 minutes is kept (could be mid-save)', fs.existsSync(young));
  T('cleanupOrphans: old scanner temp files removed', !fs.existsSync(scanTmp) && c.tempRemoved >= 1);
  T('cleanupOrphans: data.json and backups untouched', fs.existsSync(DATA_FILE) && fs.readdirSync(BACKUPS).length > 0);
  T('cleanupOrphans: report has counts and freed bytes', c.removedFiles >= 1 && c.freedBytes >= 1 && Array.isArray(c.removedNames));

  console.log('[8] scanWindows / getAppVersion');
  if (process.platform !== 'win32') {
    const sw = await handlers['scan:windows']();
    T('scanWindows: off Windows → clear message (camera / pick a file)', sw.ok === false && /ويندوز فقط/.test(sw.error), sw);
  } else T('scanWindows: (Windows) handler registered', typeof handlers['scan:windows'] === 'function');
  const v = await handlers['app:getVersion']();
  T('getAppVersion: version from the app and packaged flag', v.ok === true && v.version === '9.8.7' && v.packaged === false, v);

  console.log('[9] preload: names the screens use');
  const preload = fs.readFileSync(path.join(PROJ, 'preload.js'), 'utf8');
  const exposed = (n) => new RegExp(`\\b${n}\\s*:`).test(preload);
  for (const n of ['loadData', 'saveDataSync', 'snapshotData', 'backupNow', 'saveAttachmentBuffer', 'readAttachmentDataUrl', 'deleteAttachment', 'cleanupOrphans', 'scanWindows', 'getAppVersion']) T(`preload exposes ${n}`, exposed(n));
  // safetyBackup / scanAttachment: مش متعرّفين (عيب D-0003 / D-0004 في سجل العيوب) — الواجهة لازم تتعامل مع غيابهم
  T('safetyBackup: not in preload (recorded defect)', !exposed('safetyBackup'));
  T('scanAttachment: not in preload (recorded defect)', !exposed('scanAttachment'));
  const core = fs.readFileSync(path.join(PROJ, 'renderer/core/helpers.js'), 'utf8');
  T('scanAttachment: the screen checks it exists, else falls back to picking a file', /scan && window\.desktopApi\.scanAttachment\)[\s\S]{0,200}else if\(window\.desktopApi\.pickAttachments\)/.test(core));
  const ledger = fs.readFileSync(path.join(PROJ, 'renderer/modules/ledger/helpers.js'), 'utf8');
  T('safetyBackup: guarded by an existence check', /window\.desktopApi && window\.desktopApi\.safetyBackup/.test(ledger));
  const callers = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.js') && /makeSafetyBackupNow\s*\(/.test(fs.readFileSync(p, 'utf8').replace(/async function makeSafetyBackupNow/, ''))) callers.push(p); } };
  walk(path.join(PROJ, 'renderer'));
  T('safetyBackup: its only wrapper (makeSafetyBackupNow) has no callers — the real safety copies use snapshotData', callers.length === 0, callers);

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_e) { /* ignore */ }
  console.log(`\n${fail ? '✗ FAILED' : '✓ ALL PASSED'}: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
