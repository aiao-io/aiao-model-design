import { beforeEach, describe, expect, it } from 'vitest';
import { QuotaLedger, quotaLimits, type QuotaStorage } from './quota';
import { memoryStorage } from './quota-testing';

const NOON = Date.parse('2026-12-27T12:00:30.000Z');
const TOMORROW = '2026-12-28T00:00:00.000Z';
const limits = quotaLimits({
  LIMIT_NEW_SESSIONS_PER_HOUR: '2',
  LIMIT_TOKEN_REFRESHES_PER_MINUTE: '3',
  LIMIT_SESSION_TURNS: '2',
  LIMIT_SESSION_TOKENS: '100',
  LIMIT_DAILY_SESSIONS: '4',
  LIMIT_DAILY_TURNS: '5',
  LIMIT_DAILY_TOKENS: '250'
});

let storage: QuotaStorage;
let ledger: QuotaLedger;
beforeEach(() => {
  storage = memoryStorage();
  ledger = new QuotaLedger(storage);
});

const admit = (chatId: string, client = 'ip-a', now = NOON) => ledger.admitSession(client, chatId, limits, now);
const turn = (chatId: string, now = NOON) => ledger.startTurn(chatId, limits, now);
const use = (chatId: string, tokens: number, now = NOON) => ledger.recordUsage(chatId, tokens, limits, now);

describe('quotaLimits', () => {
  it('没配置时用默认值', () => {
    expect(quotaLimits({})).toEqual({
      newSessionsPerHour: 20,
      tokenRefreshesPerMinute: 30,
      sessionTurns: 40,
      sessionTokens: 2_000_000,
      dailySessions: 200,
      dailyTurns: 1000,
      dailyTokens: 10_000_000
    });
  });

  it.each(['', ' ', '0', '-1', '1.5', '1e3', '10_000', 'many', '9007199254740993'])(
    '配成 %j 时报出变量名，不按默认值放行',
    value => {
      expect(() => quotaLimits({ LIMIT_DAILY_TURNS: value })).toThrow('LIMIT_DAILY_TURNS');
    }
  );
});

describe('申请会话', () => {
  it('同一来源每小时只能新开这么多个，下一个整点恢复', () => {
    expect([admit('md-1'), admit('md-2')]).toEqual([null, null]);
    expect(admit('md-3')).toEqual({ reason: 'new-sessions', resetAt: '2026-12-27T13:00:00.000Z' });
    expect(admit('md-3', 'ip-b')).toBeNull();
    expect(admit('md-4', 'ip-a', Date.parse('2026-12-27T13:00:00.000Z'))).toBeNull();
  });

  it('续签已有会话单独计数，不占新开会话的次数', () => {
    admit('md-1');
    admit('md-2');
    expect([admit('md-1'), admit('md-1'), admit('md-2')]).toEqual([null, null, null]);
    expect(admit('md-1')).toEqual({ reason: 'token-refresh', resetAt: '2026-12-27T12:01:00.000Z' });
    expect(admit('md-1', 'ip-a', NOON + 60_000)).toBeNull();
  });

  it('全站当天新开的会话有总数，第二天恢复；已有会话照常续签', () => {
    for (const [index, client] of ['a', 'b', 'c', 'd'].entries()) expect(admit(`md-${index}`, client)).toBeNull();
    expect(admit('md-9', 'e')).toEqual({ reason: 'daily-sessions', resetAt: TOMORROW });
    expect(admit('md-0', 'a')).toBeNull();
    expect(admit('md-9', 'e', Date.parse(TOMORROW))).toBeNull();
  });

  it('被拒绝的申请不登记会话', () => {
    admit('md-1');
    admit('md-2');
    admit('md-3');
    expect(turn('md-3')).toEqual({ reason: 'unknown-session', resetAt: null });
  });

  it('全站当天的轮数或 token 用完后不再新开会话', () => {
    admit('md-1');
    use('md-1', 250);
    expect(admit('md-2', 'ip-b')).toEqual({ reason: 'daily-tokens', resetAt: TOMORROW });
  });
});

describe('开始一轮', () => {
  beforeEach(() => {
    admit('md-1', 'a');
    admit('md-2', 'b');
    admit('md-3', 'c');
  });

  it('没申请过的会话不能用', () => {
    expect(turn('md-forged')).toEqual({ reason: 'unknown-session', resetAt: null });
  });

  it('每个会话的轮数有上限，第二天也不恢复', () => {
    expect([turn('md-1'), turn('md-1')]).toEqual([null, null]);
    expect(turn('md-1')).toEqual({ reason: 'session-turns', resetAt: null });
    expect(turn('md-1', Date.parse(TOMORROW))).toEqual({ reason: 'session-turns', resetAt: null });
    expect(turn('md-2')).toBeNull();
  });

  it('全站当天的轮数有上限，第二天恢复', () => {
    for (const chatId of ['md-1', 'md-1', 'md-2', 'md-2', 'md-3']) expect(turn(chatId)).toBeNull();
    expect(turn('md-3')).toEqual({ reason: 'daily-turns', resetAt: TOMORROW });
    expect(turn('md-3', Date.parse(TOMORROW))).toBeNull();
  });

  it('会话用掉的 token 到上限时当场告知，之后开不了新一轮', () => {
    expect(use('md-1', 60)).toBeNull();
    expect(use('md-1', 40)).toEqual({ reason: 'session-tokens', resetAt: null });
    expect(turn('md-1')).toEqual({ reason: 'session-tokens', resetAt: null });
  });

  it('全站当天的 token 用完，所有会话都停，第二天恢复', () => {
    use('md-1', 99);
    use('md-2', 99);
    expect(use('md-3', 52)).toEqual({ reason: 'daily-tokens', resetAt: TOMORROW });
    expect(turn('md-3')).toEqual({ reason: 'daily-tokens', resetAt: TOMORROW });
    expect(turn('md-3', Date.parse(TOMORROW))).toBeNull();
  });

  it('没登记的会话上报的用量仍计入全站当天', () => {
    expect(use('md-forged', 250)).toEqual({ reason: 'daily-tokens', resetAt: TOMORROW });
  });
});

describe('过期计数', () => {
  it('换日后删掉前一天的全站计数与过期的限频记录，会话计数保留', () => {
    admit('md-1');
    turn('md-1');
    turn('md-1', Date.parse(TOMORROW));
    expect([...storage.list({ prefix: 'day:' })].map(([key]) => key)).toEqual(['day:2026-12-28']);
    expect([...storage.list({ prefix: 'rate:' })]).toEqual([]);
    expect([...storage.list({ prefix: 'session:' })]).toHaveLength(1);
  });
});
