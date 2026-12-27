// nx dev 的准备步骤：恢复本地 Trigger.dev 的 Development key，生成本地 Worker 的配置、密钥与开发导航页。
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { productRoot } from '../trigger/trigger-local.mjs';
import { agentEnvironment, agentSummary } from './agent-environment.mjs';
import { recoverLocalAgentConfig } from './local-agent-config.mjs';
import { localQuota } from './local-quota.mjs';
import { dashboardUrl, services, webUrl, workerUrl } from './services.mjs';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** 把模板里的 `{{ NAME }}` 换成 HTML 转义后的取值；模板用到没提供的取值时报错。 */
export function renderDashboard(template, values) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => {
    if (!Object.hasOwn(values, name)) throw new Error(`开发导航模板缺少取值：${name}`);
    return String(values[name]).replace(/[&<>"']/g, char => ENTITIES[char]);
  });
}

function dashboardValues({ agent }) {
  const { label, note } = agentSummary(agent);
  const enabled = agent.mode !== 'disabled';
  return {
    DESIGNER_URL: `${webUrl}/model-designer/canvas`,
    WEB_ADDRESS: `${services.web.host}:${services.web.port}`,
    WEB_PORT: services.web.port,
    WORKER_PORT: services.worker.port,
    AGENT_MODE: agent.mode,
    AGENT_LABEL: label,
    AGENT_NOTE: note,
    AGENT_URL: enabled ? agent.apiUrl : '#agent-title',
    AGENT_TARGET: enabled ? '_blank' : '_self',
    AGENT_URL_TEXT: enabled ? agent.apiUrl : '未配置'
  };
}

async function writePrivate(file, content) {
  await writeFile(file, content, { mode: 0o600 });
  await chmod(file, 0o600);
}

/**
 * 生成本地 Worker 的配置、密钥与导航页，都写在忽略的 `apps/api/.wrangler/local-dev/` 下，
 * 不改 `apps/api/.dev.vars` 与 `wrangler.jsonc`。本地 Worker 在根路径提供导航页，不需要先构建 web。
 *
 * 这里的 `.dev.vars` 只含 Trigger.dev 的 `TRIGGER_API_URL`、`TRIGGER_SECRET_KEY` 与 `localQuota()` 的额度配置。
 * 未启用 AI 时仍会写出它，内容为空：覆盖上一次留下的密钥，Worker 拿不到 Trigger.dev 配置，设计器禁用 AI 入口。
 *
 * @param root 产品根目录
 * @param options.agent `agentEnvironment()` 的结果
 * @param options.quota `localQuota()` 的结果
 */
export async function writeDevelopmentConfig(root, { agent, quota }) {
  const api = resolve(root, 'apps/api');
  const directory = resolve(api, '.wrangler/local-dev');
  const assets = resolve(directory, 'assets');
  const config = JSON.parse(await readFile(resolve(api, 'wrangler.jsonc'), 'utf8'));
  delete config.$schema;
  config.main = resolve(api, config.main);
  config.assets = {
    ...config.assets,
    directory: assets,
    html_handling: 'auto-trailing-slash',
    not_found_handling: 'none'
  };
  await mkdir(assets, { recursive: true });
  const template = await readFile(new URL('./dashboard.html', import.meta.url), 'utf8');
  await writePrivate(resolve(assets, 'index.html'), renderDashboard(template, dashboardValues({ agent })));
  await writeFile(resolve(assets, '_headers'), '/*\n  Cache-Control: no-store\n  Referrer-Policy: no-referrer\n');
  await writeFile(resolve(directory, 'wrangler.json'), `${JSON.stringify(config, null, 2)}\n`);
  const secrets =
    agent.mode === 'disabled' ? {} : { TRIGGER_API_URL: agent.apiUrl, TRIGGER_SECRET_KEY: agent.secretKey, ...quota };
  const lines = Object.entries(secrets).map(([name, value]) => `${name}=${JSON.stringify(value)}\n`);
  await writePrivate(resolve(directory, '.dev.vars'), lines.join(''));
}

async function main() {
  const recovery = await recoverLocalAgentConfig();
  if (recovery.status === 'recovered') console.log('已从本地 Trigger.dev 恢复 Development key 与项目 ref。');
  if (recovery.status === 'not-found')
    console.log('本地 Trigger.dev 没有可恢复的 Development key；首次使用需先创建项目并签发 key。');
  const agent = await agentEnvironment();
  await writeDevelopmentConfig(productRoot, { agent, quota: await localQuota(agent) });
  console.log(`本地开发配置已准备：开发导航 ${dashboardUrl}`);
  console.log(`Web ${webUrl} · Worker ${workerUrl} · AI 智能体：${agentSummary(agent).label}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
