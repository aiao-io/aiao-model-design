// 本地开发栈的状态检查：`docker compose ps` 不管容器什么状态都返回 0，这里按 `docker inspect` 逐个判定。
import { spawn } from 'node:child_process';

/**
 * 找出不健康的容器。常驻服务必须 running、配了健康检查的必须 healthy；一次性服务必须以 0 退出；
 * 任何容器都不能重启过：崩溃后被 restart 策略拉起来也算失败。
 *
 * @param containers `docker inspect` 的输出（数组）
 * @param options.services 期望存在的 compose 服务名
 * @param options.oneShot 其中跑完即退出的一次性服务
 * @returns 每条问题一行；全部健康时为空数组
 */
export function containerProblems(containers, { services, oneShot = [] }) {
  const byService = new Map(containers.map(item => [item.Config.Labels['com.docker.compose.service'], item]));
  return services.flatMap(service => {
    const item = byService.get(service);
    if (!item) return [`${service}：没有容器`];
    const { Status: status, ExitCode: exitCode, Health: health } = item.State;
    const problems = [];
    if (oneShot.includes(service)) {
      if (status !== 'exited') problems.push(`${service}：一次性服务状态 ${status}，应已退出`);
      else if (exitCode !== 0) problems.push(`${service}：一次性服务退出码 ${exitCode}，应以 0 退出`);
    } else {
      if (health && health.Status !== 'healthy')
        problems.push(`${service}：健康检查状态 ${health.Status}，应为 healthy`);
      if (status !== 'running') problems.push(`${service}：状态 ${status}，应为 running`);
    }
    if (item.RestartCount > 0) problems.push(`${service}：重启过 ${item.RestartCount} 次`);
    return problems;
  });
}

function capture(command, args, { cwd, env }) {
  return new Promise((resolveCapture, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) return resolveCapture(output);
      reject(
        Object.assign(new Error(`${command} ${args.slice(0, 2).join(' ')} 退出：${code ?? signal}`), { code, signal })
      );
    });
  });
}

/**
 * 打印 compose 项目里每个容器的状态，有任何问题时报错（非零退出）。
 *
 * @param composeArgs 指向该 compose 项目的 `docker compose ...` 参数前缀（不含子命令）
 * @param options.cwd 运行目录
 * @param options.env 传给 docker 的环境变量（compose 插值用）
 * @param options.services 期望存在的服务；`options.oneShot` 为其中的一次性服务
 */
export async function assertComposeHealthy(composeArgs, { cwd, env, services, oneShot = [] }) {
  const ids = (await capture('docker', [...composeArgs, 'ps', '--all', '--quiet'], { cwd, env }))
    .split('\n')
    .filter(Boolean);
  const containers = ids.length ? JSON.parse(await capture('docker', ['inspect', ...ids], { cwd, env })) : [];
  for (const item of containers) {
    const service = item.Config.Labels['com.docker.compose.service'];
    const health = item.State.Health?.Status ?? '-';
    console.log(`${service}\t${item.State.Status}\thealth=${health}\trestarts=${item.RestartCount}`);
  }
  const problems = containerProblems(containers, { services, oneShot });
  if (problems.length) throw new Error(`容器状态检查失败：\n${problems.map(line => `  - ${line}`).join('\n')}`);
}
