import { Module } from '@nestjs/common';
import { FieldItemsController } from './field-items.controller';
import { FieldItemsRepository } from './field-items.repository';
import { FieldItemsService } from './field-items.service';

/** 9.1 (DEC-0146): بنود السلامة والجودة — جدول field_items (جديد) */
@Module({ controllers: [FieldItemsController], providers: [FieldItemsService, FieldItemsRepository], exports: [FieldItemsService] })
export class FieldItemsModule {}
