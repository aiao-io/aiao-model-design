import { agentConfig, startAgentSession, type AgentEnvironment } from '../agent-session';
import { failure } from '../http';
import { quotaRoute, type QuotaAction } from '../quota-api';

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
  const quota = /^\/api\/quota\/(turn|reserve|settle)$/.exec(path)?.[1] as QuotaAction | undefined;
  if (quota) return request.method === 'POST' ? quotaRoute(request, env, quota) : methodNotAllowed('POST');
  return Response.json({ error: 'not_found' }, { status: 404 });
}

/**
 * 同源静态前端与智能体会话签发入口。
 *
 * 建模 AI 本身运行在 Trigger.dev 实例上；Worker 只签发会话令牌、记用量，不持有模型密钥。
 * 目前没有登录：申请会话按来源限频（D-17），`/api/quota/*` 只给智能体用；跨站的浏览器写请求会被拒绝。
 */
export async function routeRequest(request: Request, env: EdgeEnvironment): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === '/health') return Response.json({ ok: true });
  if (!/^\/api(?:\/|$)/.test(path)) return env.ASSETS.fetch(request);
  if (isCrossSiteWrite(request)) return failure('forbidden', 'Cross-origin request rejected', 403);
  try {
    return await apiRoute(request, env, path);
  } catch {
    return failure('server', 'Model agent service is unavailable', 502);
  }
}
