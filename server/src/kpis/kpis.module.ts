import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { CostsModule } from '../costs/costs.module';
import { DailiesModule } from '../dailies/dailies.module';
import { DuesModule } from '../dues/dues.module';
import { EquipmentModule } from '../equipment/equipment.module';
import { FieldItemsModule } from '../field-items/field-items.module';
import { GlModule } from '../gl/gl.module';
import { LeavesModule } from '../leaves/leaves.module';
import { ProjectsModule } from '../projects/projects.module';
import { SupplierInvoicesModule } from '../supplier-invoices/supplier-invoices.module';
import { SupplierPaymentsModule } from '../supplier-payments/supplier-payments.module';
import { WarehousesModule } from '../warehouses/warehouses.module';
import { WorkersModule } from '../workers/workers.module';
import { KpisController, ReportsController } from './kpis.controller';
import { KpisRepository } from './kpis.repository';
import { KpisService } from './kpis.service';

/** 11.1 (DEC-0150): المؤشرات بتتحسب من خدمات المصدر نفسها (نفس الحساب ونفس الصلاحية) */
@Module({
  imports: [ProjectsModule, CostsModule, SupplierPaymentsModule, SupplierInvoicesModule, WarehousesModule, WorkersModule, DailiesModule, DuesModule, EquipmentModule, LeavesModule, FieldItemsModule, GlModule, ApprovalsModule],
  controllers: [KpisController, ReportsController], providers: [KpisService, KpisRepository],
})
export class KpisModule {}
