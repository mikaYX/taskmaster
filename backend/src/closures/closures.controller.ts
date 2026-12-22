import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth';
import { Audit } from '../audit/decorators/audit.decorator';
import { AuditAction, AuditCategory } from '../audit/audit.constants';
import { ClosuresService } from './closures.service';
import { CreateClosureDto, UpdateClosureDto } from './dto/closure.dto';

@Controller('closures')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN', 'MANAGER')
export class ClosuresController {
  constructor(private readonly closures: ClosuresService) {}

  @Get()
  list() {
    return this.closures.list();
  }

  @Post()
  @Audit({
    action: AuditAction.CLOSURE_CREATED,
    category: AuditCategory.SETTINGS,
  })
  create(@Body() dto: CreateClosureDto) {
    return this.closures.create(dto);
  }

  @Put(':id')
  @Audit({
    action: AuditAction.CLOSURE_UPDATED,
    category: AuditCategory.SETTINGS,
  })
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateClosureDto) {
    return this.closures.update(id, dto);
  }

  @Delete(':id')
  @Audit({
    action: AuditAction.CLOSURE_DELETED,
    category: AuditCategory.SETTINGS,
  })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.closures.remove(id);
  }
}
