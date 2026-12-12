import { Module } from '@nestjs/common';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { DataModule } from '../data/data.module';
import { CustomersController, SuppliersController } from './parties.controller';
import { PartiesRepository } from './parties.repository';
import { PartiesService } from './parties.service';

/** المرحلة 6.1: الموردين والعملاء (بيانات أساسية) — Controller ← Service ← Repository، والكتابة عبر DataService.sync */
@Module({ imports: [DataModule, CustomFieldsModule], controllers: [SuppliersController, CustomersController], providers: [PartiesService, PartiesRepository], exports: [PartiesService] })
export class PartiesModule {}
