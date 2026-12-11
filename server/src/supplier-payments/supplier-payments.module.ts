import { GlModule } from '../gl/gl.module';
import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { SupplierPaymentsController } from './supplier-payments.controller';
import { SupplierPaymentsService } from './supplier-payments.service';

/** 7.3.4: دفعات الموردين والتخصيص والرصيد — الكتابة عبر DataService.sync (معاملة واحدة) */
import { PartyStatusModule } from '../party-status/party-status.module';

@Module({ imports: [DataModule, GlModule, PartyStatusModule], controllers: [SupplierPaymentsController], providers: [SupplierPaymentsService], exports: [SupplierPaymentsService] })
export class SupplierPaymentsModule {}
