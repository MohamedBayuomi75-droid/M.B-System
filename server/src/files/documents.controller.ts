import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import {
  ArchiveOverviewDto, DocumentDto, DocumentListDto, DocumentListQueryDto, DocumentTrashDto, DocumentVersionDto, ExpirySummaryDto, FolderDetailDto, FolderListDto, FolderListQueryDto, FolderParamDto, TrashQueryDto, UpdateDocumentDto,
} from './documents.dto';
import { DocumentsGuard } from './documents.guard';
import { DocumentsService } from './documents.service';

@ApiTags('v1 documents')
@ApiBearerAuth()
@Controller('v1/documents')
@UseGuards(DocumentsGuard)
export class DocumentsController {
  constructor(private readonly svc: DocumentsService) {}

  @Get()
  @ApiOperation({ summary: 'السجل المركزي للمستندات والبحث الموحّد (بصلاحية السجل الأصلي لكل مستند)' })
  @ApiOkResponse({ type: DocumentListDto })
  list(@CurrentUser() user: AuthUser, @Query() q: DocumentListQueryDto): Promise<DocumentListDto> {
    return this.svc.list(user, q);
  }

  @Get('overview')
  @ApiOperation({ summary: 'لوحة الأرشيف: الأقسام المتاحة بعدد المستندات، وعدد السلة' })
  @ApiOkResponse({ type: ArchiveOverviewDto })
  overview(@CurrentUser() user: AuthUser): Promise<ArchiveOverviewDto> {
    return this.svc.overview(user);
  }

  @Get('expiry')
  @ApiOperation({ summary: 'المستندات المنتهية واللي قربت (المدد من الإعدادات): العدد لكل قسم من اللي المستخدم يقدر يفتحه بس (التفاصيل من القايمة بفلتر expiry)' })
  @ApiOkResponse({ type: ExpirySummaryDto })
  expiry(@CurrentUser() user: AuthUser): Promise<ExpirySummaryDto> {
    return this.svc.expirySummary(user);
  }

  @Get('folders')
  @ApiOperation({ summary: 'المجلدات التلقائية لنوع (الشركة، المشروعات، الموردون، المخازن، المعدات، السائقون، مقاولو الباطن، السلامة)' })
  @ApiOkResponse({ type: FolderListDto })
  folders(@CurrentUser() user: AuthUser, @Query() q: FolderListQueryDto): Promise<FolderListDto> {
    return this.svc.folders(user, q);
  }

  @Get('folders/:key')
  @ApiOperation({ summary: 'مجلد واحد: التقسيم جواه وأماكن الرفع المتاحة (المستندات من القايمة بفلتر folder)' })
  @ApiOkResponse({ type: FolderDetailDto })
  folder(@CurrentUser() user: AuthUser, @Param() p: FolderParamDto): Promise<FolderDetailDto> {
    return this.svc.folder(user, p.key);
  }

  @Get('trash')
  @ApiOperation({ summary: 'سلة المستندات (استرجاع بس، من غير حذف نهائي)' })
  @ApiOkResponse({ type: DocumentTrashDto })
  trash(@CurrentUser() user: AuthUser, @Query() q: TrashQueryDto): Promise<DocumentTrashDto> {
    return this.svc.trash(user, q);
  }

  @Get(':id/versions')
  @ApiOperation({ summary: 'كل إصدارات المستند (الأحدث الأول)' })
  @ApiOkResponse({ type: [DocumentVersionDto] })
  versions(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<DocumentVersionDto[]> {
    return this.svc.versions(user, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'بيانات المستند: العنوان والنوع وتاريخ الإصدار والانتهاء (صلاحية تعديل السجل الأصلي)' })
  @ApiOkResponse({ type: DocumentDto })
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDocumentDto, @Req() req: Request): Promise<DocumentDto> {
    return this.svc.update(user, id, dto, req);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'نقل المستند بكل إصداراته للسلة (مش حذف). مستندات السجلات المحاسبية المعتمدة أو المرحَّلة ممنوعة: 409 PROTECTED' })
  moveToTrash(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.svc.moveToTrash(user, id, req);
  }

  @Post(':id/restore')
  @ApiOperation({ summary: 'استرجاع مستند من السلة بكل إصداراته وبنفس رقمه' })
  restore(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.svc.restore(user, id, req);
  }
}
