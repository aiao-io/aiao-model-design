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
  LIMIT_DAILY_TOKENS: '250',
  LIMIT_SOURCE_DAILY_PERCENT: '100'
});

let storage: QuotaStorage;
let ledger: QuotaLedger;
beforeEach(() => {
  storage = memoryStorage();
  ledger = new QuotaLedger(storage);
});

const admit = (chatId: string, client = 'ip-a', now = NOON) => ledger.admitSession(client, chatId, limits, now);
const turn = (chatId: string, now = NOON) => ledger.startTurn(chatId, limits, now);
const reserve = (chatId: string, tokens: number, now = NOON) => ledger.reserveTokens(chatId, tokens, limits, now);
const settle = (chatId: string, reserved: number, used: number, now = NOON) =>
  ledger.settleTokens(chatId, reserved, used, now);

describe('quotaLimits', () => {
  it('没配置时用默认值', () => {
    expect(quotaLimits({})).toEqual({
      newSessionsPerHour: 20,
      tokenRefreshesPerMinute: 30,
      sessionTurns: 40,
      sessionTokens: 2_000_000,
      dailySessions: 200,
      dailyTurns: 1000,
      dailyTokens: 10_000_000,
      sourceDailyPercent: 20
    });
  });

  it.each(['', ' ', '0', '-1', '1.5', '1e3', '10_000', 'many', '9007199254740993'])(
    '配成 %j 时报出变量名，不按默认值放行',
    value => {
      expect(() => quotaLimits({ LIMIT_DAILY_TURNS: value })).toThrow('LIMIT_DAILY_TURNS');
    }
  );

  it('来源份额超过 100 时报错', () => {
    expect(() => quotaLimits({ LIMIT_SOURCE_DAILY_PERCENT: '101' })).toThrow('LIMIT_SOURCE_DAILY_PERCENT');
  });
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

  it('续签不会冲掉新开的次数', () => {
    admit('md-1');
    admit('md-2');
    admit('md-1');
    expect(admit('md-3')).toEqual({ reason: 'new-sessions', resetAt: '2026-12-27T13:00:00.000Z' });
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
    settle('md-1', 0, 250);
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

  it('会话用掉的 token 到上限时开不了新一轮', () => {
    settle('md-1', 0, 99);
    expect(turn('md-1')).toBeNull();
    settle('md-1', 0, 1);
    expect(turn('md-1')).toEqual({ reason: 'session-tokens', resetAt: null });
  });

  it('全站当天的 token 用完，所有会话都停，第二天恢复', () => {
    settle('md-1', 0, 99);
    settle('md-2', 0, 99);
    settle('md-3', 0, 52);
    expect(turn('md-3')).toEqual({ reason: 'daily-tokens', resetAt: TOMORROW });
    expect(turn('md-3', Date.parse(TOMORROW))).toBeNull();
  });
});

describe('调用模型前预扣 token', () => {
  beforeEach(() => {
    admit('md-1', 'a');
    admit('md-2', 'b');
    admit('md-3', 'c');
  });

  it('没申请过的会话不能预扣，也不能校正', () => {
    expect(reserve('md-forged', 1)).toEqual({ reason: 'unknown-session', resetAt: null });
    expect(settle('md-forged', 1, 1)).toEqual({ reason: 'unknown-session', resetAt: null });
  });

  it('放不下时拒绝，不占额度；刚好放得下就放行', () => {
    expect(reserve('md-1', 60)).toBeNull();
    expect(reserve('md-1', 41)).toEqual({ reason: 'session-tokens', resetAt: null });
    expect(reserve('md-1', 40)).toBeNull();
  });

  it('全站当天剩下的放不下时拒绝，第二天恢复', () => {
    reserve('md-1', 100);
    reserve('md-2', 100);
    expect(reserve('md-3', 51)).toEqual({ reason: 'daily-tokens', resetAt: TOMORROW });
    expect(reserve('md-3', 51, Date.parse(TOMORROW))).toBeNull();
  });

  it('调用结束后按真实用量校正；没有校正的（中途停止）一直算数', () => {
    reserve('md-1', 90);
    expect(settle('md-1', 90, 10)).toBeNull();
    expect(reserve('md-1', 80)).toBeNull();
    expect(reserve('md-1', 11)).toEqual({ reason: 'session-tokens', resetAt: null });
  });

  it('预扣与校正跨日时，新一天的计数不会变成负数', () => {
    reserve('md-1', 90);
    settle('md-1', 90, 10, Date.parse(TOMORROW));
    expect(storage.get('day:2026-12-28')).toMatchObject({ tokens: 0 });
    expect(storage.get('session:md-1')).toMatchObject({ tokens: 10 });
  });
});

describe('每个来源的当天份额', () => {
  const half = quotaLimits({
    LIMIT_NEW_SESSIONS_PER_HOUR: '9',
    LIMIT_DAILY_SESSIONS: '4',
    LIMIT_DAILY_TURNS: '6',
    LIMIT_DAILY_TOKENS: '100',
    LIMIT_SOURCE_DAILY_PERCENT: '50'
  });
  const spent = { reason: 'source-daily', resetAt: TOMORROW };
  const open = (client: string, chatId: string, now = NOON) => ledger.admitSession(client, chatId, half, now);

  it('默认限额下，一个来源怎么用都用不完全站当天的额度', () => {
    const standard = quotaLimits({});
    const opened = Array.from({ length: 20 }, (_, index) => `md-one-${index}`);
    for (const chatId of opened) {
      ledger.admitSession('one-ip', chatId, standard, NOON);
      while (!ledger.reserveTokens(chatId, 200_000, standard, NOON));
      while (!ledger.startTurn(chatId, standard, NOON));
    }
    expect(ledger.admitSession('one-ip', 'md-one-more', standard, NOON)).toEqual(spent);
    expect(ledger.admitSession('other-ip', 'md-other', standard, NOON)).toBeNull();
    expect(ledger.startTurn('md-other', standard, NOON)).toBeNull();
    expect(ledger.reserveTokens('md-other', 200_000, standard, NOON)).toBeNull();
  });

  it('新开会话、轮数、token 各有份额，第二天恢复，别的来源不受影响', () => {
    expect([open('a', 'md-1'), open('a', 'md-2')]).toEqual([null, null]);
    expect(open('a', 'md-3')).toEqual(spent);
    expect(open('b', 'md-4')).toBeNull();
    for (const chatId of ['md-1', 'md-1', 'md-2']) expect(ledger.startTurn(chatId, half, NOON)).toBeNull();
    expect(ledger.startTurn('md-2', half, NOON)).toEqual(spent);
    expect(ledger.reserveTokens('md-1', 51, half, NOON)).toEqual(spent);
    expect(ledger.reserveTokens('md-1', 50, half, NOON)).toBeNull();
    expect(ledger.reserveTokens('md-4', 50, half, NOON)).toBeNull();
    expect(ledger.startTurn('md-2', half, Date.parse(TOMORROW))).toBeNull();
    expect(open('a', 'md-3', Date.parse(TOMORROW))).toBeNull();
  });

  it('从别的地址续签，用量仍算在开会话的来源上', () => {
    open('a', 'md-1');
    open('b', 'md-1');
    ledger.reserveTokens('md-1', 50, half, NOON);
    expect(open('a', 'md-2')).toEqual(spent);
    expect(open('b', 'md-2')).toBeNull();
  });
});

describe('过期计数', () => {
  it('换日后删掉前一天的全站计数与过期的限频记录，会话计数保留', () => {
    admit('md-1');
    turn('md-1');
    turn('md-1', Date.parse(TOMORROW));
    expect([...storage.list({ prefix: 'day:' })].map(([key]) => key)).toEqual([
      'day:2026-12-28',
      'day:2026-12-28:ip-a'
    ]);
    expect([...storage.list({ prefix: 'rate:' })]).toEqual([]);
    expect([...storage.list({ prefix: 'session:' })]).toHaveLength(1);
  });

  it('30 天没用过的会话记录删掉，续签时按新会话重新登记', () => {
    const later = (days: number) => NOON + days * 86_400_000;
    admit('md-1');
    admit('md-2');
    turn('md-2', later(1));
    admit('md-3', 'ip-b', later(31));
    expect([...storage.list({ prefix: 'session:' })].map(([key]) => key)).toEqual(['session:md-2', 'session:md-3']);
    expect(turn('md-1', later(31))).toEqual({ reason: 'unknown-session', resetAt: null });
    expect(admit('md-1', 'ip-a', later(31))).toBeNull();
    expect(turn('md-1', later(31))).toBeNull();
  });
});
