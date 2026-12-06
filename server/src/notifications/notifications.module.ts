import { Global, Module } from '@nestjs/common';
import { BackupAlertService } from './backup-alert.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Global()
@Module({ controllers: [NotificationsController], providers: [NotificationsService, BackupAlertService], exports: [NotificationsService, BackupAlertService] })
export class NotificationsModule {}
