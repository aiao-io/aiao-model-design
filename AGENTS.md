# aiao-model-design 产品约定

遵循 [aiao-io/aiao 仓库根的 AGENTS.md](https://github.com/aiao-io/aiao/blob/fcdf6ee033cdcac0062c91829dc30669dbb0e14c/AGENTS.md) 的角色、代码哲学与铁律；本文件只补充本产品的目录边界与依赖规则。治理依据是[应用级需求与项目治理办法](requirements/application-governance.md)。

## 产品组成

本目录是产品根：三个运行时 Nx 应用、一个浏览器 E2E 测试项目与一个产品私有包服务同一个产品目标，共用需求前缀 `MODEL` 与 [requirements/](requirements/README.md)（产品级需求唯一真相源）。

| 目录                 | Nx 项目                       | tags                                           | 说明                                                                                                              |
| -------------------- | ----------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `.`                  | `aiao-model-design`           | `scope:model-design`                           | 需求门禁、安全门禁、聚合验证 `verify`、本地开发环境 `dev`（`scripts/dev/`、`scripts/trigger/`、`infra/trigger/`） |
| `apps/web`           | `aiao-model-design-web`       | `scope:model-design` `type:app` `layer:ui`     | Angular 设计器（浏览器）                                                                                          |
| `apps/web-e2e`       | `aiao-model-design-web-e2e`   | `scope:model-design` `type:e2e`                | Web 构建产物的 Chromium 用例：生产构建冒烟，脚本化智能体构建上的 AI 面板                                          |
| `apps/api`           | `aiao-model-design-api`       | `scope:model-design` `type:app` `layer:server` | Cloudflare Worker：智能体会话签发与 AI 用量记账（目前不登录）                                                     |
| `apps/agent`         | `aiao-model-design-agent`     | `scope:model-design` `type:app` `layer:server` | Trigger.dev 建模智能体                                                                                            |
| `packages/model-ops` | `aiao-model-design-model-ops` | `scope:model-design` `type:lib` `layer:domain` | `@aiao-model-design/model-ops` 纯函数                                                                             |

## 依赖方向

```text
apps/web ───────┐
                ├──> packages/model-ops（@aiao-model-design/model-ops）
apps/agent ─────┘
apps/api ───────> packages/model-ops（只用类型）
apps/web-e2e ───> apps/web 构建产物
apps/* ──────> aiao 平台公共包（@aiao/*，源码在 aiao-io/aiao）
```

- 应用之间不互相 import 源码。web 与 agent 共用的类型、操作与校验放进 `packages/model-ops`；api 部署时只读取 web 的构建产物（wrangler 的 `assets.directory`），不 import web 的代码。
- `packages/model-ops` 只放纯函数，不依赖浏览器、Angular / React / Vue、Trigger.dev、AI SDK 或 Worker 入口。根 `eslint.config.mjs` 对 `layer:domain` 的约束会拦下这些导入。
- 私有包按源码消费：`tsconfig.base.json` 的 paths 映射到 `src/`，`private: true`，不进公开 API 基线与发布流程。测试夹具从 `@aiao-model-design/model-ops/testing` 导入，产品代码只用包入口。
- 服务端密钥只在 api（`.dev.vars` / Cloudflare secret）与 agent（`.env.agent` / 实例环境变量）。web 不读任何服务端密钥，`security-check` 会扫描 web 的构建产物。
- 改 `packages/model-ops` 时，同时验证 web 与 agent（`pnpm nx affected` 会列出两者）。

## 需求

- 故事编号 `MODEL-US-XXX`、史诗 `MODEL-EPIC-XXX`，约定见 [requirements/CONVENTIONS.md](requirements/CONVENTIONS.md)。
- 跨应用的会话、数据契约与部署写在产品级故事里；只属于一个子应用的行为在故事的范围或实现文件里标明归属。目前没有登录与访问控制，见 [D-12](requirements/decisions.md#d-12去掉登录api-暂不限制)；AI 用量限额见 [D-17](requirements/decisions.md#d-17登录之前先限流与配额)。
- 平台能力用 `capabilities: [rx:US-XXX]` 引用，不复制平台根故事。

## 常用命令

在仓库根执行，先切 Node 26：

```bash
pnpm nx dev aiao-model-design                   # 本地开发环境：本地自托管 Trigger.dev + Worker + 热更新 Web + 开发导航（需要 Docker）
pnpm nx run aiao-model-design:verify            # 全部门禁：需求、lint、dev-test、typecheck、test、build、test-worker、security-check
pnpm nx run aiao-model-design:trigger-down      # 停止本地 Trigger.dev，保留数据卷
pnpm nx run aiao-model-design-agent:dev         # 只跑智能体开发会话（需要自建实例，见 README）
pnpm nx run aiao-model-design-web:generate-models  # 改实体后重新生成模型
pnpm nx run aiao-model-design-web:test-sql       # 在 PostgreSQL 上执行设计器生成的 SQL（需要 Docker，借用本地 Trigger.dev 栈的 Postgres）
pnpm nx run aiao-model-design-web-e2e:e2e        # 运行 Web Chromium 用例（冒烟 + AI 面板）
pnpm nx run aiao-model-design-web:serve:agent-fixture  # 脚本化智能体预览 AI 面板（4430，不需要 Worker 与 Trigger.dev）
```

本地开发环境的端口固定（Web 4400、Worker 8788）。改 Web 或 Worker 端口要同时改 `scripts/dev/services.mjs` 与各 `dev` 目标（Worker 端口还有 `apps/web/proxy.conf.cjs` 的默认目标），`services.spec.mjs` 校验它们一致。开发导航与本地 Worker 的密钥只生成在忽略的 `apps/api/.wrangler/local-dev/`，不进 web 构建产物。
