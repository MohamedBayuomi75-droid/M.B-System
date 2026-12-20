/* يولّد استثناءات «بدون أخضر» من legacy-skin.css: كل قاعدة فيها لون أخضر ثابت بتتكرر بنفس السلكتور بلون حبر/ذهب (الأخضر للدائن بس).
   التشغيل: node tools/ui/gen-no-green.js  — بيكتب بين علامتي BEGIN/END في frontend/src/styles.scss. مفيش تعديل في legacy-skin.css (مولَّد). */
const fs = require('fs'), path = require('path');
const postcss = require(path.join(__dirname, '../../frontend/node_modules/postcss'));
const SRC = path.join(__dirname, '../../frontend/src/legacy-skin.css'), OUT = path.join(__dirname, '../../frontend/src/styles.scss');
const MAP = {};
const put = (to, list) => list.forEach((c) => { MAP[c] = to; });
put('#2b2620', ['#1b4332', '#1f4d32', '#1a2e22', '#163528', '#12261c', '#24352b', '#14532d']);
put('#8f6d12', ['#2d5a3d', '#1b7a45', '#15803d', '#16a34a', '#2faa60', '#40916c']);
put('#f5ebc8', ['#e8f0ea', '#e8f5ee', '#e2f3e8', '#ecfdf5', '#f0fdf4', '#dcfce7', '#e3f4e8', '#dff1e4', '#d8f3dc', '#e7f6f2']);
put('#d8cdaf', ['#cfe0d4', '#c9d6ce', '#b7c9bc']);
put('#6b6555', ['#8a9a90', '#6b7c72', '#5c6f64', '#4d756b']);
const SKIP_SEL = /credit|payment|\.cr\b|دائن|keyframes/;
function fix(val) {
  let out = val.replace(/#[0-9a-fA-F]{6}\b/g, (m) => MAP[m.toLowerCase()] ?? m);
  out = out.replace(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/g, (m, r, g, b, a) => (+g > +r + 14 && +g > +b + 6 ? `rgba(176, 138, 46, ${a ?? 1})` : m));
  return out;
}
function ruleOut(rule) {
  if (SKIP_SEL.test(rule.selector)) return '';
  const decls = [];
  rule.walkDecls((d) => { const v = fix(d.value); if (v !== d.value) decls.push(`${d.prop}: ${v.replace(/\s*!important\s*$/, '')} !important`); });
  return decls.length ? `${rule.selector} { ${decls.join('; ')}; }` : '';
}
const root = postcss.parse(fs.readFileSync(SRC, 'utf8'));
const lines = [];
root.each((n) => {
  if (n.type === 'rule') { const r = ruleOut(n); if (r) lines.push(r); }
  else if (n.type === 'atrule' && /^(media|supports)$/.test(n.name) && !/print/.test(n.params)) {
    const inner = []; n.each((c) => { if (c.type === 'rule') { const r = ruleOut(c); if (r) inner.push('  ' + r); } });
    if (inner.length) lines.push(`@${n.name} ${n.params} {\n${inner.join('\n')}\n}`);
  }
});
const BEGIN = '/* BEGIN mb-no-green (مولَّد بـ tools/ui/gen-no-green.js — ماتعدّلوش بإيدك) */', END = '/* END mb-no-green */';
let css = fs.readFileSync(OUT, 'utf8');
const crlf = css.includes('\r\n'); css = css.replace(/\r\n/g, '\n');
const block = `${BEGIN}\n@media screen {\n${lines.join('\n')}\n}\n${END}`;
const re = new RegExp(BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s\\S]*?' + END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
css = re.test(css) ? css.replace(re, () => block) : css.trimEnd() + '\n\n' + block + '\n';
fs.writeFileSync(OUT, crlf ? css.replace(/\n/g, '\r\n') : css);
console.log('rules:', lines.length);
