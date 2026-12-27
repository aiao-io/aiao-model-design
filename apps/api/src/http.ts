import type { LimitNotice, LimitReason } from '@aiao-model-design/model-ops';

export const NO_STORE = { 'cache-control': 'no-store' };

/** 限长是因为 `chatId` 会写进计数存储，谁都能带任意内容来申请；正常的是 `md-` 加 UUID。 */
const CHAT_ID_PATTERN = /^md-[A-Za-z0-9_-]{1,64}$/;

export function failure(type: string, message: string, status: number): Response {
  return Response.json({ type, message, status }, { status, headers: NO_STORE });
}

const LIMIT_MESSAGES: Record<LimitReason, string> = {
  'new-sessions': 'Too many new agent sessions from this address',
  'token-refresh': 'Too many session token requests from this address',
  'session-turns': 'This conversation reached its turn limit',
  'session-tokens': 'This conversation reached its token limit',
  'daily-sessions': 'The daily session quota of this site is used up',
  'daily-turns': 'The daily turn quota of this site is used up',
  'daily-tokens': 'The daily token quota of this site is used up',
  'source-daily': 'This address used up its share of the daily quota',
  'unknown-session': 'This conversation was not opened through this site'
};

/** 超限的响应：`reason` 区分原因，`resetAt` 与 `retry-after` 说明什么时候能再用。 */
export function limitResponse({ reason, resetAt }: LimitNotice): Response {
  const headers = new Headers(NO_STORE);
  if (resetAt) headers.set('retry-after', String(Math.max(1, Math.ceil((Date.parse(resetAt) - Date.now()) / 1000))));
  const body = { type: 'limit', status: 429, reason, resetAt, message: LIMIT_MESSAGES[reason] };
  return Response.json(body, { status: 429, headers });
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
}

export function chatIdOf(body: Record<string, unknown>): string | null {
  const chatId = body['chatId'];
  return typeof chatId === 'string' && CHAT_ID_PATTERN.test(chatId) ? chatId : null;
}

/** 本机回环地址：`nx dev` 的 Worker 只会在这里被访问；主机名末尾的点（`localhost.`）是同一个地址。 */
export function isLoopback(url: URL): boolean {
  const host = url.hostname.replace(/\.$/, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
}
