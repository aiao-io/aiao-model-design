/**
 * scripts/audit/workflow-action-pins.mjs
 *
 * 第三方 action 钉 commit SHA 审计：扫描 `.github` 下所有 workflow 与复合 action，
 * 拒绝任何指向可变引用（tag / 分支 / 短 SHA）的 `uses:`。
 *
 * 为什么是硬门禁而不是约定：tag 可以被强推。上游账号一旦失陷，把 `v7` 指到新
 * commit 就能拿到本仓库 CI 的 secrets 与 id-token —— 我们这边不会有任何改动，
 * code review 也看不出来。只有 40 位 commit SHA 是不可变的。
 * （`# vX` 尾注保留，Dependabot 靠它识别版本并提 bump PR。）
 *
 * 移植自 aiao-io/rxdb 的同名脚本。触发路径：
 *   - `pnpm nx run aiao-model-design:audit-action-pins`（手动）
 *   - `.github/workflows/ci.yml` 的 main job（阻塞门禁）
 *
 * 豁免一类：`./…` 本仓库内的 reusable workflow / 复合 action —— 它们跟着同一个 commit 走，
 * 钉 SHA 只会让每次改动都要同步改调用方。
 *
 * `docker://…` 镜像引用没有 commit SHA，但镜像 tag 和 git tag 一样能被重新指向，所以必须带
 * `@sha256:<64 位十六进制>` digest（rxdb 原版对它整体豁免，这里收紧了）。
 *
 * 用 YAML 解析器取引用，不用逐行正则（rxdb 原版是逐行的）：flow style 的 step、带引号的 `uses` 键，逐行正则都认不出，
 * 可变引用会被放过。检查的位置：workflow 的 `jobs.*.steps[*].uses` 与 `jobs.*.uses`（reusable workflow），
 * 复合 action 的 `runs.steps[*].uses`，docker 型 action 的 `runs.image`；job 级的 `container`（字符串或 `.image`）与
 * `services.*.image` 同样以 job 的 secrets 和 token 运行，也必须带 `@sha256` digest。解析失败或顶层不是映射时直接报错。
 * YAML 别名一律报错：`steps: *x`、`- *x` 指向的锚点可以定义在审计不看的位置（如 strategy.matrix），展开前无从核对。
 * 镜像写成 `${{ … }}` 表达式时无法离线核对，也按未钉住报出来。
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMap, isScalar, isSeq, LineCounter, parseDocument, visit } from 'yaml';

/** 不可变引用的唯一形态：`owner/repo@` + 40 位十六进制 commit SHA。 */
const PINNED_REF = /@[0-9a-f]{40}$/;

/** `docker://` 引用的不可变形态：镜像名（可带 tag）+ `@sha256:` 64 位十六进制 digest。 */
const PINNED_IMAGE = /^docker:\/\/[^\s@]+@sha256:[0-9a-f]{64}$/;

/** job 容器 / services 镜像的不可变形态：镜像名（可带 tag）+ `@sha256:` digest，不带 `docker://` 前缀。 */
const PINNED_CONTAINER_IMAGE = /^[^\s@$]+@sha256:[0-9a-f]{64}$/;

/** 取映射里某个键对应的节点（键带不带引号都一样）。 */
const child = (node, key) => (isMap(node) ? node.get(key, true) : undefined);

/**
 * job 级容器镜像。`container` 与每个 service 都可以直接写镜像字符串，也可以是带 `image` 的映射
 * （GitHub workflow schema 的 services-container 是 non-empty-string 或映射）；
 * `services` 整体写成表达式时也要报出来，离线无从核对。
 */
function containerImageNodes(job) {
  const imageOf = node => (isScalar(node) ? node : child(node, 'image'));
  const nodes = [imageOf(child(job, 'container'))];
  const services = child(job, 'services');
  if (isScalar(services)) nodes.push(services);
  if (isMap(services)) for (const { value: service } of services.items) nodes.push(imageOf(service));
  return nodes.filter(node => node !== undefined);
}

/** 列出要检查的引用节点：workflow 的 job 级 / step 级 `uses`，复合 action 的 step 级 `uses`，docker 型 action 的镜像。 */
function referenceNodes(doc) {
  const nodes = [];
  const stepUses = steps => {
    if (isSeq(steps)) for (const step of steps.items) nodes.push(child(step, 'uses'));
  };
  const jobs = child(doc.contents, 'jobs');
  if (isMap(jobs))
    for (const { value: job } of jobs.items) {
      nodes.push(child(job, 'uses'));
      stepUses(child(job, 'steps'));
    }
  const runs = child(doc.contents, 'runs');
  stepUses(child(runs, 'steps'));
  const image = child(runs, 'image');
  if (isScalar(image) && String(image.value).startsWith('docker://')) nodes.push(image);
  return nodes.filter(node => node !== undefined);
}

/**
 * 找出一份 YAML 里所有未钉住的 action 引用。
 *
 * @param {string} file 用于报错定位的文件名（相对路径即可）
 * @param {string} text 文件内容
 * @returns {string[]} 形如 `['ci.yml:4 -> codecov/codecov-action@v7']`；无法解析时是一条解析错误
 */
export function findUnpinnedUses(file, text) {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
  if (doc.errors.length > 0) return [`${file}: 无法解析为 YAML：${doc.errors[0].message.split('\n')[0]}`];
  if (doc.contents !== null && !isMap(doc.contents)) return [`${file}: 顶层不是映射，无法检查`];

  const aliases = [];
  visit(doc, {
    Alias(_key, node) {
      aliases.push(`${file}:${lineCounter.linePos(node.range[0]).line}: 不支持 YAML 别名（*${node.source}），请展开写`);
    }
  });
  if (aliases.length > 0) return aliases;

  const jobs = child(doc.contents, 'jobs');
  const images = isMap(jobs) ? jobs.items.flatMap(({ value: job }) => containerImageNodes(job)) : [];
  const unpinnedImages = images.flatMap(node => {
    const ref = isScalar(node) ? String(node.value) : '';
    if (PINNED_CONTAINER_IMAGE.test(ref)) return [];
    return [{ node, ref }];
  });
  const unpinnedUses = referenceNodes(doc).flatMap(node => {
    const ref = isScalar(node) ? String(node.value) : '';
    if (ref.startsWith('./')) return [];
    if (ref.startsWith('docker://') ? PINNED_IMAGE.test(ref) : PINNED_REF.test(ref)) return [];
    return [{ node, ref }];
  });
  return [...unpinnedUses, ...unpinnedImages]
    .sort((a, b) => a.node.range[0] - b.node.range[0])
    .map(({ node, ref }) => `${file}:${lineCounter.linePos(node.range[0]).line} -> ${ref || '(不是字符串)'}`);
}

/** 递归收集目录下的 `.yml` / `.yaml`。 */
async function collectYamlFiles(dir) {
  const files = [];

  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectYamlFiles(full)));
    } else if (/\.ya?ml$/.test(entry.name)) {
      files.push(full);
    }
  }

  return files;
}

/**
 * 扫描 `.github` 下全部 workflow 与复合 action。
 *
 * @param {string} githubDir .github 目录的绝对路径
 * @returns {Promise<string[]>} 全部违规项
 */
export async function auditGithubDir(githubDir) {
  const offenders = [];

  for (const file of await collectYamlFiles(githubDir)) {
    const content = await readFile(file, 'utf8');
    offenders.push(...findUnpinnedUses(path.relative(githubDir, file), content));
  }

  return offenders;
}

const main = async () => {
  const offenders = await auditGithubDir(path.resolve('.github'));

  if (offenders.length > 0) {
    // 不用 assert：CI 里一屏 AssertionError 堆栈掩盖真正的信息（哪个文件哪一行）。
    console.error('❌ 第三方 action 未钉 commit SHA：');
    for (const offender of offenders) console.error(`   ${offender}`);
    console.error(
      '\n改成 `owner/repo@<40 位 commit SHA> # vX`（尾注供 Dependabot 识别版本），镜像改成 `docker://image@sha256:<digest>`。'
    );
    process.exit(1);
  }

  process.stdout.write('✅ Workflow action pins passed.\n');
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
