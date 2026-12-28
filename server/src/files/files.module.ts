import { Module } from '@nestjs/common';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { DocumentOwners } from './document-owners';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

@Module({ controllers: [AttachmentsController, DocumentsController], providers: [AttachmentsService, DocumentOwners, DocumentsService], exports: [DocumentsService] })
export class FilesModule {}
