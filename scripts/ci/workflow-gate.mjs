/**
 * scripts/ci/workflow-gate.mjs
 *
 * 汇总 job 覆盖审计：`.github/workflows/ci.yml` 的 `gate` job 是需要设成分支保护必需检查的 job 之一，
 * 它靠 `needs` 等其他 job 跑完，再逐个断言结果是 success 或 skipped。新增 job 却忘了加进 `needs` 或断言，
 * 那个 job 红了 gate 照样绿——分支保护形同虚设。这里校验三件事：
 *   - 存在 id 为 `gate` 的 job，且 `if: always()`（否则上游一失败它就被跳过，必需检查看到的是 skipped）；
 *   - `needs` 恰好是其余全部 job；
 *   - 断言脚本里每个 job 都有一行 `check <job> "${{ needs.<job>.result }}"`。
 *
 * 用 YAML 解析器取 job，不用逐行正则：带行尾注释、带引号、flow style 的 job 键，或前面有顶格注释，
 * 逐行正则都会漏认，审计却报通过。解析失败或结构不是预期的形状时直接报错（fail closed）。
 *
 * 触发路径：`pnpm nx run aiao-model-design:audit-ci-gate`，CI main job 的阻塞门禁。
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const isMapping = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** 两个列表互相比较，报缺少的和多出来的。 */
function compare(label, listed, expected) {
  return [
    ...expected.filter(job => !listed.includes(job)).map(job => `gate 的${label}缺少 job：${job}`),
    ...listed.filter(job => !expected.includes(job)).map(job => `gate 的${label}指向不存在的 job：${job}`)
  ];
}

/** `needs` 可以是单个 job 名或列表。 */
function needsOf(gate) {
  if (typeof gate.needs === 'string') return [gate.needs];
  if (Array.isArray(gate.needs) && gate.needs.every(job => typeof job === 'string')) return gate.needs;
  return null;
}

/** 断言脚本里的 `check <job> "${{ needs.<job>.result }}"` 行；两处 job 名不一致的记成 `a≠b`，必然对不上。 */
function checksOf(gate) {
  const scripts = (Array.isArray(gate.steps) ? gate.steps : [])
    .map(step => (isMapping(step) && typeof step.run === 'string' ? step.run : ''))
    .join('\n');
  return [...scripts.matchAll(/^\s*check\s+([\w-]+)\s+"\$\{\{ needs\.([\w-]+)\.result \}\}"/gm)].map(match =>
    match[1] === match[2] ? match[1] : `${match[1]}≠${match[2]}`
  );
}

/**
 * 找出 workflow 里 gate job 没覆盖到的地方。
 *
 * @param {string} text workflow 文件内容
 * @returns {string[]} 问题列表；没有问题时为空数组
 */
export function gateProblems(text) {
  let workflow;
  try {
    workflow = parse(text);
  } catch (error) {
    return [`ci.yml 无法解析为 YAML：${error.message.split('\n')[0]}`];
  }
  if (!isMapping(workflow) || !isMapping(workflow.jobs)) return ['ci.yml 没有 jobs 映射'];
  const { gate, ...rest } = workflow.jobs;
  if (!isMapping(gate)) return ['缺少名为 gate 的汇总 job'];
  const others = Object.keys(rest);
  const needs = needsOf(gate);
  return [
    ...(['always()', '${{ always() }}'].includes(gate.if) ? [] : ['gate 必须设置 if: always()']),
    ...(needs === null ? ['gate 的 needs 必须是 job 名或 job 名列表'] : compare(' needs ', needs, others)),
    ...compare('断言', checksOf(gate), others)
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
