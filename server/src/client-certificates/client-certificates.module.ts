import { Module } from '@nestjs/common';
import { GlModule } from '../gl/gl.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ClientCertificatesController } from './client-certificates.controller';
import { CertAddGuard, CertEditGuard } from './client-certificates.guards';
import { ClientCertificatesRepository } from './client-certificates.repository';
import { ClientCertificatesService } from './client-certificates.service';
import { FinanceRulesModule } from '../finance-rules/finance-rules.module';
import { PartyActiveModule } from '../party-status/party-active.module';

/** مستخلصات العملاء (13م.6ج، م-4) */
@Module({ imports: [ApprovalsModule, PartyActiveModule, FinanceRulesModule, GlModule], controllers: [ClientCertificatesController], providers: [ClientCertificatesService, ClientCertificatesRepository, CertAddGuard, CertEditGuard] })
export class ClientCertificatesModule {}
