import { GlModule } from '../gl/gl.module';
import { Module } from '@nestjs/common';
import { PartyActiveModule } from '../party-status/party-active.module';
import { DataModule } from '../data/data.module';
import { DuesMonthService } from './dues-month.service';
import { DuesRefundService } from './dues-refund.service';
import { DuesController } from './dues.controller';
import { DuesRepository } from './dues.repository';
import { DuesService } from './dues.service';

/** 8.6.3 (DEC-0137): المستحقات والصرف — القراية من legacy_records، والكتابة عبر DataService.sync */
@Module({ imports: [DataModule, GlModule, PartyActiveModule], controllers: [DuesController], providers: [DuesService, DuesMonthService, DuesRefundService, DuesRepository], exports: [DuesService] })
export class DuesModule {}
