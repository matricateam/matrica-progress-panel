import {
  GitHubProjectError,
  fetchGitHubProjectStatus,
} from './githubProject.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  getRedirectUri,
  isAllowedRequestOrigin,
  isHttpsRequest,
  parseCookies,
  renderOAuthCallbackHtml,
  sealSessionToken,
  serializeCookie,
  unsealSessionToken,
  type OAuthRuntimeEnv,
} from './oauthHelpers.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_OAUTH_SCOPE = 'read:project repo read:org';

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: HeadersInit = {},
): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status, headers });
}

function htmlResponse(
  html: string,
  status = 200,
  extraHeaders: HeadersInit = {},
): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  return new Response(html, { status, headers });
}

function isOAuthConfigured(env: OAuthRuntimeEnv): boolean {
  return Boolean(
    (env.GITHUB_CLIENT_ID || '').trim() &&
      (env.GITHUB_CLIENT_SECRET || '').trim(),
  );
}

async function resolveAuth(
  request: Request,
  env: OAuthRuntimeEnv,
): Promise<{
  token: string | null;
  authMode: 'token' | 'oauth' | 'none';
}> {
  const cookies = parseCookies(request.headers.get('cookie'));
  const sealedSession = cookies[SESSION_COOKIE_NAME];
  const oauthToken = await unsealSessionToken(sealedSession, env);
  if (oauthToken) {
    return { token: oauthToken, authMode: 'oauth' };
  }

  const envToken = (env.GITHUB_TOKEN || '').trim();
  if (envToken) {
    return { token: envToken, authMode: 'token' };
  }

  return { token: null, authMode: 'none' };
}

function buildCookieAttrs(request: Request, env: OAuthRuntimeEnv, path: string) {
  const secure = isHttpsRequest(request, env);
  return {
    httpOnly: true,
    secure,
    sameSite: secure ? ('None' as const) : ('Lax' as const),
    path,
  };
}

export async function handleApiRequest(
  request: Request,
  env: OAuthRuntimeEnv,
): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  try {
    if (method === 'GET' && pathname === '/api/health') {
      return jsonResponse({ status: 'ok' }, 200, { 'Cache-Control': 'no-store' });
    }

    if (method === 'GET' && pathname === '/api/auth/status') {
      const { token, authMode } = await resolveAuth(request, env);
      return jsonResponse(
        {
          authenticated: Boolean(token),
          authMode,
          oauthConfigured: isOAuthConfigured(env),
        },
        200,
        { 'Cache-Control': 'no-store' },
      );
    }

    if (method === 'GET' && pathname === '/api/auth/url') {
      const clientId = (env.GITHUB_CLIENT_ID || '').trim();
      const clientSecret = (env.GITHUB_CLIENT_SECRET || '').trim();
      if (!clientId || !clientSecret) {
        return jsonResponse(
          {
            error:
              'تنظیمات GitHub OAuth (GITHUB_CLIENT_ID و GITHUB_CLIENT_SECRET) هنوز در متغیرهای محیطی / Secrets وارد نشده است.',
          },
          400,
          { 'Cache-Control': 'no-store' },
        );
      }

      const { state, nonce } = await createOAuthState(env);
      const stateCookie = serializeCookie(STATE_COOKIE_NAME, nonce, {
        ...buildCookieAttrs(request, env, '/auth/callback'),
        maxAge: 10 * 60,
      });

      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: getRedirectUri(request, env, '/auth/callback'),
        response_type: 'code',
        scope: GITHUB_OAUTH_SCOPE,
        state,
      });

      const headers = new Headers({ 'Cache-Control': 'no-store' });
      headers.append('Set-Cookie', stateCookie);
      return jsonResponse({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` }, 200, headers);
    }

    if (method === 'GET' && (pathname === '/auth/callback' || pathname === '/auth/callback/')) {
      const error = url.searchParams.get('error') || undefined;
      const code = url.searchParams.get('code') || undefined;
      const state = url.searchParams.get('state') || undefined;
      const cookies = parseCookies(request.headers.get('cookie'));
      const stateNonce = cookies[STATE_COOKIE_NAME];

      const headers = new Headers({ 'Cache-Control': 'no-store' });
      headers.append(
        'Set-Cookie',
        serializeCookie(STATE_COOKIE_NAME, '', {
          ...buildCookieAttrs(request, env, '/auth/callback'),
          maxAge: 0,
        }),
      );

      const validState = await consumeOAuthState(state, stateNonce, env);
      if (error || !code || !validState) {
        return htmlResponse(
          renderOAuthCallbackHtml(false, error || 'درخواست احراز هویت معتبر نیست.'),
          400,
          headers,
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
            client_id: (env.GITHUB_CLIENT_ID || '').trim(),
            client_secret: (env.GITHUB_CLIENT_SECRET || '').trim(),
            code,
            redirect_uri: getRedirectUri(request, env, '/auth/callback'),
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

        const sealedSession = await sealSessionToken(tokenData.access_token, env);
        headers.append(
          'Set-Cookie',
          serializeCookie(SESSION_COOKIE_NAME, sealedSession, {
            ...buildCookieAttrs(request, env, '/'),
            maxAge: 7 * 24 * 60 * 60,
          }),
        );
        return htmlResponse(renderOAuthCallbackHtml(true), 200, headers);
      } catch (err) {
        console.error('OAuth callback error:', err);
        return htmlResponse(
          renderOAuthCallbackHtml(false, 'خطا در دریافت توکن از گیتهاب.'),
          500,
          headers,
        );
      }
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      if (!isAllowedRequestOrigin(request, env)) {
        return jsonResponse({ error: 'Forbidden origin' }, 403);
      }
      const headers = new Headers({ 'Cache-Control': 'no-store' });
      headers.append(
        'Set-Cookie',
        serializeCookie(SESSION_COOKIE_NAME, '', {
          ...buildCookieAttrs(request, env, '/'),
          maxAge: 0,
        }),
      );
      return jsonResponse({ ok: true }, 200, headers);
    }

    if (method === 'GET' && pathname === '/api/project-status') {
      const { token, authMode } = await resolveAuth(request, env);
      if (!token || authMode === 'none') {
        return jsonResponse(
          {
            code: 'NEEDS_AUTH',
            error: 'برای دریافت وضعیت زنده پروژه از گیتهاب، ابتدا اتصال به گیتهاب را فعال کنید.',
            oauthConfigured: isOAuthConfigured(env),
          },
          401,
          { 'Cache-Control': 'no-store' },
        );
      }

      const forceRefresh = url.searchParams.get('refresh') === '1';
      const ownerOverride = (env.GITHUB_PROJECT_OWNER || '').trim() || undefined;

      try {
        const data = await fetchGitHubProjectStatus(
          token,
          authMode,
          forceRefresh,
          ownerOverride,
        );
        return jsonResponse(data, 200, { 'Cache-Control': 'no-store' });
      } catch (err) {
        if (err instanceof GitHubProjectError) {
          return jsonResponse(
            {
              code: err.code,
              error: err.message,
              resetAt: err.resetAt ?? null,
              oauthConfigured: isOAuthConfigured(env),
            },
            err.status,
            { 'Cache-Control': 'no-store' },
          );
        }
        console.error('Project status fetch error:', err);
        return jsonResponse(
          {
            code: 'API_ERROR',
            error: 'خطای غیرمنتظره در دریافت اطلاعات پروژه از گیتهاب.',
          },
          500,
          { 'Cache-Control': 'no-store' },
        );
      }
    }

    if (pathname.startsWith('/api/')) {
      return jsonResponse({ error: 'Not found' }, 404, { 'Cache-Control': 'no-store' });
    }

    return null;
  } catch (err) {
    console.error('Unhandled API handler error:', err);
    if (pathname.startsWith('/api/')) {
      return jsonResponse(
        {
          code: 'SERVER_ERROR',
          error: 'خطای داخلی سرور هنگام پردازش درخواست.',
        },
        500,
        { 'Cache-Control': 'no-store' },
      );
    }
    return htmlResponse(renderOAuthCallbackHtml(false, 'خطای داخلی سرور.'), 500);
  }
}
