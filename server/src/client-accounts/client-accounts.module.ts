import { Module } from '@nestjs/common';
import { ClientAccountsController, ClientReportsController } from './client-accounts.controller';
import { ClientAccountsRepository } from './client-accounts.repository';
import { ClientAccountsService } from './client-accounts.service';

/** حسابات العملاء وتقاريرهم (13م.6و، م-4) — قراءة بس */
@Module({ controllers: [ClientAccountsController, ClientReportsController], providers: [ClientAccountsService, ClientAccountsRepository], exports: [ClientAccountsService] })
export class ClientAccountsModule {}
