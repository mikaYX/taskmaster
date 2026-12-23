import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTaskDto } from './create-task.dto';
import { UpdateTaskDto } from './update-task.dto';

const refused = async (
  dto: typeof CreateTaskDto | typeof UpdateTaskDto,
  body: object,
) =>
  (await validate(plainToInstance(dto as typeof UpdateTaskDto, body))).some(
    ({ property }) => property === 'rrule',
  );

describe('rrule of a task', () => {
  it.each([
    ['a name alone', { name: 'Renamed' }],
    ['every field but the rule', { name: 'Renamed', periodicity: 'daily' }],
    ['a valid rule', { rrule: 'FREQ=DAILY;INTERVAL=2' }],
    ['no rule for a single date', { periodicity: 'once', rrule: null }],
  ])('an edit can send %s', async (_case, body) => {
    expect(await refused(UpdateTaskDto, body)).toBe(false);
  });

  it.each([
    ['alone', {}],
    ['with a periodicity', { periodicity: 'daily' }],
    ['with a single date', { periodicity: 'once' }],
  ])('a rule that gives no date is refused %s', async (_case, body) => {
    const rrule = 'FREQ=DAILY;INTERVAL=0';
    expect(await refused(UpdateTaskDto, { ...body, rrule })).toBe(true);
    expect(await refused(CreateTaskDto, { ...body, rrule })).toBe(true);
  });

  it('is not removed by an edit, and is needed by a new task', async () => {
    expect(await refused(UpdateTaskDto, { rrule: null })).toBe(true);
    expect(await refused(CreateTaskDto, { periodicity: 'daily' })).toBe(true);
    expect(await refused(CreateTaskDto, { periodicity: 'once' })).toBe(false);
  });
});
