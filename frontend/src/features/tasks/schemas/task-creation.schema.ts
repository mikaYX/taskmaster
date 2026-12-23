import { z } from 'zod';
import { validateTaskDate } from '@/utils/task-date-validation';

export const periodicityEnum = z.enum(['daily', 'weekly', 'monthly', 'yearly', 'custom']);
export const priorityEnum = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

const notificationsSchema = z.object({
    channelId: z.number(),
    notifyOnFailed: z.boolean(),
    notifyOnMissing: z.boolean(),
    notifyOnReminder: z.boolean(),
    reminderOffsetMinutes: z.number().int().min(15).max(1440).multipleOf(15),
    emailUserIds: z.array(z.number()).optional(),
    emailGroupIds: z.array(z.number()).optional(),
    emailCustom: z.array(z.string().email("taskWizard.validation.invalidEmail")).optional(),
});

const baseSchema = z.object({
    name: z.string().min(3, "taskWizard.validation.nameMin").max(50, "taskWizard.validation.nameMax"),
    executionChecklist: z.array(z.object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
        label: z.string().trim().min(1).max(255),
        kind: z.enum(['CHECK', 'TEXT', 'NUMBER', 'PHOTO']),
        required: z.boolean(),
        sub: z.boolean().optional(),
        subStepsWhen: z.enum(['ALWAYS', 'FAILED']).optional(),
    })).max(50).optional(),
    description: z.string().min(5, "taskWizard.validation.descriptionMin"),
    priority: priorityEnum.default('MEDIUM'),
    procedureMode: z.enum(['URL', 'UPLOAD']).default('URL'),
    procedureUrl: z.string().url("taskWizard.validation.invalidUrl").optional().or(z.literal('')),
    procedureFile: z.custom<File>((val) => val instanceof File || val === undefined, "Expected a File").optional(),
    // Periodicity is handled by discriminated union below
    timezone: z.string().optional().refine((val) => {
        if (!val) return true;
        try {
            Intl.DateTimeFormat(undefined, { timeZone: val });
            return true;
        } catch {
            return false;
        }
    }, { message: "taskWizard.validation.invalidTimezone" }),
    dueOffset: z.number().min(0).optional(),

    interval: z.number().min(1).default(1),
    byWeekday: z.array(z.number().min(0).max(6)).optional(),
    bySetPos: z.number().min(-1).max(4).optional(),
    byMonthDay: z.number().min(1).max(31).optional(),
    customFreq: z.enum(['daily', 'weekly', 'monthly', 'yearly']).optional(), // Legacy support
    customRuleType: z.enum(['every_x_days', 'selected_weekdays', 'weeks_of_month', 'days_of_year']).optional(),
    byYearDay: z.array(z.number().min(1).max(366)).optional(),
    isContinuousBlock: z.boolean().default(false).optional(),
    excludeFromAnalytics: z.boolean().default(false).optional(),

    recurrenceMode: z.enum(['ON_SCHEDULE', 'FROM_COMPLETION']).optional().default('ON_SCHEDULE'),

    useGlobalWindowDefaults: z.boolean().default(true),
    windowStartTime: z.string().nullable().optional(),
    windowEndTime: z.string().nullable().optional(),
    notifications: z.array(notificationsSchema).optional(),
    actionValidation: z.object({
        enabled: z.boolean(),
        target: z.string(),
    }).refine(value => !value.enabled || !!value.target, { path: ['target'], message: "actionValidation.required" }).optional(),
    escalation: z.object({
        enabled: z.boolean(),
        delayHours: z.number().int().min(1).max(720),
        emailUserIds: z.array(z.number()),
        emailGroupIds: z.array(z.number()),
        emailCustom: z.array(z.string().email("taskWizard.validation.invalidEmail")),
        channelIds: z.array(z.number()),
    }).optional(),
});

const schedulingSchema = z.object({
    startDate: z.date({ error: 'validation.required' }),
    skipWeekends: z.boolean().default(false),
    skipHolidays: z.boolean().default(false),
    skipClosures: z.boolean().default(true),
});

const assignmentsSchema = z.object({
    userIds: z.array(z.number()).default([]),
    groupIds: z.array(z.number()).default([]),
});

interface V2SchedulingData {
    useGlobalWindowDefaults?: boolean;
    windowStartTime?: string | null;
    windowEndTime?: string | null;
}

const v2SchedulingRefinement = (data: V2SchedulingData, ctx: z.RefinementCtx) => {
    if (data.useGlobalWindowDefaults === false) {
        if (!data.windowStartTime) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "taskWizard.validation.startTimeRequired",
                path: ["windowStartTime"],
            });
        } else if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(data.windowStartTime)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "taskWizard.validation.invalidTimeFormat",
                path: ["windowStartTime"],
            });
        }

        if (!data.windowEndTime) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "taskWizard.validation.endTimeRequired",
                path: ["windowEndTime"],
            });
        } else if (!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(data.windowEndTime)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "taskWizard.validation.invalidTimeFormat",
                path: ["windowEndTime"],
            });
        }
    }
};

const taskUnionSchema = z.discriminatedUnion('periodicity', [
    baseSchema.extend({
        periodicity: z.literal('daily'),
        ...schedulingSchema.shape,
        ...assignmentsSchema.shape
    }).superRefine(v2SchedulingRefinement),
    baseSchema.extend({
        periodicity: z.literal('weekly'),
        ...schedulingSchema.shape,
        ...assignmentsSchema.shape
    }).superRefine(v2SchedulingRefinement),
    baseSchema.extend({
        periodicity: z.literal('monthly'),
        ...schedulingSchema.shape,
        ...assignmentsSchema.shape
    }).superRefine(v2SchedulingRefinement),
    baseSchema.extend({
        periodicity: z.literal('yearly'),
        ...schedulingSchema.shape,
        endDate: z.date({ error: 'validation.required' }),
        ...assignmentsSchema.shape
    }).superRefine(v2SchedulingRefinement),
    baseSchema.extend({
        periodicity: z.literal('custom'),
        customRuleType: z.enum(['every_x_days', 'selected_weekdays', 'weeks_of_month', 'days_of_year']),
        ...schedulingSchema.shape,
        ...assignmentsSchema.shape
    }).superRefine(v2SchedulingRefinement).superRefine((data, ctx) => {
        if (data.customRuleType === 'every_x_days') {
            if (!data.interval || data.interval < 1) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: "taskWizard.validation.intervalMin", path: ["interval"] });
            }
        } else if (data.customRuleType === 'selected_weekdays') {
            if (!data.byWeekday || data.byWeekday.length === 0) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: "taskWizard.validation.selectWeekday", path: ["byWeekday"] });
            }
        } else if (data.customRuleType === 'weeks_of_month') {
            if (data.bySetPos === undefined || data.bySetPos === 0) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: "taskWizard.validation.selectWeekPosition", path: ["bySetPos"] });
            }
            if (!data.byWeekday || data.byWeekday.length === 0) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: "taskWizard.validation.selectWeekday", path: ["byWeekday"] });
            }
        } else if (data.customRuleType === 'days_of_year') {
            if (!data.byYearDay || data.byYearDay.length === 0 || data.byYearDay.some(d => d < 1 || d > 366)) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: "taskWizard.validation.selectYearDay", path: ["byYearDay"] });
            }
        }
    }),
])

type OriginalDates = { startDate?: Date | null; endDate?: Date | null };

const sameDay = (a: Date, b?: Date | null) =>
    !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * "Not in the past" only matters for a date being chosen. When editing, a date
 * the task already has must not block saving everything else.
 */
const dateRules = (original?: OriginalDates) => (
    data: { periodicity: string; startDate?: Date; endDate?: Date },
    ctx: z.RefinementCtx,
) => {
    if (data.startDate && !sameDay(data.startDate, original?.startDate)) {
        const startResult = validateTaskDate(data.periodicity, data.startDate, 'startDate');
        if (!startResult.isValid) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: startResult.errorMessage,
                path: ["startDate"],
            });
        }
    }

    // In this schema, `endDate` is used dynamically for yearly tasks (or it could be optional for others depending on form usage)
    if (data.endDate && !sameDay(data.endDate, original?.endDate)) {
        const endResult = validateTaskDate(data.periodicity, data.endDate, 'endDate');
        if (!endResult.isValid) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: endResult.errorMessage,
                path: ["endDate"],
            });
        }
    }
};

export const createTaskSchema = taskUnionSchema.superRefine(dateRules());

/** Same rules for an existing task, whose current dates are always accepted. */
export const buildEditTaskSchema = (original?: OriginalDates) => taskUnionSchema.superRefine(dateRules(original));

export type CreateTaskFormValues = z.infer<typeof createTaskSchema>;

