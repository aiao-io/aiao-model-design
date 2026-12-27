import { clientAddress } from './client-address';
import { chatIdOf, failure, isLoopback, limitResponse, NO_STORE, readBody } from './http';
import { quotaSetup, type QuotaEnvironment, type QuotaSetup } from './quota-setup';

/** Worker 签发 Trigger.dev 会话所需的配置，只由 Worker 环境提供。 */
export interface AgentEnvironment extends QuotaEnvironment {
  TRIGGER_SECRET_KEY?: string;
  TRIGGER_API_URL?: string;
}

/** 智能体任务 ID，与 `agent/model-designer.md` 的 `name` 一致。 */
export const AGENT_TASK = 'model-designer';

/** Trigger.dev 开发环境密钥的前缀，覆盖 `tr_dev_…` 与新版 `tr_dev_sk_…`。 */
const DEVELOPMENT_KEY_PREFIX = 'tr_dev_';

interface AgentConfig {
  apiUrl: string;
  secret: string;
}

function configOf(env: AgentEnvironment): AgentConfig | null {
  const secret = env.TRIGGER_SECRET_KEY?.trim();
  const configuredUrl = env.TRIGGER_API_URL?.trim();
  if (!secret || !configuredUrl) return null;
  let end = configuredUrl.length;
  while (end > 0 && configuredUrl[end - 1] === '/') end--;
  const apiUrl = configuredUrl.slice(0, end);
  return apiUrl ? { secret, apiUrl } : null;
}

/**
 * 开发环境密钥创建的 run 只有本机的 `trigger dev` 会话在执行。
 *
 * 部署在公网的 Worker 用它，会话照常创建、令牌照常签发，run 却永远排不上 worker，十分钟后以 TTL 过期，
 * 用户只看到 AI 没有反应。所以公网上直接拒绝，把原因摆在配置接口里。
 */
function developmentKeyProblem(config: AgentConfig, request: Request): string | null {
  if (!config.secret.startsWith(DEVELOPMENT_KEY_PREFIX) || isLoopback(new URL(request.url))) return null;
  return (
    'TRIGGER_SECRET_KEY is a development environment key: its runs only start while a local `trigger dev` ' +
    'session is attached. A deployed Worker needs the production environment key of the project the agent is deployed to.'
  );
}

interface Ready {
  config: AgentConfig;
  quota: QuotaSetup;
}

/** 智能体能不能用：没配置返回 `null`；配错了返回带原因的 503。 */
function readiness(env: AgentEnvironment, request: Request): Ready | Response | null {
  const config = configOf(env);
  if (!config) return null;
  const problem = developmentKeyProblem(config, request);
  if (problem) return failure('server', problem, 503);
  try {
    return { config, quota: quotaSetup(env) };
  } catch (error) {
    return failure('server', (error as Error).message, 503);
  }
}

/** 设计器据此决定是否启用 AI 入口，以及会话流连接哪个实例。 */
export function agentConfig(env: AgentEnvironment, request: Request): Response {
  const ready = readiness(env, request);
  if (!ready) return Response.json({ enabled: false }, { headers: NO_STORE });
  if (ready instanceof Response) return ready;
  return Response.json({ enabled: true, apiUrl: ready.config.apiUrl, task: AGENT_TASK }, { headers: NO_STORE });
}

function sessionBody(chatId: string) {
  return {
    type: 'chat.agent',
    externalId: chatId,
    taskIdentifier: AGENT_TASK,
    triggerConfig: { basePayload: { chatId, trigger: 'preload', messages: [] }, tags: [`chat:${chatId}`] }
  };
}

async function createSession(config: AgentConfig, chatId: string): Promise<Response | null> {
  return fetch(`${config.apiUrl}/api/v1/sessions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.secret}`, 'content-type': 'application/json' },
    body: JSON.stringify(sessionBody(chatId)),
    signal: AbortSignal.timeout(10000)
  }).catch(() => null);
}

async function tokenResponse(upstream: Response): Promise<Response> {
  const data: unknown = await upstream.json().catch(() => null);
  const token =
    typeof data === 'object' && data !== null && 'publicAccessToken' in data ? data.publicAccessToken : null;
  if (typeof token !== 'string') return failure('server', 'Agent session service returned no token', 502);
  const pending = typeof data === 'object' && data !== null && 'pendingVersion' in data && data.pendingVersion === true;
  return Response.json(
    { publicAccessToken: token, ...(pending ? { pendingVersion: true } : {}) },
    { headers: NO_STORE }
  );
}

/**
 * 为 `chatId` 创建或刷新会话令牌。
 *
 * 目前没有登录：令牌只按 `chatId` 授权，`chatId` 里随机的会话 ID 就是唯一的凭据；按来源地址限制申请次数（D-17）。
 * 同一 `chatId` 重复调用是幂等的，每次都返回新令牌，所以创建会话与刷新令牌共用这一个入口。
 * 浏览器的 `clientData` 不写进会话行，每轮快照走消息元数据。
 */
export async function startAgentSession(request: Request, env: AgentEnvironment): Promise<Response> {
  const chatId = chatIdOf(await readBody(request));
  if (!chatId) return failure('validation', 'Invalid chat id', 400);
  const ready = readiness(env, request);
  if (!ready) return failure('server', 'Model agent is not configured', 503);
  if (ready instanceof Response) return ready;
  const client = clientAddress(request);
  if (!client) return failure('server', 'CF-Connecting-IP is missing: serve this Worker through Cloudflare', 503);
  const { service, limits } = ready.quota;
  const refused = await service.admitSession(client, chatId, limits);
  if (refused) return limitResponse(refused);
  const upstream = await createSession(ready.config, chatId);
  if (upstream?.status === 409) return failure('conflict', 'Agent session is closed', 409);
  if (!upstream?.ok) return failure('server', 'Agent session service is unavailable', 502);
  return tokenResponse(upstream);
}
