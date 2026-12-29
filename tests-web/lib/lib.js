let pass = 0, fail = 0; const failures = [];
function ok(cond, name, extra) { if (cond) { pass++; console.log('  ✓', name); } else { fail++; failures.push(name); console.log('  ✗', name, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); } }
function eq(a, b, name) { const A = JSON.stringify(a), B = JSON.stringify(b); ok(A === B, name, { got: a, want: b }); }
function summary(errors) { if (errors && errors.length) { console.log('JS ERRORS:', errors.slice(0, 8)); fail += 1; failures.push('js errors'); } console.log(`\n${fail ? '✗ FAILED' : '✓ ALL PASSED'}: ${pass} passed, ${fail} failed`); if (failures.length) console.log(failures); if (process.env.GITHUB_ACTIONS) for (const f of failures) console.log(`::error::${f}`); process.exit(fail ? 1 : 0); }
const baseUser = { id: 'u1', username: 'admin', name: 'المدير', role: 'admin', active: true, salt: 's', hash: 'h', mustChangePassword: false };
/**
 * الرد المتأخر من فلتر سابق: بيمسك رد أول طلب (older) لحد ما نتيجة الفلتر الأحدث (newer) تظهر، وبعدين يسيبه يوصل.
 * الشاشة (read) لازم تفضل على الأحدث. quiet: الاختيار الأحدث مابيبعتش طلب. tamper: يغيّر الرد القديم لما البيانات متقدرش تفرّق بين الفلترين.
 */
async function staleReply(page, { name, match, older, newer, read, quiet, tamper }) {
  const hit = (u) => (match instanceof RegExp ? match.test(u.pathname) : u.pathname === match);
  const look = () => (typeof read === 'function' ? read() : page.evaluate((s) => document.querySelector(s)?.innerText ?? null, read));
  const still = async () => { let was = await look(); for (let i = 0; i < 40; i++) { await page.waitForTimeout(250); const now = await look(); if (now === was) return now; was = now; } return was; };
  const signal = () => { let fire; const p = new Promise((r) => { fire = r; }); return { fire, wait: async (what) => { let t; try { return await Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${name}: ${what}`)), 30000); })]); } finally { clearTimeout(t); } } }; };
  const started = signal(), release = signal(), oldIn = signal(), newIn = signal();
  let seen = 0, oldBody = '', newBody = null;
  // الجسمين بيتقروا في Node مش من أحداث المتصفح (زي accounting-e2e): Playwright أحيانًا بيضيّعهم تحت الحمل
  const hold = async (route) => {
    const n = ++seen; if (n > 2) return route.continue();
    if (n === 1) started.fire();
    const response = await route.fetch(); let body = await response.text();
    if (n === 1) { if (tamper) body = JSON.stringify(tamper(JSON.parse(body))); oldBody = body; await release.wait('الطلب القديم ما اتسابش'); } else newBody = body;
    await route.fulfill({ response, body }); (n === 1 ? oldIn : newIn).fire();
  };
  // الـ Service Worker (ngsw) بيعدّي طلبات الصفحة من وراه، فـ page.route مابيشوفهاش: بنتخطّاه وقت الفحص بس
  const cdp = await page.context().newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await page.route(hit, hold);
  try {
    await older(); await started.wait('الطلب القديم ما اتبعتش');
    await newer(); if (!quiet) await newIn.wait('الطلب الأحدث ما وصلش');
    const want = await still();
    release.fire(); await oldIn.wait('الرد القديم ما وصلش');
    const got = await still();
    ok(got === want && oldBody !== newBody, name, got === want ? 'الردين متطابقين: الاختبار مش بيفرّق' : { got: String(got).slice(0, 160), want: String(want).slice(0, 160) });
  } finally { release.fire(); await page.unroute(hit, hold); await cdp.detach(); }
}
/** بيستنى القراءة توصل للمتوقع (الشاشة بتتحدّث بعد الضغطة بلحظة) بدل وقت ثابت، ولو ماوصلتش بيسجّل آخر قراءة */
async function soon(read, want, name, ms = 8000) {
  const W = JSON.stringify(want), until = Date.now() + ms; let got;
  do { got = await read(); if (JSON.stringify(got) === W) break; await new Promise((r) => setTimeout(r, 100)); } while (Date.now() < until);
  eq(got, want, name);
}
module.exports = { ok, eq, summary, baseUser, staleReply, soon };
