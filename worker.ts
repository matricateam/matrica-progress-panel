import { handleApiRequest } from './server/apiHandler.ts';
import type { OAuthRuntimeEnv } from './server/oauthHelpers.ts';

interface WorkerEnv extends OAuthRuntimeEnv {
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const apiResponse = await handleApiRequest(request, env);
    if (apiResponse) {
      return apiResponse;
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};
