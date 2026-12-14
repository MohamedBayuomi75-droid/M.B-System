import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { GlModule } from '../gl/gl.module';
import { SubcontractorsController } from './subcontractors.controller';
import { SubAddGuard, SubEditGuard, SubViewGuard } from './subcontractors.guards';
import { SubcontractorsRepository } from './subcontractors.repository';
import { SubcontractorsService } from './subcontractors.service';

/** مقاولي الباطن (تصميم 2026-12-14): سجل، عقد ببنود، مستخلص بالكميات */
@Module({ imports: [ApprovalsModule, GlModule], controllers: [SubcontractorsController], providers: [SubcontractorsService, SubcontractorsRepository, SubViewGuard, SubAddGuard, SubEditGuard] })
export class SubcontractorsModule {}
