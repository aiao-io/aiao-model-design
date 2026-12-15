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

const RXDB = 'https://github.com/aiao-io/rxdb';
const [REGISTERED] = RXDB_COMMITS;

/**
 * 往 fixture 的某个文档末尾追加几行（README 原有 3 行，追加内容从第 5 行起），返回该文档的 rxdb 报错，
 * 简写成 `行号 unpinned|unknown|broken URL`。
 */
async function rxdbFindings(t, lines, { file = 'README.md', whole = false } = {}) {
  const options = await fixture(t);
  if (whole) await options.put(file, lines.join('\n'));
  else await options.edit(file, text => `${text}\n${lines.join('\n')}\n`);
  const prefix = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (await checkRequirements(options)).errors.flatMap(error => {
    const match = new RegExp(`^${prefix}:(\\d+): (指向|无法识别|坏链接).*?→ (.*)$`).exec(error);
    const kind = { 指向: 'unpinned', 无法识别: 'unknown', 坏链接: 'broken' };
    return match ? [`${match[1]} ${kind[match[2]]} ${match[3]}`] : [];
  });
}

test('指向 aiao-io/rxdb 的文件链接必须钉登记过的固定提交（40 位 SHA），报错带行号', async t => {
  assert.match(REGISTERED, /^[0-9a-f]{40}$/);
  const link = ref => `[rxdb](${RXDB}/blob/${ref}/requirements/README.md)`;
  assert.deepEqual(await rxdbFindings(t, [link(REGISTERED)]), []);
  assert.deepEqual(await rxdbFindings(t, [link(REGISTERED), link('main'), link('a'.repeat(40))]), [
    `6 unpinned ${RXDB}/blob/main/requirements/README.md`,
    `7 unpinned ${RXDB}/blob/${'a'.repeat(40)}/requirements/README.md`
  ]);
  const options = await fixture(t);
  await options.edit('reviews/review.template.md', text => `${text}\n${link('main')}\n`);
  assert.match(
    (await checkRequirements(options)).errors.join('\n'),
    /reviews\/review\.template\.md:\d+: 指向 aiao-io\/rxdb 的文件链接必须钉登记过的固定提交/
  );
});

test('GitHub 会渲染成链接的写法都查：引用式定义、自动链接、裸 URL、raw、大小写变体、tree 不带路径、http 与 www、模板占位链接', async t => {
  const variants = {
    referenceDefinition: `[r]: ${RXDB}/blob/main/README.md`,
    autolink: `<${RXDB}/blob/main/README.md>`,
    bareUrl: `见 ${RXDB}/blob/main/README.md 。`,
    rawHost: 'https://raw.githubusercontent.com/aiao-io/rxdb/main/README.md',
    rawPath: `[x](${RXDB}/raw/main/README.md)`,
    caseVariant: '[x](https://github.com/Aiao-io/RxDB/blob/main/README.md)',
    treeWithoutPath: `[x](${RXDB}/tree/main)`,
    httpAndWww: '[x](http://www.github.com/aiao-io/rxdb/blob/main/README.md)',
    noSchemeInCode: '`github.com/aiao-io/rxdb/blob/main/README.md`'
  };
  for (const [name, line] of Object.entries(variants)) assert.equal((await rxdbFindings(t, [line])).length, 1, name);
  // 不带协议也不带 www 的 github.com/… 在正文里 GitHub 不渲染成链接，不查
  assert.deepEqual(await rxdbFindings(t, ['see github.com/aiao-io/rxdb/blob/main/README.md']), []);
  const options = await fixture(t);
  await options.edit('stories/story.template.md', text => `${text}\n[x](${RXDB}/blob/main/requirements/US-XXX-*.md)\n`);
  assert.match(
    (await checkRequirements(options)).errors.join('\n'),
    /stories\/story\.template\.md:\d+: 指向 aiao-io\/rxdb 的文件链接必须钉登记过的固定提交/,
    '模板里带占位符的链接跳过可达性检查，但 SHA 检查不跳过'
  );
});

test('rxdb 的非文件引用放行：仓库根、pull/<N>、issues/<N>、commit/<40 位 SHA>；其他写法报无法识别', async t => {
  const allowed = [
    `[rxdb](${RXDB})`,
    `${RXDB}/`,
    `[PR](${RXDB}/pull/275)`,
    `<${RXDB}/issues/12>`,
    `[c](${RXDB}/commit/${'b'.repeat(40)})`,
    `${RXDB}/pull/275#discussion_r1`
  ];
  assert.deepEqual(await rxdbFindings(t, allowed), []);
  assert.deepEqual(await rxdbFindings(t, [`[c](${RXDB}/commit/abc123)`, `[a](${RXDB}/actions)`]), [
    `5 unknown ${RXDB}/commit/abc123`,
    `6 unknown ${RXDB}/actions`
  ]);
});

test('裸 URL 结尾的 ASCII 标点与强调符号不算进链接（GitHub 同样去掉），合法引用不误报', async t => {
  const allowed = [
    `见 ${RXDB}/pull/275.`,
    `PR ${RXDB}/pull/275, 已合并`,
    `提交 ${RXDB}/commit/${REGISTERED}.`,
    `目录 ${RXDB}/tree/${REGISTERED}.`,
    `**${RXDB}/pull/275**`,
    `_${RXDB}/pull/275_`,
    `${RXDB}/issues/12:`,
    `${RXDB}/pull/275 后续`
  ];
  assert.deepEqual(await rxdbFindings(t, allowed), []);
});

test('裸 URL 后面紧跟全角标点或中文：GitHub 会把它们并进 href，按坏链接报错并给出修改提示', async t => {
  const options = await fixture(t);
  await options.edit('README.md', text => `${text}\n见 ${RXDB}/pull/275，已合并到 main\n`);
  assert.deepEqual(
    (await checkRequirements(options)).errors.filter(error => error.startsWith('README.md:')),
    [
      `README.md:5: 坏链接（在 URL 后加空格，或改用 <…> / [文字](URL) 写法）：GitHub 会把紧跟在 URL 后面的非 ASCII 字符一起渲染进链接 → ${RXDB}/pull/275，已合并到`
    ]
  );
  assert.deepEqual(
    await rxdbFindings(t, [
      `「${RXDB}/pull/275」`,
      `【${RXDB}/pull/275】`,
      `${RXDB}/pull/275！`,
      `（${RXDB}/pull/275）`,
      `见“${RXDB}/pull/275”`,
      `www.github.com/aiao-io/rxdb/pull/3，已合并`
    ]),
    [
      `5 broken ${RXDB}/pull/275」`,
      `6 broken ${RXDB}/pull/275】`,
      `7 broken ${RXDB}/pull/275！`,
      `8 broken ${RXDB}/pull/275）`,
      `9 broken ${RXDB}/pull/275”`,
      '10 broken www.github.com/aiao-io/rxdb/pull/3，已合并'
    ]
  );
});

test('报错里显示的 URL 就是参与判定的那个', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [`见 _${RXDB}/blob/main/README.md_ 。`, `见 _${RXDB}/blob/main/README.md_。`]),
    [`5 unpinned ${RXDB}/blob/main/README.md`, `6 broken ${RXDB}/blob/main/README.md_。`]
  );
});

test('中文行文里 URL 后面紧跟全角标点和正文：照 GitHub 的渲染按坏链接报，其余写法不误报', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `${RXDB}/pull/275，已合并到 main`,
      `${RXDB}/pull/275。后续再看`,
      `目录 ${RXDB}/tree/${REGISTERED}，里面有实现`,
      `（${RXDB}/pull/275）里讨论过`,
      `「${RXDB}/pull/275」中提到`,
      `${RXDB}/issues/12：已关闭`
    ]),
    [
      `5 broken ${RXDB}/pull/275，已合并到`,
      `6 broken ${RXDB}/pull/275。后续再看`,
      `7 broken ${RXDB}/tree/${REGISTERED}，里面有实现`,
      `8 broken ${RXDB}/pull/275）里讨论过`,
      `9 broken ${RXDB}/pull/275」中提到`,
      `10 broken ${RXDB}/issues/12：已关闭`
    ]
  );
  assert.deepEqual(
    await rxdbFindings(t, [
      `文件 ${RXDB}/blob/${REGISTERED}/docs/a_(b).md 与 [链接](${RXDB}/blob/${REGISTERED}/docs/a_(b).md)`,
      `下划线结尾的文件名 ${RXDB}/blob/${REGISTERED}/foo_.md`,
      `不是本仓库：${RXDB}-test/blob/main/x.md、${RXDB}.git`,
      `[链接](${RXDB}/pull/275)，已合并到 main`,
      `<${RXDB}/pull/275>，已合并到 main`
    ]),
    []
  );
});

test('两个 URL 用全角标点相连时逐个检查：第二个没钉 SHA 也要报出来', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `参考 ${RXDB}/blob/${REGISTERED}/a.md，${RXDB}/blob/main/b.md`,
      `参考 ${RXDB}/blob/${REGISTERED}/a.md、${RXDB}/tree/main`
    ]),
    [
      `5 broken ${RXDB}/blob/${REGISTERED}/a.md，`,
      `5 unpinned ${RXDB}/blob/main/b.md`,
      `6 broken ${RXDB}/blob/${REGISTERED}/a.md、`,
      `6 unpinned ${RXDB}/tree/main`
    ]
  );
});

test('相邻的 markdown 链接各自检查：直接相连、用 , / ; 隔开、加粗包裹', async t => {
  const second = `[b](${RXDB}/blob/main/b.md)`;
  for (const line of [
    `[a](${RXDB}/pull/1)${second}`,
    `[a](${RXDB}/pull/1),${second}`,
    `[a](${RXDB}/pull/1)/${second}`,
    `[a](${RXDB}/pull/1);${second}`,
    `**[a](${RXDB}/pull/1)${second}**`
  ])
    assert.deepEqual(await rxdbFindings(t, [line]), [`5 unpinned ${RXDB}/blob/main/b.md`], line);
});

test('徽章行、相邻图片、一行三个链接都逐个检查', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `[![ci](${RXDB}/raw/${REGISTERED}/a.svg)](${RXDB}/pull/2) [![x](${RXDB}/raw/main/b.svg)](${RXDB}/pull/3)`
    ]),
    [`5 unpinned ${RXDB}/raw/main/b.svg`]
  );
  assert.deepEqual(await rxdbFindings(t, [`![a](${RXDB}/raw/${REGISTERED}/a.png)![b](${RXDB}/raw/main/b.png)`]), [
    `5 unpinned ${RXDB}/raw/main/b.png`
  ]);
  assert.deepEqual(await rxdbFindings(t, [`[a](${RXDB}/pull/1) [b](${RXDB}/blob/main/b.md) [c](${RXDB}/tree/main)`]), [
    `5 unpinned ${RXDB}/blob/main/b.md`,
    `5 unpinned ${RXDB}/tree/main`
  ]);
});

test('YAML 单引号列表（代码块里）与仓库根后面紧跟另一个链接，第二个 URL 都要查', async t => {
  // 正文里 `'https://…` 前面是引号，GFM 不把它渲染成链接；这种列表实际出现在 yaml 代码块或 frontmatter 里
  assert.deepEqual(await rxdbFindings(t, ['```yaml', `refs: ['${RXDB}/pull/1','${RXDB}/blob/main/b.md']`, '```']), [
    `6 unpinned ${RXDB}/blob/main/b.md`
  ]);
  assert.deepEqual(await rxdbFindings(t, [`${RXDB}[b](${RXDB}/blob/main/x)`]), [`5 unpinned ${RXDB}/blob/main/x`]);
});

test('两个合法的 pull 链接挨在一起：markdown 链接与 ASCII 逗号相连不误报，全角顿号相连按坏链接报', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `[a](${RXDB}/pull/1)[b](${RXDB}/pull/2)`,
      `${RXDB}/pull/1,${RXDB}/pull/2`,
      `${RXDB}/pull/1、${RXDB}/pull/2`
    ]),
    [`7 broken ${RXDB}/pull/1、`]
  );
});

test('协议相对写法 //github.com/… 与 //raw.githubusercontent.com/… 也查', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      '[x](//github.com/aiao-io/rxdb/blob/main/x.md)',
      '[y](//raw.githubusercontent.com/aiao-io/rxdb/main/y.md)',
      '`//github.com/aiao-io/rxdb/tree/main`'
    ]),
    [
      '5 unpinned //github.com/aiao-io/rxdb/blob/main/x.md',
      '6 unpinned //raw.githubusercontent.com/aiao-io/rxdb/main/y.md',
      '7 unpinned //github.com/aiao-io/rxdb/tree/main'
    ]
  );
});

test('百分号编码的中文路径照常判定', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `[x](${RXDB}/blob/${REGISTERED}/%E9%9C%80%E6%B1%82.md)`,
      `[y](${RXDB}/blob/main/%E9%9C%80%E6%B1%82.md)`
    ]),
    [`6 unpinned ${RXDB}/blob/main/%E9%9C%80%E6%B1%82.md`]
  );
});

test('代码块与行内代码里的 rxdb URL 也查，行号指向 URL 所在的行', async t => {
  assert.deepEqual(
    await rxdbFindings(t, ['```text', `${RXDB}/pull/1 ${RXDB}/blob/main/c.md`, '```', `行内 \`${RXDB}/tree/main\``]),
    [`6 unpinned ${RXDB}/blob/main/c.md`, `8 unpinned ${RXDB}/tree/main`]
  );
});

test('frontmatter 里的 rxdb URL 也查（含单引号列表）', async t => {
  assert.deepEqual(
    await rxdbFindings(
      t,
      ['---', `pr: ${RXDB}/pull/1`, `refs: ['${RXDB}/pull/2', '${RXDB}/blob/main/a.md']`, '---', '', '# 计划', ''],
      { file: 'plans/rxdb-refs.md', whole: true }
    ),
    [`3 unpinned ${RXDB}/blob/main/a.md`]
  );
});

test('foo_https://… 与 HTML 的 href / src 以解析器结果为准：GitHub 会渲染成链接，所以要查', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `前面是单词字符 foo_${RXDB}/blob/main/x.md`,
      `<a href="${RXDB}/blob/main/h.md">h</a>`,
      '<img src="//raw.githubusercontent.com/aiao-io/rxdb/main/i.png">'
    ]),
    [
      `5 unpinned ${RXDB}/blob/main/x.md`,
      `6 unpinned ${RXDB}/blob/main/h.md`,
      '7 unpinned //raw.githubusercontent.com/aiao-io/rxdb/main/i.png'
    ]
  );
});

test('GFM 的 www 自动链接也查', async t => {
  assert.deepEqual(
    await rxdbFindings(t, ['见 www.github.com/aiao-io/rxdb/blob/main/w.md 和 www.github.com/aiao-io/rxdb/pull/3']),
    ['5 unpinned www.github.com/aiao-io/rxdb/blob/main/w.md']
  );
});

test('按 new URL().pathname 归一化后判定：.. 与 %2e%2e 伪装成放行页面的文件链接照样报出来', async t => {
  const disguised = [
    `[a](${RXDB}/pull/275/../../blob/main/a.md)`,
    `[b](${RXDB}/pull/275/%2e%2e/%2e%2e/blob/main/a.md)`,
    `[c](${RXDB}/actions/runs/1/../../../blob/main/a.md)`,
    `[d](${RXDB}/issues/9/../../tree/main)`
  ];
  assert.deepEqual(
    (await rxdbFindings(t, disguised)).map(finding => finding.split(' ').slice(0, 2).join(' ')),
    ['5 unpinned', '6 unpinned', '7 unpinned', '8 unpinned']
  );
});

test('放行页面限定段数：pull/<N> 只允许白名单子页，issues/<N> 不带子页，其余报无法识别', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `[f](${RXDB}/pull/275/files)`,
      `[c](${RXDB}/pull/275/commits)`,
      `[k](${RXDB}/pull/275/checks)`
    ]),
    []
  );
  assert.deepEqual(
    await rxdbFindings(t, [
      `[x](${RXDB}/pull/275/foo)`,
      `[y](${RXDB}/pull/275/files/extra)`,
      `[z](${RXDB}/issues/12/files)`,
      `[w](${RXDB}/pull/abc)`
    ]),
    [
      `5 unknown ${RXDB}/pull/275/foo`,
      `6 unknown ${RXDB}/pull/275/files/extra`,
      `7 unknown ${RXDB}/issues/12/files`,
      `8 unknown ${RXDB}/pull/abc`
    ]
  );
});
