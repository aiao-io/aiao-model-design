import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryQuota } from '../quota-testing';
import { routeRequest, type EdgeEnvironment } from './router';

const upstream = vi.fn<typeof fetch>();
const assets = vi.fn<(request: Request) => Promise<Response>>();
const env: EdgeEnvironment = {
  TRIGGER_SECRET_KEY: 'tr_secret',
  TRIGGER_API_URL: 'https://trigger.example.com',
  QUOTA_SECRET: 'quota-secret-0123456789',
  QUOTA: memoryQuota(),
  ASSETS: { fetch: assets }
};
const chatId = 'md-0b5f2c8a-1d2e-4f3a-9b8c-7d6e5f4a3b2c';
const request = (path: string, init?: RequestInit) => new Request(`https://designer.example${path}`, init);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7', ...headers },
    body: JSON.stringify(body)
  });
const run = (req: Request, config = env) => routeRequest(req, config);
const triggerCalls = () =>
  upstream.mock.calls.filter(([url]) => String(url) === 'https://trigger.example.com/api/v1/sessions');

beforeEach(() => {
  env.QUOTA = memoryQuota();
  vi.resetAllMocks();
  vi.stubGlobal('fetch', upstream);
  assets.mockImplementation(async () => new Response('frontend'));
  upstream.mockImplementation(async () => Response.json({ publicAccessToken: 'session-pat' }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('只暴露智能体会话签发', () => {
  it('设计器交给静态资源', async () => {
    expect(await (await run(request('/model-designer/canvas'))).text()).toBe('frontend');
  });
  it('健康检查不请求上游', async () => {
    expect(await (await run(request('/health'))).json()).toEqual({ ok: true });
    expect(upstream).not.toHaveBeenCalled();
  });
  it.each([
    '/api/ai/model/generate',
    '/api/ai/model/chat',
    '/api/ai/chat',
    '/api/model-designer/sql/execute',
    '/api/model-designer/client-packages/publish',
    '/api/missing'
  ])('已删除或无关的接口 %s 返回 404', async path => {
    expect((await run(post(path, {}))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
    expect(assets).not.toHaveBeenCalled();
  });
  it.each([
    ['POST', '/bff/auth/signin'],
    ['GET', '/bff/auth/session'],
    ['POST', '/bff/auth/signout'],
    ['GET', '/login.html']
  ])('已移除的登录入口 %s %s 不再由 Worker 处理', async (method, path) => {
    expect(await (await run(request(path, { method }))).text()).toBe('frontend');
    expect(assets).toHaveBeenCalledTimes(1);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('配置接口只读，未配置时不可用', async () => {
    expect(await (await run(request('/api/agent/config'))).json()).toEqual({
      enabled: true,
      apiUrl: 'https://trigger.example.com',
      task: 'model-designer'
    });
    expect(await (await run(request('/api/agent/config'), { ...env, TRIGGER_SECRET_KEY: undefined })).json()).toEqual({
      enabled: false
    });
    const response = await run(post('/api/agent/config', {}));
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
  });
  it('公网上的 Worker 拒绝开发环境密钥：配置与签发都返回 503，且不请求实例', async () => {
    const development = { ...env, TRIGGER_SECRET_KEY: 'tr_dev_sk_0123456789abcdefghij' };
    const config = await run(request('/api/agent/config'), development);
    expect(config.status).toBe(503);
    expect(await config.text()).not.toContain('tr_dev_sk_0123456789abcdefghij');
    const session = await run(post('/api/agent/session', { chatId }), development);
    expect(session.status).toBe(503);
    expect(triggerCalls()).toHaveLength(0);
  });
  it('本机开发的 Worker 允许开发环境密钥', async () => {
    const development = { ...env, TRIGGER_SECRET_KEY: 'tr_dev_sk_0123456789abcdefghij' };
    const config = await run(new Request('http://127.0.0.1:8788/api/agent/config'), development);
    expect(await config.json()).toMatchObject({ enabled: true });
  });
  it('只接受 POST 会话请求', async () => {
    const response = await run(request('/api/agent/session'));
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });
});

describe('不需要登录', () => {
  it('没有任何凭据也能为 chatId 签发会话令牌，实例只收到 Worker 的密钥', async () => {
    const response = await run(post('/api/agent/session', { chatId }));
    expect(await response.json()).toEqual({ publicAccessToken: 'session-pat' });
    expect(triggerCalls()).toHaveLength(1);
    const [, init] = triggerCalls()[0];
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tr_secret');
    expect(JSON.parse(String(init?.body))).toMatchObject({ externalId: chatId });
  });
  it('请求自带的 cookie 与 Authorization 不参与签发，也不会转给实例', async () => {
    await run(
      post('/api/agent/session', { chatId }, { cookie: 'access_token=user-jwt', authorization: 'Bearer user' })
    );
    const headers = new Headers(triggerCalls()[0][1]?.headers);
    expect(headers.get('authorization')).toBe('Bearer tr_secret');
    expect(headers.get('cookie')).toBeNull();
  });
  it('非法的 chatId 返回 400，且不请求实例', async () => {
    expect((await run(post('/api/agent/session', {}))).status).toBe(400);
    expect((await run(post('/api/agent/session', { chatId: 'not-a-chat' }))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('跨站写入与故障处理', () => {
  it('跨站写入在签发前拒绝', async () => {
    const origin = await run(post('/api/agent/session', { chatId }, { origin: 'https://evil.example' }));
    expect(origin.status).toBe(403);
    expect(await origin.json()).toMatchObject({ type: 'forbidden' });
    expect((await run(post('/api/agent/session', { chatId }, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('同源写入通过', async () => {
    const response = await run(post('/api/agent/session', { chatId }, { origin: 'https://designer.example' }));
    expect(response.status).toBe(200);
  });
  it('实例故障不泄漏内部信息', async () => {
    upstream.mockRejectedValue(new Error('private-key-details'));
    const response = await run(post('/api/agent/session', { chatId }));
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('private-key-details');
  });
  it('意外的运行时异常时返回通用错误', async () => {
    upstream.mockImplementation(() => {
      throw new TypeError('private-runtime-details');
    });
    const response = await run(post('/api/agent/session', { chatId }));
    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).not.toContain('private-runtime-details');
  });
});

describe('智能体用的额度接口', () => {
  const bearer = { authorization: 'Bearer quota-secret-0123456789' };
  const open = (config: EdgeEnvironment) => run(post('/api/agent/session', { chatId }), config);

  const quota = (action: string, body: object, config = env) =>
    run(post(`/api/quota/${action}`, { chatId, ...body }, bearer), config);

  it.each([
    ['没有凭据', {}],
    ['密钥不对', { authorization: 'Bearer quota-secret-0000000000' }]
  ])('%s时返回 401，浏览器用不了', async (_name, headers: Record<string, string>) => {
    await open(env);
    const body = { chatId, tokens: 1, reserved: 1, used: 1 };
    for (const action of ['turn', 'reserve', 'settle'])
      expect((await run(post(`/api/quota/${action}`, body, headers))).status).toBe(401);
  });

  it('只接受 POST，没有的动作返回 404', async () => {
    expect((await run(request('/api/quota/turn'))).status).toBe(405);
    expect((await quota('usage', { tokens: 1 })).status).toBe(404);
  });

  it.each([
    ['turn', { chatId: 'x' }],
    ['turn', { chatId: `md-${'a'.repeat(65)}` }],
    ['reserve', {}],
    ['reserve', { tokens: -1 }],
    ['reserve', { tokens: 1.5 }],
    ['settle', { reserved: 1 }],
    ['settle', { reserved: '1', used: 1 }]
  ])('%s 收到 %j 返回 400', async (action, body) => {
    await open(env);
    expect((await quota(action, body)).status).toBe(400);
  });

  it('开始一轮、预扣、校正都按会话记账，超限返回 429 与原因', async () => {
    const config = { ...env, LIMIT_SESSION_TURNS: '1', LIMIT_SESSION_TOKENS: '10' };
    await open(config);
    const started = await quota('turn', {}, config);
    expect([started.status, await started.json()]).toEqual([200, { granted: true }]);
    expect((await quota('reserve', { tokens: 9 }, config)).status).toBe(200);
    expect((await quota('settle', { reserved: 9, used: 2 }, config)).status).toBe(200);
    expect((await quota('reserve', { tokens: 8 }, config)).status).toBe(200);
    const refused = await quota('reserve', { tokens: 1 }, config);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBeNull();
    expect(await refused.json()).toMatchObject({ type: 'limit', reason: 'session-tokens', resetAt: null });
    expect(await (await quota('turn', {}, config)).json()).toMatchObject({ reason: 'session-turns' });
  });

  it('限额配错时返回 503，智能体不能开始', async () => {
    const response = await run(post('/api/quota/turn', { chatId }, bearer), { ...env, LIMIT_SESSION_TURNS: '0' });
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('LIMIT_SESSION_TURNS');
  });
});
