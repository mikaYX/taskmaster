import { toTaskResponse } from './task-response.dto';

describe('toTaskResponse', () => {
  it('returns the settings the edit page saves back', () => {
    const settings = {
      priority: 'CRITICAL',
      project: 'Site A',
      category: 'Safety',
      useGlobalWindowDefaults: false,
      windowStartTime: '06:00',
      windowEndTime: '09:30',
      isContinuousBlock: true,
      siteId: 3,
    };
    const day = new Date('2026-12-01T00:00:00Z');

    expect(
      toTaskResponse({
        id: 1,
        name: 'Panel check',
        periodicity: 'daily',
        description: 'Check the panel',
        procedureUrl: null,
        startDate: day,
        endDate: null,
        activeUntil: null,
        skipWeekends: false,
        skipHolidays: false,
        createdAt: day,
        updatedAt: day,
        ...settings,
      }),
    ).toMatchObject(settings);
  });
});
