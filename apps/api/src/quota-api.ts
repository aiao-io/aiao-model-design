import { chatIdOf, failure, limitResponse, NO_STORE, readBody } from './http';
import { quotaSetup, type QuotaEnvironment, type QuotaSetup } from './quota-setup';

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** 比较两个摘要，耗时与内容无关。 */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, index) => difference | (byte ^ b[index]), 0) === 0;
}

async function startTurn(quota: QuotaSetup, chatId: string): Promise<Response> {
  const refused = await quota.service.startTurn(chatId, quota.limits);
  return refused ? limitResponse(refused) : Response.json({}, { headers: NO_STORE });
}

async function recordUsage(quota: QuotaSetup, chatId: string, tokens: unknown): Promise<Response> {
  if (typeof tokens !== 'number' || !Number.isSafeInteger(tokens) || tokens < 0)
    return failure('validation', 'Invalid token count', 400);
  const limit = await quota.service.recordUsage(chatId, tokens, quota.limits);
  return Response.json({ limit }, { headers: NO_STORE });
}

/** 智能体记账用的接口：`/api/quota/turn` 与 `/api/quota/usage`，只认共享密钥。 */
export async function quotaRoute(request: Request, env: QuotaEnvironment, action: 'turn' | 'usage'): Promise<Response> {
  let quota: QuotaSetup;
  try {
    quota = quotaSetup(env);
  } catch (error) {
    return failure('server', (error as Error).message, 503);
  }
  const given = request.headers.get('authorization') ?? '';
  if (!(await sameSecret(given, `Bearer ${quota.secret}`))) return failure('unauthorized', 'Unauthorized', 401);
  const body = await readBody(request);
  const chatId = chatIdOf(body);
  if (!chatId) return failure('validation', 'Invalid chat id', 400);
  return action === 'turn' ? startTurn(quota, chatId) : recordUsage(quota, chatId, body['tokens']);
}
