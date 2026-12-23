import { Injectable, Logger } from '@nestjs/common';
import { Client } from 'ldapts';
import { TestLdapConnectionDto } from '../settings/dto/test-ldap.dto';
import { SettingsService } from '../settings/settings.service';

/** The directory could not say whether the password is right. */
export class LdapUnavailableError extends Error {
  constructor() {
    super('The LDAP directory did not answer');
  }
}

const CLIENT_TIMEOUTS = { timeout: 5000, connectTimeout: 5000 };

/** LDAP result codes `busy` and `unavailable`; the others are an answer. */
const NO_ANSWER_CODES = [51, 52];

/** The directory answered, and refused: network errors have no numeric code. */
function isRefusal(error: unknown): boolean {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'number' && !NO_ANSWER_CODES.includes(code);
}

/** RFC 4515: these characters have a meaning in a filter and are sent as `\\hh`. */
function escapeFilterValue(value: string): string {
  return value.replace(
    /[\\*()\0]/g,
    (char) => `\\${char.charCodeAt(0).toString(16).padStart(2, '0')}`,
  );
}

function buildSearchFilter(template: string, username: string): string {
  return template.replace(/\{\{user(?:name|mail)\}\}/g, () =>
    escapeFilterValue(username),
  );
}

@Injectable()
export class LdapService {
  private readonly logger = new Logger(LdapService.name);

  constructor(private readonly settingsService: SettingsService) {}

  /**
   * Authenticate a user against LDAP.
   * Prompts the LDAP server to bind with the given username and password.
   * If successful, fetches the user's profile information.
   *
   * @param username The username (often email or sAMAccountName)
   * @param password The raw password
   * @returns Profile data if successful, null if LDAP is disabled or auth fails.
   * @throws LdapUnavailableError when the directory cannot tell.
   */
  async authenticate(
    username: string,
    password: string,
  ): Promise<{ username: string; email: string; fullname: string } | null> {
    // A directory accepts a bind without password as an anonymous one.
    if (!password) return null;

    const isEnabled =
      await this.settingsService.getRawValue('auth.ldap.enabled');
    if (!isEnabled) {
      return null; // LDAP not active
    }

    const url = await this.settingsService.getRawValue('auth.ldap.url');
    const bindDn = await this.settingsService.getRawValue('auth.ldap.bindDn');
    const bindPassword = await this.settingsService.getRawValue(
      'auth.ldap.bindPassword',
    );
    const searchBase = await this.settingsService.getRawValue(
      'auth.ldap.searchBase',
    );
    const searchFilterTemplate = await this.settingsService.getRawValue(
      'auth.ldap.searchFilter',
    );

    if (!url || !searchBase || !searchFilterTemplate) {
      this.logger.warn(
        'LDAP is enabled but missing configuration (URL, Base, Filter).',
      );
      return null;
    }

    const client = new Client({ url, ...CLIENT_TIMEOUTS });

    try {
      // 1. Initial bind (service account or anonymous if left empty)
      if (bindDn && bindPassword) {
        await client.bind(bindDn, bindPassword);
      }

      // 2. Search for the user to get their actual DN
      const searchFilter = buildSearchFilter(searchFilterTemplate, username);
      const { searchEntries } = await client.search(searchBase, {
        filter: searchFilter,
        scope: 'sub',
        attributes: [
          'dn',
          'mail',
          'displayName',
          'cn',
          'sAMAccountName',
          'uid',
        ],
      });

      if (searchEntries.length === 0) {
        this.logger.debug(
          `LDAP Search yielded no results for filter: ${searchFilter}`,
        );
        await client.unbind();
        return null;
      }

      const userEntry = searchEntries[0];
      const userDn = userEntry.dn;

      // 3. Bind with the user's explicit DN and provided password to verify credentials
      // Note: We create a fresh client to avoid state issues or we can unbind and rebind
      const userClient = new Client({ url, ...CLIENT_TIMEOUTS });
      try {
        await userClient.bind(userDn, password);
        await userClient.unbind();
      } catch (bindErr: any) {
        this.logger.warn(
          `LDAP bind failed for user ${username}: ${bindErr.message}`,
        );
        await userClient.unbind().catch(() => {});
        if (!isRefusal(bindErr)) throw bindErr;
        await client.unbind().catch(() => {});
        return null; // Password incorrect
      }

      await client.unbind();

      // Ensure a valid email
      const email =
        typeof userEntry.mail === 'string'
          ? userEntry.mail
          : Array.isArray(userEntry.mail)
            ? userEntry.mail[0]
            : username;

      // Ensure a valid fullname
      const fullname =
        typeof userEntry.displayName === 'string'
          ? userEntry.displayName
          : typeof userEntry.cn === 'string'
            ? userEntry.cn
            : username;

      const emailStr = String(email).toLowerCase();
      return {
        username: emailStr, // often systems use email as the taskmaster username
        email: emailStr,
        fullname: String(fullname),
      };
    } catch (error: any) {
      this.logger.error(
        `LDAP Integration error: ${error.message}`,
        error.stack,
      );
      try {
        await client.unbind();
      } catch {
        // ignore unbind error
      }
      throw new LdapUnavailableError();
    }
  }

  /**
   * Test an LDAP connection with provided configuration before saving.
   */
  async testConnection(
    dto: TestLdapConnectionDto,
  ): Promise<{ success: boolean; message: string }> {
    const { url, bindDn, bindPassword, searchBase, searchFilter } = dto;
    const client = new Client({ url, ...CLIENT_TIMEOUTS });

    try {
      if (bindDn && bindPassword) {
        await client.bind(bindDn, bindPassword);
      } else {
        // Anonymous bind attempt
        await client.bind('', '');
      }

      if (searchBase && searchFilter) {
        const testFilter = buildSearchFilter(searchFilter, 'testUser');
        await client.search(searchBase, {
          filter: testFilter,
          scope: 'sub',
          attributes: ['dn'],
          sizeLimit: 1,
        });
      }

      await client.unbind();
      return { success: true, message: 'LDAP connection successful.' };
    } catch (error: any) {
      this.logger.error(`LDAP Test Connection Error: ${error.message}`);
      try {
        await client.unbind();
      } catch {
        // ignore unbind error
      }
      return { success: false, message: error.message };
    }
  }
}
