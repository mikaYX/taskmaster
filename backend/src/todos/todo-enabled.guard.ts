import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';

/** Turning the todolist off in the settings closes its API too, not only its screens. */
@Injectable()
export class TodoEnabledGuard implements CanActivate {
  constructor(private readonly settings: SettingsService) {}

  async canActivate(): Promise<boolean> {
    if (await this.settings.getRawValue('addons.todolist.enabled')) return true;
    throw new NotFoundException('The todolist is turned off');
  }
}
