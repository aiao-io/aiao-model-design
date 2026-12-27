import { vi } from 'vitest';

export interface QuotaCall {
  path: string;
  authorization: string | null;
  body: { chatId: string; tokens?: number };
}

type Reply = (call: QuotaCall) => Response | Promise<Response>;

export const allow: Reply = call => Response.json(call.path === '/api/quota/usage' ? { limit: null } : {});

/** 顶替 Worker 的额度接口：记下每次调用，按 `reply` 回答。 */
export function stubQuota(reply: Reply = allow): QuotaCall[] {
  const calls: QuotaCall[] = [];
  vi.stubEnv('QUOTA_URL', 'https://designer.example/');
  vi.stubEnv('QUOTA_SECRET', 'quota-secret-0123456789');
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname !== 'designer.example') throw new Error(`测试里不该访问 ${url.href}`);
    const call = {
      path: url.pathname,
      authorization: new Headers(init?.headers).get('authorization'),
      body: JSON.parse(String(init?.body)) as QuotaCall['body']
    };
    calls.push(call);
    return reply(call);
  });
  return calls;
}
