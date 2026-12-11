import { Module } from '@nestjs/common';
import { ClientComparisonController } from './client-comparison.controller';
import { ClientComparisonRepository } from './client-comparison.repository';
import { ClientComparisonService } from './client-comparison.service';

/** المقارنة وربط السلسلة (13م.6ز، م-4) — قراءة بس */
@Module({ controllers: [ClientComparisonController], providers: [ClientComparisonService, ClientComparisonRepository] })
export class ClientComparisonModule {}
