import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { GlModule } from '../gl/gl.module';
import { PartyActiveModule } from '../party-status/party-active.module';
import { SupplierPaymentsModule } from '../supplier-payments/supplier-payments.module';
import { SyncRulesService } from './sync-rules.service';

/** قواعد الدفع على POST /sync (الدفعة 3.7) — موديول لوحده عشان DataModule مايعتمدش على المحاسبة */
@Module({ imports: [DataModule, GlModule, PartyActiveModule, SupplierPaymentsModule], providers: [SyncRulesService] })
export class SyncRulesModule {}
