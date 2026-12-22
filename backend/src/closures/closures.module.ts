import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings';
import { ClosuresController } from './closures.controller';
import { ClosuresService } from './closures.service';
import { PlanningRulesSinceService } from './planning-rules-since.service';

@Module({
  imports: [SettingsModule],
  controllers: [ClosuresController],
  providers: [ClosuresService, PlanningRulesSinceService],
})
export class ClosuresModule {}
