import { Module } from '@nestjs/common';
import { GlController } from './gl.controller';
import { GlRepository } from './gl.repository';
import { GlService } from './gl.service';

/** 10.1 (DEC-0148): المحاسبة العامة — دليل الحسابات ومراكز التكلفة والسنة المالية (جداول جديدة) */
@Module({ controllers: [GlController], providers: [GlService, GlRepository], exports: [GlService] })
export class GlModule {}
