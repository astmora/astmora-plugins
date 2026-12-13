import type { CredentialScope, OpsCredentialView } from '../lib/opsApi';

export function credentialSupportsScope(
  cred: OpsCredentialView,
  scope: CredentialScope,
): boolean {
  const scopes =
    Array.isArray(cred.scopes) && cred.scopes.length > 0
      ? cred.scopes
      : cred.authKind === 'password'
        ? (['ssh', 'mysql', 'postgres', 'redis', 'rdp', 's3', 'elasticsearch'] as CredentialScope[])
        : (['ssh'] as CredentialScope[]);
  if (
    scope === 'mysql' ||
    scope === 'postgres' ||
    scope === 'redis' ||
    scope === 'rdp' ||
    scope === 's3' ||
    scope === 'elasticsearch'
  ) {
    if (cred.authKind === 'private_key' && !cred.hasPassword) return false;
  }
  return scopes.includes(scope);
}

export function formatCredentialOptionLabel(cred: OpsCredentialView): string {
  const acct = cred.domain ? `${cred.domain}\\${cred.username || '-'}` : cred.username || '-';
  const kindTag =
    cred.authKind === 'private_key'
      ? '私钥'
      : cred.authKind === 'mfa'
        ? 'MFA'
        : '密码';
  return `${cred.name} (${acct} · ${kindTag})`;
}
