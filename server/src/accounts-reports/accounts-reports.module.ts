import { Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module';
import { AccountsReportsController } from './accounts-reports.controller';
import { AccountsReportsRepository } from './accounts-reports.repository';
import { AccountsReportsService } from './accounts-reports.service';

/** تقارير الحسابات (13م.6ح، م-4/م-5) — قراءة بس */
@Module({ imports: [CostsModule], controllers: [AccountsReportsController], providers: [AccountsReportsService, AccountsReportsRepository] })
export class AccountsReportsModule {}
