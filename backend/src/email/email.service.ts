import {
  Injectable,
  Logger,
  BadRequestException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { SettingsService } from '../settings';
import type { EmailProvider, EmailOptions } from './email.interface';
import {
  SmtpProvider,
  MailgunProvider,
  MailjetProvider,
  SendGridProvider,
} from './providers';
import CircuitBreaker from 'opossum';

/** Shorter than the delay after which any provider gives up. */
const SILENCE_MS = 8_000;

/**
 * Email Service.
 *
 * Orchestrates email sending via configured provider.
 * Provider selection via Settings.
 * No business logic - just email sending.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private breaker: CircuitBreaker;

  constructor(
    @Inject(forwardRef(() => SettingsService))
    private readonly settings: SettingsService,
    private readonly smtpProvider: SmtpProvider,
    private readonly mailgunProvider: MailgunProvider,
    private readonly mailjetProvider: MailjetProvider,
    private readonly sendgridProvider: SendGridProvider,
  ) {
    // Initialize Circuit Breaker
    this.breaker = new CircuitBreaker(
      async (provider: EmailProvider, options: any) => {
        const startedAt = Date.now();
        const sent = await provider.send(options);
        // A refused message is an answer. A long silence is a provider that is down: the
        // next messages must not wait for it one after the other.
        if (!sent && Date.now() - startedAt >= SILENCE_MS) {
          throw new Error(`No answer from ${provider.name}`);
        }
        return sent;
      },
      {
        // Giving up does not stop a message on its way, and a message believed lost is sent
        // again: the providers have shorter delays of their own, this is the last resort.
        timeout: 60_000,
        errorThresholdPercentage: 50,
        resetTimeout: 30000,
        name: 'email-provider',
      },
    );

    this.breaker.fallback(() => {
      this.logger.error(
        'Circuit Breaker Open: Email sending fallback triggered.',
      );
      return false; // Fail gracefully or queue for later? For now, return false.
    });

    this.breaker.on('open', () =>
      this.logger.warn('Email Circuit Breaker OPENED'),
    );
    this.breaker.on('close', () =>
      this.logger.log('Email Circuit Breaker CLOSED'),
    );
  }

  /**
   * Send an email using the configured provider.
   */
  async send(options: EmailOptions): Promise<boolean> {
    const enabled = await this.settings.getRawValue('email.enabled');
    if (!enabled) {
      this.logger.warn('Email sending is disabled');
      return false;
    }

    const provider = await this.getConfiguredProvider();
    const from =
      options.from || (await this.settings.getRawValue('email.from'));

    // Fire Circuit Breaker
    try {
      return (await this.breaker.fire(provider, {
        ...options,
        from,
      })) as boolean;
    } catch (error) {
      this.logger.error(`Email sending failed via Breaker: ${error.message}`);
      return false;
    }
  }

  /**
   * Send a test email.
   */
  async sendTest(
    to: string[],
    subject?: string,
    body?: string,
  ): Promise<{ success: boolean; provider: string }> {
    const provider = await this.getConfiguredProvider();

    const from = await this.settings.getRawValue('email.from');
    const success = await provider.send({
      to,
      from,
      subject: subject || 'Taskmaster - Test Email',
      html:
        body ||
        '<h1>Test Email</h1><p>This is a test email from Taskmaster.</p>',
      text: body || 'Test Email - This is a test email from Taskmaster.',
    });

    if (!success) {
      throw new BadRequestException(this.failureMessage(provider, 'send'));
    }
    return { success, provider: provider.name };
  }

  /**
   * Test the current provider connection.
   */
  async testConnection(): Promise<{ success: boolean; provider: string }> {
    const provider = await this.getConfiguredProvider();
    const success = await provider.testConnection();
    if (!success) {
      throw new BadRequestException(
        this.failureMessage(provider, 'connection'),
      );
    }
    return { success, provider: provider.name };
  }

  /**
   * Check if email feature is enabled and properly configured.
   * Used by MFA Email OTP to determine availability.
   */
  async getConfigStatus(): Promise<{
    enabled: boolean;
    configValid: boolean;
    provider: string;
  }> {
    const enabled = await this.settings.getRawValue('email.enabled');
    const providerName = await this.settings.getRawValue('email.provider');

    if (!enabled) {
      return { enabled: false, configValid: false, provider: providerName };
    }

    // Check if the current provider is properly configured
    const configValid = await this.isProviderConfigured(providerName);

    return { enabled, configValid, provider: providerName };
  }

  /**
   * Check if a specific provider has all required configuration.
   */
  private async isProviderConfigured(providerName: string): Promise<boolean> {
    try {
      const from = await this.settings.getRawValue('email.from');
      if (!from) return false;

      switch (providerName) {
        case 'smtp': {
          const host = await this.settings.getRawValue('email.smtp.host');
          return !!host;
        }
        case 'mailgun': {
          const apiKey = await this.settings.getRawValue(
            'email.mailgun.apiKey',
          );
          const domain = await this.settings.getRawValue(
            'email.mailgun.domain',
          );
          return !!(apiKey && domain);
        }
        case 'mailjet': {
          const apiKey = await this.settings.getRawValue(
            'email.mailjet.apiKey',
          );
          const secretKey = await this.settings.getRawValue(
            'email.mailjet.secretKey',
          );
          return !!(apiKey && secretKey);
        }
        case 'sendgrid': {
          const apiKey = await this.settings.getRawValue(
            'email.sendgrid.apiKey',
          );
          return !!apiKey;
        }
        default:
          return false;
      }
    } catch {
      return false;
    }
  }

  private failureMessage(
    provider: EmailProvider,
    what: 'send' | 'connection',
  ): string {
    const reason = provider.lastError || 'no detail was reported';
    return `${what === 'send' ? 'Test email not sent' : 'Connection test failed'} via ${provider.name}: ${reason}`;
  }

  /**
   * Get the configured and initialized provider.
   */
  private async getConfiguredProvider(): Promise<EmailProvider> {
    try {
      return await this.resolveProvider();
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      // A stored secret that cannot be decrypted (AUTH_SECRET changed, value
      // overwritten) used to surface as an opaque 500.
      throw new BadRequestException(
        'A stored mail credential cannot be read: enter the password / API key again in Settings > Email and save.',
      );
    }
  }

  private async resolveProvider(): Promise<EmailProvider> {
    const providerName = await this.settings.getRawValue('email.provider');

    switch (providerName) {
      case 'smtp':
        await this.configureSmtp();
        return this.smtpProvider;

      case 'mailgun':
        await this.configureMailgun();
        return this.mailgunProvider;

      case 'mailjet':
        await this.configureMailjet();
        return this.mailjetProvider;

      case 'sendgrid':
        await this.configureSendgrid();
        return this.sendgridProvider;

      default:
        throw new BadRequestException(
          `Unknown email provider: ${providerName}`,
        );
    }
  }

  private async configureSmtp(): Promise<void> {
    const host = await this.settings.getRawValue('email.smtp.host');
    const port = await this.settings.getRawValue('email.smtp.port');
    const user = await this.settings.getRawValue('email.smtp.user');
    const password = await this.settings.getRawValue('email.smtp.password');

    if (!host) {
      throw new BadRequestException('SMTP host not configured');
    }

    this.smtpProvider.configure({ host, port, user, password });
  }

  private async configureMailgun(): Promise<void> {
    const apiKey = await this.settings.getRawValue('email.mailgun.apiKey');
    const domain = await this.settings.getRawValue('email.mailgun.domain');

    if (!apiKey || !domain) {
      throw new BadRequestException('Mailgun credentials not configured');
    }

    this.mailgunProvider.configure({ apiKey, domain });
  }

  private async configureMailjet(): Promise<void> {
    const apiKey = await this.settings.getRawValue('email.mailjet.apiKey');
    const secretKey = await this.settings.getRawValue(
      'email.mailjet.secretKey',
    );

    if (!apiKey || !secretKey) {
      throw new BadRequestException('Mailjet credentials not configured');
    }

    this.mailjetProvider.configure({ apiKey, secretKey });
  }

  private async configureSendgrid(): Promise<void> {
    const apiKey = await this.settings.getRawValue('email.sendgrid.apiKey');

    if (!apiKey) {
      throw new BadRequestException('SendGrid API key not configured');
    }

    this.sendgridProvider.configure({ apiKey });
  }
}
