import { agentConfig, startAgentSession, type AgentEnvironment } from '../agent-session';

/** 前端与智能体会话签发共用的 Worker 绑定。 */
export interface EdgeEnvironment extends AgentEnvironment {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

function isCrossSiteWrite(request: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return false;
  const origin = request.headers.get('origin');
  return origin !== null ?
      origin !== new URL(request.url).origin
    : request.headers.get('sec-fetch-site') === 'cross-site';
}

function methodNotAllowed(allow: string): Response {
  return Response.json({ error: 'method_not_allowed' }, { status: 405, headers: { allow } });
}

async function apiRoute(request: Request, env: EdgeEnvironment, path: string): Promise<Response> {
  if (path === '/api/agent/config')
    return request.method === 'GET' ? agentConfig(env, request) : methodNotAllowed('GET');
  if (path === '/api/agent/session')
    return request.method === 'POST' ? startAgentSession(request, env) : methodNotAllowed('POST');
  return Response.json({ error: 'not_found' }, { status: 404 });
}

/**
 * 同源静态前端与智能体会话签发入口。
 *
 * 建模 AI 本身运行在 Trigger.dev 实例上；Worker 只签发会话令牌，不持有模型密钥。
 * 目前没有登录，也不限制谁可以调用 `/api/*`；跨站的浏览器写请求仍会被拒绝。
 */
export async function routeRequest(request: Request, env: EdgeEnvironment): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === '/health') return Response.json({ ok: true });
  if (!/^\/api(?:\/|$)/.test(path)) return env.ASSETS.fetch(request);
  if (isCrossSiteWrite(request))
    return Response.json({ type: 'forbidden', message: 'Cross-origin request rejected', status: 403 }, { status: 403 });
  try {
    return await apiRoute(request, env, path);
  } catch {
    return Response.json(
      { type: 'server', message: 'Model agent service is unavailable', status: 502 },
      { status: 502, headers: { 'cache-control': 'no-store' } }
    );
  }
}
