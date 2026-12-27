import type { LimitNotice, LimitReason } from '@aiao-model-design/model-ops';

/** 用量限额的配置项；都可缺省，缺省时用 {@link DEFAULTS}。 */
export interface LimitVariables {
  LIMIT_NEW_SESSIONS_PER_HOUR?: string;
  LIMIT_TOKEN_REFRESHES_PER_MINUTE?: string;
  LIMIT_SESSION_TURNS?: string;
  LIMIT_SESSION_TOKENS?: string;
  LIMIT_DAILY_SESSIONS?: string;
  LIMIT_DAILY_TURNS?: string;
  LIMIT_DAILY_TOKENS?: string;
  LIMIT_SOURCE_DAILY_PERCENT?: string;
}

export interface QuotaLimits {
  newSessionsPerHour: number;
  tokenRefreshesPerMinute: number;
  sessionTurns: number;
  sessionTokens: number;
  dailySessions: number;
  dailyTurns: number;
  dailyTokens: number;
  /** 单个来源最多占全站当天各项额度的百分之几 */
  sourceDailyPercent: number;
}

const DEFAULTS: Record<keyof LimitVariables, [keyof QuotaLimits, number]> = {
  LIMIT_NEW_SESSIONS_PER_HOUR: ['newSessionsPerHour', 20],
  LIMIT_TOKEN_REFRESHES_PER_MINUTE: ['tokenRefreshesPerMinute', 30],
  LIMIT_SESSION_TURNS: ['sessionTurns', 40],
  LIMIT_SESSION_TOKENS: ['sessionTokens', 2_000_000],
  LIMIT_DAILY_SESSIONS: ['dailySessions', 200],
  LIMIT_DAILY_TURNS: ['dailyTurns', 1000],
  LIMIT_DAILY_TOKENS: ['dailyTokens', 10_000_000],
  LIMIT_SOURCE_DAILY_PERCENT: ['sourceDailyPercent', 20]
};

function positiveInteger(name: string, value: string): number {
  const parsed = /^[1-9]\d*$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed))
    throw new Error(`${name} must be a positive integer, got ${JSON.stringify(value)}`);
  return parsed;
}

/** 读取限额配置。配错时抛错并指出变量名，不按默认值放行。 */
export function quotaLimits(env: LimitVariables): QuotaLimits {
  const entries = Object.entries(DEFAULTS).map(([name, [key, standard]]) => {
    const value = env[name as keyof LimitVariables];
    return [key, value === undefined ? standard : positiveInteger(name, value)];
  });
  const limits = Object.fromEntries(entries) as unknown as QuotaLimits;
  if (limits.sourceDailyPercent > 100) throw new Error('LIMIT_SOURCE_DAILY_PERCENT must not exceed 100');
  return limits;
}

/** Durable Object 的同步 KV（`ctx.storage.kv`）里用到的部分。 */
export interface QuotaStorage {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): boolean;
  list(options: { prefix: string }): Iterable<[string, unknown]>;
}

/** 计数存储对 Worker 暴露的调用；返回 `null` 表示放行。 */
export interface QuotaService {
  admitSession(client: string, chatId: string, limits: QuotaLimits): Promise<LimitNotice | null>;
  startTurn(chatId: string, limits: QuotaLimits): Promise<LimitNotice | null>;
  reserveTokens(chatId: string, tokens: number, limits: QuotaLimits): Promise<LimitNotice | null>;
  settleTokens(chatId: string, reserved: number, used: number): Promise<LimitNotice | null>;
}

export interface QuotaNamespace {
  getByName(name: string): QuotaService;
}

interface Usage {
  turns: number;
  tokens: number;
}

/** 一天的计数：全站一份，每个来源一份。 */
interface Day extends Usage {
  sessions: number;
}

interface Session extends Usage {
  /** 开这个会话的来源；从别处续签也不变，用量都算在它当天的份额里 */
  source: string;
  /** 最后一次使用的日期（UTC） */
  usedOn: string;
}

/** 一个会话记账时涉及的三份计数。 */
interface Account {
  session: Session;
  source: Day;
  site: Day;
}

interface Window {
  resetAt: number;
  count: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 会话多少天没用就删掉记录：里面有来源地址，不长期留着。 */
const SESSION_RETENTION = 30 * DAY;

const UNKNOWN_SESSION: LimitNotice = { reason: 'unknown-session', resetAt: null };

const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const sessionKey = (chatId: string) => `session:${chatId}`;
/** 不带来源的是全站的计数。 */
const dayKey = (now: number, source?: string) => `day:${dateOf(now)}${source ? `:${source}` : ''}`;

const exceeds = (used: number, need: number, limit: number) => need > 0 && used + need > limit;

function sessionRefusal(session: Session, need: Usage, limits: QuotaLimits): LimitNotice | null {
  if (exceeds(session.turns, need.turns, limits.sessionTurns)) return { reason: 'session-turns', resetAt: null };
  if (exceeds(session.tokens, need.tokens, limits.sessionTokens)) return { reason: 'session-tokens', resetAt: null };
  return null;
}

/** 一份当天计数的哪一项放不下；`percent` 是这份计数占全站上限的百分比。 */
function dayExceeded(day: Day, need: Day, limits: QuotaLimits, percent: number): LimitReason | null {
  const share = (limit: number) => Math.ceil((limit * percent) / 100);
  if (exceeds(day.sessions, need.sessions, share(limits.dailySessions))) return 'daily-sessions';
  if (exceeds(day.turns, need.turns, share(limits.dailyTurns))) return 'daily-turns';
  return exceeds(day.tokens, need.tokens, share(limits.dailyTokens)) ? 'daily-tokens' : null;
}

/** 全站与来源当天的额度放不放得下；按 UTC 自然日计。 */
function dailyRefusal(site: Day, source: Day, need: Day, limits: QuotaLimits, now: number): LimitNotice | null {
  const reason =
    dayExceeded(site, need, limits, 100) ??
    (dayExceeded(source, need, limits, limits.sourceDailyPercent) && 'source-daily');
  return reason && { reason, resetAt: new Date((Math.floor(now / DAY) + 1) * DAY).toISOString() };
}

/**
 * 用量账本。
 *
 * 所有方法都是同步的：放在单个 Durable Object 里执行时，「检查再加一」中间插不进别的请求。
 * `session:<chatId>` 只由申请会话登记，智能体据此认出没经过 Worker 的会话。
 */
export class QuotaLedger {
  readonly #storage: QuotaStorage;

  constructor(storage: QuotaStorage) {
    this.#storage = storage;
  }

  /** 申请会话令牌。已登记的会话算续签，只限频率；新会话还要占全站与来源当天的名额。 */
  admitSession(client: string, chatId: string, limits: QuotaLimits, now: number): LimitNotice | null {
    const site = this.#today(now);
    if (this.#storage.get(sessionKey(chatId))) {
      return this.#hit(`rate:refresh:${client}`, limits.tokenRefreshesPerMinute, MINUTE, 'token-refresh', now);
    }
    const source = this.#dayOf(now, client);
    const refused =
      dailyRefusal(site, source, { sessions: 1, turns: 1, tokens: 1 }, limits, now) ??
      this.#hit(`rate:new:${client}`, limits.newSessionsPerHour, HOUR, 'new-sessions', now);
    if (refused) return refused;
    const session: Session = { source: client, usedOn: dateOf(now), turns: 0, tokens: 0 };
    this.#storage.put(sessionKey(chatId), session);
    this.#storage.put(dayKey(now), { ...site, sessions: site.sessions + 1 });
    this.#storage.put(dayKey(now, client), { ...source, sessions: source.sessions + 1 });
    return null;
  }

  /** 智能体开始一轮之前调用；放行时立即记一轮。 */
  startTurn(chatId: string, limits: QuotaLimits, now: number): LimitNotice | null {
    return this.#take(chatId, { turns: 1, tokens: 0 }, limits, now);
  }

  /** 调用模型之前按估算预扣；剩下的放不下就拒绝，不占额度。中途停止或报错的调用不再校正，预扣一直算数。 */
  reserveTokens(chatId: string, tokens: number, limits: QuotaLimits, now: number): LimitNotice | null {
    return this.#take(chatId, { turns: 0, tokens }, limits, now);
  }

  /** 模型返回用量后，把预扣的换成真实用量。钱已经花了，超出上限也照记，下一次预扣再拒绝。 */
  settleTokens(chatId: string, reserved: number, used: number, now: number): LimitNotice | null {
    const account = this.#account(chatId, now);
    if (!account) return UNKNOWN_SESSION;
    this.#charge(chatId, account, { turns: 0, tokens: used - reserved }, now);
    return null;
  }

  /** 放得下才记账；开始一轮时 token 一个不剩也算放不下。 */
  #take(chatId: string, change: Usage, limits: QuotaLimits, now: number): LimitNotice | null {
    const account = this.#account(chatId, now);
    if (!account) return UNKNOWN_SESSION;
    const need = { sessions: 0, turns: change.turns, tokens: Math.max(1, change.tokens) };
    const refused =
      sessionRefusal(account.session, need, limits) ?? dailyRefusal(account.site, account.source, need, limits, now);
    if (!refused) this.#charge(chatId, account, change, now);
    return refused;
  }

  #account(chatId: string, now: number): Account | null {
    const site = this.#today(now);
    const session = this.#storage.get<Session>(sessionKey(chatId));
    return session ? { session, site, source: this.#dayOf(now, session.source) } : null;
  }

  #charge(chatId: string, { session, source, site }: Account, change: Usage, now: number): void {
    // 预扣与校正可能隔着零点，新一天里没有那笔预扣，不能减成负数。
    const add = <T extends Usage>(used: T): T => ({
      ...used,
      turns: used.turns + change.turns,
      tokens: Math.max(0, used.tokens + change.tokens)
    });
    this.#storage.put(sessionKey(chatId), { ...add(session), usedOn: dateOf(now) });
    this.#storage.put(dayKey(now), add(site));
    this.#storage.put(dayKey(now, session.source), add(source));
  }

  #dayOf(now: number, source?: string): Day {
    return this.#storage.get<Day>(dayKey(now, source)) ?? { sessions: 0, turns: 0, tokens: 0 };
  }

  /** 当天的全站计数；每天第一次取时顺带清理过期的记录。 */
  #today(now: number): Day {
    const existing = this.#storage.get<Day>(dayKey(now));
    if (existing) return existing;
    this.#clean(now);
    const day = this.#dayOf(now);
    this.#storage.put(dayKey(now), day);
    return day;
  }

  #clean(now: number): void {
    const oldest = dateOf(now - SESSION_RETENTION);
    const expired = [
      ...this.#storage.list({ prefix: 'day:' }),
      ...[...this.#storage.list({ prefix: 'rate:' })].filter(([, value]) => (value as Window).resetAt <= now),
      ...[...this.#storage.list({ prefix: 'session:' })].filter(([, value]) => (value as Session).usedOn < oldest)
    ];
    for (const [name] of expired) this.#storage.delete(name);
  }

  /** 固定窗口限频。 */
  #hit(key: string, limit: number, length: number, reason: LimitReason, now: number): LimitNotice | null {
    const resetAt = (Math.floor(now / length) + 1) * length;
    const current = this.#storage.get<Window>(key);
    const count = current?.resetAt === resetAt ? current.count : 0;
    if (count >= limit) return { reason, resetAt: new Date(resetAt).toISOString() };
    this.#storage.put(key, { resetAt, count: count + 1 } satisfies Window);
    return null;
  }
}
