import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelDto, ContractStatusDto, CreateChangeOrderDto, CreateContractDto, UpdateChangeOrderDto, UpdateContractDto } from './client-contracts.dto';
import { ContractsAddGuard, ContractsEditGuard } from './client-contracts.guards';
import { ClientContractsService } from './client-contracts.service';

/** عقود العملاء وأوامر التغيير (13م.6أ) — اعتماد الأوامر من /api/v1/approvals */
@ApiTags('v1 client contracts')
@ApiBearerAuth()
@Controller('v1/client-contracts')
export class ClientContractsController {
  constructor(private readonly svc: ClientContractsService) {}
  @Get() @ApiOperation({ summary: 'قايمة العقود (فلتر العميل/المشروع/الحالة)' }) list(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('projectId') projectId?: string, @Query('status') status?: string) { return this.svc.list(u, { customerId, projectId, status }); }
  @Get('options') @ApiOperation({ summary: 'قوايم العملاء والمشاريع (في نطاقك) + صلاحيات الشاشة' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Post() @UseGuards(ContractsAddGuard) @Idempotent() @ApiOperation({ summary: 'عقد جديد — رقم CT-سنة-نnnnn بدون فجوات، Idempotency-Key إلزامي' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateContractDto, @Req() req: Request) { return this.svc.create(u, dto, req); }
  @Get('change-orders/:id') getOrder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getOrder(u, id); }
  @Patch('change-orders/:id') @UseGuards(ContractsEditGuard) @ApiOperation({ summary: 'تعديل أمر تغيير مسودة بس (rev إلزامي)' }) updateOrder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateChangeOrderDto, @Req() req: Request) { return this.svc.updateOrder(u, id, dto, req); }
  @Post('change-orders/:id/submit') @HttpCode(200) @UseGuards(ContractsEditGuard) @Idempotent() @ApiOperation({ summary: 'إرسال أمر التغيير لمحرك الاعتمادات (فصل المهام إلزامي)' }) submitOrder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) { return this.svc.submitOrder(u, id, req); }
  @Post('change-orders/:id/cancel') @HttpCode(200) @UseGuards(ContractsEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء أمر تغيير غير معتمد بسبب' }) cancelOrder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto, @Req() req: Request) { return this.svc.cancelOrder(u, id, dto, req); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Patch(':id') @UseGuards(ContractsEditGuard) @ApiOperation({ summary: 'تعديل العقد (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateContractDto, @Req() req: Request) { return this.svc.update(u, id, dto, req); }
  @Post(':id/status') @HttpCode(200) @UseGuards(ContractsEditGuard) @ApiOperation({ summary: 'تغيير حالة العقد (الإلغاء بسبب)' }) status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContractStatusDto, @Req() req: Request) { return this.svc.setStatus(u, id, dto, req); }
  @Post(':id/change-orders') @UseGuards(ContractsAddGuard) @Idempotent() @ApiOperation({ summary: 'أمر تغيير جديد (مسودة) — VO-سنة-nnnnn، Idempotency-Key إلزامي' }) createOrder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateChangeOrderDto, @Req() req: Request) { return this.svc.createOrder(u, id, dto, req); }
}
