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
 * 简写成 `行号 unpinned|unknown|dot`；`withText: true` 时再带上报错里的原文片段。
 */
async function rxdbFindings(t, lines, { file = 'README.md', whole = false, withText = false } = {}) {
  const options = await fixture(t);
  if (whole) await options.put(file, lines.join('\n'));
  else await options.edit(file, text => `${text}\n${lines.join('\n')}\n`);
  return (await rxdbErrors(options, file)).map(
    ({ line, kind, text }) => `${line} ${kind}${withText ? ` ${text}` : ''}`
  );
}

async function rxdbErrors(options, file) {
  const prefix = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const kinds = { 指向: 'unpinned', 无法识别: 'unknown', 点段: 'dot' };
  return (await checkRequirements(options)).errors.flatMap(error => {
    const match = new RegExp(`^${prefix}:(\\d+): (指向|无法识别|点段).*?→ (.*)$`).exec(error);
    return match ? [{ line: match[1], kind: kinds[match[2]], text: match[3], error }] : [];
  });
}

/** 每行一条写法，断言每行恰好报出一条指定类别的错误。 */
async function expectEachLine(t, lines, kind) {
  const findings = await rxdbFindings(t, lines);
  assert.deepEqual(
    findings,
    lines.map((_, index) => `${5 + index} ${kind}`),
    lines.map((line, index) => `${5 + index}: ${line}`).join('\n')
  );
}

test('文件引用必须钉登记过的 40 位 SHA；报错带行号与原文片段', async t => {
  assert.match(REGISTERED, /^[0-9a-f]{40}$/);
  const link = ref => `[rxdb](${RXDB}/blob/${ref}/requirements/README.md)`;
  assert.deepEqual(await rxdbFindings(t, [link(REGISTERED)]), []);
  assert.deepEqual(await rxdbFindings(t, [link(REGISTERED), link('main'), link('a'.repeat(40))], { withText: true }), [
    `6 unpinned ${RXDB}/blob/main/requirements/README.md`,
    `7 unpinned ${RXDB}/blob/${'a'.repeat(40)}/requirements/README.md`
  ]);
});

test('报错显示的是原文：实体编码写法原样带出', async t => {
  assert.deepEqual(
    await rxdbFindings(
      t,
      ['<a href="&#104;ttps:&#47;&#47;github.com&#47;aiao-io&#47;rxdb&#47;blob&#47;main&#47;e.md">e</a>'],
      {
        withText: true
      }
    ),
    ['5 unpinned &#104;ttps:&#47;&#47;github.com&#47;aiao-io&#47;rxdb&#47;blob&#47;main&#47;e.md']
  );
});

test('不论写法、不论 GitHub 是否渲染成链接，每一处文件引用都查', async t => {
  await expectEachLine(
    t,
    [
      `[r]: ${RXDB}/blob/main/a.md`,
      `<${RXDB}/blob/main/a.md>`,
      `见 ${RXDB}/blob/main/a.md 。`,
      'https://raw.githubusercontent.com/aiao-io/rxdb/main/a.md',
      `[x](${RXDB}/raw/main/a.md)`,
      `[x](${RXDB}/blame/main/a.md)`,
      '[x](https://github.com/Aiao-io/RxDB/blob/main/a.md)',
      'HTTPS://GITHUB.COM/aiao-io/rxdb/blob/main/a.md',
      `[x](${RXDB}/tree/main)`,
      '[x](http://www.github.com/aiao-io/rxdb/blob/main/a.md)',
      'see github.com/aiao-io/rxdb/blob/main/a.md',
      '见 //github.com/aiao-io/rxdb/blob/main/a.md',
      '[y](//raw.githubusercontent.com/aiao-io/rxdb/main/y.md)',
      `行内 \`${RXDB}/tree/main\``,
      `[见 ${RXDB}/blob/main/a.md`,
      `<div>${RXDB}/tree/main</div>`,
      `<td>${RXDB}/blob/main/t.md</td>`,
      `<a href=${RXDB}/blob/main/a.md?x=1>x</a>`,
      `<a href=" ${RXDB}/blob/main/a.md">x</a>`,
      `<a href="\t${RXDB}/blob/main/a.md">x</a>`,
      '<a href="https:&#x2F;&#x2F;github.com/aiao-io/rxdb/blob/main/a.md">x</a>',
      '<a href="https://github.com/aiao-io/rxdb/blob&#x2F;main/a.md">x</a>',
      '<a href="https:&sol;&sol;github.com&sol;aiao-io&sol;rxdb&sol;blob&sol;main&sol;n.md">n</a>',
      'https://github.com\\aiao-io\\rxdb\\blob\\main\\a.md',
      '[x](https://github.com/%61iao-io/rxdb/blob/main/p.md)',
      '[x](https://github.com/aiao-io/%72xdb/blob/main/p.md)',
      '[x](https://github.com:443/aiao-io/rxdb/blob/main/a.md)',
      'https://u@github.com/aiao-io/rxdb/blob/main/a.md',
      `<!-- ${RXDB}/blob/main/a.md -->`,
      `~~${RXDB}/blob/main/a.md~~ 已废弃`,
      `'${RXDB}/blob/main/a.md'`,
      `[^1]: ${RXDB}/blob/main/a.md`,
      `> [r]: ${RXDB}/blob/main/a.md`,
      `# 标题 ${RXDB}/tree/main`,
      `| a | ${RXDB}/blob/main/b.md |`,
      `- www.github.com/aiao-io/rxdb/raw/main/c.png`,
      `[x](${RXDB}/blob/main中/a.md)`,
      `[x](${RXDB}/blob/${REGISTERED}中/a.md)`
    ],
    'unpinned'
  );
});

test('owner、repo 之间允许多个斜杠，路径里的空段折叠', async t => {
  await expectEachLine(
    t,
    [
      'https://github.com//aiao-io//rxdb/tree/main',
      'https://github.com/aiao-io///rxdb/blob/main/a.md',
      `${RXDB}//blob/main/a.md`,
      `${RXDB}/blob//main/a.md`,
      'https://raw.githubusercontent.com//aiao-io//rxdb//main/a.md'
    ],
    'unpinned'
  );
  assert.deepEqual(await rxdbFindings(t, [`${RXDB}//pull//275`, `[x](${RXDB}//blob//${REGISTERED}//a.md)`]), []);
});

test('浏览器会归一化的主机写法与 URL 里的制表符、换行也查：全角、句号、软连字符、百分号编码、末尾点、空端口、实体编码的换行', async t => {
  await expectEachLine(
    t,
    [
      '[x](https://ｇｉｔｈｕｂ．ｃｏｍ/aiao-io/rxdb/blob/main/a.md)',
      'https://github。com/aiao-io/rxdb/blob/main/a.md',
      'https://git­hub.com/aiao-io/rxdb/blob/main/a.md',
      '[x](https://%EF%BD%87ithub.com/aiao-io/rxdb/blob/main/a.md)',
      '[x](https://%67ithub.com/aiao-io/rxdb/blob/main/a.md)',
      'https://github.com./aiao-io/rxdb/blob/main/a.md',
      'https://github.com:/aiao-io/rxdb/blob/main/a.md',
      '<a href="https://github.com/aiao-io/\trxdb/blob/main/a.md">x</a>',
      '<a href="https://github.com/aiao-io/&NewLine;rxdb/blob/main/a.md">x</a>',
      '<a href="https://github.com/aiao-io/&#10;rxdb/&Tab;blob/main/a.md">x</a>',
      'https://github.com&shy;/aiao-io/rxdb/blob/main/a.md'
    ],
    'unpinned'
  );
});

test('TAB、CR 先当作空白参与主机边界判定：列表符号或单词后面跟 TAB 再接主机', async t => {
  await expectEachLine(
    t,
    [
      'see\twww.github.com/aiao-io/rxdb/blob/main/a.md',
      '-\twww.github.com/aiao-io/rxdb/blob/main/a.md',
      '1.\twww.github.com/aiao-io/rxdb/tree/main',
      '1\tgithub.com/aiao-io/rxdb/blob/main/a.md',
      'see\rgithub.com/aiao-io/rxdb/blob/main/a.md',
      `-\t${RXDB}/pull/1\t-\twww.github.com/aiao-io/rxdb/raw/main/c.png`
    ],
    'unpinned'
  );
});

test('旧主机 raw.github.com 按 raw.githubusercontent.com 的规则判定', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      'https://raw.github.com/aiao-io/rxdb/main/a.md',
      `https://raw.github.com/aiao-io/rxdb/${REGISTERED}/a.md`,
      '[x](//RAW.GITHUB.COM/aiao-io/rxdb/refs/heads/main/a.md)'
    ]),
    ['5 unpinned', '7 unpinned']
  );
});

test('HTML 标签里的原始换行：整份文档去掉标签内换行后补扫，行号取标签开头那一行', async t => {
  assert.deepEqual(
    await rxdbFindings(
      t,
      [
        '<a href="https://github.com/aiao-io/rxdb/',
        'blob/main/c.md">c</a>',
        '<a href="https://github.com',
        '/aiao-io/rxdb/blob/main/d.md">d</a>',
        '<a href="https://git',
        'hub.com/aiao-io/rxdb/blob/main/e.md">e</a>',
        '<a href="https://github.com/aiao-io/',
        'rxdb/blob/main/c.md">c</a>',
        '<a href="https://github.com/aiao-io/rxdb/pull/1',
        '/../../blob/main/f.md">f</a>',
        `<a href="https://github.com/aiao-io/rxdb/blob/${REGISTERED}`,
        '/../main/c.md">c</a>',
        '<div>',
        '<a title="y"',
        '   href="https://github.com/aiao-io/rxdb/pull/1/',
        '../../blob/main/a.md">y</a>',
        '</div>'
      ],
      { withText: false }
    ),
    ['5 unpinned', '7 unpinned', '9 unpinned', '11 unpinned', '13 dot', '15 dot', '18 dot']
  );
  assert.deepEqual(
    await rxdbFindings(t, [
      '<a',
      `  href="${RXDB}/blob/main/g.md">g</a>`,
      `<a href="${RXDB}/pull/1"`,
      '   title="x">x</a>',
      `<img src="${RXDB}/raw/${REGISTERED}/a.png"`,
      `     alt="${RXDB}/issues/2">`
    ]),
    ['6 unpinned']
  );
});

test('点段检查对解码前、解码后的文本各跑一遍：裸 URL 里的 &quest; &num; 在 GitHub 上不解码', async t => {
  await expectEachLine(
    t,
    [
      `A ${RXDB}/pull/1&quest;/../../blob/main/a.md`,
      `B ${RXDB}/pull/1&num;/../../blob/main/b.md`,
      'www.github.com/aiao-io/rxdb/pull/1&quest;/../../blob/main/e.md',
      `${RXDB}&num;/../rxdb/blob/main/a.md`,
      `\`${RXDB}/pull/1&quest;/../../blob/main/a.md\``
    ],
    'dot'
  );
});

test('一行里多处出现各自判定：相邻链接、徽章、srcset、链接文字与目标、表格管道、逗号相连', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `[a](${RXDB}/pull/1)[b](${RXDB}/blob/main/b.md)`,
      `[![ci](${RXDB}/raw/${REGISTERED}/a.svg)](${RXDB}/pull/2) [![x](${RXDB}/raw/main/b.svg)](${RXDB}/pull/3)`,
      `<img srcset="${RXDB}/raw/${REGISTERED}/a.png 1x, ${RXDB}/raw/main/b.png 2x">`,
      `[${RXDB}/blob/${REGISTERED}/a.md](${RXDB}/blob/main/b.md)`,
      `| ${RXDB}/pull/1|${RXDB}/blob/main/b.md |`,
      `${RXDB}/pull/1,${RXDB}/blob/main/b.md`,
      `[a](${RXDB}/pull/1) [b](${RXDB}/blob/main/b.md) [c](${RXDB}/tree/main)`
    ]),
    [
      '5 unpinned',
      '6 unpinned',
      '7 unpinned',
      '8 unpinned',
      '9 unpinned',
      '10 unknown',
      '10 unpinned',
      '11 unpinned',
      '11 unpinned'
    ]
  );
});

test('多行结构里的引用：HTML 块、代码块、YAML 列表、frontmatter', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      '<details>',
      '<summary>x</summary>',
      `${RXDB}/blob/main/d.md`,
      '</details>',
      '```yaml',
      `refs: ['${RXDB}/pull/1','${RXDB}/blob/main/b.md']`,
      '```'
    ]),
    ['7 unpinned', '10 unpinned']
  );
  assert.deepEqual(
    await rxdbFindings(
      t,
      ['---', `pr: ${RXDB}/pull/1`, `refs: ['${RXDB}/pull/2', '${RXDB}/blob/main/a.md']`, '---', '', '# 计划', ''],
      { file: 'plans/rxdb-refs.md', whole: true }
    ),
    ['3 unpinned']
  );
});

test('点段一律报错：覆盖整条路径，含 %2e、主机后面的点段、截断字符后面接的 /../..', async t => {
  await expectEachLine(
    t,
    [
      `[a](${RXDB}/pull/275/../../blob/main/a.md)`,
      `[b](${RXDB}/pull/275/%2e%2e/%2e%2e/blob/main/a.md)`,
      `[c](${RXDB}/actions/runs/1/../../../blob/main/a.md)`,
      `[d](${RXDB}/issues/9/../../tree/main)`,
      `${RXDB}/pull/275中/../../blob/main/a.md`,
      `${RXDB}/pull/275中/%2e%2e/%2e%2e/blob/main/a.md`,
      `${RXDB}/pull/275，/../../blob/main/a.md`,
      `${RXDB}/pull/275\u3000/../../blob/main/a.md`,
      `${RXDB}/pull/275'/../../blob/main/a.md`,
      `${RXDB}/pull/275"/../../blob/main/a.md`,
      `${RXDB}/pull/275>/../../blob/main/a.md`,
      `${RXDB}/pull/275\`/../../blob/main/a.md`,
      `${RXDB}/pull/275)/../../blob/main/a.md`,
      `${RXDB}/pull/275]/../../blob/main/a.md`,
      `${RXDB}/pull/275|/../../blob/main/a.md`,
      `${RXDB}/pull/275{/../../blob/main/a.md`,
      `${RXDB}/blob/${REGISTERED}/a中/../../../main/a.md`,
      'www.github.com/aiao-io/rxdb/issues/9中/../../tree/main',
      `[e](${RXDB}/blob/${REGISTERED}/./a.md)`,
      `[f](${RXDB}/blob/${REGISTERED}/a/b/c/d/../e.md)`,
      '[g](https://github.com/./aiao-io/rxdb/blob/main/a.md)',
      '[h](https://github.com/x/../aiao-io/rxdb/blob/main/a.md)',
      "https://github.com/other/x'/../../aiao-io/rxdb/blob/main/a.md"
    ],
    'dot'
  );
  assert.ok((await rxdbFindings(t, [`${RXDB}/pull/275https://github.com/../../../../blob/main/a.md`])).length > 0);
});

test('合法写法不误报：放行页面、仓库根、钉了 SHA 的文件、URL 后有空格', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `[rxdb](${RXDB})`,
      `${RXDB}/`,
      `${RXDB}#readme`,
      `${RXDB}?tab=readme-ov-file`,
      `[PR](${RXDB}/pull/275)`,
      `${RXDB}/pull/275 已合并到 main`,
      `「${RXDB}/pull/275 」`,
      `[f](${RXDB}/pull/275/files) [c](${RXDB}/pull/275/commits) [k](${RXDB}/pull/275/checks)`,
      `<${RXDB}/issues/12>`,
      `[c](${RXDB}/commit/${'b'.repeat(40)})`,
      `[r](${RXDB}/actions/runs/123456)`,
      `[a](${RXDB}/pull/1)[b](${RXDB}/pull/2)`,
      `${RXDB}/pull/1 ${RXDB}/pull/2`,
      `[p](${RXDB}/pull/%32%37%35)`,
      `${RXDB}/pull/275?/../../blob/main/a.md`,
      `文件 ${RXDB}/blob/${REGISTERED}/docs/a_(b).md`,
      `${RXDB}/blob/${REGISTERED}/foo_.md`,
      `[x](${RXDB}/blob/${REGISTERED}/%E9%9C%80%E6%B1%82.md)`,
      `[x](${RXDB}/blob/${REGISTERED}/需求.md)`,
      `[t](${RXDB}/tree/${REGISTERED}/requirements/app-template)`
    ]),
    []
  );
});

test('URL 后紧跟的文字会读进路径段：报无法识别，并提示在 URL 后加空格', async t => {
  const lines = [
    `${RXDB}/pull/275，已合并`,
    `${RXDB}/pull/275。后续`,
    `${RXDB}/pull/275\u3000已合并`,
    `「${RXDB}/pull/275」中提到`,
    `见“${RXDB}/pull/275”`,
    `**${RXDB}/pull/275**`,
    `见 ${RXDB}/pull/275.`,
    `${RXDB}/pull/1,${RXDB}/pull/2`,
    `[x](${RXDB}/pull/275%E4%B8%AD)`,
    `见 ${RXDB}中的说明`
  ];
  await expectEachLine(t, lines, 'unknown');
  const options = await fixture(t);
  await options.edit('README.md', text => `${text}\n${lines[0]}\n`);
  const [{ error }] = await rxdbErrors(options, 'README.md');
  assert.match(error, /在 URL 后加空格/);
});

test('不是本仓库的不扫：rxdb-test、rxdb.git、notgithub.com、别的 owner', async t => {
  assert.deepEqual(
    await rxdbFindings(t, [
      `${RXDB}-test/blob/main/x.md`,
      `${RXDB}.git`,
      'https://notgithub.com/aiao-io/rxdb/blob/main/x.md',
      'https://ｎｏｔｇｉｔｈｕｂ．ｃｏｍ/aiao-io/rxdb/blob/main/x.md',
      'https://github.com/aiao-io/rxdbx/blob/main/x.md',
      'https://github.com/other/rxdb/blob/main/x.md',
      'https://github.com.evil.example/aiao-io/rxdb/blob/main/x.md',
      'https://github.com/aiao-io%2Frxdb/blob/main/x.md'
    ]),
    []
  );
});

test('不在放行清单里的页面报无法识别：未登记子页、多余段、非数字编号、短 SHA、编码过的斜杠', async t => {
  await expectEachLine(
    t,
    [
      `[x](${RXDB}/pull/275/foo)`,
      `[y](${RXDB}/pull/275/files/extra)`,
      `[z](${RXDB}/issues/12/files)`,
      `[w](${RXDB}/pull/abc)`,
      `[c](${RXDB}/commit/abc123)`,
      `[a](${RXDB}/actions)`,
      `[j](${RXDB}/actions/runs/1/job/2)`,
      `[e](${RXDB}/blob%2Fmain%2Fa.md)`
    ],
    'unknown'
  );
});

test('只有模板允许把 ref 写成占位符（<…> 或 XXX）', async t => {
  const placeholderLines = [`[x](${RXDB}/blob/<sha>/requirements/US-XXX-*.md)`, `[y](${RXDB}/tree/XXX/requirements)`];
  const options = await fixture(t);
  await options.edit('stories/story.template.md', text => `${text}\n${placeholderLines.join('\n')}\n`);
  assert.deepEqual(await rxdbErrors(options, 'stories/story.template.md'), []);
  assert.deepEqual(await rxdbFindings(t, placeholderLines), ['5 unpinned', '6 unpinned']);
});
