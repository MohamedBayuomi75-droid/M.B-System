import { Module } from '@nestjs/common';
import { GlModule } from '../gl/gl.module';
import { SupplyController } from './supply.controller';
import { SupplyAddGuard, SupplyEditGuard, SupplyViewGuard } from './supply.guards';
import { SupplyRepository } from './supply.repository';
import { SupplyService } from './supply.service';

/** التوريدات G8 (موافقة 2026-12-19) */
@Module({ imports: [GlModule], controllers: [SupplyController], providers: [SupplyService, SupplyRepository, SupplyViewGuard, SupplyAddGuard, SupplyEditGuard] })
export class SupplyModule {}
