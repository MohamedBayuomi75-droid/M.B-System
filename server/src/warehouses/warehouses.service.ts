import { Money } from '../common/money';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { lockedCode } from '../common/code-lock';
import { randomBytes } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { DataService } from '../data/data.service';
import { CreateItemDto, CreateLocationDto, TransferDto, UpdateItemDto, UpdateLocationDto } from './warehouses.dto';
import { Rec, WarehousesRepository } from './warehouses.repository';

const s = (v: unknown) => (v == null ? '' : String(v));
const num = (v: unknown) => (v == null || v === '' ? null : String(v));
/** كمية نصية (5 خانات) ← رقم JSON بنفس شكل الواجهة الحالية، بس لو بيتمثّل بالظبط */
function qtyNumber(q: string): number {
  const n = Number(q);
  if (q.replace(/[.-]/g, '').replace(/^0+/, '').length > 15 || !Number.isFinite(n)) throw new UnprocessableEntityException({ statusCode: 422, code: 'PRECISION_LIMIT', message: 'الكمية أطول من اللي يتخزّن بدقة' });
  return n;
}

/**
 * المخازن (6.2-ب): الأصناف والمخازن والأرصدة والتحويل. القواعد = قواعد الواجهة الحالية + B-50 (من قاعدة البيانات).
 * مفيش أي حساب تكلفة هنا (B-20). الكتابة بتمر بنفس طبقة السجلات (نسخة واحدة قابلة للكتابة، والبث والتدقيق والتعارض شغالين).
 */
/** عمود «ملاحظات» في جدول الأرصدة القديم — whItemNotesIssues (renderer/core/alerts-center.js:305). مقارنة بالدالة القديمة: tests-merge/phase65.js */
export function itemIssues(it: Record<string, unknown>, total: string): string[] {
  const out: string[] = []; const min = Number(it.minQty) || 0;
  if (!it.category) out.push('ناقص: التصنيف');
  if (min) { const q = Number(total); if (q <= 0) out.push('نفد من المخزون'); else if (q <= min) out.push('تحت حد الطلب'); }
  return out;
}

@Injectable()
export class WarehousesService {
  constructor(private readonly repo: WarehousesRepository, private readonly data: DataService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit' | 'delete') {
    const ok = action === 'view'
      ? hasPagePermission(u.permissions, 'warehouses.home', 'view') || hasPagePermission(u.permissions, 'warehouses.reports', 'view')
      : hasPagePermission(u.permissions, 'warehouses.home', action);
    if (!ok) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على المخازن' });
  }
  private async write(u: AuthUser, collection: string, id: string, baseRev: number, set: Record<string, unknown>, createOnly = false) {
    // 12.3 (D-0022): الإضافة لازم تبقى سجل جديد فعلًا. لو الكود اتاخد من طلب متزامن، المزامنة كانت بتعتبره «مفيش تغيير» (نفس القيم)
    // أو بتكتب فوق الحقول (قيم مختلفة). الفحص جوه نفس الـ transaction، فأي حاجة غير insert بترجع كاملة (rollback) وبنعيد برقم جديد
    const after = createOnly ? async (_qr: unknown, res: { applied: { collection: string; id: string; op: string }[]; conflicts: unknown[] }) => {
      if (!res.conflicts.length && res.applied.find((a) => a.collection === collection && a.id === id)?.op !== 'insert') {
        throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الكود اتاخد من عملية تانية في نفس اللحظة — حاول تاني' });
      }
    } : undefined;
    const r = await this.data.sync(u, { changes: [{ collection, id, op: 'upsert', baseRev, set }] }, after ? { after } : {});
    const c = r.conflicts[0];
    if (!c) return;
    const f = s(c.fields?.[0]);
    if (f.startsWith('negative_stock')) throw new ConflictException({ statusCode: 409, code: 'NEGATIVE_STOCK', message: 'الرصيد المتاح مايكفيش — ممنوع الرصيد المخزني السالب (B-50). كمّل الاستلام أو اعمل تسوية معتمدة الأول' });
    if (f.startsWith('invalid_movement')) throw new BadRequestException({ statusCode: 400, code: 'INVALID_MOVEMENT', message: 'بيانات الحركة غير صحيحة' });
    throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'السجل اتعدّل من مستخدم تاني — حدّث الصفحة', reason: c.reason });
  }
  private static newId(p: string) { return `${p}_${Date.now().toString(36)}${randomBytes(4).toString('hex')}`; }

  async overview(u: AuthUser) {
    this.assert(u, 'view');
    const [items, locations, bal, movementsCount, inactive] = await Promise.all([this.repo.all('warehouses.items'), this.repo.all('warehouses.locations'), this.repo.balances(), this.repo.movementsCount(), this.repo.inactiveLocations()]);
    const byItem = new Map<string, { locationId: string; balance: string; reserved: string }[]>();
    for (const b of bal) byItem.set(b.item_id, [...(byItem.get(b.item_id) ?? []), { locationId: b.location_id, balance: b.balance, reserved: b.reserved }]);
    return {
      movementsCount,
      locations: locations.map((l) => ({ id: l.id, name: s(l.data.name), notes: s(l.data.notes), rev: l.rev, inactive: inactive.has(l.id) })),
      items: items.map((i) => {
        const per = byItem.get(i.id) ?? [];
        const total = per.reduce((a, b) => a + Number(b.balance), 0).toString();
        return { id: i.id, code: s(i.data.code), internalCode: s(i.data.internalCode), name: s(i.data.name), unit: s(i.data.unit), category: s(i.data.category), minQty: num(i.data.minQty), notes: s(i.data.notes),
          avgCost: num(i.data.avgCost), lastCost: num(i.data.lastCost), rev: i.rev, balances: per, total, issues: itemIssues(i.data, total) };
      }).sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    };
  }

  /** 11.1 (K-12): الحركات والتحويلات في فترة (بتاريخ الحركة) */
  async periodCounts(u: AuthUser, from: string, to: string) {
    this.assert(u, 'view');
    return this.repo.periodCounts(from, to);
  }
  /** 11.4: حركة الأصناف في فترة (أول المدة، والوارد، والمنصرف، والتسويات، والتحويلات) — كل المخازن أو مخزن واحد */
  async periodByItem(u: AuthUser, from: string, to: string, locationId?: string) {
    this.assert(u, 'view');
    return this.repo.periodByItem(from, to, locationId || null);
  }
  async movements(u: AuthUser, itemId?: string) {
    this.assert(u, 'view');
    return (await this.repo.movements(itemId ?? null, 300)).map((m: Rec) => ({ id: m.id, ...m.data, rev: m.rev }));
  }

  /** whNextItemCode — renderer/modules/warehouses/helpers.js:18 */
  private async nextItemCode(): Promise<string> {
    const [items, st] = await Promise.all([this.repo.all('warehouses.items'), this.repo.settings()]);
    const prefix = s(st.itemPrefix) || 'ITM-';
    let max = 0;
    for (const i of items) { const m = s(i.data.code).match(/(\d+)\s*$/); if (m) max = Math.max(max, parseInt(m[1], 10) || 0); }
    return prefix + String(max + 1).padStart(4, '0');
  }

  /** whNextMovementId — renderer/modules/warehouses/helpers.js:19 (نفس whNextCode: أكبر رقم في آخر المعرّف + 1، بأربع خانات) */
  private async nextMovementId(): Promise<string> {
    const [moves, st] = await Promise.all([this.repo.movements(null, 1_000_000), this.repo.settings()]);
    const prefix = s(st.movementPrefix) || 'MV-';
    let max = 0;
    for (const m of moves as Rec[]) { const x = s(m.id).match(/(\d+)\s*$/); if (x) max = Math.max(max, parseInt(x[1], 10) || 0); }
    return prefix + String(max + 1).padStart(4, '0');
  }

  async createItem(u: AuthUser, dto: CreateItemDto) {
    this.assert(u, 'add');
    if (!dto.name.trim()) throw new BadRequestException({ statusCode: 400, code: 'NAME_REQUIRED', message: 'اسم الصنف مطلوب' });
    await this.assertInternalCodeFree(dto.internalCode);
    const id = WarehousesService.newId('itm');
    // نفس شكل السجل في الواجهة الحالية (pages-home.js:222). التكلفة 0 لحد أول استلام (الحساب نفسه في الواجهة الحالية لحد B-20)
    await this.write(u, 'warehouses.items', id, 0, { id, code: dto.code?.trim() || await this.nextItemCode(), internalCode: dto.internalCode?.trim() ?? '', name: dto.name.trim(), unit: dto.unit?.trim() || 'قطعة',
      category: dto.category?.trim() ?? '', minQty: dto.minQty != null ? qtyNumber(dto.minQty) : null, avgCost: 0, lastCost: 0, notes: dto.notes?.trim() ?? '' });
    return (await this.overview(u)).items.find((i) => i.id === id);
  }

  async updateItem(u: AuthUser, id: string, dto: UpdateItemDto) {
    this.assert(u, 'edit');
    const curItem = await this.repo.one('warehouses.items', id);
    if (!curItem) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الصنف غير موجود' });
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException({ statusCode: 400, code: 'NAME_REQUIRED', message: 'اسم الصنف مطلوب' });
    const set: Record<string, unknown> = {};
    if (dto.internalCode !== undefined) await this.assertInternalCodeFree(dto.internalCode, id);
    for (const k of ['name', 'code', 'internalCode', 'unit', 'category', 'notes'] as const) if (dto[k] !== undefined) set[k] = s(dto[k]).trim();
    // D2: كود الصنف ثابت بعد الإنشاء
    if ('code' in set && lockedCode((curItem as { data?: { code?: unknown } }).data?.code, set.code)) delete set.code;
    if (dto.minQty !== undefined) set.minQty = qtyNumber(dto.minQty);
    if (Object.keys(set).length) await this.write(u, 'warehouses.items', id, dto.rev, set);
    return (await this.overview(u)).items.find((i) => i.id === id);
  }

  private async assertInternalCodeFree(code: string | undefined, self?: string) {
    const c = code?.trim();
    if (c && (await this.repo.all('warehouses.items')).some((i) => i.id !== self && s(i.data.internalCode) === c)) {
      throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_INTERNAL_CODE', message: 'الكود الداخلي ده متسجّل لصنف تاني' });
    }
  }

  /** فحص قبل الحذف: اللي لسه جوه المخزن، وإيه المسموح (حذف / إيقاف / ممنوع) */
  async checkLocation(u: AuthUser, id: string) {
    this.assert(u, 'view');
    if (!(await this.repo.one('warehouses.locations', id))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المخزن غير موجود' });
    const [bal, items, work, used, inactive] = await Promise.all([this.repo.balances(), this.repo.all('warehouses.items'), this.repo.locationWork(id), this.repo.locationUsed(id), this.repo.inactiveLocations()]);
    const balances = bal.filter((b) => b.location_id === id && !Money.of(b.balance).isZero()).map((b) => {
      const i = items.find((x) => x.id === b.item_id);
      return { itemId: b.item_id, name: s(i?.data.name) || b.item_id, unit: s(i?.data.unit), qty: Money.of(b.balance).toFixed() };
    });
    const blocked = balances.length > 0 || work.adjustments > 0 || work.counts > 0;
    return { balances, openAdjustments: work.adjustments, openCounts: work.counts, inactive: inactive.has(id), action: blocked ? 'blocked' : used ? 'deactivate' : 'delete' };
  }

  /** حذف مخزن اتضاف ومالوش أي حركة أو تسوية أو جرد: حذف ناعم (السجل بيفضل في القاعدة). اللي عليه تاريخ مايتحذفش */
  async deleteLocation(u: AuthUser, id: string) {
    this.assert(u, 'delete');
    const cur = await this.repo.one('warehouses.locations', id);
    if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المخزن غير موجود' });
    if (await this.repo.locationUsed(id)) throw new ConflictException({ statusCode: 409, code: 'LOCATION_IN_USE', message: 'المخزن عليه حركات أو تسويات أو جرد — مينفعش يتحذف، وقّفه بدل الحذف' });
    await this.data.sync(u, { changes: [{ collection: 'warehouses.locations', id, op: 'delete', baseRev: cur.rev }] });
    return { id };
  }

  async createLocation(u: AuthUser, dto: CreateLocationDto) {
    this.assert(u, 'add');
    if (!dto.name.trim()) throw new BadRequestException({ statusCode: 400, code: 'NAME_REQUIRED', message: 'اسم المخزن مطلوب' });
    const given = dto.code?.trim() ?? '';
    for (let attempt = 0; ; attempt++) {
      // المحذوف بيفضل حاجز كوده، عشان مخزن جديد مايرجّعش سجل قديم
      const existing = new Set([...(await this.repo.all('warehouses.locations')).map((l) => l.id), ...(await this.repo.deletedIds('warehouses.locations'))]);
      if (given && existing.has(given)) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CODE', message: 'كود المخزن مستخدم' });
      // الكود الافتراضي زي الواجهة القديمة: LOC- + (عدد المخازن + 1) بخانتين (openWhLocationModal)، وأول رقم فاضي لو اتاخد
      let id = given;
      for (let n = existing.size + 1; !id || existing.has(id); n++) id = `LOC-${String(n).padStart(2, '0')}`;
      try {
        // D-0022: لازم سجل جديد — مخزنين بيتعملوا في نفس اللحظة كانوا بياخدوا نفس الكود، والتاني بيكتب اسمه على الأول
        await this.write(u, 'warehouses.locations', id, 0, { id, name: dto.name.trim(), notes: dto.notes?.trim() ?? '' }, true);
        return (await this.overview(u)).locations.find((l) => l.id === id);
      } catch (e) {
        const code = (e as { response?: { code?: string } }).response?.code;
        if (given && code === 'CONFLICT') throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CODE', message: 'كود المخزن مستخدم' });
        if (code !== 'CONFLICT' || attempt >= 9) throw e;
      }
    }
  }

  async updateLocation(u: AuthUser, id: string, dto: UpdateLocationDto) {
    this.assert(u, 'edit');
    if (!(await this.repo.one('warehouses.locations', id))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المخزن غير موجود' });
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException({ statusCode: 400, code: 'NAME_REQUIRED', message: 'اسم المخزن مطلوب' });
    const set: Record<string, unknown> = {};
    for (const k of ['name', 'notes'] as const) if (dto[k] !== undefined) set[k] = s(dto[k]).trim();
    if (Object.keys(set).length) await this.write(u, 'warehouses.locations', id, dto.rev, set);
    return (await this.overview(u)).locations.find((l) => l.id === id);
  }

  /** التحويل: من غير أثر على التكلفة، وB-50 على المخزن المصدر من قاعدة البيانات */
  async transfer(u: AuthUser, dto: TransferDto) {
    this.assert(u, 'add');
    if (dto.fromLocationId === dto.toLocationId) throw new BadRequestException({ statusCode: 400, code: 'BAD_TRANSFER', message: 'اختر مخزناً مختلفاً للتحويل' });
    if (!(await this.repo.one('warehouses.items', dto.itemId))) throw new BadRequestException({ statusCode: 400, code: 'UNKNOWN_ITEM', message: 'الصنف غير موجود' });
    for (const l of [dto.fromLocationId, dto.toLocationId]) if (!(await this.repo.one('warehouses.locations', l))) throw new BadRequestException({ statusCode: 400, code: 'UNKNOWN_LOCATION', message: 'المخزن غير موجود' });
    // كود الحركة بنفس صيغة الواجهة القديمة (MV-NNNN). لو طلبين اتزامنوا على نفس الرقم، التاني بيرفض بتعارض فبنعيد الحساب (لحد 10 مرات، D-0022)
    for (let attempt = 0; ; attempt++) {
      const id = await this.nextMovementId();
      try {
        await this.write(u, 'warehouses.movements', id, 0, { id, type: 'transfer', itemId: dto.itemId, qty: qtyNumber(dto.qty), locationId: dto.fromLocationId, toLocationId: dto.toLocationId,
          date: dto.date ?? new Date().toISOString().slice(0, 10), notes: dto.notes?.trim() ?? '' }, true);
        return { id };
      } catch (e) {
        const code = (e as { response?: { code?: string } }).response?.code;
        if (code !== 'CONFLICT' || attempt >= 9) throw e;
      }
    }
  }
}
