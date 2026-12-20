import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelExtractDto, CreateExtractDto, CreatePartyDto, CreateSubContractDto, CreateSubPaymentDto, SubContractStatusDto, UpdateExtractDto, UpdatePartyDto, UpdateSubContractDto } from './subcontractors.dto';
import { SubAddGuard, SubEditGuard, SubViewGuard } from './subcontractors.guards';
import { SubcontractorsService } from './subcontractors.service';

/** مقاولي الباطن — الاعتماد من /api/v1/approvals */
@ApiTags('v1 subcontractors')
@ApiBearerAuth()
@Controller('v1/subcontractors')
export class SubcontractorsController {
  constructor(private readonly svc: SubcontractorsService) {}

  @Get('options') @UseGuards(SubViewGuard) @ApiOperation({ summary: 'المشاريع وصلاحيات الشاشة' })
  options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }

  @Get('parties') @UseGuards(SubViewGuard) @ApiOperation({ summary: 'سجل المقاولين بإجماليات المستخلصات المعتمدة' })
  parties(@CurrentUser() u: AuthUser) { return this.svc.parties(u); }
  @Post('parties') @UseGuards(SubAddGuard) @Idempotent()
  createParty(@CurrentUser() u: AuthUser, @Body() dto: CreatePartyDto, @Req() req: Request) { return this.svc.createParty(u, dto, req); }
  @Patch('parties/:id') @UseGuards(SubEditGuard)
  updateParty(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePartyDto, @Req() req: Request) { return this.svc.updateParty(u, id, dto, req); }

  @Get('parties/:id/statement') @UseGuards(SubViewGuard) @ApiOperation({ summary: 'كشف حساب المقاول' })
  statement(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.statement(u, id); }
  @Get('payments') @UseGuards(SubViewGuard)
  payments(@CurrentUser() u: AuthUser, @Query('subcontractorId', ParseUUIDPipe) subcontractorId: string) { return this.svc.payments(u, subcontractorId); }
  @Post('payments') @UseGuards(SubAddGuard) @Idempotent() @ApiOperation({ summary: 'سداد أو رد محتجز — SCP-سنة-nnnnn' })
  createPayment(@CurrentUser() u: AuthUser, @Body() dto: CreateSubPaymentDto, @Req() req: Request) { return this.svc.createPayment(u, dto, req); }
  @Post('payments/:id/cancel') @HttpCode(200) @UseGuards(SubEditGuard) @Idempotent()
  cancelPayment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelExtractDto, @Req() req: Request) { return this.svc.cancelPayment(u, id, dto, req); }

  @Get('contracts') @UseGuards(SubViewGuard)
  contracts(@CurrentUser() u: AuthUser, @Query('subcontractorId') subcontractorId?: string) { return this.svc.contracts(u, subcontractorId); }
  @Get('contracts/:id') @UseGuards(SubViewGuard) @ApiOperation({ summary: 'العقد ببنوده والمنفّذ والمتبقي' })
  contract(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.contract(u, id); }
  @Post('contracts') @UseGuards(SubAddGuard) @Idempotent()
  createContract(@CurrentUser() u: AuthUser, @Body() dto: CreateSubContractDto, @Req() req: Request) { return this.svc.createContract(u, dto, req); }
  @Patch('contracts/:id') @UseGuards(SubEditGuard)
  updateContract(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSubContractDto, @Req() req: Request) { return this.svc.updateContract(u, id, dto, req); }
  @Post('contracts/:id/status') @HttpCode(200) @UseGuards(SubEditGuard) @Idempotent()
  status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubContractStatusDto, @Req() req: Request) { return this.svc.setStatus(u, id, dto, req); }

  @Get('contracts/:id/tax-suggestion') @UseGuards(SubViewGuard)
  taxSuggestion(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('date') date: string) { return this.svc.taxSuggestion(u, id, date); }
  @Get('certificates') @UseGuards(SubViewGuard)
  certificates(@CurrentUser() u: AuthUser, @Query('contractId') contractId?: string) { return this.svc.certificates(u, contractId); }
  @Get('certificates/:id') @UseGuards(SubViewGuard)
  certificate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.certificate(u, id); }
  @Post('certificates') @UseGuards(SubAddGuard) @Idempotent() @ApiOperation({ summary: 'مستخلص جديد (مسودة) بالكميات — SCC-سنة-nnnnn بدون فجوات' })
  createExtract(@CurrentUser() u: AuthUser, @Body() dto: CreateExtractDto, @Req() req: Request) { return this.svc.createExtract(u, dto, req); }
  @Patch('certificates/:id') @UseGuards(SubEditGuard)
  updateExtract(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateExtractDto, @Req() req: Request) { return this.svc.updateExtract(u, id, dto, req); }
  @Post('certificates/:id/submit') @HttpCode(200) @UseGuards(SubEditGuard) @Idempotent()
  submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) { return this.svc.submit(u, id, req); }
  @Post('certificates/:id/cancel') @HttpCode(200) @UseGuards(SubEditGuard) @Idempotent()
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelExtractDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
