import { handleApiRequest } from '../../server/apiHandler.ts';
import type { OAuthRuntimeEnv } from '../../server/oauthHelpers.ts';

interface PagesFunctionContext {
  request: Request;
  env: OAuthRuntimeEnv;
  next: () => Promise<Response>;
}

export const onRequest = async (context: PagesFunctionContext): Promise<Response> => {
  const response = await handleApiRequest(context.request, context.env);
  if (response) {
    return response;
  }
  return context.next();
};
