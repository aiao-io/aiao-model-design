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
}

export interface QuotaLimits {
  newSessionsPerHour: number;
  tokenRefreshesPerMinute: number;
  sessionTurns: number;
  sessionTokens: number;
  dailySessions: number;
  dailyTurns: number;
  dailyTokens: number;
}

const DEFAULTS: Record<keyof LimitVariables, [keyof QuotaLimits, number]> = {
  LIMIT_NEW_SESSIONS_PER_HOUR: ['newSessionsPerHour', 20],
  LIMIT_TOKEN_REFRESHES_PER_MINUTE: ['tokenRefreshesPerMinute', 30],
  LIMIT_SESSION_TURNS: ['sessionTurns', 40],
  LIMIT_SESSION_TOKENS: ['sessionTokens', 2_000_000],
  LIMIT_DAILY_SESSIONS: ['dailySessions', 200],
  LIMIT_DAILY_TURNS: ['dailyTurns', 1000],
  LIMIT_DAILY_TOKENS: ['dailyTokens', 10_000_000]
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
  return Object.fromEntries(entries) as unknown as QuotaLimits;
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
  recordUsage(chatId: string, tokens: number, limits: QuotaLimits): Promise<LimitNotice | null>;
}

export interface QuotaNamespace {
  getByName(name: string): QuotaService;
}

interface Usage {
  turns: number;
  tokens: number;
}

interface Day extends Usage {
  sessions: number;
}

interface Window {
  resetAt: number;
  count: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const dayKey = (now: number) => `day:${new Date(now).toISOString().slice(0, 10)}`;

/** 全站额度按 UTC 自然日计。 */
function daily(reason: LimitReason, now: number): LimitNotice {
  return { reason, resetAt: new Date((Math.floor(now / DAY) + 1) * DAY).toISOString() };
}

function dailySpent(day: Day, limits: QuotaLimits, now: number): LimitNotice | null {
  if (day.turns >= limits.dailyTurns) return daily('daily-turns', now);
  return day.tokens >= limits.dailyTokens ? daily('daily-tokens', now) : null;
}

function sessionSpent(session: Usage, limits: QuotaLimits): LimitNotice | null {
  if (session.turns >= limits.sessionTurns) return { reason: 'session-turns', resetAt: null };
  return session.tokens >= limits.sessionTokens ? { reason: 'session-tokens', resetAt: null } : null;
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

  /** 申请会话令牌。已登记的会话算续签，只限频率；新会话还要占全站当天的名额。 */
  admitSession(client: string, chatId: string, limits: QuotaLimits, now: number): LimitNotice | null {
    const day = this.#today(now);
    const key = `session:${chatId}`;
    if (this.#storage.get(key)) {
      return this.#hit(`rate:refresh:${client}`, limits.tokenRefreshesPerMinute, MINUTE, 'token-refresh', now);
    }
    if (day.sessions >= limits.dailySessions) return daily('daily-sessions', now);
    const refused =
      dailySpent(day, limits, now) ??
      this.#hit(`rate:new:${client}`, limits.newSessionsPerHour, HOUR, 'new-sessions', now);
    if (refused) return refused;
    this.#storage.put(key, { turns: 0, tokens: 0 } satisfies Usage);
    this.#storage.put(dayKey(now), { ...day, sessions: day.sessions + 1 });
    return null;
  }

  /** 智能体开始一轮之前调用；放行时立即记一轮。 */
  startTurn(chatId: string, limits: QuotaLimits, now: number): LimitNotice | null {
    const day = this.#today(now);
    const key = `session:${chatId}`;
    const session = this.#storage.get<Usage>(key);
    if (!session) return { reason: 'unknown-session', resetAt: null };
    const refused = sessionSpent(session, limits) ?? dailySpent(day, limits, now);
    if (refused) return refused;
    this.#storage.put(key, { ...session, turns: session.turns + 1 });
    this.#storage.put(dayKey(now), { ...day, turns: day.turns + 1 });
    return null;
  }

  /** 每次模型调用之后记下 token；返回值说明这一轮还能不能再调用模型。轮数在开始时已经查过。 */
  recordUsage(chatId: string, tokens: number, limits: QuotaLimits, now: number): LimitNotice | null {
    const day = this.#today(now);
    const total = { ...day, tokens: day.tokens + tokens };
    this.#storage.put(dayKey(now), total);
    const spentToday = total.tokens >= limits.dailyTokens ? daily('daily-tokens', now) : null;
    const key = `session:${chatId}`;
    const session = this.#storage.get<Usage>(key);
    if (!session) return spentToday;
    const used = session.tokens + tokens;
    this.#storage.put(key, { ...session, tokens: used });
    return used >= limits.sessionTokens ? { reason: 'session-tokens', resetAt: null } : spentToday;
  }

  /** 当天的全站计数；换日时顺带清掉旧的计数与过期的限频记录。 */
  #today(now: number): Day {
    const key = dayKey(now);
    const existing = this.#storage.get<Day>(key);
    if (existing) return existing;
    const expiredDays = [...this.#storage.list({ prefix: 'day:' })].map(([name]) => name);
    const expiredRates = [...this.#storage.list({ prefix: 'rate:' })]
      .filter(([, value]) => (value as Window).resetAt <= now)
      .map(([name]) => name);
    for (const name of [...expiredDays, ...expiredRates]) this.#storage.delete(name);
    const day = { sessions: 0, turns: 0, tokens: 0 };
    this.#storage.put(key, day);
    return day;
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
