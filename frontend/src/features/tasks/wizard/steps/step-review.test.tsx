import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FormProvider, useForm } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreateTaskFormValues } from '../../schemas/task-creation.schema';
import { StepReview } from './step-review';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../api', () => ({ wizardApi: { previewTask: vi.fn().mockResolvedValue([]) } }));

function Review({ recurrenceMode }: { recurrenceMode: CreateTaskFormValues['recurrenceMode'] }) {
    const form = useForm<CreateTaskFormValues>({
        defaultValues: { name: 'Round', periodicity: 'daily', startDate: new Date('2026-10-16'), recurrenceMode },
    });
    return (
        <QueryClientProvider client={new QueryClient()}>
            <FormProvider {...form}>
                <StepReview />
            </FormProvider>
        </QueryClientProvider>
    );
}

afterEach(cleanup);

describe('the recurrence mode on the review step', () => {
    it.each([
        ['ON_SCHEDULE', 'onSchedule'],
        ['FROM_COMPLETION', 'fromCompletion'],
    ] as const)('is named, not shown as %s', (mode, key) => {
        render(<Review recurrenceMode={mode} />);
        expect(screen.getByText(`taskWizard.recurrence.${key}`)).toBeDefined();
        expect(screen.queryByText(mode)).toBeNull();
    });
});
