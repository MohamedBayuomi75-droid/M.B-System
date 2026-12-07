import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ActivationController } from './activation.controller';
import { ActivationRepository } from './activation.repository';
import { ActivationService } from './activation.service';
import { GlController } from './gl.controller';
import { GlRepository } from './gl.repository';
import { GlService } from './gl.service';
import { JournalsController } from './journals.controller';
import { JournalsRepository } from './journals.repository';
import { JournalsService } from './journals.service';
import { OpeningController } from './opening.controller';
import { OpeningRepository } from './opening.repository';
import { OpeningService } from './opening.service';
import { PostingController } from './posting.controller';
import { PostingRepository } from './posting.repository';
import { PostingService } from './posting.service';

/** المحاسبة العامة (DEC-0148): 10.1 الدليل ومراكز التكلفة والسنة المالية، و10.2–10.7 القيود والترحيل والقوائم (وضع ظل)، و10.8 بوابة التفعيل */
@Module({ imports: [ApprovalsModule], controllers: [GlController, JournalsController, PostingController, OpeningController, ActivationController], providers: [ActivationService, ActivationRepository, GlService, GlRepository, JournalsService, JournalsRepository, PostingService, PostingRepository, OpeningService, OpeningRepository], exports: [GlService, JournalsService, PostingService] })
export class GlModule {}
