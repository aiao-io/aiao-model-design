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

/** 每种记账动作要带的 token 数。 */
const COUNTS = { turn: [], reserve: ['tokens'], settle: ['reserved', 'used'] } as const;

export type QuotaAction = keyof typeof COUNTS;

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * 智能体记账用的接口 `/api/quota/<动作>`，只认共享密钥。
 *
 * - `turn`：开始一轮
 * - `reserve`：调用模型前预扣估算的 token
 * - `settle`：调用结束后把预扣的换成真实用量
 */
export async function quotaRoute(request: Request, env: QuotaEnvironment, action: QuotaAction): Promise<Response> {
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
  const counts = COUNTS[action].map(name => body[name]);
  if (!counts.every(isCount)) return failure('validation', 'Invalid token count', 400);
  const [first, second] = counts;
  const { service, limits } = quota;
  const calls = {
    turn: () => service.startTurn(chatId, limits),
    reserve: () => service.reserveTokens(chatId, first, limits),
    settle: () => service.settleTokens(chatId, first, second)
  };
  const refused = await calls[action]();
  return refused ? limitResponse(refused) : Response.json({ granted: true }, { headers: NO_STORE });
}
