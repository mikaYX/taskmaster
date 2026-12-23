import { UnauthorizedException } from '@nestjs/common';
import { generateKeyPairSync, randomUUID } from 'crypto';
// Comes with @node-saml/node-saml, which signs and verifies with it.
import { SignedXml } from 'xml-crypto';
import { SamlService } from './saml.service';

/**
 * Signed responses through the real library: an assertion is accepted once. Nothing is
 * mocked but the settings and Redis.
 */
describe('SAML assertions', () => {
  const ENTITY_ID = 'taskmaster-sp';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const sign = (xml: string, element: string) => {
    const signature = new SignedXml({
      privateKey,
      signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
      canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
    });
    const xpath = `//*[local-name(.)='${element}']`;
    signature.addReference({
      xpath,
      transforms: [
        'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
        'http://www.w3.org/2001/10/xml-exc-c14n#',
      ],
      digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    });
    signature.computeSignature(xml, {
      location: {
        reference: `${xpath}/*[local-name(.)='Issuer']`,
        action: 'after',
      },
    });
    return signature.getSignedXml();
  };

  /** What an identity provider posts, without a request of ours behind it. */
  const response = (assertionId = `_${randomUUID()}`) => {
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 5 * 60_000).toISOString();
    const xml =
      `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_${randomUUID()}" Version="2.0" IssueInstant="${now}">` +
      `<saml:Issuer>idp</saml:Issuer>` +
      `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
      `<saml:Assertion ID="${assertionId}" Version="2.0" IssueInstant="${now}">` +
      `<saml:Issuer>idp</saml:Issuer>` +
      `<saml:Subject><saml:NameID>person-1</saml:NameID>` +
      `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${later}"/></saml:SubjectConfirmation></saml:Subject>` +
      `<saml:Conditions NotBefore="${now}" NotOnOrAfter="${later}"><saml:AudienceRestriction><saml:Audience>${ENTITY_ID}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
      `<saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>person@example.com</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>` +
      `</saml:Assertion></samlp:Response>`;
    return Buffer.from(
      sign(sign(xml, 'Assertion'), 'Response'),
      'utf8',
    ).toString('base64');
  };

  const stored = new Map<string, string>();
  const redis = {
    get: jest.fn(async (key: string) => stored.get(key) ?? null),
    del: jest.fn(async (key: string) => Number(stored.delete(key))),
    set: jest.fn(async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && stored.has(key)) return null;
      stored.set(key, value);
      return 'OK';
    }),
  };
  const settings = {
    getRawValue: jest.fn(async (key: string) =>
      key === 'auth.generic.saml.entityId'
        ? ENTITY_ID
        : key === 'auth.generic.saml.ssoUrl'
          ? 'https://idp.example.com/sso'
          : publicKey,
    ),
  };
  const service = new SamlService(settings as never, redis as never);

  it('accepts a response once, whichever server instance gets the copy', async () => {
    const posted = response();
    await expect(service.validateResponse(posted)).resolves.toMatchObject({
      email: 'person@example.com',
    });
    const other = new SamlService(settings as never, redis as never);
    await expect(other.validateResponse(posted)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('accepts the next assertion of the same person', async () => {
    await service.validateResponse(response());
    await expect(service.validateResponse(response())).resolves.toBeDefined();
  });

  it('remembers an assertion only while it could still be used', async () => {
    redis.set.mockClear();
    await service.validateResponse(response());
    const [key, , unit, ttl, condition] = redis.set.mock.calls[0] as unknown[];
    expect(key).toMatch(/^saml:/);
    expect([unit, condition]).toEqual(['PX', 'NX']);
    expect(ttl).toBeGreaterThan(4 * 60_000);
    expect(ttl).toBeLessThanOrEqual(5 * 60_000);
  });
});
