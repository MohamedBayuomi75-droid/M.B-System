import { Module } from '@nestjs/common';
import { GlModule } from '../gl/gl.module';
import { PartyActiveModule } from '../party-status/party-active.module';
import { GeneralExpensesController } from './general-expenses.controller';
import { GxAddGuard, GxEditGuard, GxViewGuard } from './general-expenses.guards';
import { GeneralExpensesExtrasController } from './general-expenses-extras.controller';
import { GeneralExpensesExtrasRepository } from './general-expenses-extras.repository';
import { GeneralExpensesExtrasService } from './general-expenses-extras.service';
import { GeneralExpensesRepository } from './general-expenses.repository';
import { GeneralExpensesService } from './general-expenses.service';

/** المصروف العام ببند من الدليل (مرحلة ب، موافقة 2026-12-20) — مستقل عن مصاريف الأشخاص والمعدات */
@Module({ imports: [PartyActiveModule, GlModule], controllers: [GeneralExpensesExtrasController, GeneralExpensesController], providers: [GeneralExpensesService, GeneralExpensesRepository, GeneralExpensesExtrasService, GeneralExpensesExtrasRepository, GxViewGuard, GxAddGuard, GxEditGuard], exports: [GeneralExpensesService] })
export class GeneralExpensesModule {}
