import { Module } from '@nestjs/common';
import { ClientArchiveController } from './client-archive.controller';
import { ClientArchiveRepository } from './client-archive.repository';
import { ClientArchiveService } from './client-archive.service';

/** أرشيف العملاء (13م.6ح، م-4) — قراءة بس */
@Module({ controllers: [ClientArchiveController], providers: [ClientArchiveService, ClientArchiveRepository] })
export class ClientArchiveModule {}
