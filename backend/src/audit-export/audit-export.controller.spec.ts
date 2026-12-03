import { RequestMethod } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../auth/guards/roles.guard';
import { isGuestAllowed } from '../auth/guards/guest-allowlist';
import { GlobalValidationPipe } from '../common/pipes/validation.pipe';
import { AuditExportController } from './audit-export.controller';
import { AuditExportQueryDto } from './audit-export-query.dto';

const allows = (user: object) =>
  new RolesGuard(new Reflector()).canActivate({
    getHandler: () => AuditExportController.prototype.download,
    getClass: () => AuditExportController,
    switchToHttp: () => ({ getRequest: () => ({ user, method: 'GET' }) }),
  } as never);

describe('AuditExportController access', () => {
  it('is reserved to managers and super admins', () => {
    expect(allows({ role: 'SUPER_ADMIN' })).toBe(true);
    expect(allows({ role: 'MANAGER' })).toBe(true);
    expect(allows({ role: 'USER' })).toBe(false);
    expect(allows({ role: 'GUEST' })).toBe(false);
    expect(
      allows({ role: 'API_KEY', isApiKey: true, permissions: ['export:read'] }),
    ).toBe(false);
  });

  it('is closed to TV screens', () => {
    const method = RequestMethod[RequestMethod.GET];
    for (const view of ['DASHBOARD', 'ANALYTICS'] as const) {
      expect(isGuestAllowed(method, '/api/audit-export', view)).toBe(false);
    }
  });

  it('receives the site as a number and refuses a malformed query', async () => {
    const pipe = new GlobalValidationPipe();
    const meta = { type: 'query' as const, metatype: AuditExportQueryDto };
    const query = { startDate: '2026-11-01', endDate: '2026-11-30' };
    await expect(
      pipe.transform({ ...query, siteId: '3' }, meta),
    ).resolves.toMatchObject({ siteId: 3 });
    await expect(pipe.transform(query, meta)).rejects.toThrow();
  });
});
