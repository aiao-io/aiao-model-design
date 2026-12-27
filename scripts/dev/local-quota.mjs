// nx dev 的限额配置：让本地 Worker 与智能体拿到同一个额度密钥。
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { productRoot } from '../trigger/trigger-local.mjs';
import { readOptional, setEnvValues, writePrivate } from './local-agent-config.mjs';
import { workerUrl } from './services.mjs';

const defaults = {
  devVarsFile: resolve(productRoot, 'apps/api/.dev.vars'),
  agentEnvFile: resolve(productRoot, 'apps/agent/.env.agent')
};

/** 开发会话读 `.env.agent`：没有密钥就生成一个写进去，之后沿用。 */
async function developmentSecret(file) {
  const source = await readOptional(file);
  const configured = parseEnv(source).QUOTA_SECRET?.trim();
  if (configured) return configured;
  const secret = randomBytes(32).toString('hex');
  await writePrivate(file, setEnvValues(source, { QUOTA_URL: workerUrl, QUOTA_SECRET: secret }));
  return secret;
}

function deployedSecret(vars) {
  const secret = vars.QUOTA_SECRET?.trim();
  if (secret) return secret;
  throw new Error(
    '使用已部署的智能体时，在 apps/api/.dev.vars 配置 QUOTA_SECRET（与实例环境变量一致），实例的 QUOTA_URL 要能访问到本地 Worker。'
  );
}

/**
 * 本地 Worker 要用的额度密钥与限额覆盖值。
 *
 * @param agent `agentEnvironment()` 的结果
 * @returns 写进本地 Worker 密钥文件的键值
 */
export async function localQuota(agent, { devVarsFile, agentEnvFile } = defaults) {
  if (agent.mode === 'disabled') return {};
  const vars = parseEnv(await readOptional(devVarsFile));
  const secret = agent.mode === 'dev' ? await developmentSecret(agentEnvFile) : deployedSecret(vars);
  const limits = Object.entries(vars).filter(([name]) => name.startsWith('LIMIT_'));
  return { QUOTA_SECRET: secret, ...Object.fromEntries(limits) };
}
