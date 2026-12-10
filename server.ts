import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from './server/oauthHelpers.ts';
import {
  GitHubProjectError,
  fetchGitHubProjectStatus,
} from './server/githubProject.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_OAUTH_SCOPE = 'read:project repo read:org';

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(cookieParser());

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

function resolveAuth(req: express.Request): {
  token: string | null;
  authMode: 'token' | 'oauth' | 'none';
} {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const oauthToken = getSessionToken(sid);
  if (oauthToken) {
    return { token: oauthToken, authMode: 'oauth' };
  }

  const envToken = (process.env['GITHUB_TOKEN'] || '').trim();
  if (envToken) {
    return { token: envToken, authMode: 'token' };
  }

  return { token: null, authMode: 'none' };
}

function isOAuthConfigured(): boolean {
  return Boolean(
    (process.env['GITHUB_CLIENT_ID'] || '').trim() &&
      (process.env['GITHUB_CLIENT_SECRET'] || '').trim(),
  );
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/auth/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { token, authMode } = resolveAuth(req);
  res.json({
    authenticated: Boolean(token),
    authMode,
    oauthConfigured: isOAuthConfigured(),
  });
});

app.get('/api/auth/url', (_req, res) => {
  const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
  if (!clientId || !(process.env['GITHUB_CLIENT_SECRET'] || '').trim()) {
    res.status(400).json({
      error:
        'تنظیمات GitHub OAuth (GITHUB_CLIENT_ID و GITHUB_CLIENT_SECRET) هنوز در Settings > Secrets وارد نشده است.',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_OAUTH_SCOPE,
    state,
  });
  res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'درخواست احراز هویت معتبر نیست.'));
    return;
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
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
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

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(sessionId, tokenData.access_token);
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'خطا در دریافت توکن از گیتهاب.'));
  }
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.get('/api/project-status', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { token, authMode } = resolveAuth(req);
  if (!token || authMode === 'none') {
    res.status(401).json({
      code: 'NEEDS_AUTH',
      error: 'برای دریافت وضعیت زنده پروژه از گیتهاب، ابتدا اتصال به گیتهاب را فعال کنید.',
      oauthConfigured: isOAuthConfigured(),
    });
    return;
  }

  const forceRefresh = req.query['refresh'] === '1';
  try {
    const data = await fetchGitHubProjectStatus(token, authMode, forceRefresh);
    res.json(data);
  } catch (err) {
    if (err instanceof GitHubProjectError) {
      res.status(err.status).json({
        code: err.code,
        error: err.message,
        resetAt: err.resetAt ?? null,
        oauthConfigured: isOAuthConfigured(),
      });
      return;
    }
    console.error('Project status fetch error:', err);
    res.status(500).json({
      code: 'API_ERROR',
      error: 'خطای غیرمنتظره در دریافت اطلاعات پروژه از گیتهاب.',
    });
  }
});

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer();
