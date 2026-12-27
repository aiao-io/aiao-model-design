import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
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
  /** 调用模型之前预扣估算的 token；剩下的额度放不下时抛 {@link LimitError}。 */
  reserve(tokens: number): Promise<void>;
  /** 调用结束后把预扣的换成真实用量。 */
  settle(reserved: number, used: number): Promise<void>;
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

  async function call(action: string, body: object): Promise<void> {
    const response = await fetch(`${base}/api/quota/${action}`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ chatId, ...body }),
      signal: AbortSignal.timeout(10_000)
    }).catch(() => {
      throw unavailable('连不上');
    });
    const result = (await response.json().catch(() => null)) as { granted?: unknown } | null;
    const refused = response.status === 429 ? limitNotice(result) : null;
    if (refused) throw new LimitError(refused);
    if (!response.ok) throw unavailable(`HTTP ${response.status}`);
    // 地址配到了别的服务上也可能回 200，要看到明确的放行才算数。
    if (result?.granted !== true) throw unavailable('响应无法识别');
  }

  return {
    startTurn: () => call('turn', {}),
    reserve: tokens => call('reserve', { tokens }),
    settle: (reserved, used) => call('settle', { reserved, used })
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
 * 按 UTF-8 字节数的三分之一估算 token：中文一字一个，英文三个字符一个。
 *
 * DeepSeek 公布的折算是中文 0.6、英文 0.3，这里略微偏高；只在拿不到真实用量时作数。
 */
function estimateTokens(input: unknown): number {
  return Math.ceil(Buffer.byteLength(JSON.stringify(input)) / 3);
}

/**
 * 一次模型调用的记账：返回用量时把预扣的换成真实数字。
 *
 * 点停止后拿不到用量，预扣不退，再按同样的估算补上已经生成的输出：只算提示词的话，
 * 每次都在快写完时停止，长输出就一直不记账（D-17）。
 */
function metering(reserved: number, quota: Quota) {
  let output = '';
  let settled = false;
  const settle = (used: number) => {
    settled = true;
    return quota.settle(reserved, used);
  };
  return new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
    async transform(part, controller) {
      if ('delta' in part) output += part.delta;
      if (part.type === 'finish') await settle(totalTokens(part.usage));
      controller.enqueue(part);
    },
    async cancel() {
      if (!settled) await settle(reserved + estimateTokens(output));
    }
  });
}

/**
 * 给模型套上记账：每次调用之前按提示词预扣，剩下的额度放不下就不调用。
 *
 * 放在模型这一层，一轮里的每一步都经过这里，记账失败也会让这一轮报错。
 * 先扣后用，是因为中途停止或报错的调用拿不到用量：反复发送再停止绕不过 token 上限（D-17）。
 */
export function meteredModel(model: AgentModel, quota: Quota): AgentModel {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      wrapStream: async ({ doStream, params }) => {
        const reserved = estimateTokens([params.prompt, params.tools]);
        await quota.reserve(reserved);
        const result = await doStream();
        return { ...result, stream: result.stream.pipeThrough(metering(reserved, quota)) };
      }
    }
  });
}
