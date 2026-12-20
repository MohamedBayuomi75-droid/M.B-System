import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { SupplierInvoicesController } from './supplier-invoices.controller';
import { SupplierInvoicesRepository } from './supplier-invoices.repository';
import { SupplierInvoicesService } from './supplier-invoices.service';

/** 7.2.4: فواتير ومرتجعات الموردين — Controller ← Service ← Repository، والكتابة عبر DataService.sync (معاملة واحدة) */
import { PartyStatusModule } from '../party-status/party-status.module';

import { FinanceRulesModule } from '../finance-rules/finance-rules.module';
@Module({ imports: [DataModule, PartyStatusModule, FinanceRulesModule], controllers: [SupplierInvoicesController], providers: [SupplierInvoicesService, SupplierInvoicesRepository], exports: [SupplierInvoicesService] })
export class SupplierInvoicesModule {}
