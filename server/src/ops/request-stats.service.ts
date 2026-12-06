import { Injectable, Logger, NestMiddleware, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { NextFunction, Request, Response } from 'express';
import { DataSource } from 'typeorm';

/** حدود خانات زمن الرد (ms). الخانة الأخيرة = أكتر من 5000 */
export const LATENCY_BOUNDS = [100, 250, 500, 1000, 2000, 5000] as const;
const FLUSH_MS = 60_000;

interface Agg { hour: string; method: string; route: string; requests: number; client: number; server: number; totalMs: number; b: number[] }

/** خانة زمن الرد */
export function bucketOf(ms: number): number {
  const i = LATENCY_BOUNDS.findIndex((x) => ms <= x);
  return i < 0 ? LATENCY_BOUNDS.length : i;
}

/** p95 من توزيع الخانات: الحد الأعلى لأول خانة بيوصل عندها المجموع التراكمي لـ 95% (null لو مفيش طلبات، وInfinity لو في الخانة الأخيرة) */
export function p95FromBuckets(b: number[]): number | null {
  const total = b.reduce((a, x) => a + x, 0);
  if (!total) return null;
  let acc = 0;
  for (let i = 0; i < b.length; i++) {
    acc += b[i];
    if (acc >= total * 0.95) return i < LATENCY_BOUNDS.length ? LATENCY_BOUNDS[i] : Infinity;
  }
  return Infinity;
}

/**
 * 13.2 (DEC-0155 د-7): إحصائيات طلبات الـ API بالساعة، للتقرير الأسبوعي.
 * بيتسجّل **قالب المسار** بس (`/api/v1/field-items/:id`)، مش الرابط الفعلي، فمفيش معرّفات ولا قيم ولا مستخدمين.
 * التجميع في الذاكرة، والكتابة كل دقيقة (وعند الإيقاف) بإضافة على صف الساعة. فشل الكتابة مابيأثرش على أي طلب.
 */
@Injectable()
export class RequestStatsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('RequestStats');
  private pending = new Map<string, Agg>();
  private timer?: NodeJS.Timeout;

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  record(method: string, route: string, status: number, ms: number, at = new Date()): void {
    const hour = new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000).toISOString();
    const key = `${hour}|${method}|${route}`;
    let a = this.pending.get(key);
    if (!a) { a = { hour, method, route, requests: 0, client: 0, server: 0, totalMs: 0, b: new Array(LATENCY_BOUNDS.length + 1).fill(0) }; this.pending.set(key, a); }
    a.requests++;
    if (status >= 500) a.server++;
    else if (status >= 400) a.client++;
    a.totalMs += Math.round(ms);
    a.b[bucketOf(ms)]++;
  }

  /** كتابة المتجمّع في القاعدة (إضافة على صف الساعة) */
  async flush(): Promise<void> {
    if (!this.pending.size) return;
    const rows = [...this.pending.values()];
    this.pending = new Map();
    try {
      const vals: unknown[] = [];
      const tuples = rows.map((r, i) => {
        vals.push(r.hour, r.method, r.route, r.requests, r.client, r.server, r.totalMs, ...r.b);
        const o = i * 14;
        return `(${Array.from({ length: 14 }, (_, k) => `$${o + k + 1}`).join(', ')})`;
      });
      await this.ds.query(
        `INSERT INTO "ops_request_stats" ("hour", "method", "route", "requests", "client_errors", "server_errors", "total_ms", "b0", "b1", "b2", "b3", "b4", "b5", "b6")
         VALUES ${tuples.join(', ')}
         ON CONFLICT ("hour", "method", "route") DO UPDATE SET
           "requests" = "ops_request_stats"."requests" + EXCLUDED."requests",
           "client_errors" = "ops_request_stats"."client_errors" + EXCLUDED."client_errors",
           "server_errors" = "ops_request_stats"."server_errors" + EXCLUDED."server_errors",
           "total_ms" = "ops_request_stats"."total_ms" + EXCLUDED."total_ms",
           "b0" = "ops_request_stats"."b0" + EXCLUDED."b0", "b1" = "ops_request_stats"."b1" + EXCLUDED."b1",
           "b2" = "ops_request_stats"."b2" + EXCLUDED."b2", "b3" = "ops_request_stats"."b3" + EXCLUDED."b3",
           "b4" = "ops_request_stats"."b4" + EXCLUDED."b4", "b5" = "ops_request_stats"."b5" + EXCLUDED."b5",
           "b6" = "ops_request_stats"."b6" + EXCLUDED."b6"`,
        vals,
      );
    } catch (e) {
      // القاعدة واقعة مثلًا: الإحصائية دي بتضيع، والطلبات نفسها مابتتأثرش
      this.log.warn(`مش قادر يكتب إحصائيات الطلبات: ${e instanceof Error ? e.message : e}`);
    }
  }
}

/** بيقيس كل طلب API لحد ما الرد يخلص. الصحة والبث اللحظي برّه القياس */
@Injectable()
export class RequestStatsMiddleware implements NestMiddleware {
  constructor(private readonly stats: RequestStatsService) {}
  use(req: Request, res: Response, next: NextFunction): void {
    const url = req.originalUrl.split('?')[0];
    if (!url.startsWith('/api/') || url.startsWith('/api/health') || url.startsWith('/api/stream') || url.startsWith('/api/docs')) { next(); return; }
    const t0 = process.hrtime.bigint();
    res.on('finish', () => {
      const route = (req.route as { path?: string } | undefined)?.path;
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      this.stats.record(req.method, typeof route === 'string' ? `${req.baseUrl ?? ''}${route}` : 'غير معروف', res.statusCode, ms);
    });
    next();
  }
}
