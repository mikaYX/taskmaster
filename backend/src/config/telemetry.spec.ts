const bootstrapOTel = jest.fn();
const loaded = jest.fn();
jest.mock('../otel-sdk', () => {
  loaded();
  return { bootstrapOTel };
});

/** Evaluates the module again, as a new process would. */
const load = () =>
  jest.requireActual<typeof import('./telemetry')>('./telemetry');

const VARIABLE = 'OTEL_EXPORTER_OTLP_ENDPOINT';

describe('telemetry', () => {
  const before = process.env[VARIABLE];

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  afterAll(() => {
    if (before === undefined) delete process.env[VARIABLE];
    else process.env[VARIABLE] = before;
  });

  it('does not load the SDK without a collector', async () => {
    delete process.env[VARIABLE];

    const { startTelemetry } = load();
    await startTelemetry();

    expect(loaded).not.toHaveBeenCalled();
  });

  it('loads the SDK on import with a collector, before the modules it instruments', async () => {
    process.env[VARIABLE] = 'http://collector:4318/v1/traces';

    const { startTelemetry } = load();
    expect(loaded).toHaveBeenCalledTimes(1);

    await startTelemetry();
    expect(bootstrapOTel).toHaveBeenCalledTimes(1);
  });
});
