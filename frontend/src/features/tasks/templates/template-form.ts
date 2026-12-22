import type { UpdateTaskDto } from '@/api/types';
import type { CreateTaskFormValues } from '../schemas/task-creation.schema';
import { restoreRecurrence } from '../utils/rrule-parser';
import { generateRRuleFromForm } from '../utils/rrule-utils';

/** Form values of a saved template. `day` stands in for the dates, which a template has not. */
export function templateToForm(definition: UpdateTaskDto, day: Date): CreateTaskFormValues {
    const periodicity = definition.periodicity ?? 'daily';
    return {
        name: definition.name ?? '',
        description: definition.description ?? '',
        executionChecklist: definition.executionChecklist ?? [],
        priority: definition.priority ?? 'MEDIUM',
        procedureMode: 'URL',
        interval: 1,
        ...restoreRecurrence(periodicity, definition.rrule),
        periodicity,
        startDate: day,
        endDate: day,
        recurrenceMode: definition.recurrenceMode ?? 'ON_SCHEDULE',
        dueOffset: definition.dueOffset ?? undefined,
        skipWeekends: definition.skipWeekends ?? true,
        skipHolidays: definition.skipHolidays ?? true,
        skipClosures: definition.skipClosures ?? true,
        useGlobalWindowDefaults: definition.useGlobalWindowDefaults ?? true,
        windowStartTime: definition.windowStartTime ?? undefined,
        windowEndTime: definition.windowEndTime ?? undefined,
        isContinuousBlock: definition.isContinuousBlock ?? false,
        excludeFromAnalytics: definition.excludeFromAnalytics ?? false,
        userIds: [],
        groupIds: [],
    } as unknown as CreateTaskFormValues;
}

/** What changes in the template. The rule is only sent when the recurrence was touched. */
export function formToTemplate(values: CreateTaskFormValues, initial: CreateTaskFormValues): UpdateTaskDto {
    const rrule = generateRRuleFromForm(values);
    const definition: UpdateTaskDto = {
        name: values.name,
        description: values.description,
        executionChecklist: values.executionChecklist ?? [],
        priority: values.priority,
        periodicity: values.periodicity,
        recurrenceMode: values.recurrenceMode,
        skipWeekends: values.skipWeekends,
        skipHolidays: values.skipHolidays,
        skipClosures: values.skipClosures,
        useGlobalWindowDefaults: values.useGlobalWindowDefaults !== false,
        excludeFromAnalytics: values.excludeFromAnalytics === true,
    };
    if (values.dueOffset !== undefined && values.dueOffset !== null) definition.dueOffset = values.dueOffset;
    if (!definition.useGlobalWindowDefaults) {
        definition.windowStartTime = values.windowStartTime ?? undefined;
        definition.windowEndTime = values.windowEndTime ?? undefined;
    }
    // The saved rule, and the block setting that shapes it, are left alone when untouched.
    if (rrule && rrule !== generateRRuleFromForm(initial)) {
        definition.rrule = rrule;
        definition.isContinuousBlock = values.isContinuousBlock === true;
    }
    return definition;
}
