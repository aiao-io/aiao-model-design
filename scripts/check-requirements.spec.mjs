import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkRequirements, PLATFORM_INDEX, RXDB_COMMITS } from './check-requirements.mjs';

const STORY = 'stories/agent/MODEL-US-101-tools.md';
const EPIC = 'epics/MODEL-EPIC-001.md';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'model-requirements-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  // 夹具把应用目录与仓库根分开放，覆盖平台故事（`capabilities` 引用）与应用需求分处两棵树的情形；
  // 本仓库的真实配置里两者是同一个目录（见 check-requirements.mjs）。
  const appRoot = path.join(root, 'app');
  const requirements = path.join(appRoot, 'requirements');
  const put = async (relative, text) => {
    const file = path.join(requirements, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  const edit = async (relative, change) =>
    put(relative, change(await readFile(path.join(requirements, relative), 'utf8')));
  await put(
    STORY,
    `---
id: MODEL-US-101
title: 建模工具
status: Backlog
priority: High
epic: MODEL-EPIC-001
created: 2026-11-11
updated: 2026-11-11
tags: [agent]
dependsOn: []
capabilities: [rxdb:US-301]
---

# 用户故事：建模工具

## 验收标准

| # | 前置条件 | 操作 | 预期结果 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | 空模型 | 建实体 | 生成 | ⬜ |
`
  );
  await put(
    EPIC,
    `---
id: MODEL-EPIC-001
status: Backlog
startDate: 2026-11-11
targetDate: TBD
owner: jimmy
---

# 建模智能体

## 故事

- [MODEL-US-101](../${STORY})
`
  );
  await put('README.md', '# 需求\n\n[0/1 已交付]\n');
  await put(
    'status-overview.md',
    `# 状态

| 状态 | 数量 |
| --- | --- |
| ✅ Done | 0 |
| 🚧 In Progress | 0 |
| 👀 In Review | 0 |
| 📝 Backlog | 1 |
| 🚫 Blocked | 0 |
| **合计** | 1 |

## 进行中（0 条）

## 待评审（0 条）

- ⬜ [MODEL-US-101 建模工具](${STORY})
`
  );
  await put('roadmap.md', `# 路线\n\n- [MODEL-US-101](${STORY})\n`);
  // 四份模板按 MODEL 实例化；占位链接（含 <domain>、XXX、*）不按真实路径校验
  await put(
    'stories/story.template.md',
    '---\nid: MODEL-US-XXX\ntitle: [简短标题]\nstatus: Backlog\nepic: MODEL-EPIC-XXX\n---\n\n见 [约定](../../README.md)。\n'
  );
  await put(
    'epics/epic.template.md',
    '---\nid: MODEL-EPIC-XXX\nstatus: Backlog\n---\n\n- [MODEL-US-XXX 标题](../stories/<domain>/MODEL-US-XXX-*.md)\n- 背景见 [相关文档](...)\n'
  );
  await put('reviews/review.template.md', "---\nid: RV-<uuid>\ntitle: '<问题一句话>'\nstatus: Open\n---\n");
  await put('code-scanning/code-scanning.template.md', '---\nid: CS-XXX\nstatus: Open\n---\n');
  // 平台故事留在 aiao-io/rxdb；本仓库只镜像一份 ID 索引（见 requirements/external/README.md）
  const platformIndex = path.join(root, 'rxdb-platform-stories.json');
  const story301 = 'requirements/stories/collaboration/US-301-version-control.md';
  await writeFile(
    platformIndex,
    JSON.stringify([{ id: 'US-301', title: '版本控制', path: story301, url: `${RXDB_BLOB}/${story301}` }])
  );
  return { appRoot, platformIndex, put, edit };
}

const RXDB_BLOB = 'https://github.com/aiao-io/rxdb/blob/3e75ddd35af44a056dc4794555642fde17c15e35';

test('当前应用需求目录通过结构门禁', async () => {
  assert.deepEqual((await checkRequirements()).errors, []);
});

test('MODEL 前缀的需求树通过', async t => {
  const options = await fixture(t);
  const { errors, counts } = await checkRequirements(options);
  assert.deepEqual(errors, []);
  assert.equal(counts.total, 1);
});

test('其他应用前缀的故事编号被拒绝', async t => {
  const options = await fixture(t);
  await options.edit(STORY, text => text.replace('id: MODEL-US-101', 'id: ADMIN-US-101'));
  assert.match((await checkRequirements(options)).errors.join('\n'), /story id 格式无效/);
});

test('其他应用前缀的史诗被拒绝', async t => {
  const options = await fixture(t);
  await options.edit(EPIC, text => text.replace('id: MODEL-EPIC-001', 'id: ADMIN-EPIC-001'));
  assert.match((await checkRequirements(options)).errors.join('\n'), /epic id 格式无效/);
});

test('capabilities 引用镜像索引里没有的平台故事被拒绝', async t => {
  const options = await fixture(t);
  await options.edit(STORY, text => text.replace('capabilities: [rxdb:US-301]', 'capabilities: [rxdb:US-999]'));
  assert.match(
    (await checkRequirements(options)).errors.join('\n'),
    /capabilities rxdb:US-999 必须引用存在的 rxdb:US-XXX 平台故事/
  );
});

test('平台故事镜像索引的每一条都指向 rxdb 固定提交里的故事文件', async () => {
  const entries = JSON.parse(await readFile(PLATFORM_INDEX, 'utf8'));
  assert.ok(entries.length > 0);
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length);
  for (const entry of entries) {
    assert.match(entry.id, /^US-\d+$/);
    assert.ok(entry.title, `${entry.id} 缺少标题`);
    assert.match(entry.path, new RegExp(`^requirements/stories/(?:[\\w-]+/)*${entry.id}-[^/]+\\.md$`));
    assert.equal(entry.url, `${RXDB_BLOB}/${entry.path}`);
  }
});

test('需求门禁识别四份模板：模板不当成故事统计，但必须齐全', async t => {
  const options = await fixture(t);
  const { errors, counts } = await checkRequirements(options);
  assert.deepEqual(errors, []);
  assert.equal(counts.total, 1);
  await rm(path.join(options.appRoot, 'requirements/reviews/review.template.md'));
  assert.match((await checkRequirements(options)).errors.join('\n'), /缺少模板 reviews\/review\.template\.md/);
});

test('模板必须按本应用前缀实例化：残留 <APP> 或用了别的前缀都被拒绝', async t => {
  const options = await fixture(t);
  await options.edit('stories/story.template.md', text => text.replace('id: MODEL-US-XXX', 'id: <APP>-US-XXX'));
  const errors = (await checkRequirements(options)).errors.join('\n');
  assert.match(errors, /stories\/story\.template\.md: 残留占位符 <APP>/);
  assert.match(errors, /stories\/story\.template\.md: 模板 id 应为 MODEL-US-XXX/);
  await options.edit('epics/epic.template.md', text => text.replace('id: MODEL-EPIC-XXX', 'id: ADMIN-EPIC-XXX'));
  assert.match(
    (await checkRequirements(options)).errors.join('\n'),
    /epics\/epic\.template\.md: 模板 id 应为 MODEL-EPIC-XXX/
  );
});

test('模板里的真实链接要能打开，占位链接跳过', async t => {
  const options = await fixture(t);
  await options.edit('stories/story.template.md', text => `${text}\n另见 [不存在](../missing.md)。\n`);
  assert.match(
    (await checkRequirements(options)).errors.join('\n'),
    /stories\/story\.template\.md: 链接目标不存在 → \.\.\/missing\.md/
  );
});

test('模板里的相对链接按复制后的位置解析：story 在 stories/<domain>/，review 在 reviews/<projectKey>/', async t => {
  const options = await fixture(t);
  await options.put(
    'reviews/review.template.md',
    '---\nid: RV-<uuid>\nstatus: Open\n---\n\n见 [约定](../../README.md)。\n'
  );
  assert.deepEqual((await checkRequirements(options)).errors, []);
  await options.edit('stories/story.template.md', text => text.replace('](../../README.md)', '](../README.md)'));
  await options.edit('reviews/review.template.md', text => text.replace('](../../README.md)', '](../README.md)'));
  const errors = (await checkRequirements(options)).errors.join('\n');
  assert.match(errors, /stories\/story\.template\.md: 链接目标不存在 → \.\.\/README\.md/);
  assert.match(errors, /reviews\/review\.template\.md: 链接目标不存在 → \.\.\/README\.md/);
});

test('真实的四份模板复制到规定位置后，真实链接仍然有效', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'model-template-copies-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const requirements = path.join(root, 'requirements');
  await cp(path.resolve(import.meta.dirname, '../requirements'), requirements, { recursive: true });
  const copies = {
    'stories/story.template.md': 'stories/agent/MODEL-US-199-template-copy.md',
    'epics/epic.template.md': 'epics/MODEL-EPIC-099.md',
    'reviews/review.template.md': 'reviews/aiao-model-design-web/RV-template-copy.md',
    'code-scanning/code-scanning.template.md': 'code-scanning/CS-999-template-copy.md'
  };
  for (const [template, copy] of Object.entries(copies))
    await cp(path.join(requirements, template), path.join(requirements, copy));
  const { errors } = await checkRequirements({ appRoot: root });
  // 占位链接（<domain>、XXX、*、...）在实例化时要换成真实目标，这里只看模板里的真实链接
  const placeholder = /→ (?:.*(?:<[^>]+>|XXX|\*)|\.{3}$)/;
  const linkErrors = errors.filter(
    error =>
      Object.values(copies).some(copy => error.startsWith(`${copy}:`)) &&
      /链接|锚点|固定提交/.test(error) &&
      !placeholder.test(error)
  );
  assert.deepEqual(linkErrors, []);
});

test('指向 aiao-io/rxdb 的文件链接必须钉登记过的固定提交（40 位 SHA），否则报错', async t => {
  const options = await fixture(t);
  const [registered] = RXDB_COMMITS;
  assert.match(registered, /^[0-9a-f]{40}$/);
  const link = ref => `[rxdb](https://github.com/aiao-io/rxdb/blob/${ref}/requirements/README.md)`;
  await options.edit('README.md', text => `${text}\n${link(registered)}\n`);
  await options.edit('reviews/review.template.md', text => `${text}\n${link(registered)}\n`);
  assert.deepEqual((await checkRequirements(options)).errors, []);
  await options.edit('README.md', text => `${text}\n${link('main')}\n`);
  await options.edit('reviews/review.template.md', text => `${text}\n${link('a'.repeat(40))}\n`);
  const errors = (await checkRequirements(options)).errors.join('\n');
  assert.match(
    errors,
    /README\.md: 指向 aiao-io\/rxdb 的文件链接必须钉登记过的固定提交 → https:\/\/github\.com\/aiao-io\/rxdb\/blob\/main\//
  );
  assert.match(errors, /reviews\/review\.template\.md: 指向 aiao-io\/rxdb 的文件链接必须钉登记过的固定提交 → .*aaaa/);
});

test('rxdb 文件链接不论写法都查：引用式定义、自动链接、裸 URL、raw、大小写变体、tree 不带路径、模板占位链接', async t => {
  const variants = {
    referenceDefinition: '[r]: https://github.com/aiao-io/rxdb/blob/main/README.md',
    autolink: '<https://github.com/aiao-io/rxdb/blob/main/README.md>',
    bareUrl: '见 https://github.com/aiao-io/rxdb/blob/main/README.md 。',
    rawHost: 'https://raw.githubusercontent.com/aiao-io/rxdb/main/README.md',
    rawPath: '[x](https://github.com/aiao-io/rxdb/raw/main/README.md)',
    caseVariant: '[x](https://github.com/Aiao-io/RxDB/blob/main/README.md)',
    treeWithoutPath: '[x](https://github.com/aiao-io/rxdb/tree/main)',
    httpAndWww: '[x](http://www.github.com/aiao-io/rxdb/blob/main/README.md)',
    noScheme: 'github.com/aiao-io/rxdb/blob/main/README.md'
  };
  for (const [name, line] of Object.entries(variants)) {
    const options = await fixture(t);
    await options.edit('README.md', text => `${text}\n${line}\n`);
    assert.match(
      (await checkRequirements(options)).errors.join('\n'),
      /README\.md: 指向 aiao-io\/rxdb 的文件链接必须钉登记过的固定提交/,
      name
    );
  }
  const options = await fixture(t);
  await options.edit(
    'stories/story.template.md',
    text => `${text}\n[x](https://github.com/aiao-io/rxdb/blob/main/requirements/US-XXX-*.md)\n`
  );
  assert.match(
    (await checkRequirements(options)).errors.join('\n'),
    /stories\/story\.template\.md: 指向 aiao-io\/rxdb 的文件链接必须钉登记过的固定提交/,
    '模板里带占位符的链接跳过可达性检查，但 SHA 检查不跳过'
  );
});

test('rxdb 的非文件引用放行：仓库根、pull/<N>、issues/<N>、commit/<40 位 SHA>；其他写法报无法识别', async t => {
  const options = await fixture(t);
  const allowed = [
    '[rxdb](https://github.com/aiao-io/rxdb)',
    'https://github.com/aiao-io/rxdb/',
    '[PR](https://github.com/aiao-io/rxdb/pull/275)',
    '<https://github.com/aiao-io/rxdb/issues/12>',
    `[c](https://github.com/aiao-io/rxdb/commit/${'b'.repeat(40)})`
  ];
  await options.edit('README.md', text => `${text}\n${allowed.join('\n')}\n`);
  assert.deepEqual((await checkRequirements(options)).errors, []);
  await options.edit(
    'README.md',
    text =>
      `${text}\n[c](https://github.com/aiao-io/rxdb/commit/abc123)\n[a](https://github.com/aiao-io/rxdb/actions)\n`
  );
  const errors = (await checkRequirements(options)).errors.filter(error => error.startsWith('README.md:'));
  assert.deepEqual(errors, [
    'README.md: 无法识别的 aiao-io/rxdb 链接（文件链接要钉登记的提交；只放行仓库根、pull/<N>、issues/<N>、commit/<40 位 SHA>）→ https://github.com/aiao-io/rxdb/commit/abc123',
    'README.md: 无法识别的 aiao-io/rxdb 链接（文件链接要钉登记的提交；只放行仓库根、pull/<N>、issues/<N>、commit/<40 位 SHA>）→ https://github.com/aiao-io/rxdb/actions'
  ]);
});

test('裸 URL 后面跟的标点、强调符号、CJK 括号引号不算进链接：合法引用不误报', async t => {
  const [registered] = RXDB_COMMITS;
  const base = 'https://github.com/aiao-io/rxdb';
  const allowed = [
    `见 ${base}/pull/275.`,
    `PR ${base}/pull/275, 已合并`,
    `提交 ${base}/commit/${registered}.`,
    `目录 ${base}/tree/${registered}.`,
    `「${base}/pull/275」`,
    `【${base}/pull/275】`,
    `**${base}/pull/275**`,
    `_${base}/pull/275_`,
    `${base}/pull/275！`,
    `${base}/issues/12:`,
    `（${base}/pull/275）`
  ];
  const options = await fixture(t);
  await options.edit('README.md', text => `${text}\n${allowed.join('\n')}\n`);
  assert.deepEqual((await checkRequirements(options)).errors, []);
});

test('去掉结尾标点后再分类，报错里显示的就是参与分类的那个 URL', async t => {
  const options = await fixture(t);
  await options.edit('README.md', text => `${text}\n见 _https://github.com/aiao-io/rxdb/blob/main/README.md_。\n`);
  assert.deepEqual(
    (await checkRequirements(options)).errors.filter(error => error.startsWith('README.md:')),
    [
      'README.md: 指向 aiao-io/rxdb 的文件链接必须钉登记过的固定提交 → https://github.com/aiao-io/rxdb/blob/main/README.md'
    ]
  );
});

test('中文行文里 URL 后面紧跟全角标点和正文：在第一个非 ASCII 字符处截断，不误报', async t => {
  const [registered] = RXDB_COMMITS;
  const base = 'https://github.com/aiao-io/rxdb';
  const allowed = [
    `${base}/pull/275，已合并到 main`,
    `${base}/pull/275。后续再看`,
    `目录 ${base}/tree/${registered}，里面有实现`,
    `提交 ${base}/commit/${registered}、${base}/pull/275 都已合并`,
    `见“${base}/pull/275”`,
    `见‘${base}/pull/276’`,
    `（${base}/pull/275）里讨论过`,
    `「${base}/pull/275」中提到`,
    `${base}/issues/12：已关闭`,
    `文件 ${base}/blob/${registered}/docs/a_(b).md 与 [链接](${base}/blob/${registered}/docs/a_(b).md)`,
    `下划线结尾的文件名 ${base}/blob/${registered}/foo_.md`,
    `不是本仓库：${base}-test/blob/main/x.md、${base}.git`,
    `前面是单词字符的不扫：foo_${base}/blob/main/x.md`
  ];
  const options = await fixture(t);
  await options.edit('README.md', text => `${text}\n${allowed.join('\n')}\n`);
  assert.deepEqual((await checkRequirements(options)).errors, []);
});

test('两个 URL 用全角标点相连时逐个检查：第二个没钉 SHA 也要报出来', async t => {
  const [registered] = RXDB_COMMITS;
  const base = 'https://github.com/aiao-io/rxdb';
  const options = await fixture(t);
  await options.edit(
    'README.md',
    text =>
      `${text}\n参考 ${base}/blob/${registered}/a.md，${base}/blob/main/b.md\n参考 ${base}/blob/${registered}/a.md、${base}/tree/main\n`
  );
  assert.deepEqual(
    (await checkRequirements(options)).errors.filter(error => error.startsWith('README.md:')),
    [
      `README.md: 指向 aiao-io/rxdb 的文件链接必须钉登记过的固定提交 → ${base}/blob/main/b.md`,
      `README.md: 指向 aiao-io/rxdb 的文件链接必须钉登记过的固定提交 → ${base}/tree/main`
    ]
  );
});
