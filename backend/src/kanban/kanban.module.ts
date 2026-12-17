import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { TodoActorService } from '../todos/todo-actor.service';
import { KanbanController } from './kanban.controller';
import { KanbanService } from './kanban.service';

@Module({
  imports: [SettingsModule],
  controllers: [KanbanController],
  providers: [KanbanService, TodoActorService],
  exports: [KanbanService],
})
export class KanbanModule {}
