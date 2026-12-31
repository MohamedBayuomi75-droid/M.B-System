import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { DuesModule } from '../dues/dues.module';
import { FixedAssetsModule } from '../fixed-assets/fixed-assets.module';
import { GeneralExpensesModule } from '../general-expenses/general-expenses.module';
import { GlModule } from '../gl/gl.module';
import { SubcontractorsModule } from '../subcontractors/subcontractors.module';
import { SupplierPaymentsModule } from '../supplier-payments/supplier-payments.module';
import { ChequesController } from './cheques.controller';
import { ChequeAddGuard, ChequeEditGuard, ChequeViewGuard } from './cheques.guards';
import { ChequesRepository } from './cheques.repository';
import { ChequesService } from './cheques.service';

/** دورة الشيكات (موافقة 2026-12-19) — كل قسم بيقول المستحق اللي الشيك المرتد رجّعه لسه موجود ولا لأ */
@Module({ imports: [DataModule, GlModule, DuesModule, SupplierPaymentsModule, SubcontractorsModule, FixedAssetsModule, GeneralExpensesModule], controllers: [ChequesController], providers: [ChequesService, ChequesRepository, ChequeViewGuard, ChequeAddGuard, ChequeEditGuard], exports: [ChequesService] })
export class ChequesModule {}
