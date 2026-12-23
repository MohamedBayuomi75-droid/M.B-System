import { Module } from '@nestjs/common';
import { GlModule } from '../gl/gl.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PartyStatusModule } from '../party-status/party-status.module';
import { RevenueInvoicesController } from './revenue-invoices.controller';
import { RevenueInvoicesRepository } from './revenue-invoices.repository';
import { RevenueInvoicesService } from './revenue-invoices.service';

/** إيرادات غير المقاولات (الدفعة 3) */
@Module({ imports: [GlModule, InventoryModule, PartyStatusModule], controllers: [RevenueInvoicesController], providers: [RevenueInvoicesService, RevenueInvoicesRepository] })
export class RevenueInvoicesModule {}
