/**
 * Addresses exempt from the per-address limits and lockout (AUTH_LOCKOUT_IP_WHITELIST),
 * typically a gateway shared by many users. The per-account protections still apply.
 */
export function lockoutExemptAddresses(): ReadonlySet<string> {
  return new Set(
    (process.env.AUTH_LOCKOUT_IP_WHITELIST ?? '')
      .split(',')
      .map((ip) => ip.trim())
      .filter(Boolean),
  );
}
