const STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export interface OAuthRuntimeEnv {
  APP_URL?: string;
  GITHUB_TOKEN?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_PROJECT_OWNER?: string;
  SESSION_SECRET?: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function randomHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return toHex(bytes);
}

function getSigningSecret(env: OAuthRuntimeEnv): string {
  return (
    (env.SESSION_SECRET || '').trim() ||
    (env.GITHUB_CLIENT_SECRET || '').trim() ||
    (env.GITHUB_TOKEN || '').trim() ||
    'riton-fallback-ephemeral-secret'
  );
}

async function deriveHmacKey(secret: string): Promise<CryptoKey> {
  const raw = await globalThis.crypto.subtle.digest('SHA-256', textEncoder.encode(`hmac:${secret}`));
  return globalThis.crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const raw = await globalThis.crypto.subtle.digest('SHA-256', textEncoder.encode(`aes:${secret}`));
  return globalThis.crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await deriveHmacKey(secret);
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return toHex(new Uint8Array(sig));
}

function parseValidOrigin(rawUrl: string | undefined): string | null {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === 'MY_APP_URL') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function isLocalhostOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
  } catch {
    return false;
  }
}

export function getRequestOrigin(request: Request): string {
  const parsedUrl = new URL(request.url);
  const forwardedProtoRaw = request.headers.get('x-forwarded-proto');
  const forwardedHostRaw = request.headers.get('x-forwarded-host') || request.headers.get('host');

  const proto = forwardedProtoRaw
    ? forwardedProtoRaw.split(',')[0].trim().toLowerCase()
    : parsedUrl.protocol.replace(/:$/, '');
  const host = forwardedHostRaw ? forwardedHostRaw.split(',')[0].trim() : parsedUrl.host;

  if (host && (proto === 'http' || proto === 'https')) {
    return `${proto}://${host}`;
  }
  return parsedUrl.origin;
}

export function getPublicAppOrigin(request: Request, env: OAuthRuntimeEnv): string {
  const reqOrigin = getRequestOrigin(request);
  const configuredOrigin = parseValidOrigin(env.APP_URL);

  if (configuredOrigin) {
    if (isLocalhostOrigin(reqOrigin) && !isLocalhostOrigin(configuredOrigin)) {
      return configuredOrigin;
    }
    if (!isLocalhostOrigin(reqOrigin)) {
      return reqOrigin;
    }
    return configuredOrigin;
  }

  return reqOrigin;
}

export function isHttpsRequest(request: Request, env: OAuthRuntimeEnv): boolean {
  const origin = getPublicAppOrigin(request, env);
  return origin.startsWith('https://');
}

export function isAllowedRequestOrigin(request: Request, env: OAuthRuntimeEnv): boolean {
  const originHeader = request.headers.get('origin');
  const reqOrigin = getRequestOrigin(request);
  const configuredOrigin = parseValidOrigin(env.APP_URL);

  if (originHeader) {
    return originHeader === reqOrigin || (configuredOrigin !== null && originHeader === configuredOrigin);
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      return refOrigin === reqOrigin || (configuredOrigin !== null && refOrigin === configuredOrigin);
    } catch {
      return false;
    }
  }

  const secFetchSite = request.headers.get('sec-fetch-site');
  return secFetchSite === 'same-origin';
}

export function getRedirectUri(
  request: Request,
  env: OAuthRuntimeEnv,
  callbackPath = '/auth/callback',
): string {
  return `${getPublicAppOrigin(request, env)}${callbackPath}`;
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Lax' | 'Strict' | 'None';
    path?: string;
    maxAge?: number;
  } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (typeof options.maxAge === 'number') {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
    if (options.maxAge <= 0) {
      parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    }
  }
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  return parts.join('; ');
}

export async function createOAuthState(
  env: OAuthRuntimeEnv,
): Promise<{ state: string; nonce: string }> {
  const stateId = randomHex(16);
  const nonce = randomHex(32);
  const expiresAt = Date.now() + STATE_TTL_MS;
  const sig = await hmacHex(getSigningSecret(env), `${stateId}:${expiresAt}:${nonce}`);
  return {
    state: `${stateId}.${expiresAt}.${sig}`,
    nonce,
  };
}

export async function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  env: OAuthRuntimeEnv,
): Promise<boolean> {
  if (!incomingState || !cookieNonce) return false;
  const parts = incomingState.split('.');
  if (parts.length !== 3) return false;
  const [stateId, expRaw, sig] = parts;
  if (!stateId || !expRaw || !sig) return false;

  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return false;
  }

  const expectedSig = await hmacHex(getSigningSecret(env), `${stateId}:${expiresAt}:${cookieNonce}`);
  return timingSafeEqualStr(sig, expectedSig);
}

export async function sealSessionToken(
  accessToken: string,
  env: OAuthRuntimeEnv,
): Promise<string> {
  const key = await deriveAesKey(getSigningSecret(env));
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const payload = JSON.stringify({
    t: accessToken,
    exp: Date.now() + SESSION_TTL_MS,
  });
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    textEncoder.encode(payload),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
}

export async function unsealSessionToken(
  sealed: string | undefined,
  env: OAuthRuntimeEnv,
): Promise<string | null> {
  if (!sealed) return null;
  const parts = sealed.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;

  const iv = fromBase64Url(parts[1]);
  const ciphertext = fromBase64Url(parts[2]);
  if (!iv || !ciphertext || iv.length !== 12) return null;

  try {
    const key = await deriveAesKey(getSigningSecret(env));
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer> },
      key,
      ciphertext as Uint8Array<ArrayBuffer>,
    );
    const parsed = JSON.parse(textDecoder.decode(decrypted)) as {
      t?: string;
      exp?: number;
    };
    if (!parsed.t || !parsed.exp || parsed.exp <= Date.now()) {
      return null;
    }
    return parsed.t;
  } catch {
    return null;
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'اتصال به گیتهاب با موفقیت انجام شد. این پنجره به‌زودی بسته می‌شود.'
    : 'خطا در اتصال به گیتهاب. می‌توانید این پنجره را ببندید و دوباره تلاش کنید.';

  return `<!doctype html>
<html lang="fa" dir="rtl">
  <head><meta charset="utf-8" /><title>اتصال گیتهاب</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;text-align:center;color:#0f172a;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
