import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { StockModule } from '../stock/stock.module';
import { InventoryController } from './inventory.controller';
import { InvAddGuard, InvEditGuard } from './inventory.guards';
import { InventoryRepository } from './inventory.repository';
import { InventoryService } from './inventory.service';

/** تكلفة المخزون والتقييم والجرد (13م.8أ، B-20/B-50) */
import { PartyStatusModule } from '../party-status/party-status.module';

@Module({ imports: [DataModule, StockModule, PartyStatusModule], controllers: [InventoryController], providers: [InventoryService, InventoryRepository, InvAddGuard, InvEditGuard], exports: [InventoryService] })
export class InventoryModule {}
