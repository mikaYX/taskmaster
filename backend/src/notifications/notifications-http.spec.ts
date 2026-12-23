import { NotificationsService } from './notifications.service';
import { safeFetch } from '../common/utils/url-validator.util';

jest.mock('../common/utils/url-validator.util', () => ({
  safeFetch: jest.fn(),
}));

describe('notification HTTP failures', () => {
  const service = new NotificationsService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const config = {
    webhookUrl: 'https://secret.example/token',
    botToken: 'secret',
    chatId: 'secret',
    headers: { Authorization: 'secret' },
  };
  const send = (channel: string) =>
    service['sendToChannel']({
      scope: 'broadcast',
      type: channel,
      config,
      message: 'message',
      subject: 'subject',
      details: [],
    });
  const fetchMock = safeFetch as jest.Mock;
  let log: jest.SpyInstance;
  beforeEach(() => {
    fetchMock.mockReset();
    log = jest.spyOn(service['logger'], 'error').mockImplementation();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each(
    ['SLACK', 'TEAMS', 'TELEGRAM', 'DISCORD', 'WEBHOOK'].flatMap((channel) =>
      [400, 429, 500].map((status) => [channel, status] as const),
    ),
  )(
    '%s propagates and logs HTTP %s without secrets',
    async (channel, status) => {
      fetchMock.mockResolvedValue({
        ok: false,
        status,
        headers: new Headers(),
        statusText: 'secret',
        text: async () => 'secret',
      });
      await expect(send(channel)).rejects.toThrow(`${channel}: HTTP ${status}`);
      expect(log).toHaveBeenCalledWith(`${channel}: HTTP ${status}`);
      expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
    },
  );

  it.each(['2', 'Mon, 09 Nov 2026 12:00:02 GMT'])(
    'waits for Retry-After %s before propagating 429',
    async (retryAfter) => {
      jest.useFakeTimers().setSystemTime(new Date('2026-11-09T12:00:00Z'));
      fetchMock.mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({ 'Retry-After': retryAfter }),
      });
      let settled = false;
      const result = send('SLACK').catch((error) => {
        settled = true;
        return error;
      });
      await jest.advanceTimersByTimeAsync(1999);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(await result).toMatchObject({ message: 'SLACK: HTTP 429' });
    },
  );

  it('does not wait for a long Retry-After, and leaves the service alone until then', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-09T12:00:00Z'));
    fetchMock.mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': '1800' }),
    });
    // Nothing has to be advanced for it to answer.
    await expect(send('TEAMS')).rejects.toThrow('TEAMS: HTTP 429');
    await expect(send('TEAMS')).rejects.toThrow('TEAMS: paused');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    jest.setSystemTime(new Date('2026-11-09T12:30:01Z'));
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    await expect(send('TEAMS')).resolves.toBeUndefined();
  });

  it('asks again after an hour, however long the pause asked for', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-09T12:00:00Z'));
    fetchMock.mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': '99999999' }),
    });
    await expect(send('TEAMS')).rejects.toThrow('TEAMS: HTTP 429');

    jest.setSystemTime(new Date('2026-11-09T13:00:01Z'));
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    await expect(send('TEAMS')).resolves.toBeUndefined();
  });

  it.each(['SLACK', 'TEAMS', 'TELEGRAM', 'DISCORD', 'WEBHOOK'])(
    '%s accepts success',
    async (channel) => {
      fetchMock.mockResolvedValue({ ok: true, status: 204 });
      await expect(send(channel)).resolves.toBeUndefined();
      expect(log).not.toHaveBeenCalled();
    },
  );
  it.each(['SLACK', 'TEAMS', 'TELEGRAM', 'DISCORD', 'WEBHOOK'])(
    '%s rejects missing credentials rather than acknowledging a delivery',
    async (type) => {
      await expect(
        service['sendToChannel']({
          scope: 'broadcast',
          type,
          config: {},
          message: 'message',
          subject: 'subject',
          details: [],
        }),
      ).rejects.toThrow('incomplete channel configuration');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['SLACK', { text: 'message' }],
    ['TEAMS', { text: 'message' }],
    ['DISCORD', { content: 'message' }],
    [
      'TELEGRAM',
      { chat_id: 'secret', text: 'message', parse_mode: 'Markdown' },
    ],
  ])('preserves the %s payload', async (type, payload) => {
    fetchMock.mockResolvedValue({ ok: true });
    await send(type as string);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(payload);
  });
});
