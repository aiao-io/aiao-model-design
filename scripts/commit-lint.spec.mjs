import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import convention from './commit-convention.mjs';
import { parseCommitLog, parseMessage, parseRange, validateCommitMessage } from './commit-lint.mjs';

const ok = message => validateCommitMessage(message, convention).ok;
const SCRIPT = path.join(import.meta.dirname, 'commit-lint.mjs');
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('type(scope): subject 通过；scope 可省略，破坏性变更可加 !', () => {
  assert.ok(ok('feat(web): 画布支持框选'));
  assert.ok(ok('fix(agent)!: 工具输入改成严格模式'));
  assert.ok(ok('chore: upgrade @aiao/* to 0.0.29 and complete CI'));
  assert.ok(ok('docs(requirements): 对齐 rxdb 的需求模板\n\n正文可以随便写'));
});

test('冒号后必须恰好是一个 ASCII 空格（与 nx release 的 ConventionalCommitRegex 一致）', () => {
  assert.ok(ok('feat(web): x'));
  for (const title of [
    'ci:补上 gate job',
    'feat(web):描述',
    'feat(web):\u3000描述',
    'feat(web):\t描述',
    'feat(web):  两个空格'
  ])
    assert.equal(ok(title), false, JSON.stringify(title));
});

test('未登记的 type 或 scope、缺冒号、空主题都被拒绝', () => {
  assert.equal(ok('feature(web): x'), false);
  assert.equal(ok('fix(rxdb-adapter-pglite): x'), false);
  assert.equal(ok('fix(web) x'), false);
  assert.equal(ok('fix(web): '), false);
  assert.equal(ok('Update README'), false);
});

test('首行锚定：前缀或后缀夹带都不放行', () => {
  assert.equal(ok('[skip ci] fix(web): x'), false);
  assert.equal(ok(' fix(web): x x'), true, '首行两端空白会被修剪');
  assert.equal(ok('fixup! fix(web): x'), false);
});

test('只放行 GitHub 自动生成的 Revert "…"；wip、Release 不再是例外', () => {
  assert.ok(ok('Revert "feat(web): 画布支持框选"'));
  assert.ok(ok('Revert "Revert "feat(web): x""'));
  for (const title of [
    'Revert',
    'Reverting my change',
    'WIP',
    'wip',
    'wip: 先存一下',
    'WIP: half done',
    'Release',
    'Release 0.1.0'
  ])
    assert.equal(ok(title), false, title);
});

test('Dependabot 的标题能通过，Merge 提交的标题本身不合规（range 模式会跳过合并提交）', () => {
  assert.ok(ok('chore(deps): Bump the actions group with 3 updates'));
  assert.ok(ok('chore(deps): bump vite from 8.4.2 to 8.4.3'));
  assert.equal(ok("Merge branch 'main' into feature"), false);
  assert.equal(ok('Merge pull request #12 from aiao-io/x'), false);
});

test('type 与 scope 清单按本仓库裁剪：没有 rxdb 的包名，含全部 Nx 项目', () => {
  const scopes = convention.scopes.map(scope => scope.value);
  assert.equal(new Set(scopes).size, scopes.length);
  assert.ok(!scopes.some(scope => scope.startsWith('rxdb')));
  for (const project of ['aiao-model-design', 'web', 'web-e2e', 'api', 'agent', 'model-ops'])
    assert.ok(scopes.includes(project), project);
  const types = convention.types.map(type => type.value);
  for (const type of ['feat', 'fix', 'docs', 'refactor', 'test', 'build', 'ci', 'chore'])
    assert.ok(types.includes(type), type);
});

test('参数解析：--message / --range 支持 = 与空格两种写法，缺值报错', () => {
  assert.equal(parseMessage(['node', 'x', '--message=feat(web): a']), 'feat(web): a');
  assert.equal(parseMessage(['node', 'x', '--message', 'fix: b']), 'fix: b');
  assert.equal(parseMessage(['node', 'x']), null);
  assert.equal(parseRange(['node', 'x', '--range=main..HEAD']), 'main..HEAD');
  assert.throws(() => parseRange(['node', 'x', '--range']), /--range 需要一个参数/);
});

test('git log 解析：NUL 分隔多行 message，空 message 不吞掉 sha', () => {
  const sha1 = 'a'.repeat(40);
  const sha2 = 'b'.repeat(40);
  assert.deepEqual(parseCommitLog(`${sha1} feat(web): x\n\nbody\0\n${sha2}\0`), [
    { sha: sha1, message: 'feat(web): x\n\nbody' },
    { sha: sha2, message: '' }
  ]);
});

test('命令行：--message 合规退出 0，不合规退出 1；没给任何输入时报用法并退出 2', () => {
  assert.equal(run('--message=chore(ci): 加 gate job').status, 0);
  const bad = run('--message=Update README');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /Update·README/);
  assert.equal(run().status, 2);
});

test('命令行：commit-msg 钩子模式读文件里的那一条', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commit-lint-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'COMMIT_EDITMSG');
  await writeFile(file, 'test(web-e2e): 去掉重试\n\n# 注释行\n');
  assert.equal(run(file).status, 0);
  await writeFile(file, 'oops\n');
  assert.equal(run(file).status, 1);
});

test('命令行：--range 逐条校验区间内的非合并提交，合并提交不参与', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commit-lint-range-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8'
    }).trim();
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'chore: base');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'side');
  git('commit', '-q', '--allow-empty', '-m', 'docs: side');
  git('checkout', '-q', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'feat(web): a');
  git('merge', '-q', '--no-ff', '-m', "Merge branch 'side'", 'side');
  const runIn = range => spawnSync(process.execPath, [SCRIPT, `--range=${range}`], { cwd: dir, encoding: 'utf8' });
  assert.equal(runIn(`${base}..HEAD`).status, 0);
  git('commit', '-q', '--allow-empty', '-m', 'update stuff');
  const bad = runIn(`${base}..HEAD`);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /1 条不合规/);
});
