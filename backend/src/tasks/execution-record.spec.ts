import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChecklistStepDto } from './dto/execution.dto';
import { SetStatusDto } from './dto/manage-status.dto';
import { CreateTaskDto } from './dto/create-task.dto';
import { prepareExecutionRecord } from './execution-record';

const check: ChecklistStepDto = {
  id: 'check',
  label: 'Inspect the panel',
  kind: 'CHECK',
  required: true,
};

describe('execution record validation', () => {
  it('keeps legacy tasks compatible without an execution payload', () => {
    expect(
      prepareExecutionRecord(undefined, undefined, 'SUCCESS'),
    ).toBeUndefined();
    expect(prepareExecutionRecord([], [], 'FAILED')).toBeUndefined();
  });
  it('requires every mandatory step before success', () => {
    expect(() => prepareExecutionRecord([check], undefined, 'SUCCESS')).toThrow(
      'incomplete',
    );
    expect(() =>
      prepareExecutionRecord(
        [check],
        [{ id: 'check', value: false }],
        'SUCCESS',
      ),
    ).toThrow('incomplete');
  });
  it('stores an independent snapshot of the labels and step kinds', () => {
    const step = { ...check };
    const record = prepareExecutionRecord(
      [step],
      [{ id: 'check', value: true }],
      'SUCCESS',
    );
    step.label = 'Renamed later';
    expect(record?.[0]).toEqual({ ...check, value: true });
  });
  it('allows failed controls to include partial answers or no answers', () => {
    expect(
      prepareExecutionRecord([check], undefined, 'FAILED'),
    ).toBeUndefined();
    expect(
      prepareExecutionRecord(
        [check],
        [{ id: 'check', value: false }],
        'FAILED',
      )?.[0].value,
    ).toBe(false);
  });
  it('accepts a zero measurement and skips missing optional steps', () => {
    expect(
      prepareExecutionRecord(
        [
          { ...check, kind: 'NUMBER' },
          { ...check, id: 'note', kind: 'TEXT', required: false },
        ],
        [{ id: 'check', value: 0 }],
        'SUCCESS',
      ),
    ).toHaveLength(1);
  });
  it.each([Infinity, NaN, '12', {}, true])(
    'rejects an invalid measurement %s',
    (value) => {
      expect(() =>
        prepareExecutionRecord(
          [{ ...check, kind: 'NUMBER' }],
          [{ id: 'check', value }],
          'SUCCESS',
        ),
      ).toThrow('Invalid answer');
    },
  );
  it('rejects blank text, unknown steps, duplicate answers, and arbitrary photo URLs', () => {
    expect(() =>
      prepareExecutionRecord(
        [{ ...check, kind: 'TEXT' }],
        [{ id: 'check', value: '  ' }],
        'SUCCESS',
      ),
    ).toThrow();
    expect(() =>
      prepareExecutionRecord(
        [check],
        [{ id: 'other', value: true }],
        'SUCCESS',
      ),
    ).toThrow();
    expect(() =>
      prepareExecutionRecord(
        [check],
        [
          { id: 'check', value: true },
          { id: 'check', value: true },
        ],
        'SUCCESS',
      ),
    ).toThrow();
    expect(() =>
      prepareExecutionRecord(
        [{ ...check, kind: 'PHOTO' }],
        [{ id: 'check', value: 'https://example.com/photo' }],
        'SUCCESS',
      ),
    ).toThrow();
  });
  it('accepts several photos on a step, within limits and without duplicates', () => {
    const photo: ChecklistStepDto = { ...check, kind: 'PHOTO' };
    const id = (n: number) =>
      `12345678-1234-4234-8234-${String(n).padStart(12, '0')}`;
    const submit = (value: unknown) =>
      prepareExecutionRecord([photo], [{ id: 'check', value }], 'SUCCESS');
    expect(submit([id(1), id(2)])?.[0].value).toEqual([id(1), id(2)]);
    expect(submit(id(1))?.[0].value).toBe(id(1));
    expect(() => submit([])).toThrow('incomplete');
    for (const value of [
      [id(1), id(1)],
      [id(1), 'https://example.com/photo'],
      Array.from({ length: 11 }, (_, n) => id(n)),
    ]) {
      expect(() => submit(value)).toThrow('Invalid answer');
    }
  });
  describe('problems pointed out on a failure', () => {
    const steps: ChecklistStepDto[] = [
      { ...check, id: 'files', subStepsWhen: 'FAILED' },
      { ...check, id: 'run', sub: true },
      { ...check, id: 'shot', kind: 'PHOTO' },
    ];
    it('keeps a flagged step without an answer, hidden sub-steps included', () => {
      const record = prepareExecutionRecord(steps, [], 'FAILED', [
        'run',
        'shot',
      ]);
      expect(record).toEqual([
        expect.objectContaining({ id: 'run', problem: true }),
        expect.objectContaining({ id: 'shot', problem: true }),
      ]);
      expect(record?.[0]).not.toHaveProperty('value');
    });
    it('keeps the answer of a sub-step of a compliant step on a failure', () => {
      const record = prepareExecutionRecord(
        steps,
        [
          { id: 'files', value: true },
          { id: 'run', value: false },
        ],
        'FAILED',
      );
      expect(record?.map((answer) => answer.id)).toEqual(['files', 'run']);
    });
    it('refuses a problem on a success or on an unknown step', () => {
      expect(() =>
        prepareExecutionRecord(steps, [], 'SUCCESS', ['run']),
      ).toThrow('Only a failure');
      expect(() =>
        prepareExecutionRecord(steps, [], 'FAILED', ['other']),
      ).toThrow('Unknown');
    });
  });
  describe('sub-steps', () => {
    const files: ChecklistStepDto = {
      ...check,
      id: 'files',
      label: 'Files opened',
      subStepsWhen: 'FAILED',
    };
    const run: ChecklistStepDto = {
      ...check,
      id: 'run',
      label: 'Run the job by hand',
      sub: true,
    };
    const steps = [files, run];

    it('ignores the sub-steps of a compliant step', () => {
      const record = prepareExecutionRecord(
        steps,
        [
          { id: 'files', value: true },
          { id: 'run', value: true },
        ],
        'SUCCESS',
      );
      expect(record).toEqual([
        {
          id: 'files',
          label: 'Files opened',
          kind: 'CHECK',
          required: true,
          value: true,
          conditional: true,
        },
      ]);
    });

    it('requires the mandatory sub-steps of a non-compliant step', () => {
      expect(() =>
        prepareExecutionRecord(
          steps,
          [{ id: 'files', value: false }],
          'SUCCESS',
        ),
      ).toThrow('Run the job by hand');
      const record = prepareExecutionRecord(
        steps,
        [
          { id: 'files', value: false },
          { id: 'run', value: true },
        ],
        'SUCCESS',
      );
      expect(record?.[1]).toMatchObject({
        parentId: 'files',
        parentLabel: 'Files opened',
      });
    });

    it('still requires an answer on the mandatory main step', () => {
      expect(() => prepareExecutionRecord(steps, [], 'SUCCESS')).toThrow(
        'Files opened',
      );
    });

    it('treats sub-steps shown at all times like ordinary steps', () => {
      expect(() =>
        prepareExecutionRecord(
          [check, run],
          [{ id: 'check', value: true }],
          'SUCCESS',
        ),
      ).toThrow('Run the job by hand');
    });

    it('keeps a conditional checkbox without sub-steps an ordinary one', () => {
      expect(() =>
        prepareExecutionRecord(
          [files],
          [{ id: 'files', value: false }],
          'SUCCESS',
        ),
      ).toThrow('incomplete');
    });

    it('accepts the hierarchy in a task definition and rejects unknown values', async () => {
      const errorsFor = async (executionChecklist: unknown) =>
        (
          await validate(
            plainToInstance(CreateTaskDto, { executionChecklist }),
            {
              whitelist: true,
              forbidNonWhitelisted: true,
            },
          )
        ).filter((error) => error.property === 'executionChecklist');
      expect(await errorsFor(steps)).toHaveLength(0);
      expect(
        await errorsFor([{ ...files, subStepsWhen: 'SOMETIMES' }]),
      ).toHaveLength(1);
    });
  });
  it('validates nested status DTOs including corrective action dates and null payloads', async () => {
    const valid = plainToInstance(SetStatusDto, {
      date: '2026-10-16',
      status: 'FAILED',
      executionAnswers: [{ id: 'check', value: false }],
      correctiveAction: { title: ' Repair panel ', dueDate: '2026-10-20' },
    });
    expect(await validate(valid)).toHaveLength(0);
    expect(valid.correctiveAction?.title).toBe('Repair panel');
    for (const payload of [
      { executionAnswers: null },
      { executionAnswers: [null] },
      { correctiveAction: null },
      { correctiveAction: { title: 'Fix panel', dueDate: '2026-02-31' } },
    ]) {
      expect(
        (
          await validate(
            plainToInstance(SetStatusDto, {
              date: '2026-10-16',
              status: 'FAILED',
              ...payload,
            }),
          )
        ).length,
      ).toBeGreaterThan(0);
    }
  });
  it('rejects null and duplicated checklist definitions', async () => {
    for (const executionChecklist of [null, [null], [check, check]]) {
      const errors = await validate(
        plainToInstance(CreateTaskDto, { executionChecklist }),
      );
      expect(
        errors.some((error) => error.property === 'executionChecklist'),
      ).toBe(true);
    }
  });
});
