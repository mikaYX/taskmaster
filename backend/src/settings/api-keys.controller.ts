import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  UseGuards,
  HttpStatus,
  HttpCode,
} from '@nestjs/common';
import { ApiKeysService } from '../auth/api-keys.service';
import { JwtAuthGuard, RolesGuard } from '../auth/guards';
import { Roles } from '../auth/decorators';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import { Permission } from '../auth/permissions.enum';
import { Audit } from '../audit/decorators/audit.decorator';
import { AuditAction, AuditCategory } from '../audit/audit.constants';
import { CreateApiKeyDto } from './dto/create-api-key.dto';

@Controller('settings/api-keys')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class ApiKeysController {
  constructor(private apiKeysService: ApiKeysService) {}

  @Post()
  @Audit({
    action: AuditAction.API_KEY_CREATE,
    category: AuditCategory.AUTH,
  })
  @RequirePermission(Permission.SETTINGS_WRITE)
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateApiKeyDto) {
    return this.apiKeysService.createKey(
      dto.name,
      dto.description,
      dto.scopes,
      undefined,
      dto.siteIds,
    );
  }

  @Get()
  @RequirePermission(Permission.SETTINGS_READ)
  async list() {
    return this.apiKeysService.list();
  }

  @Delete(':id')
  @Audit({
    action: AuditAction.API_KEY_REVOKE,
    category: AuditCategory.AUTH,
  })
  @RequirePermission(Permission.SETTINGS_WRITE)
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(@Param('id', ParseIntPipe) id: number) {
    await this.apiKeysService.revoke(id);
  }

  @Post(':id/rotate')
  @Audit({
    action: AuditAction.API_KEY_ROTATE,
    category: AuditCategory.AUTH,
  })
  @RequirePermission(Permission.SETTINGS_WRITE)
  async rotate(@Param('id', ParseIntPipe) id: number) {
    return this.apiKeysService.rotate(id);
  }
}
