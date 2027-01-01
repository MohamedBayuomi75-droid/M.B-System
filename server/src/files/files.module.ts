import { Module } from '@nestjs/common';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { DocumentOwners } from './document-owners';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { FolderSource } from './folder-source';

@Module({ controllers: [AttachmentsController, DocumentsController], providers: [AttachmentsService, DocumentOwners, FolderSource, DocumentsService], exports: [DocumentsService, DocumentOwners] })
export class FilesModule {}
