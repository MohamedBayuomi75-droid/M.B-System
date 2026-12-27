import { Module } from '@nestjs/common';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({ controllers: [AttachmentsController, DocumentsController], providers: [AttachmentsService, DocumentsService] })
export class FilesModule {}
