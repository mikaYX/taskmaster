import { Injectable, Logger } from '@nestjs/common';
import type { EmailProvider, EmailOptions } from '../email.interface';
import { describeEmailError } from '../email-errors';

/**
 * SendGrid Email Provider.
 *
 * Sends emails via SendGrid API.
 * Optional provider - requires @sendgrid/mail package.
 */
@Injectable()
export class SendGridProvider implements EmailProvider {
  readonly name = 'sendgrid';
  /** Why the last send or connection test failed, null when it succeeded. */
  lastError: string | null = null;
  private readonly logger = new Logger(SendGridProvider.name);
  private client: unknown = null;

  configure(config: { apiKey: string }): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sgMail = require('@sendgrid/mail');
      sgMail.setApiKey(config.apiKey);
      sgMail.setTimeout(15_000);
      this.client = sgMail;
    } catch {
      this.logger.warn('SendGrid package not installed, provider unavailable');
    }
  }

  async send(options: EmailOptions): Promise<boolean> {
    this.lastError = null;
    if (!this.client) {
      this.logger.error('SendGrid client not configured');
      this.lastError = 'SendGrid is not configured (missing credentials).';
      return false;
    }

    try {
      const client = this.client as {
        send: (data: unknown) => Promise<unknown>;
      };
      await client.send({
        from: options.from,
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: options.text,
      });
      this.logger.log(`Email sent via SendGrid`);
      return true;
    } catch (error) {
      this.logger.error('Failed to send email via SendGrid', error);
      this.lastError = describeEmailError(error);
      return false;
    }
  }

  async testConnection(): Promise<boolean> {
    return this.client !== null;
  }
}
