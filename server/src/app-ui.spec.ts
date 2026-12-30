import type { INestApplication } from '@nestjs/common';
import express from 'express';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { mountAngularApp } from './app-ui';

const CODE = 'export const a = 1;\n'.repeat(500);
let root: string, server: http.Server, before: string | undefined;

const get = (url: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
  http.request({ port: (server.address() as AddressInfo).port, path: url, headers, method }, (r) => {
    const parts: Buffer[] = [];
    r.on('data', (d: Buffer) => parts.push(d)).on('end', () => resolve({ status: r.statusCode!, headers: r.headers, body: Buffer.concat(parts) }));
  }).on('error', reject).end();
});

describe('built frontend files', () => {
  beforeAll(async () => {
    before = process.env.FRONTEND_DIST;
    const top = fs.mkdtempSync(path.join(os.tmpdir(), 'app-ui-'));
    root = path.join(top, 'browser');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'index.html'), '<app-root></app-root>');
    fs.writeFileSync(path.join(root, 'main-ABC.js'), CODE);
    fs.writeFileSync(path.join(root, 'ngsw.json'), '{}');
    fs.writeFileSync(path.join(root, 'ngsw-worker.js'), CODE);
    fs.writeFileSync(path.join(root, 'logo.png'), Buffer.alloc(4000));
    fs.writeFileSync(path.join(top, 'secret.js'), CODE);
    process.env.FRONTEND_DIST = root;
    const app = express();
    mountAngularApp({ getHttpAdapter: () => ({ getInstance: () => app }) } as unknown as INestApplication);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
  });
  afterAll(async () => {
    if (before === undefined) delete process.env.FRONTEND_DIST; else process.env.FRONTEND_DIST = before;
    await new Promise((r) => server.close(r));
    fs.rmSync(path.dirname(root), { recursive: true, force: true });
  });

  it('sends code compressed, with the same content, type and long cache', async () => {
    const r = await get('/app/main-ABC.js', { 'accept-encoding': 'gzip, deflate' });
    expect([r.status, r.headers['content-encoding'], r.headers['vary'], r.headers['cache-control']]).toEqual([200, 'gzip', 'Accept-Encoding', 'public, max-age=31536000, immutable']);
    expect(r.headers['content-type']).toMatch(/javascript/);
    expect(r.body.length).toBeLessThan(CODE.length / 5);
    expect(gunzipSync(r.body).toString()).toBe(CODE);
  });
  it('sends the plain file to a client that does not accept gzip', async () => {
    for (const enc of ['identity', 'gzip;q=0']) {
      const r = await get('/app/main-ABC.js', { 'accept-encoding': enc });
      expect([r.headers['content-encoding'], r.body.toString(), r.headers['vary']]).toEqual([undefined, CODE, 'Accept-Encoding']);
    }
  });
  it('picks up a file rebuilt while the server runs', async () => {
    const file = path.join(root, 'main-NEW.js');
    fs.writeFileSync(file, 'a'.repeat(3000));
    await get('/app/main-NEW.js', { 'accept-encoding': 'gzip' });
    fs.writeFileSync(file, 'b'.repeat(3001));
    expect(gunzipSync((await get('/app/main-NEW.js', { 'accept-encoding': 'gzip' })).body).toString()).toBe('b'.repeat(3001));
  });
  it('never lets the browser keep the files that announce a new version', async () => {
    for (const f of ['ngsw.json', 'ngsw-worker.js']) for (const enc of ['gzip', 'identity']) expect((await get('/app/' + f, { 'accept-encoding': enc })).headers['cache-control']).toBe('no-cache');
  });
  it('leaves pictures, missing files, pages and paths outside the folder alone', async () => {
    const h = { 'accept-encoding': 'gzip' };
    expect((await get('/app/logo.png', h)).headers['content-encoding']).toBeUndefined();
    expect((await get('/app/missing.js', h)).status).toBe(404);
    expect((await get('/app/workers', h)).body.toString()).toContain('app-root');
    for (const p of ['/app/../secret.js', '/app/%2e%2e/secret.js', '/app/..%5csecret.js']) expect((await get(p, h)).body.toString('latin1')).not.toContain('export');
  });
});
