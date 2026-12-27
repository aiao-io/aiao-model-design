import assert from 'node:assert/strict';
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { renderDashboard, writeDevelopmentConfig } from './prepare-dev.mjs';
import { webUrl } from './services.mjs';

async function readPrivateFile(file) {
  const handle = await open(file, 'r');
  try {
    assert.equal((await handle.stat()).mode & 0o777, 0o600);
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

const config = {
  $schema: './node_modules/wrangler/config-schema.json',
  name: 'aiao-model-design',
  main: 'src/index.ts',
  compatibility_date: '2026-11-07',
  limits: { cpu_ms: 300000 },
  workers_dev: true,
  assets: {
    directory: '../../dist/apps/web/browser',
    binding: 'ASSETS',
    not_found_handling: 'single-page-application',
    run_worker_first: ['/api/*', '/health']
  },
  observability: { enabled: true }
};

const deployed = {
  mode: 'deployed',
  environment: 'prod',
  apiUrl: 'http://localhost:8030',
  secretKey: 'tr_prod_private0123456789abcdef'
};

const quota = { QUOTA_SECRET: 'local-quota-secret-1234', LIMIT_SESSION_TURNS: '3' };

const userVars = 'TRIGGER_API_URL="https://trigger.example.test"\n';

async function product(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'model-dev-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const api = path.join(root, 'apps/api');
  await mkdir(api, { recursive: true });
  await writeFile(path.join(api, 'wrangler.jsonc'), JSON.stringify(config, null, 2));
  await writeFile(path.join(api, '.dev.vars'), userVars);
  const localDev = path.join(api, '.wrangler/local-dev');
  return { root, api, localDev, secrets: path.join(localDev, '.dev.vars') };
}

test('Worker 的本地配置与密钥只写进忽略的 local-dev 目录，导航页不含服务端密钥', async t => {
  const { root, api, localDev, secrets } = await product(t);
  await writeDevelopmentConfig(root, { agent: deployed, quota });

  const generated = JSON.parse(await readFile(path.join(localDev, 'wrangler.json'), 'utf8'));
  const assets = path.join(localDev, 'assets');
  const { $schema, ...rest } = config;
  assert.ok($schema);
  assert.deepEqual(generated, {
    ...rest,
    main: path.join(api, 'src/index.ts'),
    assets: { ...config.assets, directory: assets, html_handling: 'auto-trailing-slash', not_found_handling: 'none' }
  });

  const homepage = await readPrivateFile(path.join(assets, 'index.html'));
  assert.match(homepage, /<title>Aiao Model Design 开发导航<\/title>/);
  for (const href of [`${webUrl}/model-designer/canvas`, '/api/agent/config', deployed.apiUrl])
    assert.ok(homepage.includes(`href="${href}"`), href);
  assert.ok(homepage.includes('data-agent="deployed"'));
  assert.ok(!homepage.includes(deployed.secretKey), deployed.secretKey);
  assert.doesNotMatch(homepage, /\{\{.*?\}\}/);
  assert.doesNotMatch(homepage, /Supabase|登录|login|测试账号|PostgreSQL/i);
  assert.match(await readFile(path.join(assets, '_headers'), 'utf8'), /Cache-Control: no-store/);

  assert.deepEqual(
    { ...parseEnv(await readPrivateFile(secrets)) },
    {
      TRIGGER_API_URL: deployed.apiUrl,
      TRIGGER_SECRET_KEY: deployed.secretKey,
      ...quota
    }
  );
  assert.ok(!JSON.stringify(generated).includes(deployed.secretKey));
  assert.equal(await readFile(path.join(api, '.dev.vars'), 'utf8'), userVars);
  assert.deepEqual(JSON.parse(await readFile(path.join(api, 'wrangler.jsonc'), 'utf8')), config);

  const rotated = { ...deployed, secretKey: 'tr_prod_rotated0123456789abcdef' };
  await writeDevelopmentConfig(root, { agent: rotated, quota });
  assert.deepEqual(
    { ...parseEnv(await readPrivateFile(secrets)) },
    {
      TRIGGER_API_URL: rotated.apiUrl,
      TRIGGER_SECRET_KEY: rotated.secretKey,
      ...quota
    }
  );
});

test('AI 未启用时 Worker 拿不到 Trigger.dev 配置，上一次留下的密钥被清掉，导航页说明怎么开启', async t => {
  const { root, localDev, secrets } = await product(t);
  await writeDevelopmentConfig(root, { agent: deployed, quota });
  await writeDevelopmentConfig(root, { agent: { mode: 'disabled' }, quota: {} });
  assert.equal(await readPrivateFile(secrets), '');
  const homepage = await readFile(path.join(localDev, 'assets/index.html'), 'utf8');
  assert.ok(homepage.includes('data-agent="disabled"'));
  assert.ok(homepage.includes('nx dev 会自动恢复 key 与项目 ref'));
});

test('模板取值按 HTML 转义，用到未提供的取值时报错', () => {
  assert.equal(
    renderDashboard('<a href="{{ URL }}">{{NAME}}</a>', { URL: 'http://x/?a="1"&b', NAME: "<b>Tom's</b>" }),
    '<a href="http://x/?a=&quot;1&quot;&amp;b">&lt;b&gt;Tom&#39;s&lt;/b&gt;</a>'
  );
  assert.throws(() => renderDashboard('<p>{{ MISSING }}</p>', {}), /MISSING/);
});
