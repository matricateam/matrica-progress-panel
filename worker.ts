import {
  GitHubProjectError,
  fetchGitHubProjectStatus,
} from './server/githubProject.ts';

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: AssetsBinding;
  GITHUB_TOKEN?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_PROJECT_OWNER?: string;
  APP_URL?: string;
}

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_OAUTH_SCOPE = 'read:project repo read:org';
const STATE_COOKIE_NAME = 'oauth_state_nonce';
const SESSION_COOKIE_NAME = 'oauth_session';
const STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function jsonResponse(payload: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  if (extraHeaders) {
    new Headers(extraHeaders).forEach((v, k) => headers.append(k, v));
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function getAppOrigin(requestUrl: URL, env: WorkerEnv): string {
  const configured = (env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fallback to request origin
    }
  }
  return requestUrl.origin;
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      out[name] = decodeURIComponent(val);
    } catch {
      out[name] = val;
    }
  }
  return out;
}

function serializeCookie(
  name: string,
  value: string,
  options: { path: string; maxAge: number; isHttps: boolean },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    'HttpOnly',
  ];
  if (options.isHttps) {
    parts.push('Secure', 'SameSite=None');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const rawKey = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${secret}:riton-worker-oauth-v1`),
  );
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function sealJson(payload: unknown, secret: string): Promise<string> {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded),
  );
  const combined = new Uint8Array(iv.length + encrypted.length);
  combined.set(iv, 0);
  combined.set(encrypted, iv.length);
  return toBase64Url(combined);
}

async function openJson<T>(sealed: string | undefined, secret: string): Promise<T | null> {
  if (!sealed || !secret) return null;
  const combined = fromBase64Url(sealed);
  if (!combined || combined.length <= 12) return null;
  try {
    const key = await deriveAesKey(secret);
    const iv = combined.slice(0, 12);
    const ciphertext = combined.slice(12);
    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(decrypted)) as T;
  } catch {
    return null;
  }
}

function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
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

async function resolveWorkerAuth(
  request: Request,
  env: WorkerEnv,
): Promise<{ token: string | null; authMode: 'token' | 'oauth' | 'none' }> {
  const clientSecret = (env.GITHUB_CLIENT_SECRET || '').trim();
  const cookies = parseCookies(request.headers.get('Cookie'));

  if (clientSecret && cookies[SESSION_COOKIE_NAME]) {
    const session = await openJson<{ accessToken?: string; exp?: number }>(
      cookies[SESSION_COOKIE_NAME],
      clientSecret,
    );
    if (session?.accessToken && typeof session.exp === 'number' && session.exp > Date.now()) {
      return { token: session.accessToken, authMode: 'oauth' };
    }
  }

  const envToken = (env.GITHUB_TOKEN || '').trim();
  if (envToken) {
    return { token: envToken, authMode: 'token' };
  }

  return { token: null, authMode: 'none' };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const isHttps = url.protocol === 'https:';
    const clientId = (env.GITHUB_CLIENT_ID || '').trim();
    const clientSecret = (env.GITHUB_CLIENT_SECRET || '').trim();
    const oauthConfigured = Boolean(clientId && clientSecret);
    const appOrigin = getAppOrigin(url, env);
    const ownerOverride = (env.GITHUB_PROJECT_OWNER || '').trim() || undefined;

    if (url.pathname === '/api/auth/status' && request.method === 'GET') {
      const { token, authMode } = await resolveWorkerAuth(request, env);
      return jsonResponse({
        authenticated: Boolean(token),
        authMode,
        oauthConfigured,
      });
    }

    if (url.pathname === '/api/auth/url' && request.method === 'GET') {
      if (!oauthConfigured) {
        return jsonResponse(
          {
            error:
              'تنظیمات GitHub OAuth (GITHUB_CLIENT_ID و GITHUB_CLIENT_SECRET) هنوز در Secrets کلادفلر وارد نشده است.',
          },
          400,
        );
      }

      const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
      const nonceHash = await sha256Hex(nonce);
      const state = await sealJson(
        { nonceHash, exp: Date.now() + STATE_TTL_MS },
        clientSecret,
      );

      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `${appOrigin}/auth/callback`,
        response_type: 'code',
        scope: GITHUB_OAUTH_SCOPE,
        state,
      });

      const headers = new Headers();
      headers.append(
        'Set-Cookie',
        serializeCookie(STATE_COOKIE_NAME, nonce, {
          path: '/auth/callback',
          maxAge: 600,
          isHttps,
        }),
      );

      return jsonResponse({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` }, 200, headers);
    }

    if (
      (url.pathname === '/auth/callback' || url.pathname === '/auth/callback/') &&
      request.method === 'GET'
    ) {
      const oauthError = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const cookies = parseCookies(request.headers.get('Cookie'));
      const cookieNonce = cookies[STATE_COOKIE_NAME];

      const headers = new Headers({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      headers.append(
        'Set-Cookie',
        serializeCookie(STATE_COOKIE_NAME, '', {
          path: '/auth/callback',
          maxAge: 0,
          isHttps,
        }),
      );

      const statePayload =
        oauthConfigured && state
          ? await openJson<{ nonceHash?: string; exp?: number }>(state, clientSecret)
          : null;
      const expectedHash = cookieNonce ? await sha256Hex(cookieNonce) : '';
      const validState = Boolean(
        !oauthError &&
          code &&
          statePayload?.nonceHash &&
          typeof statePayload.exp === 'number' &&
          statePayload.exp > Date.now() &&
          expectedHash &&
          statePayload.nonceHash === expectedHash,
      );

      if (!validState) {
        return new Response(
          renderOAuthCallbackHtml(false, oauthError || 'درخواست احراز هویت معتبر نیست.'),
          { status: 400, headers },
        );
      }

      try {
        const tokenResp = await fetch(GITHUB_TOKEN_URL, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: clientId,
            client_secret: clientSecret,
            code: code as string,
            redirect_uri: `${appOrigin}/auth/callback`,
          }),
        });

        const tokenData = (await tokenResp.json()) as {
          access_token?: string;
          error?: string;
          error_description?: string;
        };

        if (!tokenResp.ok || !tokenData.access_token) {
          throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
        }

        const sealedSession = await sealJson(
          { accessToken: tokenData.access_token, exp: Date.now() + SESSION_TTL_MS },
          clientSecret,
        );
        headers.append(
          'Set-Cookie',
          serializeCookie(SESSION_COOKIE_NAME, sealedSession, {
            path: '/',
            maxAge: Math.floor(SESSION_TTL_MS / 1000),
            isHttps,
          }),
        );

        return new Response(renderOAuthCallbackHtml(true), { status: 200, headers });
      } catch (err) {
        console.error('Worker OAuth callback error:', err);
        return new Response(
          renderOAuthCallbackHtml(false, 'خطا در دریافت توکن از گیتهاب.'),
          { status: 500, headers },
        );
      }
    }

    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      const originHeader = request.headers.get('Origin');
      if (originHeader && originHeader !== appOrigin && originHeader !== url.origin) {
        return jsonResponse({ error: 'Forbidden origin' }, 403);
      }
      const headers = new Headers();
      headers.append(
        'Set-Cookie',
        serializeCookie(SESSION_COOKIE_NAME, '', {
          path: '/',
          maxAge: 0,
          isHttps,
        }),
      );
      return jsonResponse({ ok: true }, 200, headers);
    }

    if (url.pathname === '/api/project-status' && request.method === 'GET') {
      const { token, authMode } = await resolveWorkerAuth(request, env);
      if (!token || authMode === 'none') {
        return jsonResponse(
          {
            code: 'NEEDS_AUTH',
            error:
              'برای دریافت وضعیت زنده پروژه از گیتهاب، ابتدا از طریق OAuth متصل شوید یا GITHUB_TOKEN را در Secrets کلادفلر ثبت کنید.',
            oauthConfigured,
          },
          401,
        );
      }

      const forceRefresh = url.searchParams.get('refresh') === '1';
      try {
        const data = await fetchGitHubProjectStatus(
          token,
          authMode,
          forceRefresh,
          ownerOverride,
        );
        return jsonResponse(data, 200);
      } catch (err) {
        if (err instanceof GitHubProjectError) {
          return jsonResponse(
            {
              code: err.code,
              error: err.message,
              resetAt: err.resetAt ?? null,
              oauthConfigured,
            },
            err.status,
          );
        }
        console.error('Worker project status error:', err);
        return jsonResponse(
          {
            code: 'API_ERROR',
            error: 'خطای غیرمنتظره در دریافت اطلاعات پروژه از گیتهاب.',
          },
          500,
        );
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
