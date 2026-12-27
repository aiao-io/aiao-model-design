import { describe, expect, it } from 'vitest';
import { encodeLimit, LIMIT_REASONS, limitNotice, parseLimit } from './limits';

describe('超限原因的编码', () => {
  it.each(LIMIT_REASONS)('%s 经一段错误文本原样还原', reason => {
    const notice = { reason, resetAt: '2026-12-28T00:00:00.000Z' };
    expect(parseLimit(encodeLimit(notice))).toEqual(notice);
  });

  it('不会自动恢复的限制没有恢复时间', () => {
    const notice = { reason: 'session-turns' as const, resetAt: null };
    expect(parseLimit(encodeLimit(notice))).toEqual(notice);
  });

  it.each([
    '模型服务超时，请重试',
    'limit:not-json',
    'limit:null',
    'limit:{"reason":"other","resetAt":null}',
    'limit:{"reason":"daily-turns"}',
    'limit:{"reason":"daily-turns","resetAt":"明天"}'
  ])('%s 不是超限说明', text => {
    expect(parseLimit(text)).toBeNull();
  });

  it('从接口响应体取出超限说明，多余字段丢掉', () => {
    const body = { type: 'limit', reason: 'new-sessions', resetAt: null, message: 'x', status: 429 };
    expect(limitNotice(body)).toEqual({ reason: 'new-sessions', resetAt: null });
    expect(limitNotice({ reason: 'nope', resetAt: null })).toBeNull();
    expect(limitNotice('text')).toBeNull();
  });
});
