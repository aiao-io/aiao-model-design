/**
 * scripts/ci/workflow-gate.mjs
 *
 * 汇总 job 覆盖审计：`.github/workflows/ci.yml` 的 `gate` job 是唯一需要设成分支保护必需检查的 job，
 * 它靠 `needs` 等其他 job 跑完，再逐个断言结果是 success 或 skipped。新增 job 却忘了加进 `needs` 或断言，
 * 那个 job 红了 gate 照样绿——分支保护形同虚设。这里校验三件事：
 *   - 存在 id 为 `gate` 的 job，且 `if: always()`（否则上游一失败它就被跳过，必需检查看到的是 skipped）；
 *   - `needs` 恰好是其余全部 job；
 *   - 断言脚本里每个 job 都有一行 `check <job> "${{ needs.<job>.result }}"`。
 *
 * 触发路径：`pnpm nx run aiao-model-design:audit-ci-gate`，CI main job 的阻塞门禁。
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 取顶层 `jobs:` 段里各 job 的 id 与正文行（两格缩进的键是 job id）。 */
function readJobs(text) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => /^jobs:\s*$/.test(line));
  if (start < 0) return new Map();
  const jobs = new Map();
  let current;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const id = /^ {2}([\w-]+):\s*$/.exec(line)?.[1];
    if (id) jobs.set((current = id), []);
    else if (current) jobs.get(current).push(line);
  }
  return jobs;
}

/** 两个列表互相比较，报缺少的和多出来的。 */
function compare(label, listed, expected) {
  return [
    ...expected.filter(job => !listed.includes(job)).map(job => `gate 的${label}缺少 job：${job}`),
    ...listed.filter(job => !expected.includes(job)).map(job => `gate 的${label}指向不存在的 job：${job}`)
  ];
}

/**
 * 找出 workflow 里 gate job 没覆盖到的地方。
 *
 * @param {string} text workflow 文件内容
 * @returns {string[]} 问题列表；没有问题时为空数组
 */
export function gateProblems(text) {
  const jobs = readJobs(text);
  const gate = jobs.get('gate');
  if (!gate) return ['缺少名为 gate 的汇总 job'];
  const others = [...jobs.keys()].filter(job => job !== 'gate');
  const needs = /^ {4}needs:\s*\[([^\]]*)\]\s*$/m
    .exec(gate.join('\n'))?.[1]
    .split(',')
    .map(job => job.trim())
    .filter(Boolean);
  const checks = [...gate.join('\n').matchAll(/^\s+check\s+([\w-]+)\s+"\$\{\{ needs\.([\w-]+)\.result \}\}"/gm)].map(
    match => (match[1] === match[2] ? match[1] : `${match[1]}≠${match[2]}`)
  );
  return [
    ...(gate.some(line => /^ {4}if:\s*always\(\)\s*$/.test(line)) ? [] : ['gate 必须设置 if: always()']),
    ...compare(' needs ', needs ?? [], others),
    ...compare('断言', checks, others)
  ];
}

const main = async () => {
  const file = path.resolve('.github/workflows/ci.yml');
  const problems = gateProblems(await readFile(file, 'utf8'));
  if (problems.length > 0) {
    console.error('❌ ci.yml 的 gate job 没覆盖全部 job：');
    for (const problem of problems) console.error(`   ${problem}`);
    console.error('\n新增 job 时同步把它加进 gate 的 needs，并在断言脚本里加一行 check。');
    process.exit(1);
  }
  process.stdout.write('✅ CI gate covers every job.\n');
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
