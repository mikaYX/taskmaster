/**
 * What a template keeps of a task. Dates, assignees, recipients, channels and
 * escalation are left out: they belong to one task or one site.
 */
export interface TemplateDefinition {
  name: string;
  periodicity: string;
  description: string;
  priority?: string;
  project?: string;
  category?: string;
  /** External link only: an uploaded file is copied separately. */
  procedureUrl?: string;
  executionChecklist?: unknown[];
  skipWeekends?: boolean;
  skipHolidays?: boolean;
  skipClosures?: boolean;
  recurrenceMode?: string;
  /** Without its start date, which is chosen at deployment. */
  rrule?: string;
  timezone?: string;
  dueOffset?: number;
  useGlobalWindowDefaults?: boolean;
  windowStartTime?: string;
  windowEndTime?: string;
  isContinuousBlock?: boolean;
  excludeFromAnalytics?: boolean;
}

/** Removes the DTSTART part of a rule, in both of its written forms. */
export function stripRuleStart(rrule: string): string {
  return rrule
    .split(/\r?\n/)
    .filter((line) => !/^DTSTART/i.test(line.trim()))
    .join('\n')
    .replace(/(^|;|:)DTSTART=[^;]*;?/i, '$1')
    .replace(/;$/, '')
    .trim();
}

/** Anchors a rule on a new first day, written the way the task wizard does. */
export function anchorRule(rrule: string, startDate: string): string {
  const rule = stripRuleStart(rrule).replace(/^RRULE:/i, '');
  return `DTSTART:${startDate.replace(/-/g, '')}T000000Z\nRRULE:${rule}`;
}

export function definitionOf(task: {
  [key: string]: unknown;
}): TemplateDefinition {
  const keys = [
    'name',
    'periodicity',
    'description',
    'priority',
    'project',
    'category',
    'procedureUrl',
    'executionChecklist',
    'skipWeekends',
    'skipHolidays',
    'skipClosures',
    'recurrenceMode',
    'rrule',
    'timezone',
    'dueOffset',
    'useGlobalWindowDefaults',
    'windowStartTime',
    'windowEndTime',
    'isContinuousBlock',
    'excludeFromAnalytics',
  ] as const;
  const definition = Object.fromEntries(
    keys
      .filter((key) => task[key] !== null && task[key] !== '')
      .filter((key) => task[key] !== undefined)
      .map((key) => [key, task[key]]),
  ) as unknown as TemplateDefinition;
  if (definition.rrule) definition.rrule = stripRuleStart(definition.rrule);
  if (definition.procedureUrl?.startsWith('local:')) {
    delete definition.procedureUrl;
  }
  if (definition.useGlobalWindowDefaults !== false) {
    delete definition.windowStartTime;
    delete definition.windowEndTime;
  }
  return definition;
}
