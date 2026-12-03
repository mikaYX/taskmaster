import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { AuditExportController } from './audit-export.controller';
import { AuditExportService } from './audit-export.service';

@Module({
  imports: [SettingsModule],
  controllers: [AuditExportController],
  providers: [AuditExportService],
})
export class AuditExportModule {}
