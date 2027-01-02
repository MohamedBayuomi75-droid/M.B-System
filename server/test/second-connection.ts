import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import { join, sep } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { DataService } from '../src/data/data.service';

/** شغل بيتنفّذ: اسم الطلب، وهو جوه معاملة لسه مفتوحة ولا لأ، واتصالها اتاخد ولا لسه */
interface Flow { name: string; open: boolean; taken: boolean }
const flow = new AsyncLocalStorage<Flow>();
const ROOT = join(__dirname, '..') + sep;

/** السطور بتاعتنا اللي وصّلت للطلب، من الأقرب للأبعد. خريطة TypeORM بتسمّي ملفاته كأنها في server/src، فبناخد الموجود فعلًا بس */
function place(): string {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 60;
  const lines = String(new Error().stack).split('\n');
  Error.stackTraceLimit = limit;
  return lines.filter((l) => l.includes(ROOT) && !l.includes('node_modules') && !l.includes(__filename))
    .map((l) => l.slice(l.indexOf(ROOT) + ROOT.length).replace(/:\d+\)?$/, '').split(sep).join('/'))
    .filter((p) => existsSync(ROOT + p.replace(/:\d+$/, ''))).slice(0, 5).join(' ← ');
}

/**
 * حارس لكل اختبارات السيرفر: اللي فاتح معاملة بيكمّل باتصالها ومايطلبش اتصال تاني. المجمّع 10 اتصالات، فلو 10 حفظوا في نفس اللحظة وكل واحد
 * مستني اتصال تاني البرنامج كله بيقف، والاختبار العادي مابيبيّنش ده لأن فيه اتصالات فاضية.
 * القراية اللي بالتوازي مع المعاملة في نفس الطلب (زي التنبيهات) مش مخالفة، لأن المعاملة مش مستنياها.
 * بيرجّع دالة بالأماكن اللي طلبت اتصال تاني من آخر سؤال.
 */
export function watchSecondConnections(app: INestApplication, ds: DataSource, data: DataService): () => string[] {
  const asked = new Set<string>();
  const driver = ds.driver as unknown as { obtainMasterConnection: () => Promise<unknown> }, obtain = driver.obtainMasterConnection.bind(driver);
  driver.obtainMasterConnection = () => {
    const f = flow.getStore();
    if (f?.open && f.taken) asked.add(`${f.name}: ${place()}`);
    if (f) f.taken = true;
    return obtain();
  };
  /** أول اتصال جوه المعاملة بتاعها، واللي بعده مخالفة. والمعاملة جوه معاملة مفتوحة: أول اتصال ليها مخالفة */
  const own = async <T>(work: () => Promise<T>): Promise<T> => {
    const out = flow.getStore(), f: Flow = { name: out?.name ?? 'من غير طلب', open: true, taken: !!out?.open };
    try { return await flow.run(f, work); } finally { f.open = false; }
  };
  const m = ds.manager, tx = m.transaction.bind(m) as (...a: unknown[]) => Promise<unknown>, save = data.sync.bind(data), all = data.bootstrap.bind(data);
  m.transaction = ((...a: unknown[]) => own(() => tx(...a))) as typeof m.transaction;
  data.sync = (...a) => own(() => save(...a));
  data.bootstrap = (...a) => own(() => all(...a));
  const server = app.getHttpServer() as Server, emit = server.emit.bind(server) as (event: string, ...a: unknown[]) => boolean;
  server.emit = (event: string, ...a: any[]) => {
    if (event !== 'request') return emit(event, ...a);
    const path = String(a[0].url).split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id');
    return flow.run({ name: `${a[0].method} ${path}`, open: false, taken: false }, () => emit(event, ...a));
  };
  return () => { const places = [...asked]; asked.clear(); return places; };
}
