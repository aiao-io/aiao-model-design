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

test('仓库现状：.github/workflows/ci.yml 的 gate 覆盖了全部 job（回归护栏）', async () => {
  const file = path.resolve(import.meta.dirname, '../../.github/workflows/ci.yml');
  assert.deepEqual(gateProblems(await readFile(file, 'utf8')), []);
});
