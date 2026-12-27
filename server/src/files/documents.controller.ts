import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { DocumentDto, DocumentListDto, DocumentListQueryDto, UpdateDocumentDto } from './documents.dto';
import { DocumentsGuard } from './documents.guard';
import { DocumentsService } from './documents.service';

@ApiTags('v1 documents')
@ApiBearerAuth()
@Controller('v1/documents')
@UseGuards(DocumentsGuard)
export class DocumentsController {
  constructor(private readonly svc: DocumentsService) {}

  @Get()
  @ApiOperation({ summary: 'السجل المركزي للمستندات (بصلاحية السجل الأصلي لكل مستند)' })
  @ApiOkResponse({ type: DocumentListDto })
  list(@CurrentUser() user: AuthUser, @Query() q: DocumentListQueryDto): Promise<DocumentListDto> {
    return this.svc.list(user, q);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'بيانات المستند: العنوان والنوع وتاريخ الإصدار والانتهاء (صلاحية تعديل السجل الأصلي)' })
  @ApiOkResponse({ type: DocumentDto })
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDocumentDto, @Req() req: Request): Promise<DocumentDto> {
    return this.svc.update(user, id, dto, req);
  }
}
