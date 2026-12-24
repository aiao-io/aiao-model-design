---
id: MODEL-US-004
title: 本地开发环境与开发导航
status: Done
priority: Medium
epic: MODEL-EPIC-002
created: 2026-11-12
updated: 2026-12-23
tags: [tooling, nx, dev-experience]
dependsOn: [MODEL-US-003]
capabilities: []
---

# 用户故事：本地开发环境与开发导航

## 作为/我想要/以便

**作为** 模型设计器的开发者
**我想要** 在仓库根执行 `pnpm nx dev aiao-model-design`，就拉起本地自托管 Trigger.dev、本地 Worker 与支持热更新的 Web，按配置接入智能体，并打开一页开发导航
**以便** 不用自己准备账号服务就能联调 AI，服务入口与 AI 接入状态一页可查。

## 范围边界

### In Scope

- 产品根的 `dev` 目标：检查固定端口 → 拉起本地自托管 Trigger.dev 栈（`trigger-up`）→ 恢复 Development key 并准备本地 Worker 配置（`dev-config`）→ 启动 Worker 与 Web 开发服务器，开发环境密钥时再启动 `trigger dev` 开发会话 → 全部就绪后打开开发导航。
- 本地环境没有账号服务：设计器与 Worker 不登录（[D-12](../../decisions.md#d-12去掉登录api-暂不限制)），原先为登录而起的本地 Supabase 栈（Postgres、GoTrue 与 Kong）、测试账号与导航页上的数据库连接信息都已删除；本地 Worker 的 `.dev.vars` 只含 `TRIGGER_*`。
- 按 `apps/api/.dev.vars` 的密钥类型接入智能体：缺开发密钥时先从本地 Trigger 实例恢复唯一 Development key 与项目 ref；仍无 key 时禁用；开发环境密钥默认连接本地 Trigger.dev 并启动 `trigger dev`；其他环境密钥显式配置实例地址后使用已部署版本（[D-10](../../decisions.md#d-10本地开发环境)）。
- 开发导航由绑定 127.0.0.1 的本地 Worker 在根路径提供：设计器、Worker 与 Trigger.dev 入口和 AI 接入状态，不含服务端密钥。
- web 开发服务器关闭预打包：`@trigger.dev/sdk` 只装在 web 自己的依赖里，从仓库根解析不到，原来的 `serve` 打开设计器即报模块错误。

### Out of Scope

- 自建 Trigger.dev 实例的首次初始化（创建组织、项目与 Development API key）：一次性人工完成，之后 `nx dev` 自动恢复并复用，步骤见 README；生产实例的搭建与运维同样不在这里。
- 账号服务与测试账号：去掉登录之后本地环境不再提供（D-12）。

## 验收标准

| #   | 前置条件                                  | 操作                                            | 预期结果                                                                                                                                                                                                                                                                                                                                                 | 状态 |
| --- | ----------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | Web 或 Worker 的固定端口被占用            | 执行 `nx dev`                                   | 报出服务名与地址后退出，不换端口，也不停掉占用者                                                                                                                                                                                                                                                                                                         | ✅   |
| 2   | 仓库检出                                  | 查看 `dev` 与 `dev-config` 的依赖和本地环境文件 | 本地环境只有 Worker、Web 与自托管 Trigger.dev 栈：没有 Supabase 栈、凭据、测试账号与数据库连接信息；本地 Worker 的 `.dev.vars` 只含 `TRIGGER_*`                                                                                                                                                                                                          | ✅   |
| 3   | 准备完成                                  | 查看生成的文件                                  | Worker 的运行配置与导航页只写在忽略的 `apps/api/.wrangler/local-dev/`；本地 Trigger key 恢复时只回填忽略的 `apps/api/.dev.vars` 与 `infra/trigger/.env`（权限 600），不改 `wrangler.jsonc`；导航页不含任何服务端密钥                                                                                                                                     | ✅   |
| 4   | `.dev.vars` 的 Trigger.dev 配置           | 执行 `nx dev`                                   | 缺少本地开发密钥时从唯一 Development runtime 自动恢复 key 与项目 ref 并回填忽略文件；本地实例无项目/key 时 AI 入口禁用并说明初始化步骤；开发环境密钥省略地址时默认连接 `http://127.0.0.1:8030` 并启动 `trigger dev`；生产等环境密钥显式配置地址后使用已部署版本；多项目无法唯一选择、缺 `.env.agent`、非开发密钥缺地址、地址无效或密钥格式无效时明确报错 | ✅   |
| 5   | 全部服务就绪                              | 观察 `nx dev`                                   | 自动打开导航页一次；`AIAO_DEV_OPEN=false` 时不打开                                                                                                                                                                                                                                                                                                       | ✅   |
| 6   | 本机 Docker                               | 执行 `pnpm nx dev aiao-model-design`            | 导航页列出设计器、Worker 与 Trigger.dev 入口和 AI 接入状态，入口可达，手机宽度无横向滚动；设计器正常渲染，AI 入口可用且不需要登录；改 Web 源码后页面自动重新加载                                                                                                                                                                                         | ✅   |
| 7   | 本机自建实例，生产环境密钥                | 执行 `nx dev` 并在设计器里发送一条消息          | 导航页显示已部署版本与实例地址，Worker 为会话签发令牌，回复到达                                                                                                                                                                                                                                                                                          | ✅   |
| 8   | 本机自建实例，开发环境密钥                | 执行 `nx dev`                                   | `dev-agent` 启动 `trigger dev` 并连上实例                                                                                                                                                                                                                                                                                                                | ✅   |
| 9   | 运行中                                    | 停止 `nx dev`                                   | 应用进程退出、端口释放；本地 Trigger.dev 容器继续运行并保留数据                                                                                                                                                                                                                                                                                          | ✅   |
| 10  | macOS 默认开着隔空播放接收器（占用 5000） | 首次执行 `trigger-up`                           | 自带 registry 发布在 `127.0.0.1:8040`，推送地址跟着这个端口，镜像能推上去；本机推送地址与发布端口不一致时拒绝启动；推送地址由别的程序应答时给出警告与改法，不改写已有的 `.env`                                                                                                                                                                           | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据见[本地开发环境台账](../../verification-report.md#本地开发环境)。

- #1～#5 由 `aiao-model-design:dev-test` 的 Node 测试覆盖，#2 另有仓库检索。
- #6～#9 在去掉 Supabase 的编排上运行 `pnpm nx dev aiao-model-design`。Chromium 验证了窄屏导航、入口和热更新。开发密钥下本地 worker 注册了建模任务，生产密钥下本机自建实例的已部署版本返回了回复。Ctrl-C 后应用端口释放，容器和项目数据保留。
- #10 的配置生成、端口校验与应答检查由 `trigger-local.spec.mjs` 覆盖；真实栈在开着隔空播放接收器的 Mac 上启动，登录并推送了一个探测镜像。

## 技术笔记

做法照 aiao-media 的 `nx dev`：`dev-config` 把本地 Worker 的静态资源目录换成生成的导航页，Web 走 Angular 开发服务器，把 `/api/**` 代理给 Worker，所以不需要先构建 web。Nx 的持续任务按 `readyWhen` 串起来：Worker 的 `/health` 就绪后才启动 Web，Web 就绪后才打开导航页。

智能体任务在开发环境密钥时用 agent 包自己解析到的 trigger CLI 运行 `trigger dev start`，带 `--api-url`（与 Worker 同一个实例）、`--profile self-hosted`，并跳过升级检查与安装向导，避免在任务窗格里停下来等输入或改依赖；其余模式只报告状态并保持运行，Nx 的持续任务不能提前退出。

## 实现文件

- `project.json` — `dev`、`dev-ports`、`dev-config`、`dev-agent`、`dev-trigger`、`dev-test` 与 `trigger-*` 目标；`verify` 包含产品根的 `lint` 与 `dev-test`。
- `apps/web/project.json`、`apps/api/project.json` — 固定端口的 Web 开发服务器（关闭预打包）与读取 local-dev 配置的 Worker。
- `scripts/dev/` — 端口检查、智能体接入、准备配置、导航页模板与自动打开浏览器，各带 `*.spec.mjs`。
- `scripts/trigger/trigger-local.mjs`、`infra/trigger/` — 本地自托管 Trigger.dev 栈的初始化、启动、停止与日志。

## References

- [PR #20](https://github.com/aiao-io/aiao-model-design/pull/20)
- [D-10](../../decisions.md#d-10本地开发环境)、[D-12](../../decisions.md#d-12去掉登录api-暂不限制)
- [MODEL-EPIC-002](../../epics/MODEL-EPIC-002.md)
- [MODEL-US-005](MODEL-US-005-remove-login-open-api.md)
- 参考实现：`codex/aiao-media-incubation` 分支的 `aiao-media/scripts/dev/`
