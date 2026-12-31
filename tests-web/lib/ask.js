// نافذة أسئلة البرنامج (AskService) بدل رسايل المتصفح: لو شاشة رجعت تستخدم confirm أو prompt، Playwright بيرفضها والاختبار بيقع
/** إجابة السؤال الجاي مرة واحدة: بتتنادى قبل الضغط من غير await */
function answer(page, text = 'سبب تجريبي') {
  return (async () => {
    await page.waitForSelector('#askBox'); if (await page.$('#askInput')) await page.fill('#askInput', text);
    await page.click('#askYes');
  })().catch((e) => console.error('  ! ask:', e.message.split('\n')[0]));
}
/** إجابة كل الأسئلة في الصفحة دي من هنا ورايح */
async function answerAll(page, text = 'سبب تجريبي') {
  const run = (t) => setInterval(() => {
    const yes = document.querySelector('#askBox #askYes'), box = document.querySelector('#askBox #askInput');
    if (!yes) return;
    if (box && !box.value) { box.value = t; box.dispatchEvent(new Event('input', { bubbles: true })); return; }
    if (!yes.disabled) yes.click();
  }, 50);
  await page.addInitScript(run, text); await page.evaluate(run, text);
}
module.exports = { answer, answerAll };
