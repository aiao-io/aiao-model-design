# aiao-model-design

从 `aiao-enterprise` 迁入的模型设计器，入口为 `/model-designer/canvas`。本地模型、画布位置、版本和 AI 会话保存在独立的 `aiao-model-design` SQLite 数据库中。

这是一个产品根目录：三个运行时 Nx 应用、一个浏览器 E2E 测试项目和一个产品私有包共同组成同一个产品，按[应用级需求与项目治理办法](requirements/application-governance.md)管理。产品需求、决策与验收台账见 [requirements](requirements/README.md)，目录边界与依赖规则见 [AGENTS.md](AGENTS.md)。

> **目前没有登录。** 任何能访问 Worker 的人都可以申请会话、花你的模型与算力费用；只有[用量限额](#用量限额)限住速度和总量，分不出是谁。单个来源默认最多用掉全站当天额度的 20%，换着地址来的人仍能把全站的用完。持会话令牌的人能不能直接改实例运行配置、绕过限额，官方文档说法不一，还没有核实。部署到公网之前先想清楚这一点，见 [D-12](requirements/decisions.md#d-12去掉登录api-暂不限制)与 [D-17](requirements/decisions.md#d-17登录之前先限流与配额)。

## 结构

建模 AI 是运行在自建 Trigger.dev 上的持久智能体，做法参考 [rendi](https://github.com/mcheemaa/rendi)。

| 目录                                     | Nx 项目                       | 运行时              | 职责                                                                                                                            |
| ---------------------------------------- | ----------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [apps/web](apps/web)                     | `aiao-model-design-web`       | 浏览器（Angular）   | 模型的真相源（本地 AiaoRx）；每轮把模型快照发给智能体，把工具产出按 `toolCallId` 幂等写进 AI 分支                               |
| [apps/web-e2e](apps/web-e2e)             | `aiao-model-design-web-e2e`   | 浏览器测试          | Chromium 用例：生产构建的冒烟（入口、模型持久化、视图切换）；脚本化智能体构建上的 AI 面板流程                                   |
| [apps/api](apps/api)                     | `aiao-model-design-api`       | Cloudflare Worker   | 静态资源、为会话签发 Trigger.dev 令牌、记 AI 用量；不登录，不持有模型密钥                                                       |
| [apps/agent](apps/agent)                 | `aiao-model-design-agent`     | Trigger.dev（Node） | `chat.agent` 持久会话；在草稿上执行建模工具，校验失败把原因还给模型                                                             |
| [packages/model-ops](packages/model-ops) | `aiao-model-design-model-ops` | 无（纯函数）        | `@aiao-model-design/model-ops`：web 与 agent 共用的快照类型、操作、校验、差异与概要                                             |
| 产品根（本目录）                         | `aiao-model-design`           | —                   | 需求门禁、安全门禁、一次跑完全部门禁的 `verify`，以及本地开发环境 `dev`（`scripts/dev/`、`scripts/trigger/`、`infra/trigger/`） |

Worker 接口：

| 接口                      | 用途                                                        | 响应                        |
| ------------------------- | ----------------------------------------------------------- | --------------------------- |
| `GET /api/agent/config`   | 智能体是否可用、实例地址、任务 ID                           | `{ enabled, apiUrl, task }` |
| `POST /api/agent/session` | 为 `chatId`（`md-<会话 ID>`）创建或刷新会话令牌，不需要登录 | `{ publicAccessToken }`     |
| `POST /api/quota/turn`    | 智能体开始一轮前记账（`QUOTA_SECRET`）                      | `{ granted: true }`         |
| `POST /api/quota/reserve` | 智能体调用模型前预扣估算的 token（`QUOTA_SECRET`）          | `{ granted: true }`         |
| `POST /api/quota/settle`  | 智能体把预扣的换成真实用量（`QUOTA_SECRET`）                | `{ granted: true }`         |
| `GET /health`             | Worker 健康检查                                             | `{ "ok": true }`            |

`POST /api/agent/session` 的请求体是 `{ "chatId": "md-…" }`，只校验格式（`md-` 加最多 64 个字母、数字、`_`、`-`），不判定归属：缺失或非法返回 400，超过限额返回 429，实例报告会话已关闭返回 409，未配置或配置错误返回 503，实例不可达返回 502，方法不对返回 405。其他 `/api/*` 返回 404。429 的响应体是 `{ "type": "limit", "reason", "resetAt", "message", "status": 429 }`，`resetAt` 为 `null` 表示不会自动恢复，否则同时带 `retry-after`。

浏览器拿到会话令牌后，用 `@trigger.dev/sdk/chat` 的 `TriggerChatTransport` 直接连实例的会话流；写入接口检查同源（跨站的浏览器写请求返回 403），令牌只能读写该会话。未配置 Trigger.dev 时，设计器禁用 AI 入口并说明原因。公网上的 Worker 配了开发环境密钥（`tr_dev_`）时，`/api/agent/config` 与 `/api/agent/session` 返回 503，见[部署](#部署)。迁移前的本地 AI 会话只读展示。

## 智能体

- [model-designer.md](apps/agent/src/model-designer.md)：frontmatter 声明名称、默认模型（`deepseek:deepseek-flash`）与工具清单，正文是系统提示词。清单里有未注册的工具时启动即失败。
- [tools/](apps/agent/src/tools/index.ts)：一工具一文件。工具只收名称、不收 UUID；新对象的 ID 由工具生成，`link_entities` 一次创建两端关系，删除实体时清理指向它的关系。修改成功后再校验整个模型，把这次修改带来的新问题附在结果末尾，模型当场修，收尾不再单独调用 `validate_model`。
- [quota.ts](apps/agent/src/quota.ts)：每一轮开始前、每次模型调用前后向 Worker 记账，额度不够时不调用模型，见[用量限额](#用量限额)。
- [chat.ts](apps/agent/src/chat.ts)：每轮用浏览器快照新建草稿并绑定工具，在最新用户消息之前注入 `<model_state>`、`<since_your_last_turn>` 与 `<selected_entities>` 回读块；模型里用户填的文字按数据转义，见 [D-16](requirements/decisions.md#d-16选中的实体按-id-发送模型文字按数据处理)。每轮结束后 run 热机 5 分钟（Worker 建会话触发的预热 run 只热机 30 秒）；面板按发生顺序展示模型的 reasoning 片段，生成时展开、结束后可折叠；模型调用经 `@ai-sdk/otel` 记成 run trace 里的 span。取舍见 [D-13](requirements/decisions.md#d-13对话提速的取舍)。
- 模型：`AGENT_MODEL` 覆盖默认模型，支持 `deepseek:<model>`（`DEEPSEEK_API_KEY`，可选 `DEEPSEEK_BASE_URL`）与 `anthropic:<model>`（`ANTHROPIC_API_KEY`，可选 `ANTHROPIC_BASE_URL`）。

## 本地运行

切到 Node 26、启动 Docker，然后在仓库根执行：

```bash
pnpm nx dev aiao-model-design
```

它依次检查固定端口，拉起本地自托管 Trigger.dev（官方 webapp、worker supervisor、Postgres、Redis、ClickHouse、MinIO、registry、s2-lite 与 Docker socket proxy；首次运行在 `infra/trigger/.env` 生成随机凭据），恢复本地 Development key 并准备本地 Worker 配置，再启动 Worker 与支持热更新的 Web，并按 `apps/api/.dev.vars` 的配置接入智能体。全部就绪后自动打开[开发导航](http://127.0.0.1:8788/)：服务入口与 AI 接入状态都在这一页。不想自动打开浏览器时用 `AIAO_DEV_OPEN=false pnpm nx dev aiao-model-design`。本地环境没有账号服务，设计器也不需要登录。

| 服务                           | 地址                                             |
| ------------------------------ | ------------------------------------------------ |
| 设计器（Web）                  | <http://localhost:4400/model-designer/canvas>    |
| 开发导航 / Worker              | <http://127.0.0.1:8788/>                         |
| Trigger.dev 自托管控制台 / API | <http://127.0.0.1:8030>，健康检查 `/healthcheck` |
| Trigger.dev MinIO              | <http://127.0.0.1:9001>                          |

端口固定：被占用时先停掉占用的服务再启动，不会自动换端口。多个检出目录用同一套端口，不能同时启动；可用 `COMPOSE_PROJECT_NAME` 隔离数据卷。

### 接入智能体

`nx dev` 按 `apps/api/.dev.vars` 里的 `TRIGGER_API_URL` 与 `TRIGGER_SECRET_KEY` 决定怎么接智能体：

| `.dev.vars` 的配置                                   | 接入方式                                                                                      |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 未配置密钥且本地实例没有 Development runtime         | 不启用，设计器的 AI 入口禁用并说明首次初始化方式                                              |
| 未配置密钥但本地实例已有唯一 Development runtime     | 自动恢复 key 与项目 ref，再启动本地智能体开发会话                                             |
| 开发环境密钥（`tr_dev_` / `tr_dev_sk_`），未填地址时 | 默认连接 `http://127.0.0.1:8030`，启动本地 Trigger.dev 与 `trigger dev`，改智能体代码即时生效 |
| 开发环境密钥，同时配置地址                           | 连接指定实例并启动 `trigger dev` 智能体开发会话                                               |
| 其他环境密钥（`tr_prod_`、`tr_stg_`、`tr_preview_`） | 使用实例上已部署的智能体                                                                      |

缺少密钥时，`dev-config` 会先查本地 Trigger 数据库；存在唯一 Development runtime 时自动把 key 和项目 ref 回填到权限为 600 的忽略文件，再生成 Worker 配置并启动智能体。多个项目且未指定 ref 时拒绝猜选；本地实例尚无项目/key 时保持 AI 未启用并提示一次性初始化。生产等非开发环境密钥必须显式配置实例地址。开发会话还需要 `.env.agent`；`nx dev` 会自动执行 `trigger-up` 和 `trigger dev start`，默认使用 `self-hosted` profile。若本机已有其他 Trigger CLI 登录 profile，可设置 `TRIGGER_PROFILE=default`（或对应 profile 名）复用它。

首次在一台机器上初始化自托管实例：

```bash
# 1. 启动官方 Docker 自托管栈；凭据写入忽略的 infra/trigger/.env
pnpm nx run aiao-model-design:trigger-up
# 2. 打开 http://127.0.0.1:8030，使用 local@trigger.dev 登录；魔法链接在下面的日志里
pnpm nx run aiao-model-design:trigger-logs
# 3. 在控制台创建组织与 model-design 项目，进入 Development / API keys 创建一个后端 key
# 4. 模型密钥只写智能体本地环境，不进 Worker（用量限额的 QUOTA_URL、QUOTA_SECRET 由 nx dev 自动填）
cp apps/agent/.env.agent.example apps/agent/.env.agent
# 5. 后续 nx dev 会从本地实例恢复 Development key 和项目 ref，无需复制到 .dev.vars
```

之后直接执行 `pnpm nx dev aiao-model-design`；Trigger 控制台、worker supervisor 与本地 `trigger dev` 都会自动启动。单独管理栈：

```bash
pnpm nx run aiao-model-design:trigger-status
pnpm nx run aiao-model-design:trigger-logs
pnpm nx run aiao-model-design:trigger-down
```

项目 ref 由 CLI 参数覆盖 `trigger.config.ts` 里的占位值；本地栈的 `infra/trigger/.env` 只用于让产品编排无需每次手动 export。只跑智能体开发会话时用 `pnpm nx run aiao-model-design:dev-agent --output-style=stream`。

本地 `trigger dev` 在宿主机运行，快照需要经宿主机地址访问 MinIO；`trigger-up` 首次初始化时会自动选择宿主机 IPv4 并写入对象存储地址。电脑有多个网卡时，可在首次初始化前设置 `TRIGGER_OBJECT_STORE_HOST` 指定地址。

### 停止与日志

交互终端默认用 Nx TUI，可切换查看 Web、Worker、智能体与 Trigger.dev 的日志；加 `--output-style=stream` 输出普通日志。Ctrl-C 停止应用与日志进程，Trigger.dev 容器继续运行并保留数据；要停掉容器用上面的 `trigger-down`（保留数据卷）。

本地 Worker 的配置、密钥与导航页生成在忽略的 `apps/api/.wrangler/local-dev/`，不改 `.dev.vars` 与 `wrangler.jsonc`。Web 走 Angular 开发服务器，把 `/api/**` 代理给 Worker，不需要先构建。导航页只由绑定 127.0.0.1 的本地 Worker 提供，不进 web 构建产物，Trigger.dev 密钥也不写进页面。

### 其他运行方式

只改前端、不需要 AI 时用 `pnpm nx serve aiao-model-design-web`（<http://localhost:4200>，不需要 Docker）；开发代理默认把 `/api/**` 交给 `http://127.0.0.1:8788`，可用 `MODEL_DESIGN_API_URL` 指定其他 Worker 地址。迁移预览配置使用 4201 端口：`pnpm nx run aiao-model-design-web:serve:migration`。

不接 Worker 与 Trigger.dev 也能走完 AI 面板的流程：`pnpm nx run aiao-model-design-web:serve:agent-fixture`（<http://localhost:4430>）用 `src/e2e-fixture/` 的脚本化智能体替换网关与会话传输，按消息里的关键词回放写好的回复——「博客」先思考再建三个实体、「订单」先提问、「失败」中途报错、「慢」是一段长回复，其余问题按当前模型回答，带了选中的实体时只回答它们。在浏览器控制台执行 `localStorage.setItem("md-agent-fixture", "unconfigured")`（或 `unavailable`）后刷新，可看 AI 入口不可用的两种状态；`md-agent-fixture-speed` 调回复快慢（默认 1，越大越慢）。这个构建（`build-agent-fixture`）只用于浏览器测试与本地预览，从不部署。

按生产形态在本地预览（Worker 托管 web 的构建产物，智能体走 `.dev.vars` 里配置的 Trigger.dev 实例）：

```bash
cp apps/api/.dev.vars.example apps/api/.dev.vars
pnpm nx run aiao-model-design-api:serve
```

这种方式下额度密钥要自己配：`.dev.vars` 的 `QUOTA_SECRET` 与智能体环境里的同名变量一致，智能体的 `QUOTA_URL` 指向这个 Worker。

该任务先构建 web，再在 `http://localhost:8788` 启动本地 Worker，与 `nx dev` 用同一个端口，不能同时运行。本地 Worker（`nx dev` 与 `serve` 都是）的出站请求支持 `HTTPS_PROXY`、`HTTP_PROXY` 和 `NO_PROXY`，代理只用于本地开发；`NO_PROXY` 默认含 localhost 与 127.0.0.1，本地 Trigger.dev 不走代理：

```bash
HTTPS_PROXY=http://127.0.0.1:7897 pnpm nx run aiao-model-design-api:serve
```

签发会话返回 `Agent session service is unavailable`（502）表示 Trigger.dev 实例连接失败。`.dev.vars`、`.env.agent`、`infra/trigger/.env`、`infra/trigger/registry/auth.htpasswd`、`.wrangler/` 与 `.trigger/` 不提交。

从旧版升级时，`.dev.vars` 里的 `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL` 已不被 Worker 读取，可以删除：前两项原样移到 `.env.agent`（部署后配置到实例的环境变量），`DEEPSEEK_MODEL="x"` 改写为 `AGENT_MODEL="deepseek:x"`。旧版经 OpenAI 兼容的 Responses 接口（`<DEEPSEEK_BASE_URL>/responses`）调用模型，新版调用 Chat Completions 接口（`<DEEPSEEK_BASE_URL>/chat/completions`）；`DEEPSEEK_BASE_URL` 指向中转服务时，要确认它提供后者。旧目录 `apps/aiao-model-design/` 下的 `.dev.vars` 要移到 `apps/api/`。登录移除后，`SUPABASE_URL`、`SUPABASE_ANON_KEY` 同样不再被读取，可以删除；`nx dev` 以前拉起的本地 Supabase 容器与数据卷（compose 项目名 `aiao-model-design-supabase`）也不再使用，可以自行用 `docker` 清理。

## 部署

### 智能体（自建 Trigger.dev）

实例按 Trigger.dev 官方的 [Docker 自托管文档](https://trigger.dev/docs/self-hosting/docker) 搭建（webapp 与 worker）。自建实例不支持 checkpoint：会话空闲时 run 会一直占着 worker，直到 `turnTimeout`（15 分钟）后退出，下一条消息再由续跑 run 从对象存储的会话快照恢复。

在实例控制台为生产环境配置 `DEEPSEEK_API_KEY`（以及需要时的 `AGENT_MODEL`、`DEEPSEEK_BASE_URL`），加上记账用的 `QUOTA_URL`、`QUOTA_SECRET`（见[用量限额](#用量限额)），然后部署：

```bash
export TRIGGER_PROJECT_REF=proj_xxx
pnpm nx run aiao-model-design-agent:deploy -- --profile self-hosted
```

部署前会先跑 agent 的测试与类型检查。

### 智能体（Trigger.dev Cloud）

不自建实例时用 Trigger.dev Cloud（`https://api.trigger.dev`）。先 `trigger login --profile default` 登录，在项目 **Production** 环境的环境变量里配置 `DEEPSEEK_API_KEY`（以及需要时的 `AGENT_MODEL`、`DEEPSEEK_BASE_URL`）与 `QUOTA_URL`、`QUOTA_SECRET`，再部署：

```bash
export TRIGGER_PROJECT_REF=proj_xxx
pnpm nx run aiao-model-design-agent:deploy -- --profile default
```

`trigger deploy` 不指定环境时部署到 Production。不要在 `--` 后写 `--env`：它与 Nx `run-commands` 自己的 `env` 选项重名，Nx 会报 `Property 'env' does not match the schema`。`AGENT_MODEL` 必须写成 `provider:model`（如 `deepseek:deepseek-flash`），缺少 `provider:` 时每一轮都会在解析模型时抛错。

部署后 `trigger projects list --profile default` 里该项目的 Production 一栏应有版本号，不能是 `Not deployed`：没有部署版本时，会话创建的 run 没有地方执行。

Cloud 上每轮结束后 run 热机 5 分钟，之后挂起；挂起后的下一条消息要先等检查点恢复（2026-12-16 实测约 10 秒）。热机期间按机器计费、占一个并发名额，取舍见 [D-13](requirements/decisions.md#d-13对话提速的取舍)。每次模型调用在 run 的 trace 里是单独的 span（`@ai-sdk/otel`），带首字时间与 token 数，也记录提示词与输出；查一轮慢在哪里，先看 trace。

### Worker（Cloudflare）

同一个 Worker 托管 web 的静态资源、会话签发和用量计数。目前没有登录（见文首说明）。先检查构建和 Worker 打包：

```bash
pnpm nx run aiao-model-design-api:build
```

在自己的 Cloudflare 账号登录并写入三个服务端 secret（`QUOTA_SECRET` 用随机串，至少 16 个字符，例如 `openssl rand -hex 32`，与智能体环境变量里的一致）。`TRIGGER_SECRET_KEY` 必须是**部署了智能体的那个项目的 Production 环境密钥**（实例或 Cloud 控制台的 API keys 页，`tr_prod_` 开头），Cloud 的 `TRIGGER_API_URL` 为 `https://api.trigger.dev`：

```bash
pnpm --dir apps/api exec wrangler login
pnpm --dir apps/api exec wrangler secret put TRIGGER_API_URL
pnpm --dir apps/api exec wrangler secret put TRIGGER_SECRET_KEY
pnpm --dir apps/api exec wrangler secret put QUOTA_SECRET
pnpm nx run aiao-model-design-api:deploy
```

Worker 名称为 `aiao-model-design`。部署后访问 `/health`、`/api/agent/config` 和 `/model-designer/canvas` 验证。不要把真实值写进 `wrangler.jsonc`。之前部署过带登录的版本时，旧的 `SUPABASE_URL`、`SUPABASE_ANON_KEY` 已不再被读取，可以用 `pnpm --dir apps/api exec wrangler secret delete SUPABASE_URL`（及 `SUPABASE_ANON_KEY`）删掉。

不要给线上 Worker 配开发环境密钥（`tr_dev_`）：开发环境的 run 只有本机 `trigger dev` 会话执行，线上用它时会话照常创建、AI 却一直没有反应，十分钟后 run 以 TTL 过期。Worker 只在本机回环地址（`localhost`、`127.0.0.1`）上接受开发环境密钥，其他地址上 `/api/agent/config` 与 `/api/agent/session` 返回 503 并说明原因。

部署后的 AI 冒烟：`/api/agent/config` 返回 `enabled: true`；在设计器里发一条消息（不需要登录），再确认 Production 里出现该会话的 run 且不是 `EXPIRED`：

```bash
pnpm --dir apps/agent exec trigger runs list --profile default --project-ref "$TRIGGER_PROJECT_REF" --env prod --task model-designer
```

### 用量限额

限额都有默认值，要改时写在 `apps/api/wrangler.jsonc` 的 `vars` 里（本地写 `.dev.vars`）。值必须是正整数（百分比不超过 100），配错时 `/api/agent/*` 与 `/api/quota/*` 返回 503 并指出变量名，AI 停用，不按默认值放行。

| Worker 变量                        | 默认值   | 含义                               |
| ---------------------------------- | -------- | ---------------------------------- |
| `LIMIT_NEW_SESSIONS_PER_HOUR`      | 20       | 每个来源每小时新开的会话           |
| `LIMIT_TOKEN_REFRESHES_PER_MINUTE` | 30       | 每个来源每分钟续签已有会话的次数   |
| `LIMIT_SESSION_TURNS`              | 40       | 每个会话的轮数（发送、回答、重试） |
| `LIMIT_SESSION_TOKENS`             | 2000000  | 每个会话的 token（输入加输出）     |
| `LIMIT_DAILY_SESSIONS`             | 200      | 全站每天新开的会话                 |
| `LIMIT_DAILY_TURNS`                | 1000     | 全站每天的轮数                     |
| `LIMIT_DAILY_TOKENS`               | 10000000 | 全站每天的 token                   |
| `LIMIT_SOURCE_DAILY_PERCENT`       | 20       | 每个来源最多占全站每天各项的百分比 |

全站额度与来源份额按 UTC 自然日计，北京时间 08:00 恢复。token 在调用模型前按提示词估算预扣，返回用量后换成真实数字；中途停止的调用不退预扣，已经生成的输出也按估算补记。智能体环境变量 `QUOTA_URL`（Worker 地址）与 `QUOTA_SECRET` 缺一项、或连不上 Worker 时，AI 不回复。计数在 Durable Object 里，首次 `wrangler deploy` 按 `wrangler.jsonc` 的 `migrations` 创建。

第一次上线限额时按这个顺序：Worker 写好 secret 并部署，再配实例环境变量，最后部署智能体。取舍与限额管不到的地方见 [D-17](requirements/decisions.md#d-17登录之前先限流与配额)。

## 验证

```bash
pnpm nx run aiao-model-design:verify
```

`verify` 依次跑完产品的 Nx 门禁：需求结构门禁与夹具测试、脚本单测、四个运行时子项目与 web-e2e 的 lint / typecheck（运行时子项目另跑 test）、web 构建与 Worker 打包、Worker 本地运行时测试（`test-worker`），以及安全门禁（`security-check`：web 构建产物里不能出现服务端密钥），并运行 Web Chromium smoke test。也可以单独跑某一项，比如 `pnpm nx run aiao-model-design-agent:test`。

api、agent 与 model-ops 的测试门槛为语句、分支、函数、行均至少 80%；智能体测试用 `mockChatAgent` 驱动真实的轮次循环，不需要网络或实例。`test-worker` 在 wrangler 本地运行时里验证路由、不需要登录的会话签发、Durable Object 计数与超限提示。Web 当前覆盖率为语句 80.03%、分支 64.33%、函数 77.90%、行 82.93%，分支与函数仍有覆盖率债务。改了实体后用 `pnpm nx run aiao-model-design-web:generate-models` 重新生成模型。

改了 SQL 预览（`apps/web/src/app/model-designer/sql/`）后用 `pnpm nx run aiao-model-design-web:test-sql` 把生成的 SQL 放到 PostgreSQL 上执行。它借用本地 Trigger.dev 栈里的 Postgres，需要 Docker，不在 `verify` 里，CI 的 dev-stack job 会跑。

## 代码来源

- `packages/rxdb-model-designer/src` → `apps/web/src/app/model-designer`：画布、实体编辑、代码与 SQL 预览、AI 会话面板。
- `packages/rxdb-models/entities` → `apps/web/entities`，生成文件位于 `apps/web/src/app/model-designer/models`；`AgentConversation`、`AgentBranch` 为本产品新增。
- `apps/dashboard` → `apps/web/src/app/adapters` 中的 AI 抽屉与网关适配器。

## 拆分说明

本仓库是 pnpm + [Nx](https://nx.dev) 单仓，2026-12-14 从 [aiao-io/rxdb](https://github.com/aiao-io/rxdb) 拆出（rxdb main `2d0224ad2` 加当时未合并的 #273 #275 #285 #286 #287 #288）。原来的产品根 `aiao-model-design/` 已提升为仓库根：应用在 `apps/`，产品私有包在 `packages/`，需求在 `requirements/`。

```bash
nvm use            # Node 26（.nvmrc）
pnpm install
pnpm nx graph
pnpm nx run-many -t lint test build
```

### 从 rxdb 继承的通用门禁

拆分后从 aiao-io/rxdb main（`bc30421`）搬来、按本仓库裁剪的通用基建：

| 内容                               | 在哪                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 怎么跑                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 提交说明 Conventional Commits 检查 | `.github/workflows/pr-title.yml`（job `pr-title`）：PR 标题与 PR 内每个非合并提交的标题；`scripts/commit-lint.mjs` + `scripts/commit-convention.mjs`（type / scope 清单，scope 可省略，冒号后恰好一个 ASCII 空格，与 nx release 的解析一致；例外只有 GitHub 生成的 `Revert "…"`）                                                                                                                                                                                                                                                                                                                                                                  | 响应 PR 的 opened / edited / synchronize / reopened；标题与 SHA 经 `env` 传参 |
| 第三方 action 钉 SHA               | `scripts/audit/workflow-action-pins.mjs`，用 YAML 解析器扫 `.github` 下全部 workflow 与复合 action（step 与 job 级 `uses`、docker 型 action 的 `runs.image`、job 的 `container` 与 `services.*.image`），解析失败或出现 YAML 别名时直接报错；`docker://` 引用与容器镜像必须带 `@sha256` digest                                                                                                                                                                                                                                                                                                                                                     | `pnpm nx run aiao-model-design:audit-action-pins`                             |
| 汇总 `gate` job                    | `ci.yml` 的 `gate` needs 全部 job、`if: always()`；`scripts/ci/workflow-gate.mjs` 用 YAML 解析器校验 needs 与断言覆盖全部 job，解析失败直接报错                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `pnpm nx run aiao-model-design:audit-ci-gate`                                 |
| Nx 项目图校验                      | CI main job 第一步 `pnpm exec nx show projects`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | —                                                                             |
| 以上脚本的单测                     | `scripts/commit-lint.spec.mjs` 等                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `pnpm nx run aiao-model-design:scripts-test`                                  |
| CodeQL / Dependency review         | `.github/workflows/codeql.yml`（actions + javascript-typescript）、`dependency-review.yml`（high 起拦）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | PR 与 main；都不挂在 gate 上                                                  |
| PR 与 issue 模板                   | `.github/PULL_REQUEST_TEMPLATE.md`、`.github/ISSUE_TEMPLATE/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | —                                                                             |
| 需求模板                           | `requirements/` 下四份 `*.template.md`：要齐全、按 `MODEL` 实例化，相对链接按复制后的落点（`stories/<domain>/`、`reviews/<projectKey>/`）解析；需求文档（含模板、frontmatter、代码块）里出现的每一处平台仓库引用（`github.com/aiao-io/aiao`、拆仓来源 `github.com/aiao-io/rxdb` 及其 `raw.githubusercontent.com` 写法）都会被检查，不论写法、也不论 GitHub 是否把它渲染成链接（`scripts/audit/platform-links.mjs` 在原文上逐行扫描，不用解析器）：文件引用必须钉 `scripts/check-requirements.mjs` 为该仓库登记的提交，只放行仓库根、`pull/<N>`（及白名单子页）、`issues/<N>`、`commit/<SHA>`、`actions/runs/<N>`，路径里出现点段即报错，报错带行号 | `requirements-check`                                                          |

为什么同时查 PR 标题和每个提交：仓库同时允许 squash、merge commit 与 rebase merge，squash 的标题设置是 COMMIT_OR_PR_TITLE（PR 只有一个提交时用那个提交的标题），落进 main 的可能是其中任何一条。

仓库设置的现状（维护者待办）：

- **main 还没有分支保护或 ruleset**，`gate` 和 `pr-title` 目前都不是必需检查，CI 红了也能合并。要让这些门禁真正拦住合并，需要把这两个检查都设为必需。

没接进来的：rxdb 的 workspace patch 门禁（`audit:workspace-patches`）。它防的是「补丁不随 npm 包发出，补丁却覆盖了可发布包的运行时依赖」；本仓库没有可发布包（`packages/model-ops` 是 private），唯一的补丁 `typescript@6.0.3` 只作用于本仓库自己的类型检查与构建，补丁效果就在产物里，这道门禁没有可检查的对象。

### 拆分后的已知问题（English）

Resolved on `chore/deps-0.0.29-ci`:

- `@aiao/*` packages that stayed in aiao-io/rxdb are consumed from npm at `0.0.29` (the release cut at the split commit `3e75ddd35`), so the moved code and its dependencies come from the same rxdb revision. Their non-optional peers (`@aiao/rxdb-model`, `@aiao/rxdb-i18n(-angular)`, `@aiao/rxdb-plugin-graph`, `@aiao/code-editor`, `@lucide/angular`, `ngxtension`) are declared explicitly instead of relying on `autoInstallPeers`.
- Toolchain dependencies missing after the split are declared with the versions of rxdb `3e75ddd35`: `@eslint/js`, `angular-eslint`, `@types/node`, `@angular/compiler-cli`, `@angular-devkit/core`, `@angular-devkit/schematics`, `@schematics/angular`, and `@subframe7536/sqlite-wasm` (copied by path in `apps/web/project.json`).
- `pnpm-workspace.yaml` keeps only overrides, build permissions and peer rules for packages that exist in this dependency graph; `eslint.config.mjs` no longer carries rules for other rxdb products.
- Paths into the old monorepo are gone: `styles.scss` imports `@aiao/rxdb-model-angular/tailwind.css`, `generate-models` runs the `@aiao/rxdb-client-generator` bin and formats its output with Prettier (CI fails on drift), and `tsconfig.base.json` no longer maps `packages/rxdb-*`.
- `requirements-check` passes: `capabilities: [rxdb:US-XXX]` is checked against [a mirrored index of rxdb platform stories](requirements/external/README.md), and file links into aiao-io/rxdb point at one of the commits registered in `scripts/check-requirements.mjs`. `scripts/audit/app-requirements.mjs` is now maintained here (it takes the mirrored index instead of scanning rxdb's `requirements/stories`).
- The local Docker dev stack starts from a clean checkout: the Trigger.dev compose files mount `clickhouse/*.xml` and `registry/auth.htpasswd` from `infra/trigger/` where they actually live.
- Nine source comments linked to `requirements/known-defects.md`, a ledger that never existed in aiao-io/rxdb either; the links and ledger numbers were removed and the explanations kept.
- The local Docker stacks are reproducible: every image in `infra/trigger/` (and the `httpd` image used to write the registry htpasswd) is pinned to a full version tag plus digest (the most specific version upstream publishes: three or more segments, or `MAJOR.MINOR` for PostgreSQL, so no `latest` / `lts` channels and no `14` / `26.2` aliases; the only rolling tag is `tecnativa/docker-socket-proxy:3.4`, because upstream publishes no version tags any more; checked by the trigger spec), and the webapp / supervisor tags follow the `trigger.dev` CLI version (`v4.9.10`, checked by `scripts/trigger/trigger-local.spec.mjs`). The supervisor now waits for a healthy webapp, because it reads the worker token the webapp writes on its first start; before, it crash-looped until the token appeared. The webapp likewise waits for healthy Postgres / Redis / ClickHouse, since it runs migrations as soon as it starts, and Postgres creates the `main` database at init, with a healthcheck that runs `SELECT 1` against `main` over TCP. Since Trigger.dev 4.9.10 the stack no longer runs ElectricSQL, because the webapp serves Realtime itself; `trigger-up` removes the old container and drops the replication slot it left in an existing local database, which would otherwise keep Postgres from recycling its WAL.
- `trigger-status` fails unless every container is running, healthy where a healthcheck exists, one-shot services exited with 0, and nothing restarted. `dev-config` no longer swallows errors from the local Trigger.dev credential lookup.
- `nx.json`, `tsconfig.base.json` and `packages/model-ops` no longer carry rxdb-only target defaults, React generators or the `@aiao/source` resolve condition (which made `tsc` read the npm packages' shipped `src/` instead of `dist/*.d.ts`); the unused `react`, `react-dom`, `vue` and `@nx/react` dependencies are gone. `pnpm-workspace.yaml` no longer pins direct dependencies (overrides beat `package.json`, so Dependabot bumps would not take effect); `typescript` stays pinned with its patch and is ignored by Dependabot.
- `.github/dependabot.yml` updates the SHA-pinned actions, the npm dependencies and the digest-pinned images in `infra/trigger` (minor, patch, fourth-segment and digest-only refreshes in one grouped PR; major versions are ignored and done by hand, since stateful images such as Postgres, Redis and MinIO need a data-volume migration). The Trigger.dev webapp / supervisor images, s2 and ClickHouse are excluded there and move together with the npm `trigger` group: `trigger-local.spec.mjs` requires webapp / supervisor to match the CLI version and s2 / ClickHouse to match what upstream's compose pins for that version, so those PRs fail until the images are bumped in the same PR.
- `apps/web-e2e` has a `tsconfig.json` and a `typecheck` target.
- CI runs format, generated-model drift, requirement and script gates, lint / typecheck / test / build, the web bundle secret scan, Playwright e2e (no retries), the API Worker network test, and a smoke test of the local Docker dev stack. `.github/workflows/ci.yml` lists every target that stays out of CI and why.

Later change (2026-12-18): the platform moved from aiao-io/rxdb to [aiao-io/aiao](https://github.com/aiao-io/aiao) and released `0.0.30` with the packages renamed from `@aiao/rxdb*` to `@aiao/rx*` (public API `RxDB` → `AiaoRx`, `rxDB*` → `aiaoRx*`, Angular selectors `rxdb-*` → `rx-*`). This repo now depends on `@aiao/rx*` `0.1.0-rc.1` (upgraded 2027-01-01); `generate-models` runs the `rx-client-generator` bin with `apps/web/rx-models.config.ts`. Platform stories are referenced as `capabilities: [rx:US-XXX]` against a mirror generated from aiao-io/aiao `fcdf6ee` (tag v0.0.33), and the link gate (`scripts/audit/platform-links.mjs`) pins file links per platform repo: aiao-io/aiao links to the commits registered under `PLATFORM_COMMITS.aiao`, historical aiao-io/rxdb links to those under `PLATFORM_COMMITS.rxdb`. The local database name `aiao-model-design` is unchanged; the library upgrades its own system tables on the first `connect()` (system schema 10), after which 0.0.29 builds can no longer open that browser database.

Later change (2026-12-15): login was removed together with the local Supabase stack (`infra/supabase`, `scripts/supabase`, test accounts) — the API is open and unrestricted for now, see [D-12](requirements/decisions.md#d-12去掉登录api-暂不限制). Mentions of Supabase in the items above were dropped accordingly.

Later change (2026-12-23): the bundled Trigger.dev registry is published on `127.0.0.1:8040` for newly generated `infra/trigger/.env` files (`REGISTRY_PUBLISH_PORT`, with `DOCKER_REGISTRY_URL` following it). On macOS the AirPlay Receiver listens on port 5000; Docker can still publish `127.0.0.1:5000` next to it, but `localhost:5000` resolves to IPv6 first and AirPlay answers it with HTTP 403, so `trigger deploy` pushed to the wrong server. `trigger-up` now rejects a local registry URL whose port differs from the published one, and warns when something other than the registry answers. An existing `.env` keeps working on 5000 and is not rewritten, because versions that are already deployed reference `localhost:5000/...` images; to move it, set both values to 8040, run `trigger-up` again and redeploy.

Still open:

- Scripts copied from rxdb no longer track upstream changes: `scripts/audit/requirements-consistency.mjs`, `scripts/e2e-static-server.mjs` (its usage and rebuild hints now name this repo's projects), and from rxdb main `bc30421`: `scripts/commit-lint.mjs` (trimmed: no husky modes, optional scope, only GitHub's `Revert "…"` exempt, exactly one space after the colon), `scripts/commit-convention.mjs` (this repo's type / scope lists, derived from rxdb's `commitizen.mjs`) and `scripts/audit/workflow-action-pins.mjs` (rewritten on a YAML parser; `docker://`, job containers and service images need a digest; YAML aliases are rejected). `scripts/ci/workflow-gate.mjs` and `scripts/audit/rxdb-links.mjs` are new here.
- `main` has no branch protection or ruleset, so neither `gate` nor `pr-title` is a required check and a PR with red CI can still be merged. A maintainer needs to require both checks.
- `@visactor/vtable-editors` (pulled in by `@aiao/rx-model`) ships an ESM entry with extensionless imports that Node cannot load; `apps/web/vite.config.mts` inlines that chain for Vitest. Drop the workaround once the package is fixed upstream.
- `pnpm peers check` reports `@napi-rs/wasm-runtime@1.2.7` paired with `@emnapi/core` / `@emnapi/runtime` `2.0.0-alpha.6`, a transitive pairing inherited unchanged from the rxdb lockfile.
