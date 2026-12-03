import {
  Controller,
  Get,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, Roles, RolesGuard } from '../auth';
import { CompositeAuthGuard } from '../auth/guards/composite-auth.guard';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { AuditService } from '../audit/audit.service';
import { AuditAction, AuditCategory } from '../audit/audit.constants';
import { AuditExportQueryDto } from './audit-export-query.dto';
import { AuditExportService } from './audit-export.service';
import { renderAuditFile } from './audit-file';
import { AUDIT_FILE_TEXT } from './audit-file-text';

@Controller('audit-export')
@UseGuards(CompositeAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN', 'MANAGER')
export class AuditExportController {
  constructor(
    private readonly exports: AuditExportService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async download(
    @Query() query: AuditExportQueryDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<StreamableFile> {
    const data = await this.exports.collect(query, user.username);
    const pdf = await renderAuditFile(data);
    // Reads are not logged automatically, and taking proofs out of the application must be.
    await this.audit.log({
      action: AuditAction.AUDIT_FILE_EXPORTED,
      actorId: user.sub,
      actorName: user.username,
      target: `Site:${query.siteId}`,
      category: AuditCategory.SYSTEM,
      details: { startDate: query.startDate, endDate: query.endDate },
    });
    const name = `${AUDIT_FILE_TEXT[data.lang].fileName}_${data.site.code.replace(/[^a-zA-Z0-9_-]/g, '_')}_${query.startDate}_${query.endDate}.pdf`;
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="${name}"`,
    });
  }
}
