import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPerm, RequirePerms } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelPaymentDto, ClassifyPaymentDto, CreatePaymentDto, LinkPaymentDto, ListPaymentsQuery, StatementQuery, UpdatePaymentDto } from './supplier-payments.dto';
import { SupplierPaymentsService } from './supplier-payments.service';

/** نفس صلاحية العرض اللي الخدمة بتطلبها، قبل أي فحص لبيانات الطلب */
const ViewPayments = () => RequireAnyPerm({ page: 'ledger.payments', action: 'view' }, { page: 'ledger.suppliers', action: 'view' });

/** دفعات الموردين والتخصيص والرصيد (7.3.4، DEC-0113). الحذف والطباعة والتصدير في الواجهة القديمة */
@ApiTags('v1 supplier-payments')
@ApiBearerAuth()
@Controller('v1/supplier-payments')
export class SupplierPaymentsController {
  constructor(private readonly svc: SupplierPaymentsService) {}
  @Get() @ViewPayments() @ApiOperation({ summary: 'القايمة بنفس فلاتر وبحث وترتيب صفحة الدفعات القديمة + الكارتين' }) list(@CurrentUser() u: AuthUser, @Query() q: ListPaymentsQuery) { return this.svc.list(u, q); }
  @Get('unclassified') @ApiOperation({ summary: 'الدفعات من غير اتجاه (B-53) — قايمة مراجعة' }) unclassified(@CurrentUser() u: AuthUser) { return this.svc.unclassified(u); }
  @Get('balances') @ApiOperation({ summary: 'الرصيد لكل مورد: F-05 + الطريقة الحالية + الفرق وأسبابه (DEC-0105)' }) balances(@CurrentUser() u: AuthUser) { return this.svc.balances(u); }
  @Get('due/:supplierId') @ApiOperation({ summary: 'المستحق للمورد بعد الدفعات اللي على الحساب: الصافي، والفواتير المفتوحة الأقدم الأول (نفس رقم شاشة «علينا»)' })
  due(@CurrentUser() u: AuthUser, @Param('supplierId') supplierId: string) { return this.svc.due(u, supplierId); }
  @Get('open-invoices') @ApiOperation({ summary: 'فواتير المورد اللي ليها باقي (للتوزيع)' })
  openInvoices(@CurrentUser() u: AuthUser, @Query('supplierId') supplierId: string, @Query('keep') keep?: string) { return this.svc.openInvoices(u, supplierId, keep); }
  @Get('statement/:supplierId') @ViewPayments() @ApiOperation({ summary: 'كشف الحساب بقاعدة F-05 (نفس حركات الرصيد) + علامة الفرق عن الطريقة الحالية' })
  statement(@CurrentUser() u: AuthUser, @Param('supplierId') supplierId: string, @Query() q: StatementQuery) { return this.svc.statement(u, supplierId, q); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Post() @RequirePerms({ page: 'ledger.payments', action: 'add' }) @Idempotent() @ApiOperation({ summary: 'إضافة دفعة (Idempotency-Key إلزامي): عامة أو موزّعة، ورقم PV- + paymentNo، وحدث' })
  create(@CurrentUser() u: AuthUser, @Body() dto: CreatePaymentDto) { return this.svc.create(u, dto); }
  @Patch(':id') @RequirePerms({ page: 'ledger.payments', action: 'edit' }) @ApiOperation({ summary: 'تعديل سجل واحد زي القديم (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdatePaymentDto) { return this.svc.update(u, id, dto); }
  @Patch(':id/direction') @RequirePerms({ page: 'ledger.payments', action: 'edit' }) @ApiOperation({ summary: 'تحديد اتجاه دفعة غير مصنّفة (دفعة واحدة كل مرة، B-53)' })
  classify(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ClassifyPaymentDto) { return this.svc.classify(u, id, dto); }
  @Patch(':id/invoice') @RequirePerms({ page: 'ledger.payments', action: 'edit' }) @ApiOperation({ summary: 'ربط دفعة مسجّلة على الحساب بفاتورة لنفس المورد — من غير أي تغيير في قيدها المرحَّل' })
  link(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: LinkPaymentDto) { return this.svc.link(u, id, dto); }
  @Post(':id/cancel') @HttpCode(200) @RequirePerms({ page: 'ledger.payments', action: 'delete' }) @Idempotent() @ApiOperation({ summary: 'إلغاء سند الدفعة كله بسبب (المرحَّلة بيتعكس قيدها بقالب عكس دفعة المورد)' })
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: CancelPaymentDto) { return this.svc.cancel(u, id, dto); }
}
