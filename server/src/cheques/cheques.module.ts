import { Module } from '@nestjs/common';
import { GlModule } from '../gl/gl.module';
import { ChequesController } from './cheques.controller';
import { ChequeAddGuard, ChequeEditGuard, ChequeViewGuard } from './cheques.guards';
import { ChequesRepository } from './cheques.repository';
import { ChequesService } from './cheques.service';

/** دورة الشيكات (موافقة 2026-12-19) */
@Module({ imports: [GlModule], controllers: [ChequesController], providers: [ChequesService, ChequesRepository, ChequeViewGuard, ChequeAddGuard, ChequeEditGuard], exports: [ChequesService] })
export class ChequesModule {}
