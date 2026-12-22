// مسار المشروع التفاعلي (backlog #14) من صفحة تفاصيل المشروع: البوابة، التخطي، رفض/قبول المناقصة، التعارض، الإتمام لحد «مكتمل».
// التشغيل: node tests-web/project-path-e2e.js (build للسيرفر والواجهة + PostgreSQL). بيانات تجريبية بس.
'use strict';
const path = require('path');
const { openWebApp } = require(path.join(__dirname, 'lib/harness'));
const { baseUser, eq, ok, summary } = require(path.join(__dirname, 'lib/lib'));
(async () => {
  const seed = { users: [baseUser], schemaVersion: 9 };
  const { browser, page, base: url, errors } = await openWebApp(seed);
  await page.emulateMedia({ reducedMotion: 'reduce' }); // نبضة المرحلة الحالية بتخلّي الزرار «مش ثابت» للضغط
  const settle = (ms = 400) => page.waitForTimeout(ms);
  // الصفحة بتجدّد التوكن بعد ما تفتح: استنى شبكتها تهدا قبل ما ناخده (وإلا البذر بيرجّع 401 على جهاز محمّل)
  await page.waitForLoadState('networkidle'); await settle(800);
  let tok = await page.evaluate(() => WebSession.token());
  page.on('request', (r) => { const h = r.headers().authorization; if (h && !r.headers()['x-e2e'] && /\/api\//.test(r.url()) && h.startsWith('Bearer ')) tok = h.slice(7); });
  const api = (m, u, body) => page.evaluate(async ([m, u, body, tok]) => {
    const res = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await res.json(); } catch (e) { /* */ } return { status: res.status, body: j };
  }, [m, u, body || null, tok]);
  eq((await api('POST', '/api/sync', { changes: [{ collection: 'projects', id: 'pt1', op: 'upsert', baseRev: 0, set: { id: 'pt1', code: 'PRJ-001', name: 'مشروع المسار', status: 'الدراسة والتخطيط' } }] })).status, 200, 'بذر المشروع');
  page.on('dialog', (d) => { if (d.type() === 'prompt') void d.accept('سبب تجريبي'); else void d.accept(); });

  console.log('[#14] المسار من صفحة تفاصيل المشروع (زرار 🧭 اتشال من القايمة)');
  await page.goto(url + '/app/projects'); await page.waitForSelector('.btn-view-proj', { timeout: 20000 });
  eq(await page.$$eval('.btn-path-proj', (x) => x.length), 0, 'مفيش زرار مسار برّه');
  await page.click('.btn-view-proj'); await page.waitForSelector('#pdSteps .pd-step', { timeout: 20000 });
  const view = async () => (await api('GET', '/api/v1/projects/pt1/path')).body;
  const flat = (v) => v.stages.flatMap((x) => x.steps);
  /** ينفّذ ضغطة ويستنى رد إجراء المسار */
  const act = async (fn) => { const [r] = await Promise.all([page.waitForResponse((x) => /\/projects\/pt1\/path$/.test(x.url()) && x.request().method() === 'POST'), fn()]); await settle(250); return r.status(); };
  const stageBtn = (k) => page.click('.pd-stage[data-stage="' + k + '"]');
  ok(/الدراسة/.test(await page.textContent('#pdStatus')), 'المرحلة الحالية = الدراسة');

  console.log('[المسار] المطلوب دلوقتي، والاستحقاق، ومكان الخط');
  const inView = () => page.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 400));
    const k = document.querySelector('.ppt2-step.is-current')?.getAttribute('data-step') || '';
    const box = document.querySelector('.ppt-scroll').getBoundingClientRect(), n = document.querySelector('.ppt-node-step[data-step="' + k + '"]');
    if (!n) return null;
    const r = n.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right;
  });
  eq(await page.$$eval('#pdNeeds', (x) => x.length), 0, 'مفيش صندوق منفصل');
  const card = (k) => page.textContent('.pd-step[data-step="' + k + '"]');
  const curKey = (await view()).stepKey;
  ok(/مطلوب قبل الإتمام: مستند/.test(await card(curKey)), 'التنبيه جوه كارت الخطوة الحالية');
  ok(/تجهيز المستندات/.test(await card(curKey)), 'المطلوب قبل المرحلة الجاية على الكارت');
  eq(await page.$$eval('.ppt2-step .pd-alert', (x) => x.length), 3, 'تنبيه على كل خطوة ناقصة');
  const rev0 = (await view()).rev;
  await page.click('.pd-step[data-step="' + curKey + '"] .pd-complete'); await page.waitForSelector('#stepModal');
  ok(/ارفع مستند «/.test(await page.textContent('#stError')), 'إتمام من غير مستند بيفتح الرفع');
  eq((await view()).rev, rev0, 'ومفيش حاجة اتغيّرت');
  eq((await api('POST', '/api/v1/projects/pt1/path', { rev: rev0, action: 'complete', stepKey: curKey })).status, 400, 'والسيرفر بيرفض');
  await page.click('#stepModal .modal-close'); await settle(500);
  eq(await page.$$eval('.pd-need', (x) => x.length), 2, 'الخطوتين الباقيين في المرحلة');
  await page.click('.pd-need >> nth=0'); await page.waitForSelector('#stepModal');
  await page.fill('#stDue', '2026-01-01'); await act(() => page.click('#stSave'));
  ok(/متأخرة/.test(await page.textContent('#pdSteps')), 'تنبيه التأخير');
  eq(await page.$$eval('.pd-due', (x) => x.length), 1, 'الاستحقاق على الكارت');
  eq(await page.$$eval('.pd-late', (x) => x.length), 1, 'تنبيه التأخير على كارت الخطوة نفسها');
  eq(await page.$$eval('#pdSteps .pd-step[data-status="late"]', (x) => x.length), 1, 'الخطوة متأخرة');

  console.log('[المسار] الخطوة في «مهامي»، والمشروع المقفول');
  const admin = (await api('GET', '/api/v1/my-tasks')).body.me.name;
  eq((await api('POST', '/api/v1/projects/pt1/path', { rev: (await view()).rev, action: 'data', stepKey: 'boq', data: { responsible: admin } })).status, 201, 'تعيين المسؤول');
  eq((await api('POST', '/api/sync', { changes: [{ collection: 'projects', id: 'pt2', op: 'upsert', baseRev: 0, set: { id: 'pt2', code: 'PRJ-002', name: 'مشروع متقدم', status: 'التنفيذ والمتابعة' } }] })).status, 200, 'بذر مشروع متقدم');
  await page.goto(url + '/app/my-tasks'); await page.waitForSelector('.task-item[data-id="pt1:boq"]', { timeout: 20000 });
  ok(/المقايسة — مشروع المسار/.test(await page.textContent('.task-item[data-id="pt1:boq"]')), 'الخطوة ظاهرة في مهامي');
  await page.click('.task-item[data-id="pt1:boq"] a'); await page.waitForSelector('#pdSteps .pd-step', { timeout: 20000 });
  ok(/\/projects\/pt1/.test(page.url()), 'اللينك بيفتح المشروع');
  await page.goto(url + '/app/projects/pt2'); await page.waitForSelector('#pdBlocked', { timeout: 20000 });
  eq(await page.isDisabled('#pdAdvance'), true, 'الزر مقفول والمراحل السابقة ناقصة');
  eq(await page.$$eval('.pd-blocked', (x) => x.length), 4, 'المراحل الناقصة');
  await page.goto(url + '/app/projects/pt1'); await page.waitForSelector('#pdSteps .pd-step', { timeout: 20000 });

  console.log('[المسار] المدير بيحدد مدة ومسؤول كل خطوة');
  await page.click('#pdStepSettings'); await page.waitForSelector('#stepSettingsModal .ss-row');
  await page.fill('.ss-row[data-step="buy_tender_book"] .ss-days', '9');
  await page.fill('.ss-row[data-step="buy_tender_book"] .ss-resp', admin);
  await page.click('#ssSave'); await page.waitForSelector('#stepSettingsModal', { state: 'detached' });
  eq((await api('GET', '/api/v1/projects/step-settings')).body.stages[0].steps[2].days, 9, 'المدة اتحفظت');
  eq(flat(await view()).find((x) => x.key === 'buy_tender_book').dueDays, 9, 'والمسار شايفها');

  // مستند لكل خطوة (شرط الإتمام) — من غير الأولانية اللي هنرفعها من الشاشة
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const upload = (key) => page.evaluate(async ([key, b64, tok]) => {
    const fd = new FormData(); fd.append('file', new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }), 'doc.png');
    return (await fetch('/api/attachments?collection=project-steps&recordId=' + encodeURIComponent('pt1:' + key), { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'x-e2e': '1' }, body: fd })).status;
  }, [key, png.toString('base64'), tok]);
  await page.click('.pd-step[data-step="' + curKey + '"] .pd-complete'); await page.waitForSelector('#stepModal');
  await page.setInputFiles('#attUpload', { name: 'مستند.png', mimeType: 'image/png', buffer: png }); await page.waitForSelector('#attList li[data-id]');
  eq(await act(() => page.click('#stDone')), 201, 'إتمام بعد رفع المستند');
  await page.waitForSelector('#stepModal', { state: 'detached' });
  let uploaded = 0;
  for (const x of flat(await view())) if (x.key !== curKey) { if (await upload(x.key) === 201) uploaded++; }
  ok(uploaded > 20, 'رفع مستندات باقي الخطوات');
  await page.reload(); await page.waitForSelector('#pdSteps .pd-step');

  console.log('[المسار] اعتماد المدير: غيره بيرفع والمدير بيعتمد أو يرجّع');
  eq((await api('POST', '/api/users', { username: 'wp_eng', password: 'Data#User#2026', name: 'مهندس المسار', role: 'custom', editData: true, pages: [{ page: 'projects', view: true, add: false, edit: true, delete: false }] })).status, 201, 'مستخدم بصلاحية تعديل المشاريع');
  // من برّه المتصفح (Node): تسجيل دخول المهندس من الصفحة كان هيبدّل جلسة المدير بالكوكي
  const engTok = (await (await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, body: JSON.stringify({ username: 'wp_eng', password: 'Data#User#2026' }) })).json()).accessToken;
  const submit = async () => (await fetch(url + '/api/v1/projects/pt1/path', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + engTok }, body: JSON.stringify({ rev: (await view()).rev, action: 'complete', stepKey: 'buy_tender_book' }) })).status;
  eq(await submit(), 201, 'المهندس رفع الخطوة للاعتماد');
  await page.reload(); await page.waitForSelector('#pdSteps .pd-step');
  await page.click('.pd-stage[data-stage="study"]'); await settle(300);
  ok(/مستنية اعتماد المدير/.test(await page.textContent('.pd-step[data-step="buy_tender_book"]')), 'الكارت بيقول مستنية الاعتماد');
  ok(/مستنية اعتمادك/.test(await page.textContent('#pdWaiting')), 'عدّاد المدير');
  await act(() => page.click('.pd-step[data-step="buy_tender_book"] .pd-return')); await settle(300);
  ok(/المدير رجّعها/.test(await page.textContent('.pd-step[data-step="buy_tender_book"]')), 'الإرجاع بسبب');
  eq(await submit(), 201, 'المهندس رفعها تاني');
  await page.reload(); await page.waitForSelector('#pdSteps .pd-step'); await page.click('.pd-stage[data-stage="study"]'); await settle(300);
  eq(await act(() => page.click('.pd-step[data-step="buy_tender_book"] .pd-approve')), 201, 'المدير اعتمد');
  eq(flat(await view()).find((x) => x.key === 'buy_tender_book').status, 'done', 'الخطوة اتقفلت');

  console.log('[المسار] تخطي المهندس مستنّي اعتماد المدير');
  const skipByEng = async () => (await fetch(url + '/api/v1/projects/pt1/path', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + engTok }, body: JSON.stringify({ rev: (await view()).rev, action: 'skip', stepKey: 'tech_envelopes', reason: 'مش مطلوب' }) })).status;
  eq(await skipByEng(), 201, 'المهندس طلب تخطي');
  await page.reload(); await page.waitForSelector('#pdSteps .pd-step'); await page.click('.pd-stage[data-stage="docs"]'); await settle(300);
  ok(/تخطي مستني اعتماد المدير/.test(await page.textContent('.pd-step[data-step="tech_envelopes"]')), 'الكارت بيقول التخطي مستني الاعتماد');
  eq(flat(await view()).find((x) => x.key === 'tech_envelopes').status, 'review', 'والخطوة لسه مش متخطاة');
  ok(/اعتماد التخطي/.test(await page.textContent('.pd-step[data-step="tech_envelopes"] .pd-approve')), 'زرار اعتماد التخطي');
  eq(await act(() => page.click('.pd-step[data-step="tech_envelopes"] .pd-approve')), 201, 'المدير اعتمد التخطي');
  eq(flat(await view()).find((x) => x.key === 'tech_envelopes').status, 'skipped', 'الخطوة اتخطت');
  // تخطي مرحلة كاملة من المهندس واعتمادها مرة واحدة
  eq((await fetch(url + '/api/v1/projects/pt1/path', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + engTok }, body: JSON.stringify({ rev: (await view()).rev, action: 'skipStage', stageKey: 'docs', reason: 'مرحلة مش مطلوبة' }) })).status, 201, 'المهندس طلب تخطي مرحلة المستندات');
  await page.reload(); await page.waitForSelector('#pdSteps .pd-step'); await page.click('.pd-stage[data-stage="docs"]'); await settle(300);
  ok(/\(2\)/.test(await page.textContent('#pdApproveStage')), 'زرار اعتماد المرحلة بعدد الخطوات');
  eq(await act(() => page.click('#pdApproveStage')), 201, 'المدير اعتمد المرحلة كلها');
  eq(flat(await view()).filter((x) => ['initial_insurance', 'tech_envelopes', 'fin_envelopes'].includes(x.key)).map((x) => x.status), ['skipped', 'skipped', 'skipped'], 'المرحلة كلها متخطاة');
  await page.click('.pd-stage[data-stage="study"]'); await settle(300);

  console.log('[المسار] البوابة: مينفعش تتخطى المراحل الإلزامية');
  await stageBtn('contracting');
  eq(await act(() => page.click('#pdSteps .pd-step:first-child .pd-complete')), 400, 'إتمام خطوة في التعاقد قبل ما اللي قبلها يخلص = مرفوض');
  ok(/لازم تكمل أو تتخطى/.test(await page.textContent('#pdPathError')), 'رسالة السبب ظاهرة');
  await stageBtn('study'); await settle(300); eq(await page.$$eval('#pdPathError', (x) => x.length), 0, 'اختيار مرحلة بيمسح الرسالة');

  console.log('[المسار] تخطي مرحلتين ثم رفض وإعادة فتح وقبول');
  eq(await act(() => page.click('#pdSkipStage')), 201, 'تخطي الدراسة');
  await stageBtn('docs'); await settle(300); eq(await page.$$eval('#pdSkipStage', (x) => x.length), 0, 'المستندات اتخطت قبل كده بالاعتماد');
  ok((await view()).stageKey !== 'docs', 'الموضع اتنقل بعد التخطي');
  const stance = flat(await view()).find((x) => x.stance).key;
  const tender = (await view()).stages.find((x) => x.steps.some((y) => y.stance)).key;
  await stageBtn(tender);
  eq(await page.$$eval('#pdSkipStage', (x) => x.length), 0, 'مرحلة القرار ما تتخطاش');
  eq(await act(() => page.click('.pd-step[data-step="' + stance + '"] .pd-reject')), 201, 'رفض العرض');
  ok(/مرفوض/.test(await page.textContent('#pdStance')), 'شارة الرفض');
  eq((await api('GET', '/api/v1/projects/pt1')).body.status, 'ملغي', 'الحالة ملغي');
  eq(await page.$$eval('#pdAdvance', (x) => x.length), 0, 'مفيش «إتمام الخطوة الحالية» لمشروع ملغي');
  eq(await act(() => page.click('.pd-step[data-step="' + stance + '"] .pd-reopen')), 201, 'إعادة فتح');
  eq(await act(() => page.click('.pd-step[data-step="' + stance + '"] .pd-accept')), 201, 'قبول العرض');
  ok(/مقبول/.test(await page.textContent('#pdStance')), 'شارة القبول');

  eq(await inView(), true, 'الخط واقف على الخطوة الحالية');

  console.log('[المسار] تعارض: مستخدم تاني عدّل المشروع');
  eq((await api('POST', '/api/v1/projects/pt1/path', { rev: (await view()).rev, action: 'comment', stepKey: stance, note: 'من جلسة تانية' })).status, 201, 'تعديل من برّه الصفحة');
  eq(await act(() => page.click('#pdAdvance')), 409, 'أول ضغطة بترجع تعارض');
  ok(/اتعدّل/.test(await page.textContent('#pdPathError')), 'رسالة التعارض');

  console.log('[المسار] إتمام كل الخطوات لحد «مكتمل»');
  let done = false, attached = 0, noted = 0, last = '';
  for (let i = 0; i < 90 && !done; i++) {
    const v = await view();
    if (v.status === 'مكتمل') { done = true; break; }
    const cur = flat(v).find((x) => x.key === v.stepKey);
    const status = await act(() => page.click('#pdAdvance'));
    if (status === 201) { last = ''; continue; }
    const msg = await page.textContent('#pdPathError');
    if (last === cur.key + msg) throw new Error('المسار واقف عند ' + cur.label + ': ' + msg);
    last = cur.key + msg;
    await page.click('.ppt-node-step[data-step="' + cur.key + '"]'); await page.waitForSelector('#stepModal');
    if (/مرفق/.test(msg)) { await page.setInputFiles('#attUpload', { name: 'مستند.png', mimeType: 'image/png', buffer: png }); await page.waitForSelector('#attList li[data-id]'); attached++; }
    if (/ملاحظة/.test(msg)) { await page.fill('#stComment', 'ملاحظة الإتمام'); await act(() => page.click('#stAddComment')); noted++; }
    await page.click('#stepModal .modal-close'); await settle(500);
    if (!/مرفق|ملاحظة/.test(msg)) throw new Error('المسار واقف عند ' + cur.label + ': ' + msg);
  }
  ok(done, 'المشروع وصل «مكتمل» (مرفقات مطلوبة: ' + attached + '، ملاحظات: ' + noted + ')');
  await page.waitForFunction(() => document.querySelector('#pdProgress')?.textContent.trim() === '100%');
  ok(true, 'نسبة التقدم 100%');
  eq(await page.$$eval('#pdAdvance', (x) => x.length), 0, 'مفيش إتمام بعد الاكتمال');
  eq(await page.$$eval('#pdNeeds', (x) => x.length), 0, 'مفيش «مطلوب» لمشروع مكتمل');
  await page.reload(); await page.waitForSelector('#pdSteps .pd-step'); eq(await inView(), true, 'بعد التحميل الخط واقف على آخر خطوة');
  eq((await api('GET', '/api/v1/projects/pt1')).body.status, 'مكتمل', 'حالة المشروع في السيرفر');
  await page.click('#pdHistoryBtn'); await settle(300); ok((await page.$$eval('#pdHistory li', (x) => x.length)) > 20, 'السجل فيه الأحداث');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  await page.click('#pdDocs summary'); await settle(300);
  ok((await page.$$eval('#pdDocs .pd-doc', (x) => x.length)) > 20, 'مستندات المسار كلها في مكان واحد');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pdDocs .pd-doc button >> nth=0')]);
  ok(/\.png$/.test(dl.suggestedFilename()), 'تنزيل المستند');

  console.log('[#14] تحذير التسليم الابتدائي (تحذير مش منع)');
  const hc = await api('GET', '/api/v1/field-items/handover-check?projectId=pt1&step=prelim_hand');
  eq(hc.status, 200, 'handover-check شغال');
  console.log('[#2] تفضيل الأعمدة (إخفاء/إظهار + حفظ + الأصلي)');
  await page.goto(url + '/app/projects'); await page.waitForSelector('#projTable'); await settle(800);
  const nth = await page.$$eval('#projTable thead th', (x) => x.length);
  await page.click('.pt-layout'); await settle(300);
  await page.locator('.pt-col').nth(1).uncheck(); await settle(300);
  eq(await page.$$eval('#projTable thead th.col-hidden', (x) => x.length), 1, 'عمود واحد مخفي');
  eq(await page.$$eval('#projTable tbody tr:first-child td.col-hidden', (x) => x.length), 1, 'نفس العمود مخفي في الصفوف');
  await page.reload(); await page.waitForSelector('#projTable'); await settle(1500);
  eq(await page.$$eval('#projTable thead th.col-hidden', (x) => x.length), 1, 'التفضيل اتحفظ بعد إعادة التحميل');
  await page.click('.pt-layout'); await page.click('.pt-layout-reset'); await settle(300);
  eq(await page.$$eval('#projTable thead th.col-hidden', (x) => x.length), 0, 'الأصلي بيرجّع كل الأعمدة');
  ok(nth > 3, 'الجدول فيه أعمدة');
  await browser.close();
  summary(errors.filter((e) => !/status of 400/.test(e))); // 400 متوقعة في اختبار البوابة
})().catch((e) => { console.error(e); process.exit(1); });
