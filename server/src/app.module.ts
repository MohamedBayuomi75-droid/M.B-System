import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { LoggerModule } from 'nestjs-pino';
import { AuditModule } from './audit/audit.module';
import { DataModule } from './data/data.module';
import { EventsModule } from './events/domain-events';
import { AuthModule } from './auth/auth.module';
import { validateEnv } from './config/env.validation';
import { buildDataSourceOptions } from './database/typeorm-options';
import { HealthModule } from './health/health.module';
import { FilesModule } from './files/files.module';
import { CommonModule } from './common/common.module';
import { ProjectsModule } from './projects/projects.module';
import { WorkersModule } from './workers/workers.module';
import { PeopleModule } from './people/people.module';
import { PersonChangesModule } from './person-changes/person-changes.module';
import { LeavesModule } from './leaves/leaves.module';
import { DailiesModule } from './dailies/dailies.module';
import { DuesModule } from './dues/dues.module';
import { EquipmentModule } from './equipment/equipment.module';
import { CostsModule } from './costs/costs.module';
import { FieldItemsModule } from './field-items/field-items.module';
import { KpisModule } from './kpis/kpis.module';
import { GlModule } from './gl/gl.module';
import { NumberingModule } from './numbering/numbering.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OpsModule } from './ops/ops.module';
import { SettingsModule } from './settings/settings.module';
import { SystemModule } from './system/system.module';
import { ExpensesModule } from './expenses/expenses.module';
import { FixedAssetsModule } from './fixed-assets/fixed-assets.module';
import { GeneralExpensesModule } from './general-expenses/general-expenses.module';
import { FuelModule } from './fuel/fuel.module';
import { HrArchiveModule } from './hr-archive/hr-archive.module';
import { SitesCatalogModule } from './sites-catalog/sites-catalog.module';
import { ArchiveHubModule } from './archive-hub/archive-hub.module';
import { SearchModule } from './search/search.module';
import { SectionBoardsModule } from './section-boards/section-boards.module';
import { CustomFieldsModule } from './custom-fields/custom-fields.module';
import { ExcelImportModule } from './excel-import/excel-import.module';
import { HrReportsModule } from './hr-reports/hr-reports.module';
import { HrOpsModule } from './hr-ops/hr-ops.module';
import { PersonPageModule } from './person-page/person-page.module';
import { MyTasksModule } from './tasks/my-tasks.module';
import { SupplierExtrasModule } from './supplier-extras/supplier-extras.module';
import { ApprovalsModule } from './approvals/approvals.module';
import { PartiesModule } from './parties/parties.module';
import { ReferenceModule } from './reference/reference.module';
import { FinanceRulesModule } from './finance-rules/finance-rules.module';
import { StockModule } from './stock/stock.module';
import { ClientContractsModule } from './client-contracts/client-contracts.module';
import { ClientQuantitiesModule } from './client-quantities/client-quantities.module';
import { ClientCertificatesModule } from './client-certificates/client-certificates.module';
import { SubcontractorsModule } from './subcontractors/subcontractors.module';
import { ChequesModule } from './cheques/cheques.module';
import { RevenueInvoicesModule } from './revenue-invoices/revenue-invoices.module';
import { SupplyModule } from './supply/supply.module';
import { ClientCollectionsModule } from './client-collections/client-collections.module';
import { AccountsReportsModule } from './accounts-reports/accounts-reports.module';
import { ClientArchiveModule } from './client-archive/client-archive.module';
import { ClientCrmModule } from './client-crm/client-crm.module';
import { InventoryModule } from './inventory/inventory.module';
import { PartyStatusModule } from './party-status/party-status.module';
import { ClientComparisonModule } from './client-comparison/client-comparison.module';
import { ClientGuaranteesModule } from './client-guarantees/client-guarantees.module';
import { ClientAccountsModule } from './client-accounts/client-accounts.module';
import { WarehousesModule } from './warehouses/warehouses.module';
import { SupplierInvoicesModule } from './supplier-invoices/supplier-invoices.module';
import { SupplierPaymentsModule } from './supplier-payments/supplier-payments.module';
import { HistoryModule } from './history/history.module';
import { SyncRulesModule } from './sync-rules/sync-rules.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv, cache: true }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL || 'info',
        genReqId: (req, res) => {
          const id = (req.headers['x-request-id'] as string) || randomUUID();
          res.setHeader('x-request-id', id);
          return id;
        },
        // ممنوع تسجيل كلمات مرور أو توكنات
        redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', '*.password', '*.newPassword', '*.currentPassword'], censor: '[REDACTED]' },
        autoLogging: { ignore: (req) => req.url === '/api/health' },
        // المرحلة 4: كل سطر طلب فيه المستخدم (بعد التوثيق) جنب رقم الطلب
        customProps: (req) => ({ userId: (req as unknown as { user?: { id?: string } }).user?.id }),
        transport: process.env.NODE_ENV === 'development' && process.env.LOG_PRETTY !== 'false' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
      },
    }),
    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        ...buildDataSourceOptions(),
        migrationsRun: process.env.DB_MIGRATIONS_RUN === 'true',
        retryAttempts: 10,
        retryDelay: 2000,
      }),
    }),
    CommonModule,
    EventsModule,
    AuditModule,
    DataModule,
    AuthModule,
    HealthModule,
    FilesModule,
    ProjectsModule,
    WorkersModule, PeopleModule, PersonChangesModule, LeavesModule, DailiesModule, DuesModule, EquipmentModule, CostsModule, FieldItemsModule, GlModule, KpisModule,
    NumberingModule,
    NotificationsModule,
    OpsModule,
    SettingsModule,
    SystemModule,
    MyTasksModule,
    SupplierExtrasModule,
    ApprovalsModule,
    PersonPageModule,
    HrOpsModule,
    FuelModule,
    HrArchiveModule,
    ArchiveHubModule,
    SearchModule,
    SectionBoardsModule,
    CustomFieldsModule,
    SitesCatalogModule,
    ExcelImportModule,
    HrReportsModule,
    ExpensesModule, GeneralExpensesModule, FixedAssetsModule,
    SyncRulesModule, HistoryModule, PartiesModule, ReferenceModule, FinanceRulesModule, StockModule, ClientContractsModule, ClientQuantitiesModule, ClientCertificatesModule, SubcontractorsModule, ChequesModule, SupplyModule, RevenueInvoicesModule, ClientCollectionsModule, ClientGuaranteesModule, ClientAccountsModule, ClientCrmModule, ClientComparisonModule, ClientArchiveModule, AccountsReportsModule, InventoryModule, PartyStatusModule, WarehousesModule, SupplierInvoicesModule, SupplierPaymentsModule,
  ],
})
export class AppModule {}
