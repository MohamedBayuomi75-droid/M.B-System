import { Module } from '@nestjs/common';
import { GlModule } from '../gl/gl.module';
import { PartyActiveModule } from '../party-status/party-active.module';
import { AssetPaymentsService } from './asset-payments.service';
import { DepreciationService } from './depreciation.service';
import { FixedAssetsController } from './fixed-assets.controller';
import { AssetAddGuard, AssetApproveGuard, AssetEditGuard, AssetRejectGuard, AssetViewGuard } from './fixed-assets.guards';
import { FixedAssetsRepository } from './fixed-assets.repository';
import { FixedAssetsService } from './fixed-assets.service';

/** الأصول الثابتة والإهلاك والبيع (الدفعة 5) — صلاحية صفحة gl.assets */
@Module({ imports: [PartyActiveModule, GlModule], controllers: [FixedAssetsController], providers: [FixedAssetsService, AssetPaymentsService, DepreciationService, FixedAssetsRepository, AssetViewGuard, AssetAddGuard, AssetEditGuard, AssetApproveGuard, AssetRejectGuard], exports: [AssetPaymentsService] })
export class FixedAssetsModule {}
