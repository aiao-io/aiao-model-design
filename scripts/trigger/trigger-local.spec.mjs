import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import {
  composeArgs,
  DOWN_ARGS,
  DROP_ELECTRIC_SLOT_ARGS,
  files,
  HTPASSWD_IMAGE,
  initializeEnvironment,
  localEnvironment,
  migrateLocalEndpoints,
  parseDevelopmentCredentials,
  registryConflict,
  UP_ARGS
} from './trigger-local.mjs';

async function directory(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'model-trigger-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function mode(file) {
  const handle = await open(file, 'r');
  try {
    return (await handle.stat()).mode & 0o777;
  } finally {
    await handle.close();
  }
}

test('首次初始化生成本地 Trigger.dev 私有凭据，再次初始化原样保留', async t => {
  const file = path.join(await directory(t), '.env');
  assert.equal(await initializeEnvironment(file), 'created');
  const first = await readFile(file, 'utf8');
  const values = parseEnv(first);
  assert.deepEqual(
    Object.keys(values).sort(),
    [
      'API_ORIGIN',
      'APP_ORIGIN',
      'CLICKHOUSE_PASSWORD',
      'CLICKHOUSE_PUBLISH_IP',
      'COORDINATOR_SECRET',
      'DEV_OTEL_EXPORTER_OTLP_ENDPOINT',
      'DOCKER_REGISTRY_NAMESPACE',
      'DOCKER_REGISTRY_PASSWORD',
      'DOCKER_REGISTRY_URL',
      'DOCKER_REGISTRY_USERNAME',
      'ENCRYPTION_KEY',
      'EVENT_REPOSITORY_DEFAULT_STORE',
      'LOGIN_ORIGIN',
      'MAGIC_LINK_SECRET',
      'MANAGED_WORKER_SECRET',
      'MINIO_PUBLISH_IP',
      'NODE_MAX_OLD_SPACE_SIZE',
      'OBJECT_STORE_ACCESS_KEY_ID',
      'OBJECT_STORE_DEFAULT_PROTOCOL',
      'OBJECT_STORE_MINIO_ACCESS_KEY_ID',
      'OBJECT_STORE_MINIO_BASE_URL',
      'OBJECT_STORE_MINIO_BUCKET',
      'OBJECT_STORE_MINIO_REGION',
      'OBJECT_STORE_MINIO_SECRET_ACCESS_KEY',
      'OBJECT_STORE_MINIO_SERVICE',
      'OBJECT_STORE_SECRET_ACCESS_KEY',
      'POSTGRES_PASSWORD',
      'POSTGRES_PUBLISH_IP',
      'PROVIDER_SECRET',
      'REALTIME_STREAMS_S2_ENDPOINT',
      'REDIS_PUBLISH_IP',
      'REGISTRY_PUBLISH_IP',
      'REGISTRY_PUBLISH_PORT',
      'S2_PUBLISH_IP',
      'S2_PUBLISH_PORT',
      'SESSION_SECRET',
      'WEBAPP_PUBLISH_IP'
    ].sort()
  );
  assert.equal(await mode(file), 0o600);
  assert.equal(values.MINIO_PUBLISH_IP, '0.0.0.0');
  assert.match(values.OBJECT_STORE_MINIO_BASE_URL, /^http:\/\/[^/]+:9000$/);
  assert.notEqual(values.OBJECT_STORE_MINIO_BASE_URL, 'http://minio:9000');
  assert.equal(values.S2_PUBLISH_IP, '0.0.0.0');
  assert.equal(values.S2_PUBLISH_PORT, '8050');
  assert.match(values.REALTIME_STREAMS_S2_ENDPOINT, /^http:\/\/[^/]+:8050\/v1$/);
  assert.notEqual(values.REALTIME_STREAMS_S2_ENDPOINT, 'http://s2/v1');
  // 避开 macOS 隔空播放接收器默认占用的 5000；推送地址与发布端口必须是同一个。
  assert.equal(values.REGISTRY_PUBLISH_PORT, '8040');
  assert.equal(values.DOCKER_REGISTRY_URL, 'localhost:8040');
  assert.equal(await initializeEnvironment(file), 'kept');
  assert.equal(await readFile(file, 'utf8'), first);
});

test('迁移旧 Docker 内部 endpoint，并补齐宿主机 S2 发布配置', async t => {
  const file = path.join(await directory(t), '.env');
  await writeFile(file, 'OBJECT_STORE_MINIO_BASE_URL=http://minio:9000\nREALTIME_STREAMS_S2_ENDPOINT=http://s2/v1\n');
  const previousHost = process.env.TRIGGER_OBJECT_STORE_HOST;
  process.env.TRIGGER_OBJECT_STORE_HOST = '192.0.2.10';
  t.after(() => {
    if (previousHost === undefined) delete process.env.TRIGGER_OBJECT_STORE_HOST;
    else process.env.TRIGGER_OBJECT_STORE_HOST = previousHost;
  });

  assert.equal(await migrateLocalEndpoints(file), true);
  const values = parseEnv(await readFile(file, 'utf8'));
  assert.equal(values.OBJECT_STORE_MINIO_BASE_URL, 'http://192.0.2.10:9000');
  assert.equal(values.REALTIME_STREAMS_S2_ENDPOINT, 'http://192.0.2.10:8050/v1');
  assert.equal(values.MINIO_PUBLISH_IP, '0.0.0.0');
  assert.equal(values.S2_PUBLISH_IP, '0.0.0.0');
  assert.equal(values.S2_PUBLISH_PORT, '8050');
});

test('保留用户自定义 S2 endpoint，只补缺失的发布配置', async t => {
  const file = path.join(await directory(t), '.env');
  await writeFile(file, 'REALTIME_STREAMS_S2_ENDPOINT=https://s2.example.test/v1\n');

  assert.equal(await migrateLocalEndpoints(file), true);
  const values = parseEnv(await readFile(file, 'utf8'));
  assert.equal(values.REALTIME_STREAMS_S2_ENDPOINT, 'https://s2.example.test/v1');
  assert.equal(values.S2_PUBLISH_IP, '0.0.0.0');
  assert.equal(values.S2_PUBLISH_PORT, '8050');
});

test('本地 Trigger.dev 环境要求全部自托管凭据', async t => {
  const file = path.join(await directory(t), '.env');
  await initializeEnvironment(file);
  const env = await localEnvironment(file);
  assert.equal(env.APP_ORIGIN, 'http://127.0.0.1:8030');
  const missing = Object.fromEntries(Object.entries(env).filter(([key]) => key !== 'CLICKHOUSE_PASSWORD'));
  await writeFile(
    file,
    `${Object.entries(missing)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n')}\n`
  );
  await assert.rejects(localEnvironment(file), /CLICKHOUSE_PASSWORD/);
});

test('自带 registry 的推送地址与发布端口不一致时直接报错，外部 registry 不受约束', async t => {
  const file = path.join(await directory(t), '.env');
  await initializeEnvironment(file);
  const source = await readFile(file, 'utf8');
  const write = (url, port) =>
    writeFile(
      file,
      source
        .replace(/^DOCKER_REGISTRY_URL=.*$/m, `DOCKER_REGISTRY_URL=${url}`)
        .replace(/^REGISTRY_PUBLISH_PORT=.*\n/m, port ? `REGISTRY_PUBLISH_PORT=${port}\n` : '')
    );

  await write('localhost:5000', '8040');
  await assert.rejects(localEnvironment(file), /DOCKER_REGISTRY_URL.*localhost:5000.*REGISTRY_PUBLISH_PORT.*8040/);
  // 加这个变量之前生成的 .env 没有发布端口，compose 按 5000 发布。
  await write('localhost:5000', '');
  assert.equal((await localEnvironment(file)).DOCKER_REGISTRY_URL, 'localhost:5000');
  await write('registry.example.test', '8040');
  assert.equal((await localEnvironment(file)).DOCKER_REGISTRY_URL, 'registry.example.test');
});

test('compose 的 registry 发布端口可配置，缺省保持 5000', async () => {
  const text = await readFile(path.resolve(import.meta.dirname, '../../infra/trigger/webapp-compose.yml'), 'utf8');
  assert.match(text, /\$\{REGISTRY_PUBLISH_IP:-127\.0\.0\.1\}:\$\{REGISTRY_PUBLISH_PORT:-5000\}:5000/);
});

test('registry 地址由别的程序应答时说明冲突与改法，由 registry 应答或用外部 registry 时不提示', async t => {
  const respond = headers =>
    createServer((_request, response) => {
      response.writeHead(headers ? 401 : 403, headers);
      response.end();
    });
  const listen = async headers => {
    const server = respond(headers);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `127.0.0.1:${server.address().port}`;
  };

  const registry = await listen({ 'Docker-Distribution-Api-Version': 'registry/2.0' });
  assert.equal(await registryConflict({ DOCKER_REGISTRY_URL: registry }), null);
  const airplay = await listen();
  const message = await registryConflict({ DOCKER_REGISTRY_URL: airplay });
  assert.match(message, new RegExp(airplay));
  assert.match(message, /REGISTRY_PUBLISH_PORT=8040/);
  assert.match(message, /DOCKER_REGISTRY_URL=localhost:8040/);
  assert.equal(await registryConflict({ DOCKER_REGISTRY_URL: 'registry.example.test' }), null);
});

test('Compose 只用 Trigger.dev 自己的两份 compose 文件，并用独立的项目名', () => {
  assert.deepEqual(composeArgs(['ps']), [
    'compose',
    '--project-name',
    'aiao-model-design-trigger',
    '-f',
    path.resolve(import.meta.dirname, '../../infra/trigger/webapp-compose.yml'),
    '-f',
    path.resolve(import.meta.dirname, '../../infra/trigger/worker-compose.yml'),
    'ps'
  ]);
});

test('compose 里按相对路径挂载的宿主文件都在 infra/trigger 下（registry 认证文件由 up 生成）', async () => {
  const project = path.resolve(import.meta.dirname, '../../infra/trigger');
  const sources = [];
  for (const name of ['webapp-compose.yml', 'worker-compose.yml']) {
    const text = await readFile(path.join(project, name), 'utf8');
    for (const [, source] of text.matchAll(/^\s+- (\.{1,2}\/[^:]+):/gm)) sources.push(path.resolve(project, source));
  }
  assert.ok(sources.length > 0);
  for (const source of sources) {
    if (source === files.registryAuthFile) continue;
    await assert.doesNotReject(readFile(source), `挂载源不存在：${path.relative(project, source)}`);
  }
  assert.ok(sources.includes(files.registryAuthFile), 'registry 必须挂载 up 生成的认证文件');
});

test('解析本地 Development key 查询结果，不打印或改写密钥', () => {
  assert.deepEqual(parseDevelopmentCredentials('tr_dev_sk_0123456789abcdefghij\tproj_xjkrazglzqhfhhbwdllb\n'), [
    { secretKey: 'tr_dev_sk_0123456789abcdefghij', projectRef: 'proj_xjkrazglzqhfhhbwdllb' }
  ]);
  assert.deepEqual(parseDevelopmentCredentials(''), []);
});

/** 取两份 compose 文件里每个服务的 image 原文。 */
async function serviceImages() {
  const project = path.resolve(import.meta.dirname, '../../infra/trigger');
  const images = {};
  for (const name of ['webapp-compose.yml', 'worker-compose.yml']) {
    const text = await readFile(path.join(project, name), 'utf8');
    for (const [, service, image] of text.matchAll(/^ {2}([\w-]+):\n(?: {4}.*\n)*? {4}image: (.+)$/gm))
      images[service] = image;
  }
  return images;
}

test('Trigger.dev 镜像与 trigger CLI 同版本，并钉 digest', async () => {
  const agent = JSON.parse(await readFile(path.resolve(import.meta.dirname, '../../apps/agent/package.json'), 'utf8'));
  const version = agent.devDependencies['trigger.dev'];
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const images = await serviceImages();
  assert.match(images.webapp, new RegExp(`^ghcr\\.io/triggerdotdev/trigger\\.dev:v${version}@sha256:[0-9a-f]{64}$`));
  assert.match(images.supervisor, new RegExp(`^ghcr\\.io/triggerdotdev/supervisor:v${version}@sha256:[0-9a-f]{64}$`));
});

/**
 * 完整版本号形式的 tag：至少三段数字（可带 v 前缀、第四段与发行后缀）。
 * 拒绝 latest / lts 这类通道名，也拒绝 14、7、26.2 这种会随补丁版本移动的别名，以及 14-latest 这类带后缀的别名。
 */
const FULL_VERSION_TAG = /^v?\d+\.\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?$/;

/** 版本号不是三段式的镜像：按它自己的最细版本号校验。 */
const VERSION_TAG_OVERRIDES = {
  // PostgreSQL 10 起完整版本号只有「大版本.小版本」两段（14.25），没有第三段。
  postgres: /^\d+\.\d+$/
};

/** 上游只发布滚动 tag 的镜像：靠 digest 固定，tag 只说明跟的是哪条线。 */
const ROLLING_TAG_ALLOWED = {
  // Tecnativa 从 v0.6.0 起只维护 lts / latest / 3.4 三个 tag，每周重建，版本号 tag 已弃用不再更新。
  'docker-proxy': 'tecnativa/docker-socket-proxy:3.4'
};

/**
 * trigger.dev 上游 hosting/docker/webapp/docker-compose.yml 在各版本里钉的 s2 digest 与 ClickHouse 版本线。
 * s2 与 ClickHouse 的存储格式跟着 webapp 走，必须随 trigger 组一起手工升级（Dependabot 已忽略它们）。
 */
const UPSTREAM_BY_TRIGGER_VERSION = {
  '4.9.10': {
    s2: 'sha256:d6ded5ca7dd619fa7c946f06e39a98f9c95c6883c8bb884e5eaa129f232c920c',
    clickhouse: '26.2'
  }
};

test('全部镜像都是字面量 tag@digest，tag 是完整版本号（滚动 tag 只限白名单）', async () => {
  const images = await serviceImages();
  assert.deepEqual(Object.keys(images).sort(), [
    'clickhouse',
    'docker-proxy',
    'minio',
    'postgres',
    'redis',
    'registry',
    's2',
    's2-init',
    'supervisor',
    'webapp'
  ]);
  for (const [service, image] of Object.entries(images)) {
    assert.doesNotMatch(image, /\$\{/, `${service} 的镜像不能再由本地 .env 改写：${image}`);
    const [, repository, tag] = /^([^\s@]+):([^\s@:]+)@sha256:[0-9a-f]{64}$/.exec(image) ?? [];
    assert.ok(tag, `${service} 必须钉成 tag@digest：${image}`);
    if (ROLLING_TAG_ALLOWED[service]) assert.equal(`${repository}:${tag}`, ROLLING_TAG_ALLOWED[service]);
    else
      assert.match(
        tag,
        VERSION_TAG_OVERRIDES[service] ?? FULL_VERSION_TAG,
        `${service} 的 tag 不是完整版本号：${image}`
      );
  }
});

test('supervisor 等 webapp 健康后才启动：它读的 worker token 由 webapp 首次启动时写出', async () => {
  const text = await readFile(path.resolve(import.meta.dirname, '../../infra/trigger/worker-compose.yml'), 'utf8');
  const supervisor = /^ {2}supervisor:\n((?: {4}.*\n|\n)*)/m.exec(text)[1];
  assert.match(
    supervisor,
    / {4}depends_on:\n {6}docker-proxy:\n {8}condition: service_healthy\n {6}webapp:\n {8}condition: service_healthy\n/
  );
});

test('webapp 等 postgres / redis / clickhouse 健康后才启动：它一启动就跑迁移，连不上库会退出并被重启', async () => {
  const text = await readFile(path.resolve(import.meta.dirname, '../../infra/trigger/webapp-compose.yml'), 'utf8');
  const webapp = /^ {2}webapp:\n((?: {4}.*\n|\n)*)/m.exec(text)[1];
  const dependsOn = / {4}depends_on:\n((?: {6}.*\n)*)/
    .exec(webapp)[1]
    .split('\n')
    .filter(line => !/^\s*#/.test(line))
    .join('\n');
  assert.equal(
    dependsOn,
    [
      '      postgres:',
      '        condition: service_healthy',
      '      redis:',
      '        condition: service_healthy',
      '      clickhouse:',
      '        condition: service_healthy',
      '      s2:',
      '        condition: service_started',
      ''
    ].join('\n')
  );
});

test('生成 registry 认证文件用的 httpd 镜像钉 tag@digest', () => {
  assert.match(HTPASSWD_IMAGE, /^httpd:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
});

/** 取 compose 文件里某个服务的整段定义。 */
async function serviceBlock(file, service) {
  const text = await readFile(path.resolve(import.meta.dirname, '../../infra/trigger', file), 'utf8');
  return new RegExp(`^ {2}${service}:\\n((?: {4}.*\\n|\\n)*)`, 'm').exec(text)[1];
}

test('webapp 用的 main 库在 postgres 初始化时就建好，健康检查真的连它', async () => {
  const postgres = await serviceBlock('webapp-compose.yml', 'postgres');
  assert.match(postgres, /^ {6}POSTGRES_DB: main$/m);
  // 健康检查真的连 main 执行 SELECT 1（库不存在会失败），且走 TCP：初始化阶段的临时实例只听 unix socket。
  // 不用 pg_isready：它对 3D000（库不存在）也判通过。
  assert.match(
    postgres,
    /test: \['CMD-SHELL', 'PGPASSWORD="\$\$POSTGRES_PASSWORD" psql -h 127\.0\.0\.1 -U postgres -d main -tAc "SELECT 1"'\]/
  );
});

test('Electric 已去掉：旧栈留下的容器随 up / down 清理，复制槽在 up 时删除', async () => {
  for (const file of ['webapp-compose.yml', 'worker-compose.yml', '.env.example']) {
    const text = await readFile(path.resolve(import.meta.dirname, '../../infra/trigger', file), 'utf8');
    assert.doesNotMatch(text, /electric/i, file);
  }
  // compose 默认不动已不在文件里的服务：容器会继续跑，占着网络和复制槽
  assert.ok(UP_ARGS.includes('--remove-orphans'));
  assert.ok(DOWN_ARGS.includes('--remove-orphans'));
  assert.ok(!UP_ARGS.includes('electric'));
  // 逻辑复制槽只能在它所属的库里删；正在用的不删
  assert.equal(DROP_ELECTRIC_SLOT_ARGS[DROP_ELECTRIC_SLOT_ARGS.indexOf('-d') + 1], 'main');
  assert.match(DROP_ELECTRIC_SLOT_ARGS.at(-1), /slot_name = 'electric_slot_default' AND NOT active/);
});

test('s2 与 ClickHouse 跟随 trigger CLI 版本：与上游该版本 compose 钉的一致', async () => {
  const agent = JSON.parse(await readFile(path.resolve(import.meta.dirname, '../../apps/agent/package.json'), 'utf8'));
  const upstream = UPSTREAM_BY_TRIGGER_VERSION[agent.devDependencies['trigger.dev']];
  assert.ok(
    upstream,
    '升级 trigger.dev 时要把上游该版本的 s2 digest 与 ClickHouse 版本线补进 UPSTREAM_BY_TRIGGER_VERSION'
  );
  const images = await serviceImages();
  assert.ok(images.s2.endsWith(`@${upstream.s2}`), images.s2);
  assert.ok(images.clickhouse.startsWith(`clickhouse/clickhouse-server:${upstream.clickhouse}.`), images.clickhouse);
});
