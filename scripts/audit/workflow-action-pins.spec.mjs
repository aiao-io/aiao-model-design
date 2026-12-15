import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { auditGithubDir, findUnpinnedUses } from './workflow-action-pins.mjs';

const SHA = 'd23441a48e516b6c34aea4fa41551a30e30af803';
const PINNED = `actions/checkout@${SHA} # v6`;
const DIGEST = `sha256:${'a'.repeat(64)}`;

/** 一份 workflow：一个 job，steps 里依次放 `uses`。 */
const workflow = (...uses) =>
  [
    'on: push',
    'jobs:',
    '  build:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...uses.map(ref => `      - uses: ${ref}`)
  ].join('\n');

test('可变 tag 被抓出来，报出文件与行号', () => {
  assert.deepEqual(findUnpinnedUses('ci.yml', workflow('codecov/codecov-action@v7')), [
    'ci.yml:6 -> codecov/codecov-action@v7'
  ]);
});

test('分支名、语义化版本、`stable`、短 SHA、没有 ref 都是可变引用', () => {
  const offenders = findUnpinnedUses(
    'ci.yml',
    workflow('foo/bar@main', 'foo/bar@v1.2.3', 'dtolnay/rust-toolchain@stable', 'actions/checkout@d23441a', 'foo/bar')
  );
  assert.equal(offenders.length, 5);
});

test('40 位十六进制 SHA 通过；注释掉的 uses 不算', () => {
  assert.deepEqual(findUnpinnedUses('ci.yml', workflow(PINNED)), []);
  assert.deepEqual(findUnpinnedUses('ci.yml', `${workflow(PINNED)}\n      # - uses: foo/bar@v1`), []);
});

test('flow style 的 step 与带引号的 uses 键照样被检查', () => {
  const text = [
    'on: push',
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    steps: [{ uses: actions/checkout@v4 }]',
    '  b:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    "      - 'uses': actions/setup-node@v4",
    '      - "uses": docker://alpine:3.20',
    '      - { uses: actions/cache@v4 }'
  ].join('\n');
  assert.deepEqual(findUnpinnedUses('ci.yml', text), [
    'ci.yml:5 -> actions/checkout@v4',
    'ci.yml:9 -> actions/setup-node@v4',
    'ci.yml:10 -> docker://alpine:3.20',
    'ci.yml:11 -> actions/cache@v4'
  ]);
});

test('reusable workflow：第三方的要钉 SHA，本仓库 ./.github/… 的豁免', () => {
  const text = [
    'on: push',
    'jobs:',
    '  remote:',
    '    uses: owner/repo/.github/workflows/ci.yml@v1',
    '  pinned:',
    `    uses: owner/repo/.github/workflows/ci.yml@${SHA}`,
    '  local:',
    '    uses: ./.github/workflows/ci-template.yml'
  ].join('\n');
  assert.deepEqual(findUnpinnedUses('ci.yml', text), ['ci.yml:4 -> owner/repo/.github/workflows/ci.yml@v1']);
});

// 镜像 tag 和 git tag 一样能被重新指向，docker:// 引用必须钉 @sha256 digest。
test('docker:// 引用必须带 @sha256 digest，可变 tag 被抓出来', () => {
  assert.deepEqual(
    findUnpinnedUses(
      'ci.yml',
      workflow(
        'docker://alpine:3.20',
        'docker://ghcr.io/owner/image:latest',
        `docker://alpine@${DIGEST}`,
        `docker://alpine:3.20@${DIGEST}`,
        'docker://alpine@sha256:abc'
      )
    ),
    [
      'ci.yml:6 -> docker://alpine:3.20',
      'ci.yml:7 -> docker://ghcr.io/owner/image:latest',
      'ci.yml:10 -> docker://alpine@sha256:abc'
    ]
  );
});

test('复合 action 的 runs.steps 与 docker 型 action 的 runs.image 也检查', () => {
  const composite = [
    'runs:',
    '  using: composite',
    '  steps:',
    '    - uses: actions/cache/restore@v6',
    `    - uses: ${PINNED}`
  ].join('\n');
  assert.deepEqual(findUnpinnedUses('action.yml', composite), ['action.yml:4 -> actions/cache/restore@v6']);
  const dockerImage = ['runs:', '  using: docker', '  image: docker://alpine:3.20'].join('\n');
  assert.deepEqual(findUnpinnedUses('action.yml', dockerImage), ['action.yml:3 -> docker://alpine:3.20']);
  const dockerfile = ['runs:', '  using: docker', '  image: Dockerfile'].join('\n');
  assert.deepEqual(findUnpinnedUses('action.yml', dockerfile), []);
});

test('YAML 解析失败或顶层不是映射时直接报错（fail closed）', () => {
  assert.match(findUnpinnedUses('ci.yml', 'jobs:\n  a: [unclosed\n').join('\n'), /^ci\.yml: 无法解析为 YAML/);
  assert.deepEqual(findUnpinnedUses('ci.yml', '- uses: foo/bar@v1\n'), ['ci.yml: 顶层不是映射，无法检查']);
});

test('YAML 别名一律报错：steps: *x 与 - *x 指向的锚点可能在审计不看的位置', () => {
  const stepsAlias = [
    'on: push',
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    strategy:',
    '      matrix:',
    '        x: &evil [{ uses: foo/bar@v1 }]',
    '    steps: *evil'
  ].join('\n');
  assert.deepEqual(findUnpinnedUses('ci.yml', stepsAlias), ['ci.yml:8: 不支持 YAML 别名（*evil），请展开写']);
  const itemAlias = [
    'on: push',
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    strategy:',
    '      matrix:',
    '        include: [{ s: &step { uses: foo/bar@v1 } }]',
    '    steps:',
    '      - *step'
  ].join('\n');
  assert.deepEqual(findUnpinnedUses('ci.yml', itemAlias), ['ci.yml:9: 不支持 YAML 别名（*step），请展开写']);
});

test('job 容器与 services 镜像必须带 @sha256 digest；表达式无法核对也报出来', () => {
  const text = [
    'on: push',
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    container: node:20',
    '    services:',
    '      db:',
    '        image: postgres:latest',
    '      cache:',
    `        image: redis:7.4.12@${DIGEST}`,
    '    steps:',
    '      - run: echo a',
    '  b:',
    '    runs-on: ubuntu-latest',
    '    container:',
    `      image: node:20@${DIGEST}`,
    '    steps:',
    '      - run: echo b',
    '  c:',
    '    runs-on: ubuntu-latest',
    '    container:',
    '      image: ${{ matrix.image }}',
    '    steps:',
    '      - run: echo c'
  ].join('\n');
  assert.deepEqual(findUnpinnedUses('ci.yml', text), [
    'ci.yml:5 -> node:20',
    'ci.yml:8 -> postgres:latest',
    'ci.yml:22 -> ${{ matrix.image }}'
  ]);
});

test('service 写成镜像字符串或表达式也要检查（GitHub schema 允许 services-container 是非空字符串）', () => {
  const text = [
    'on: push',
    'jobs:',
    '  a:',
    '    runs-on: ubuntu-latest',
    '    services:',
    '      db: postgres:latest',
    '      cache: ${{ matrix.cache }}',
    `      queue: redis:7.4.12@${DIGEST}`,
    '    steps:',
    '      - run: echo a',
    '  b:',
    '    runs-on: ubuntu-latest',
    '    services: ${{ fromJSON(inputs.services) }}',
    '    steps:',
    '      - run: echo b'
  ].join('\n');
  assert.deepEqual(findUnpinnedUses('ci.yml', text), [
    'ci.yml:6 -> postgres:latest',
    'ci.yml:7 -> ${{ matrix.cache }}',
    'ci.yml:13 -> ${{ fromJSON(inputs.services) }}'
  ]);
});

// 复合 action（.github/actions/*/action.yml）里也 `uses:` 第三方 action，
// 只扫 workflows/ 会漏掉半个供应链面，所以审计入口取整个 .github。
test('仓库现状：.github 下全部 workflow 与复合 action 通过（回归护栏）', async () => {
  const githubDir = path.resolve(import.meta.dirname, '../../.github');
  assert.deepEqual(await auditGithubDir(githubDir), []);
});
