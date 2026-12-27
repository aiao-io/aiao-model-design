import { encodeLimit, limitNotice, type LimitNotice } from '@aiao-model-design/model-ops';
import { wrapLanguageModel } from 'ai';
import type { AgentModel } from './models';

/** 记账要读的环境变量，只配置在 Trigger.dev 实例上。 */
export interface QuotaEnvironment {
  /** Worker 的地址 */
  QUOTA_URL?: string;
  /** 与 Worker 的同名 secret 一致 */
  QUOTA_SECRET?: string;
}

/** 超限。错误文本是编码后的原因，会原样发给浏览器。 */
export class LimitError extends Error {
  constructor(notice: LimitNotice) {
    super(encodeLimit(notice));
    this.name = 'LimitError';
  }
}

export interface Quota {
  /** 开始一轮之前记账；超限抛 {@link LimitError}。 */
  startTurn(): Promise<void>;
  /** 上报一次模型调用的 token；返回值非空说明额度到此用完。 */
  recordUsage(tokens: number): Promise<LimitNotice | null>;
}

function required(env: QuotaEnvironment, key: keyof QuotaEnvironment): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`缺少环境变量 ${key}`);
  return value;
}

const unavailable = (detail: string) => new Error(`额度服务不可用（${detail}），为避免超额，AI 暂停回复`);

/**
 * Worker 额度接口的客户端。
 *
 * 问不到结果就当作不能用：接口出错、连不上时抛错，这一轮不调用模型。
 */
export function quotaClient(chatId: string, env: QuotaEnvironment): Quota {
  const base = required(env, 'QUOTA_URL').replace(/\/+$/, '');
  const authorization = `Bearer ${required(env, 'QUOTA_SECRET')}`;

  async function call(path: string, body: object): Promise<unknown> {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ chatId, ...body }),
      signal: AbortSignal.timeout(10_000)
    }).catch(() => {
      throw unavailable('连不上');
    });
    const result: unknown = await response.json().catch(() => null);
    const refused = response.status === 429 ? limitNotice(result) : null;
    if (refused) throw new LimitError(refused);
    if (!response.ok) throw unavailable(`HTTP ${response.status}`);
    return result;
  }

  return {
    startTurn: async () => void (await call('/api/quota/turn', {})),
    recordUsage: async tokens => {
      const result = await call('/api/quota/usage', { tokens });
      const limit = typeof result === 'object' && result !== null && 'limit' in result ? result.limit : undefined;
      if (limit === null) return null;
      const notice = limitNotice(limit);
      if (!notice) throw unavailable('响应里的 limit 无法识别');
      return notice;
    }
  };
}

interface TokenUsage {
  inputTokens: { total: number | undefined };
  outputTokens: { total: number | undefined };
}

function totalTokens({ inputTokens, outputTokens }: TokenUsage): number {
  if (inputTokens.total === undefined || outputTokens.total === undefined)
    throw new Error('模型没有返回 token 用量，无法计入额度');
  return inputTokens.total + outputTokens.total;
}

/**
 * 给模型套上记账：每次调用结束时上报用量，额度用完后拒绝下一次调用。
 *
 * 放在模型这一层，一轮里的每一步都经过这里，记账失败也会让这一轮报错。
 * 中途停止的调用拿不到用量，不计 token，由轮数上限兜住总量（D-17）。
 */
export function meteredModel(model: AgentModel, quota: Quota): AgentModel {
  let spent: LimitNotice | null = null;
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      wrapStream: async ({ doStream }) => {
        if (spent) throw new LimitError(spent);
        const result = await doStream();
        const stream = result.stream.pipeThrough(
          new TransformStream({
            async transform(part, controller) {
              if (part.type === 'finish') spent = await quota.recordUsage(totalTokens(part.usage));
              controller.enqueue(part);
            }
          })
        );
        return { ...result, stream };
      }
    }
  });
}
