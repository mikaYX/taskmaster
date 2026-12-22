import type { PrismaService } from '../prisma';
import type { SettingsService } from '../settings/settings.service';
import { SETTINGS_REGISTRY } from '../settings/settings.registry';
import { loadSiteCountryResolver } from '../sites/site-country';
import { loadFromCompletionContext } from '../scheduler/from-completion-context';
import { loadClosures, type Assignees } from '../closures/closure-calendar';
import { PLANNING_RULES_SINCE } from '../closures/planning-rules-since.service';
import type { InstanceService, PlanningRules } from './instance.service';

/** Shared inputs; callers retain ownership of their computation and history windows. */
export async function loadPlanningContext(
  client: PrismaService['client'],
  settings: SettingsService,
) {
  const [country, enabled, start, end, closures, since] = await Promise.all([
    settings.getRawValue('app.country'),
    settings.getRawValue('FROM_COMPLETION_ENABLED'),
    settings.getRawValue('SCHEDULE_DEFAULT_START_TIME'),
    settings.getRawValue('SCHEDULE_DEFAULT_END_TIME'),
    loadClosures(client),
    client.config.findUnique({ where: { key: PLANNING_RULES_SINCE } }),
  ]);
  const countryForSite = await loadSiteCountryResolver(
    client,
    country || SETTINGS_REGISTRY['app.country'].default,
  );
  const windowDefaults = {
    start: start || SETTINGS_REGISTRY.SCHEDULE_DEFAULT_START_TIME.default,
    end: end || SETTINGS_REGISTRY.SCHEDULE_DEFAULT_END_TIME.default,
  };
  const rulesSince = since ? new Date(since.value) : undefined;
  return {
    countryForSite,
    windowDefaults,
    rulesSince,
    /** Closures of the task, and the day from which the current rules apply. */
    rulesFor(
      task: { id: number; siteId?: number | null; skipClosures?: boolean },
      assignees?: Assignees,
    ): PlanningRules {
      return {
        since: rulesSince,
        closureOn:
          task.skipClosures === false
            ? undefined
            : closures.of(task, assignees),
      };
    },
    async fromCompletion(
      task: Pick<
        Parameters<InstanceService['computeInstances']>[0],
        'id' | 'recurrenceMode' | 'rrule'
      >,
      start: Date,
      end: Date,
    ) {
      return (enabled ?? SETTINGS_REGISTRY.FROM_COMPLETION_ENABLED.default) &&
        task.recurrenceMode === 'FROM_COMPLETION' &&
        task.rrule
        ? loadFromCompletionContext(client, task.id, start, end)
        : undefined;
    },
  };
}
