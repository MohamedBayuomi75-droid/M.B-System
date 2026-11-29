import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { GlController } from './gl.controller';
import { GlRepository } from './gl.repository';
import { GlService } from './gl.service';
import { JournalsController } from './journals.controller';
import { JournalsRepository } from './journals.repository';
import { JournalsService } from './journals.service';
import { PostingController } from './posting.controller';
import { PostingRepository } from './posting.repository';
import { PostingService } from './posting.service';

/** المحاسبة العامة (DEC-0148): 10.1 الدليل ومراكز التكلفة والسنة المالية، و10.2 القيود والميزان وكشف الحساب (جداول جديدة، وضع ظل) */
@Module({ imports: [ApprovalsModule], controllers: [GlController, JournalsController, PostingController], providers: [GlService, GlRepository, JournalsService, JournalsRepository, PostingService, PostingRepository], exports: [GlService, JournalsService] })
export class GlModule {}
