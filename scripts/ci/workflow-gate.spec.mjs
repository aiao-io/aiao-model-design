import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { gateProblems } from './workflow-gate.mjs';

/** 拼一份带 gate 的 workflow；`needs` 与 `checks` 可以单独改坏。 */
function workflow({ needs = 'main, e2e', checks = ['main', 'e2e'], condition = 'always()', gate = true } = {}) {
  const lines = [
    'name: CI',
    'on:',
    '  pull_request:',
    'jobs:',
    '  main:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo main',
    '  e2e:',
    '    needs: main',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo e2e'
  ];
  if (gate)
    lines.push(
      '  gate:',
      '    name: gate',
      `    needs: [${needs}]`,
      `    if: ${condition}`,
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Assert all jobs green',
      '        run: |',
      ...checks.map(job => `          check ${job} "\${{ needs.${job}.result }}"`)
    );
  return `${lines.join('\n')}\n`;
}

test('gate 的 needs 与断言覆盖了全部其他 job 时没有问题', () => {
  assert.deepEqual(gateProblems(workflow()), []);
});

test('新增 job 却没加进 gate 的 needs 或断言，被报出来', () => {
  assert.deepEqual(gateProblems(workflow({ needs: 'main', checks: ['main'] })), [
    'gate 的 needs 缺少 job：e2e',
    'gate 的断言缺少 job：e2e'
  ]);
  assert.deepEqual(gateProblems(workflow({ checks: ['main'] })), ['gate 的断言缺少 job：e2e']);
});

test('needs 或断言指向不存在的 job，被报出来', () => {
  assert.deepEqual(gateProblems(workflow({ needs: 'main, e2e, lint', checks: ['main', 'e2e', 'lint'] })), [
    'gate 的 needs 指向不存在的 job：lint',
    'gate 的断言指向不存在的 job：lint'
  ]);
});

test('gate 必须 if: always()：否则上游失败时它被跳过，分支保护看到的是 skipped', () => {
  assert.deepEqual(gateProblems(workflow({ condition: 'success()' })), ['gate 必须设置 if: always()']);
});

test('没有 gate job 时报错', () => {
  assert.deepEqual(gateProblems(workflow({ gate: false })), ['缺少名为 gate 的汇总 job']);
});

/** 在 gate 之前插入一段 job 定义（各种合法的 YAML 写法），gate 本身不改。 */
function withExtraJob(snippet) {
  return workflow().replace('  gate:\n', `${snippet}\n  gate:\n`);
}

const MISSING_LINT = ['gate 的 needs 缺少 job：lint', 'gate 的断言缺少 job：lint'];

test('job 键带行尾注释、带引号、写成 flow style、前面有顶格注释，都要认出来', () => {
  const snippets = {
    trailingComment: '  lint: # 快速检查\n    runs-on: ubuntu-latest\n    steps:\n      - run: exit 1',
    singleQuoted: "  'lint':\n    runs-on: ubuntu-latest\n    steps:\n      - run: exit 1",
    doubleQuoted: '  "lint":\n    runs-on: ubuntu-latest\n    steps:\n      - run: exit 1',
    flowStyle: '  lint: { runs-on: ubuntu-latest, steps: [{ run: exit 1 }] }',
    columnZeroComment: '# ---- 其他 job ----\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: exit 1'
  };
  for (const [name, snippet] of Object.entries(snippets))
    assert.deepEqual(gateProblems(withExtraJob(snippet)), MISSING_LINT, name);
});

test('needs 写成单个字符串或块状列表也能读', () => {
  const block = workflow().replace('    needs: [main, e2e]', '    needs:\n      - main\n      - e2e');
  assert.deepEqual(gateProblems(block), []);
  const single = workflow({ checks: ['main'] })
    .replace('    needs: [main, e2e]', '    needs: main')
    .replace(/ {2}e2e:\n(?: {4}.*\n)+/, '');
  assert.deepEqual(gateProblems(single), []);
});

test('YAML 解析失败或结构不对时直接报错（fail closed），不会当成没有问题', () => {
  assert.match(gateProblems('jobs:\n  main: [unclosed\n').join('\n'), /ci\.yml 无法解析为 YAML/);
  assert.deepEqual(gateProblems('name: CI\n'), ['ci.yml 没有 jobs 映射']);
  assert.deepEqual(gateProblems('jobs:\n  - main\n'), ['ci.yml 没有 jobs 映射']);
});

test('仓库现状：.github/workflows/ci.yml 的 gate 覆盖了全部 job（回归护栏）', async () => {
  const file = path.resolve(import.meta.dirname, '../../.github/workflows/ci.yml');
  assert.deepEqual(gateProblems(await readFile(file, 'utf8')), []);
});
