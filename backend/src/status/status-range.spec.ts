import { BadRequestException } from '@nestjs/common';
import { StatusService } from './status.service';

describe('StatusService - reading a period', () => {
  const findMany = jest.fn().mockResolvedValue([]);
  const service = new StatusService(
    {
      client: { status: { findMany } },
      buildSiteFilter: () => ({}),
    } as never,
    {} as never,
  );

  beforeEach(() => findMany.mockClear());

  it('reads a period of up to a year', async () => {
    await service.findByDateRange('2026-01-01', '2026-12-31');
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a longer period', '2025-01-01', '2026-12-31'],
    ['a date that is none', 'yesterday', '2026-01-02'],
    ['a missing date', '2026-01-01', undefined as unknown as string],
  ])('refuses %s instead of cutting the answer', async (_name, from, to) => {
    await expect(service.findByDateRange(from, to)).rejects.toThrow(
      BadRequestException,
    );
    expect(findMany).not.toHaveBeenCalled();
  });
});
