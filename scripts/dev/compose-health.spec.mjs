import assert from 'node:assert/strict';
import { test } from 'node:test';
import { containerProblems } from './compose-health.mjs';

/** 按 `docker inspect` 的输出形状造一个容器。 */
function container(service, { status = 'running', health, exitCode = 0, restarts = 0 } = {}) {
  return {
    Name: `/stack-${service}-1`,
    RestartCount: restarts,
    State: { Status: status, ExitCode: exitCode, ...(health ? { Health: { Status: health } } : {}) },
    Config: { Labels: { 'com.docker.compose.service': service } }
  };
}

const expected = { services: ['db', 'web', 'init'], oneShot: ['init'] };

test('常驻服务 running、有健康检查的 healthy、一次性服务以 0 退出，且都没重启过：没有问题', () => {
  const containers = [
    container('db', { health: 'healthy' }),
    container('web'),
    container('init', { status: 'exited' })
  ];
  assert.deepEqual(containerProblems(containers, expected), []);
});

test('缺服务、没在运行、健康检查未通过、发生过重启、一次性服务失败，各自报出来', () => {
  const containers = [
    container('db', { health: 'starting' }),
    container('web', { status: 'restarting', restarts: 4 }),
    container('init', { status: 'exited', exitCode: 1 })
  ];
  assert.deepEqual(containerProblems(containers, expected), [
    'db：健康检查状态 starting，应为 healthy',
    'web：状态 restarting，应为 running',
    'web：重启过 4 次',
    'init：一次性服务退出码 1，应以 0 退出'
  ]);
  assert.deepEqual(containerProblems([container('db', { health: 'healthy' })], expected), [
    'web：没有容器',
    'init：没有容器'
  ]);
});

test('健康且 running 的容器只要重启过也算失败：崩溃后被 restart 策略拉起不能算通过', () => {
  const containers = [
    container('db', { health: 'healthy', restarts: 2 }),
    container('web'),
    container('init', { status: 'exited' })
  ];
  assert.deepEqual(containerProblems(containers, expected), ['db：重启过 2 次']);
});
