import type { INestApplication } from '@nestjs/common';
import express from 'express';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const pack = promisify(gzip);
/** كود وتنسيق بس، وكل جزء من المسار اسمه مايبدأش بنقطة (فمفيش خروج بره المجلد) */
const PACKED = /^(\/[\w-][\w.-]*)+\.(js|css|svg)$/;

/** ملفات الواجهة مضغوطة (gzip) وهي رايحة للمتصفح: كل ملف بيتضغط مرة واحدة ويفضل في الذاكرة لحد ما يتغيّر */
function packedFiles(root: string): express.RequestHandler {
  const done = new Map<string, { sig: string; body: Promise<Buffer> }>();
  return async (req, res, next) => {
    if (!PACKED.test(req.path) || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    res.vary('Accept-Encoding');
    if (!req.acceptsEncodings('gzip')) return next();
    try {
      const file = path.join(root, req.path), st = await fs.promises.stat(file);
      if (!st.isFile() || st.size < 1024) return next();
      const sig = `${st.mtimeMs}|${st.size}`;
      let hit = done.get(file);
      if (hit?.sig !== sig) done.set(file, (hit = { sig, body: fs.promises.readFile(file).then((b) => pack(b)) }));
      const body = await hit.body;
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Cache-Control', NO_CACHE.test(file) ? 'no-cache' : LONG_CACHE);
      res.type(path.extname(file)).send(body);
    } catch { done.delete(path.join(root, req.path)); next(); } // مش موجود أو ما اتقراش: الطريق العادي
  };
}

const NO_CACHE = /(^|[\\/])(index\.html|ngsw\.json|ngsw-worker\.js|safety-worker\.js|worker-basic\.min\.js|manifest\.webmanifest)$/;
const LONG_CACHE = 'public, max-age=31536000, immutable';

/**
 * الواجهة الجديدة (Angular — المرحلة 4) على /app/ من نفس الأصل (نفس الكوكي والجلسة، ومفيش CORS).
 *  - ملفات بأسماء فيها بصمة (main-XXXX.js ...) ← كاش طويل؛ index.html و ngsw ← من غير كاش (التحديثات توصل فورًا).
 *  - أي مسار تحت /app/ مش ملف ← index.html (توجيه Angular).
 * المصدر: FRONTEND_DIST (افتراضي frontend/dist/frontend/browser). الجذر / بيحوّل لـ /app/ (الواجهة الوحيدة بعد إزالة الواجهة القديمة).
 */
export function mountAngularApp(app: INestApplication): string | null {
  const root = process.env.FRONTEND_DIST || path.resolve(__dirname, '../../frontend/dist/frontend/browser');
  const index = path.join(root, 'index.html');
  const http = app.getHttpAdapter().getInstance() as express.Express;
  http.get('/', (_req, res) => res.redirect(302, '/app/'));
  if (!fs.existsSync(index)) return null;
  // المتصفح بيطلب /favicon.ico تلقائي
  const icon = path.join(root, 'favicon.ico');
  http.get('/favicon.ico', (_req, res) => (fs.existsSync(icon) ? res.sendFile(icon) : res.status(204).end()));
  http.get('/app', (req, res, next) => (req.originalUrl.split('?')[0] === '/app' ? res.redirect(302, '/app/') : next()));
  http.use('/app', packedFiles(root));
  http.use('/app', express.static(root, {
    index: false, fallthrough: true,
    setHeaders: (res, file) => res.setHeader('Cache-Control', NO_CACHE.test(file) ? 'no-cache' : LONG_CACHE),
  }));
  http.get(/^\/app\/.*/, (req, res, next) => {
    if (/\.[a-z0-9]{2,8}$/i.test(req.path)) return next(); // ملف مش موجود = 404 عادي، مش index.html
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
  return root;
}
