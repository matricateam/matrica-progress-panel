import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import type { OAuthRuntimeEnv } from './server/oauthHelpers.ts';

const app = express();
app.set('trust proxy', 1);

function getRuntimeEnv(): OAuthRuntimeEnv {
  return {
    APP_URL: process.env['APP_URL'],
    GITHUB_TOKEN: process.env['GITHUB_TOKEN'],
    GITHUB_CLIENT_ID: process.env['GITHUB_CLIENT_ID'],
    GITHUB_CLIENT_SECRET: process.env['GITHUB_CLIENT_SECRET'],
    GITHUB_PROJECT_OWNER: process.env['GITHUB_PROJECT_OWNER'],
    SESSION_SECRET: process.env['SESSION_SECRET'],
  };
}

function toWebRequest(req: express.Request): Request {
  const protocol = req.protocol || 'http';
  const host = req.get('host') || `localhost:${process.env['PORT'] || 3000}`;
  const fullUrl = `${protocol}://${host}${req.originalUrl}`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    }
  }

  return new Request(fullUrl, {
    method: req.method,
    headers,
  });
}

async function sendWebResponse(res: express.Response, webRes: Response): Promise<void> {
  res.status(webRes.status);

  const setCookies =
    typeof webRes.headers.getSetCookie === 'function'
      ? webRes.headers.getSetCookie()
      : [];
  if (setCookies.length > 0) {
    res.setHeader('Set-Cookie', setCookies);
  }

  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    res.setHeader(key, value);
  });

  const body = await webRes.text();
  res.send(body);
}

app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ status: 'ok' });
});

const apiHandlerPromise = import('./server/apiHandler.ts');
apiHandlerPromise.catch((err) => {
  console.error('Failed to load API handler:', err);
});

app.use(async (req, res, next) => {
  if (!req.path.startsWith('/api/') && req.path !== '/auth/callback' && req.path !== '/auth/callback/') {
    next();
    return;
  }

  try {
    const { handleApiRequest } = await apiHandlerPromise;
    const webReq = toWebRequest(req);
    const webRes = await handleApiRequest(webReq, getRuntimeEnv());
    if (!webRes) {
      next();
      return;
    }
    await sendWebResponse(res, webRes);
  } catch (err) {
    next(err);
  }
});

if (process.env['NODE_ENV'] !== 'production') {
  const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
    createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    }),
  );
  vitePromise.catch((err) => {
    console.error('Failed to initialize Vite dev server:', err);
  });

  app.use(async (req, res, next) => {
    try {
      const vite = await vitePromise;
      vite.middlewares(req, res, next);
    } catch (err) {
      next(err);
    }
  });
} else {
  const distPath = path.resolve('dist');
  app.use(express.static(distPath));
  app.get(/.*/, (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

const port = Number(process.env['PORT'] || 3000);
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Server listening on http://0.0.0.0:${port}`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
