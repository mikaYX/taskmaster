import { Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { EmailService } from './email.service';
import { SmtpProvider } from './providers';

jest.mock('nodemailer');

const later = (ms: number, outcome: () => unknown) =>
  new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(outcome());
      } catch (error) {
        reject(error as Error);
      }
    }, ms);
  });

describe('A slow mail server', () => {
  const sendMail = jest.fn();
  const createTransport = nodemailer.createTransport as jest.Mock;
  let service: EmailService;

  beforeEach(() => {
    jest.useFakeTimers();
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    sendMail.mockReset();
    createTransport.mockReset().mockReturnValue({ sendMail });
    const values: Record<string, unknown> = {
      'email.enabled': true,
      'email.provider': 'smtp',
      'email.from': 'taskmaster@example.com',
      'email.smtp.host': 'mail.example.com',
      'email.smtp.port': 587,
    };
    service = new EmailService(
      { getRawValue: async (key: string) => values[key] } as never,
      new SmtpProvider(),
      {} as never,
      {} as never,
      {} as never,
    );
  });
  afterEach(() => jest.useRealTimers());

  const message = { to: ['a@example.com'], subject: 'Late', text: 'Late' };
  const send = async (ms: number) => {
    const result = service.send(message);
    await jest.advanceTimersByTimeAsync(ms);
    return result;
  };

  it('reports as sent a message accepted after twenty seconds', async () => {
    sendMail.mockImplementation(() => later(20_000, () => ({})));
    await expect(send(20_000)).resolves.toBe(true);
  });

  it('gives the connection up before the message is believed lost', async () => {
    sendMail.mockResolvedValue({});
    await send(0);

    const { connectionTimeout, socketTimeout } =
      createTransport.mock.calls[0][0];
    expect(connectionTimeout).toBeLessThanOrEqual(10_000);
    expect(connectionTimeout + socketTimeout).toBeLessThan(60_000);
  });

  it('that does not answer is not waited for again by the next messages', async () => {
    sendMail.mockImplementation(() =>
      later(10_000, () => {
        throw new Error('Connection timeout');
      }),
    );
    await expect(send(10_000)).resolves.toBe(false);
    await expect(send(0)).resolves.toBe(false);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('that refuses one message still receives the next ones', async () => {
    sendMail.mockRejectedValueOnce(new Error('550 unknown recipient'));
    await expect(send(0)).resolves.toBe(false);
    sendMail.mockResolvedValue({});
    await expect(send(0)).resolves.toBe(true);
  });
});
