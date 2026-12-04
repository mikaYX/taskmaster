import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser, Roles, RolesGuard } from '../auth';
import { CompositeAuthGuard } from '../auth/guards/composite-auth.guard';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { FileValidationPipe } from '../common/pipes/file-validation.pipe';
import { Audit } from '../audit/decorators/audit.decorator';
import { AuditCategory } from '../audit/audit.constants';
import { ListCorrectiveActionsDto } from './dto/list-corrective-actions.dto';
import { TaskExecutionService } from './task-execution.service';
import { CorrectiveValidationService } from './corrective-validation.service';
import {
  RejectActionDto,
  SubmitActionDto,
  ValidatorDto,
} from './dto/corrective-validation.dto';

class UpdateCorrectiveActionDto {
  @IsIn(['OPEN', 'CLOSED']) state: 'OPEN' | 'CLOSED';
  @IsOptional() @IsString() @MaxLength(2000) resolution?: string;
}

@Controller()
@UseGuards(CompositeAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN', 'MANAGER', 'USER')
export class TaskExecutionController {
  constructor(
    private readonly execution: TaskExecutionService,
    private readonly validation: CorrectiveValidationService,
  ) {}

  @Get('tasks/:taskId/action-validation')
  taskValidation(
    @Param('taskId', ParseIntPipe) taskId: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.validation.taskValidation(taskId, user);
  }

  @Put('tasks/:taskId/action-validation')
  @Audit({
    action: 'TASK_ACTION_VALIDATION_UPDATED',
    category: AuditCategory.TASK,
  })
  saveTaskValidation(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Body() dto: ValidatorDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.validation.saveTaskValidation(taskId, dto, user);
  }

  @Get('corrective-actions/validators')
  validators(@CurrentUser() user: JwtPayload) {
    return this.validation.siteCandidates(user);
  }

  @Get('corrective-actions/:id/options')
  options(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.validation.options(id, user);
  }

  @Post('corrective-actions/:id/submit')
  @Audit({
    action: 'CORRECTIVE_ACTION_SUBMITTED',
    category: AuditCategory.TASK,
  })
  submit(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SubmitActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.validation.submit(id, dto, user);
  }

  @Post('corrective-actions/:id/approve')
  @Audit({ action: 'CORRECTIVE_ACTION_APPROVED', category: AuditCategory.TASK })
  approve(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.validation.approve(id, user);
  }

  @Post('corrective-actions/:id/reject')
  @Audit({ action: 'CORRECTIVE_ACTION_REJECTED', category: AuditCategory.TASK })
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RejectActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.validation.reject(id, dto, user);
  }

  @Put('corrective-actions/:id/validator')
  @Audit({
    action: 'CORRECTIVE_ACTION_VALIDATOR_CHANGED',
    category: AuditCategory.TASK,
  })
  setValidator(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ValidatorDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.validation.setValidator(id, dto, user);
  }

  @Post('tasks/:taskId/execution/evidence')
  @Audit({ action: 'TASK_EVIDENCE_UPLOADED', category: AuditCategory.TASK })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  upload(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Query('date') date: string,
    @UploadedFile(
      new FileValidationPipe({
        allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        maxSizeBytes: 5 * 1024 * 1024,
      }),
    )
    file: { buffer: Buffer },
    @CurrentUser() user: JwtPayload,
  ) {
    return this.execution.upload(taskId, date, file.buffer, user);
  }

  @Get('tasks/:taskId/execution/evidence/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async download(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @CurrentUser() user: JwtPayload,
  ) {
    const result = await this.execution.download(taskId, id, user);
    return new StreamableFile(result.stream, {
      type: result.mimeType,
      length: result.size,
      disposition: 'attachment; filename="evidence"',
    });
  }

  @Get('tasks/:taskId/execution/assignees')
  assignees(
    @Param('taskId', ParseIntPipe) taskId: number,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.execution.assignees(taskId, user);
  }

  @Get('corrective-actions/search')
  search(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListCorrectiveActionsDto,
  ) {
    return this.execution.searchActions(user, query);
  }

  @Get('corrective-actions')
  list(@CurrentUser() user: JwtPayload) {
    return this.execution.listActions(user);
  }

  @Patch('corrective-actions/:id')
  @Audit({ action: 'CORRECTIVE_ACTION_UPDATED', category: AuditCategory.TASK })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCorrectiveActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.execution.updateAction(id, dto.state, dto.resolution, user);
  }
}
