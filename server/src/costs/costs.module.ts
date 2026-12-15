import { Module } from '@nestjs/common';
import { ClientAccountsModule } from '../client-accounts/client-accounts.module';
import { DataModule } from '../data/data.module';
import { CostsController, ProjectCostController } from './costs.controller';
import { CostsRepository } from './costs.repository';
import { CostsService } from './costs.service';
import { PartyActiveModule } from '../party-status/party-active.module';

/** 8.8.3 (DEC-0142): التكاليف وتكلفة المشروع — القراية من legacy_records، والكتابة عبر DataService.sync */
@Module({ imports: [DataModule, PartyActiveModule, ClientAccountsModule], controllers: [CostsController, ProjectCostController], providers: [CostsService, CostsRepository], exports: [CostsService] })
export class CostsModule {}
