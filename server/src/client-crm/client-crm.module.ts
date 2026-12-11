import { Module } from '@nestjs/common';
import { ClientCrmController } from './client-crm.controller';
import { CrmAddGuard, CrmEditGuard } from './client-crm.guards';
import { ClientCrmRepository } from './client-crm.repository';
import { ClientCrmService } from './client-crm.service';

/** CRM العملاء (13م.6ز، م-4) */
@Module({ controllers: [ClientCrmController], providers: [ClientCrmService, ClientCrmRepository, CrmAddGuard, CrmEditGuard] })
export class ClientCrmModule {}
