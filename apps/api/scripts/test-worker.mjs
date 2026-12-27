import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const app = new URL('../', import.meta.url).pathname;
const origin = 'http://127.0.0.1:4389';
const temporary = await mkdtemp(join(tmpdir(), 'model-design-worker-'));
const envFile = join(temporary, '.dev.vars');
const quotaSecret = 'test-quota-secret-0123456789';
await writeFile(
  envFile,
  [
    'TRIGGER_API_URL="http://trigger.invalid"',
    'TRIGGER_SECRET_KEY="test-trigger-secret"',
    `QUOTA_SECRET="${quotaSecret}"`,
    'LIMIT_NEW_SESSIONS_PER_HOUR="4"',
    'LIMIT_SESSION_TURNS="2"',
    'LIMIT_DAILY_TURNS="3"'
  ].join('\n')
);
const configFile = join(temporary, 'wrangler.json');
const workerConfig = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
workerConfig.name = 'aiao-model-design-network-test';
workerConfig.main = new URL('../src/index.ts', import.meta.url).pathname;
workerConfig.assets.directory = new URL('../../../dist/apps/web/browser', import.meta.url).pathname;
await writeFile(configFile, JSON.stringify(workerConfig));

const sessionRequests = [];

function reply(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function upstreamRequest(request, response) {
  const url = new URL(request.url, 'http://trigger.invalid');
  if (url.pathname === '/api/v1/sessions') {
    sessionRequests.push({
      authorization: request.headers.authorization,
      cookie: request.headers.cookie,
      body: JSON.parse(await readBody(request))
    });
    return reply(response, 201, { id: 'session_worker', publicAccessToken: 'worker-pat', isCached: false });
  }
  return reply(response, 404, { error: 'unexpected upstream request' });
}

const upstream = createHttpServer(upstreamRequest);
await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
const sockets = new Set();
function trackSocket(socket) {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
}
const outboundProxy = createHttpServer(upstreamRequest);
outboundProxy.on('connect', (request, socket, head) => {
  if (request.url !== 'trigger.invalid:80') return socket.destroy();
  const tunnel = connect(upstream.address().port, '127.0.0.1', () => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    tunnel.write(head);
    socket.pipe(tunnel).pipe(socket);
  });
  trackSocket(socket);
  trackSocket(tunnel);
  socket.on('error', () => tunnel.destroy());
  tunnel.on('error', () => socket.destroy());
});
await new Promise(resolve => outboundProxy.listen(0, '127.0.0.1', resolve));
const proxyUrl = `http://127.0.0.1:${outboundProxy.address().port}`;
const server = spawn(
  process.execPath,
  [new URL('./serve-api.mjs', import.meta.url).pathname, '--port', '4389', '--config', configFile],
  {
    cwd: app,
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: 'false',
      HTTP_PROXY: proxyUrl,
      HTTPS_PROXY: proxyUrl,
      NO_PROXY: 'localhost,127.0.0.1,::1',
      http_proxy: proxyUrl,
      https_proxy: proxyUrl,
      no_proxy: 'localhost,127.0.0.1,::1'
    },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  }
);
let logs = '';
let serverError;
server.stdout.on('data', chunk => {
  logs += chunk;
});
server.stderr.on('data', chunk => {
  logs += chunk;
});
server.on('error', error => {
  serverError = error;
});

async function waitForWorker() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (serverError) throw serverError;
    if (server.exitCode !== null) throw new Error(`Worker exited: ${logs}`);
    const response = await fetch(`${origin}/health`).catch(() => null);
    if (response?.ok) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Worker startup timed out: ${logs}`);
}

function sessionPost(chatId, headers = {}) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ chatId })
  };
}

async function quota(path, body, secret = quotaSecret) {
  const response = await fetch(`${origin}/api/quota/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

/** 计数在 workerd 的 Durable Object 里：并发请求也不能超过上限。 */
async function checkQuota() {
  assert.equal((await quota('turn', { chatId: 'md-worker-chat-1' }, 'wrong-secret-0123456789')).status, 401);
  assert.equal((await quota('turn', { chatId: 'md-forged' })).body.reason, 'unknown-session');
  const burst = await Promise.all(Array.from({ length: 5 }, () => quota('turn', { chatId: 'md-worker-chat-1' })));
  assert.deepEqual(burst.map(reply => reply.status).sort(), [200, 200, 429, 429, 429]);
  assert.equal(burst.find(reply => reply.status === 429).body.reason, 'session-turns');
  assert.deepEqual((await quota('usage', { chatId: 'md-worker-chat-1', tokens: 10 })).body, { limit: null });
  assert.equal((await quota('turn', { chatId: 'md-worker-chat-2' })).status, 200);
  const daily = await quota('turn', { chatId: 'md-worker-chat-2' });
  assert.equal(daily.status, 429);
  assert.equal(daily.body.reason, 'daily-turns');
  assert.match(daily.body.resetAt, /T00:00:00\.000Z$/);
  console.log('workerd 里的计数：会话上限与全站当天上限生效，并发不超额');
}

/** 新开会话按来源限频；续签已有会话单独计数。 */
async function checkSessionRate() {
  const renewal = await fetch(`${origin}/api/agent/session`, sessionPost('md-worker-chat-1'));
  assert.equal(renewal.status, 200);
  const refused = await fetch(`${origin}/api/agent/session`, sessionPost('md-worker-chat-4'));
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get('retry-after')) > 0);
  const body = await refused.json();
  assert.ok(['new-sessions', 'daily-turns'].includes(body.reason), body.reason);
  console.log(`超额的新会话返回 429（${body.reason}），续签照常`);
}

let browser;
let proxy;
try {
  await waitForWorker();
  for (const [path, init, status] of [
    ['/health', {}, 200],
    ['/api/agent/session', sessionPost('not-a-chat'), 400],
    ['/api/ai/model/generate', { method: 'POST', body: '{"prompt":"test"}' }, 404],
    ['/api/model-designer/sql/execute', { method: 'POST', body: '{}' }, 404]
  ]) {
    const response = await fetch(origin + path, init);
    assert.equal(response.status, status, path);
    console.log(`${path}: ${status}`);
  }
  assert.equal(sessionRequests.length, 0, '非法请求与已删除的接口不该到达实例');
  assert.deepEqual(await (await fetch(`${origin}/api/agent/config`)).json(), {
    enabled: true,
    apiUrl: 'http://trigger.invalid',
    task: 'model-designer'
  });
  for (const path of ['/login.html', '/bff/auth/session']) {
    const response = await fetch(origin + path);
    assert.doesNotMatch(response.headers.get('content-type') ?? '', /json/, `${path} 不再是 Worker 接口`);
    assert.doesNotMatch(await response.text(), /id="signin"/, `${path} 不再有登录页`);
  }
  console.log('Worker 路由与静态资源通过，登录页与 /bff/auth 已移除');

  const issued = await fetch(`${origin}/api/agent/session`, sessionPost('md-worker-chat-1'));
  assert.equal(issued.status, 200, '没有任何凭据也能签发会话令牌');
  assert.deepEqual(await issued.json(), { publicAccessToken: 'worker-pat' });
  assert.equal(sessionRequests.length, 1);
  assert.equal(sessionRequests[0].authorization, 'Bearer test-trigger-secret');
  assert.equal(sessionRequests[0].body.externalId, 'md-worker-chat-1');
  assert.equal(sessionRequests[0].body.taskIdentifier, 'model-designer');
  const withCredentials = await fetch(
    `${origin}/api/agent/session`,
    sessionPost('md-worker-chat-2', { cookie: 'access_token=ignored', authorization: 'Bearer ignored' })
  );
  assert.equal(withCredentials.status, 200);
  assert.equal(sessionRequests[1].authorization, 'Bearer test-trigger-secret', '实例只收到 Worker 的密钥');
  assert.equal(sessionRequests[1].cookie, undefined, '请求自带的 cookie 不转给实例');
  console.log('真实 Worker 经出站代理，无需登录即可为 chatId 签发会话令牌');

  const config = createRequire(import.meta.url)('../../web/proxy.conf.cjs');
  proxy = await createServer({
    configFile: false,
    root: app,
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': { ...config['/api/**'], target: origin } } }
  });
  await proxy.listen();
  const proxyOrigin = proxy.resolvedUrls.local[0].replace(/\/$/, '');
  for (const [requestOrigin, status] of [
    [proxyOrigin, 200],
    ['https://evil.example', 403]
  ]) {
    const response = await fetch(
      `${proxyOrigin}/api/agent/session`,
      sessionPost('md-worker-chat-3', { origin: requestOrigin })
    );
    assert.equal(response.status, status, `开发代理: ${requestOrigin}`);
  }
  assert.equal(sessionRequests.length, 3, '同源请求签发一次，跨站请求到不了实例');
  console.log('开发代理放行同源请求，拒绝跨站请求');
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: 'zh-CN' });
  await page.goto(`${origin}/model-designer/canvas`);
  await page.getByTestId('toolbar-ai').click();
  const input = page.getByTestId('ai-drawer').locator('textarea');
  await input.waitFor({ timeout: 30000 });
  assert.equal(await input.isEnabled(), true, 'AI 面板不需要登录就能输入');
  assert.equal(await page.getByRole('link', { name: '登录' }).count(), 0, '界面上不再有登录入口');
  const sessionResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/agent/session');
  await input.fill('设计一个博客系统');
  await input.press('Enter');
  const response = await sessionResponse;
  assert.equal(response.status(), 200);
  assert.match(response.request().postDataJSON().chatId, /^md-[A-Za-z0-9_-]+$/);
  console.log('真实浏览器无需登录发送第一条消息，Worker 为会话签发令牌');

  await checkQuota();
  await checkSessionRate();
  // 上一轮指向连不上的实例，结束得早晚不定；刷新后直接是空闲的新对话。
  await page.reload();
  await page.getByTestId('toolbar-ai').click();
  await input.fill('再设计一个订单系统');
  await input.press('Enter');
  const alert = page.getByTestId('ai-drawer').getByRole('alert');
  await alert.filter({ hasText: '全站今天的 AI 回复次数已经用完' }).waitFor({ timeout: 30000 });
  console.log('真实浏览器经真实会话传输收到 429，面板用中文说明原因与恢复时间');
} finally {
  await browser?.close();
  await proxy?.close();
  if (server.pid && server.exitCode === null) process.kill(-server.pid, 'SIGTERM');
  for (const socket of sockets) socket.destroy();
  outboundProxy.closeAllConnections();
  upstream.closeAllConnections();
  await Promise.all([
    new Promise(resolve => outboundProxy.close(resolve)),
    new Promise(resolve => upstream.close(resolve)),
    rm(temporary, { recursive: true, force: true })
  ]);
}
