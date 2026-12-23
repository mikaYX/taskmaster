import { describe, expect, it } from 'vitest';
import i18n from '@/lib/i18n';
import { createTaskSchema } from './task-creation.schema';

describe('createTaskSchema', () => {
    it.each(['daily', 'weekly', 'monthly', 'yearly', 'custom'])('asks for the start date of a %s task in the language of the user', (periodicity) => {
        const result = createTaskSchema.safeParse({ name: 'Ronde', description: 'Tour du site', periodicity });
        const message = result.error?.issues.find(({ path }) => path[0] === 'startDate')?.message;
        expect(message && i18n.exists(message)).toBe(true);
    });
});
