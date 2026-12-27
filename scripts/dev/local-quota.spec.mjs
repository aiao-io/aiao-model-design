import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { localQuota } from './local-quota.mjs';
import { workerUrl } from './services.mjs';

async function files(t, { devVars = '', agentEnv } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'model-quota-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const devVarsFile = path.join(root, '.dev.vars');
  const agentEnvFile = path.join(root, '.env.agent');
  await writeFile(devVarsFile, devVars);
  if (agentEnv !== undefined) await writeFile(agentEnvFile, agentEnv);
  return { devVarsFile, agentEnvFile };
}

const read = async file => ({ ...parseEnv(await readFile(file, 'utf8')) });

test('开发会话缺少额度密钥时生成一个，写进 .env.agent 给智能体，之后沿用', async t => {
  const paths = await files(t, { agentEnv: 'DEEPSEEK_API_KEY="k"\n' });
  const first = await localQuota({ mode: 'dev' }, paths);
  assert.match(first.QUOTA_SECRET, /^[0-9a-f]{64}$/);
  assert.deepEqual(await read(paths.agentEnvFile), {
    DEEPSEEK_API_KEY: 'k',
    QUOTA_URL: workerUrl,
    QUOTA_SECRET: first.QUOTA_SECRET
  });
  assert.equal((await stat(paths.agentEnvFile)).mode & 0o777, 0o600);
  assert.deepEqual(await localQuota({ mode: 'dev' }, paths), first);
});

test('.env.agent 里已有的密钥与地址不改写；.dev.vars 里的限额一起交给本地 Worker', async t => {
  const agentEnv = 'QUOTA_URL="http://host.example:8788"\nQUOTA_SECRET="chosen-by-developer-123"\n';
  const paths = await files(t, { agentEnv, devVars: 'LIMIT_SESSION_TURNS="3"\nTRIGGER_SECRET_KEY="x"\n' });
  assert.deepEqual(await localQuota({ mode: 'dev' }, paths), {
    QUOTA_SECRET: 'chosen-by-developer-123',
    LIMIT_SESSION_TURNS: '3'
  });
  assert.equal(await readFile(paths.agentEnvFile, 'utf8'), agentEnv);
});

test('已部署的智能体要用 .dev.vars 里的密钥，缺少时启动前报错', async t => {
  const missing = await files(t);
  await assert.rejects(localQuota({ mode: 'deployed' }, missing), /QUOTA_SECRET/);
  const paths = await files(t, { devVars: 'QUOTA_SECRET="same-as-the-instance-1"\n' });
  assert.deepEqual(await localQuota({ mode: 'deployed' }, paths), { QUOTA_SECRET: 'same-as-the-instance-1' });
});

test('AI 未启用时不碰任何文件', async t => {
  const paths = await files(t);
  assert.deepEqual(await localQuota({ mode: 'disabled' }, paths), {});
  await assert.rejects(stat(paths.agentEnvFile), { code: 'ENOENT' });
});
