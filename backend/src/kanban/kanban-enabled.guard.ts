import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';

/** Turning the kanban boards off in the settings closes their API too, not only their screens. */
@Injectable()
export class KanbanEnabledGuard implements CanActivate {
  constructor(private readonly settings: SettingsService) {}

  async canActivate(): Promise<boolean> {
    if (await this.settings.getRawValue('addons.kanban.enabled')) return true;
    throw new NotFoundException('The kanban boards are turned off');
  }
}
