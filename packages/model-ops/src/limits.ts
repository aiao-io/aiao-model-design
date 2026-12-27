/**
 * AI 用量超限的原因。
 *
 * - `new-sessions`、`token-refresh`：同一来源地址申请会话太频繁
 * - `session-turns`、`session-tokens`：这个会话的额度用完
 * - `daily-sessions`、`daily-turns`、`daily-tokens`：全站当天的额度用完
 * - `source-daily`：同一来源地址当天的份额用完，别的来源还能用
 * - `unknown-session`：这个会话没有经 Worker 申请过
 */
export const LIMIT_REASONS = [
  'new-sessions',
  'token-refresh',
  'session-turns',
  'session-tokens',
  'daily-sessions',
  'daily-turns',
  'daily-tokens',
  'source-daily',
  'unknown-session'
] as const;

export type LimitReason = (typeof LIMIT_REASONS)[number];

/** 一次超限：原因，以及什么时候能再用（ISO 8601；`null` 表示不会自动恢复）。 */
export interface LimitNotice {
  reason: LimitReason;
  resetAt: string | null;
}

const PREFIX = 'limit:';

function isReason(value: unknown): value is LimitReason {
  return LIMIT_REASONS.some(reason => reason === value);
}

/** 从接口响应体或解码结果里取出超限说明；形状不对时返回 `null`。 */
export function limitNotice(value: unknown): LimitNotice | null {
  if (typeof value !== 'object' || value === null || !('reason' in value) || !('resetAt' in value)) return null;
  const { reason, resetAt } = value;
  if (!isReason(reason)) return null;
  if (resetAt === null) return { reason, resetAt };
  return typeof resetAt === 'string' && !Number.isNaN(Date.parse(resetAt)) ? { reason, resetAt } : null;
}

/** 会话流只能带一段错误文本，超限说明要编码进去，界面再解出来。 */
export function encodeLimit(notice: LimitNotice): string {
  return `${PREFIX}${JSON.stringify(notice)}`;
}

/** {@link encodeLimit} 的反向操作；普通的错误文本返回 `null`。 */
export function parseLimit(text: string): LimitNotice | null {
  if (!text.startsWith(PREFIX)) return null;
  try {
    return limitNotice(JSON.parse(text.slice(PREFIX.length)));
  } catch {
    return null;
  }
}
