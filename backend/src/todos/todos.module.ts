import { Module } from '@nestjs/common';
import { TodosService } from './todos.service';
import { TodosController } from './todos.controller';
import { TodoActorService } from './todo-actor.service';
import { TodoTemplatesController } from './todo-templates.controller';
import { TodoTemplatesService } from './todo-templates.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailModule } from '../email/email.module';
import { SettingsModule } from '../settings/settings.module';

@Module({
  imports: [NotificationsModule, EmailModule, SettingsModule],
  controllers: [TodoTemplatesController, TodosController],
  providers: [TodosService, TodoActorService, TodoTemplatesService],
  exports: [TodosService],
})
export class TodosModule {}
