// Cloudflare Access in front of the staff side (security audit, Dec 2026). Access is Cloudflare's
// identity gateway: staff sign in through the store's identity provider (Google Workspace, Microsoft,
// GitHub, or Cloudflare's one-time email code) with that provider's passkeys or second factor, and
// Cloudflare adds a signed JWT to every request it lets through. This file checks that JWT, so a
// request that somehow reaches the Worker around Access (a workers.dev URL, a misconfigured route)
// is still refused. It is a check of Cloudflare's signature with WebCrypto, not a login system.
//
// On only when both CF_ACCESS_TEAM_DOMAIN (e.g. goinpostal.cloudflareaccess.com) and CF_ACCESS_AUD
// (the Access application's audience tag) are set. Setup steps: site/security/README.md.
const certCache = new Map<string, { keys: JsonWebKey[]; until: number }>();

const b64uBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const b64uJson = (s: string) => JSON.parse(new TextDecoder().decode(b64uBytes(s)));

export const accessEnabled = (env: Env) => !!(env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUD);

async function certs(team: string, now: number, fetcher: typeof fetch): Promise<JsonWebKey[]> {
  const hitc = certCache.get(team);
  if (hitc && hitc.until > now) return hitc.keys;
  const res = await fetcher(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Access certs: ${res.status}`);
  const keys = ((await res.json()) as { keys?: JsonWebKey[] }).keys ?? [];
  certCache.set(team, { keys, until: now + 3600_000 });
  return keys;
}

export interface AccessIdentity { email: string | null; sub: string | null; service_token: boolean }

/** The identity Cloudflare Access vouches for on this request, or null when the token is missing or not valid for this app. */
export async function verifyAccess(env: Env, request: Request, now = Date.now(), fetcher: typeof fetch = fetch): Promise<AccessIdentity | null> {
  if (!accessEnabled(env)) return null;
  const team = String(env.CF_ACCESS_TEAM_DOMAIN).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const token = request.headers.get('cf-access-jwt-assertion') ?? /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1];
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = b64uJson(parts[0]), claims = b64uJson(parts[1]);
    if (header.alg !== 'RS256') return null;
    const aud: string[] = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(env.CF_ACCESS_AUD!)) return null;
    if (claims.iss !== `https://${team}`) return null;
    if (typeof claims.exp !== 'number' || claims.exp * 1000 < now) return null;
    if (typeof claims.nbf === 'number' && claims.nbf * 1000 > now + 60_000) return null;
    const jwk = (await certs(team, now, fetcher)).find((k: any) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64uBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    return { email: claims.email ?? null, sub: claims.sub ?? null, service_token: !claims.email && !!claims.common_name };
  } catch (e: any) {
    console.warn('access token check failed', e?.message);
    return null;
  }
}
/** Tests only. */
export const clearAccessCache = () => certCache.clear();
