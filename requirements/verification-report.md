# 模型设计器验收台账

结构门禁只检查文档契约；Node 侧测试、应用单测、构建与真实环境分别验收。平台故事的完成状态不作为本应用 AC 的证据。下表的离线结论来自 2026-11-12 在本分支执行的命令（Node 26，命令见[实施清单](plans/agent-harness-tasks.md#验证命令)）。

2026-12-15 去掉了登录，本地 Supabase 一并删除（[D-12](decisions.md#d-12去掉登录api-暂不限制)、[MODEL-US-005](stories/platform/MODEL-US-005-remove-login-open-api.md)）。下文带日期的记录里，经登录、测试账号与 Supabase 的部分属于已移除的流程，只证明当时的行为，不作为去掉登录之后的证据；与登录无关的结论（实例一侧的会话流、智能体、模型、AI 分支）仍然成立。去掉登录之后的验收见[去掉登录](#去掉登录)；旧编排上的本地开发环境真实运行记录已归档到 [local-dev-environment-2026-11-12](plans/local-dev-environment-2026-11-12.md)。

## 离线与本地运行时

| 故事与 AC                  | 验证层级                             | 入口                                                                                                                                                                                                                                            | 当前结论                                                                                                    |
| -------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| MODEL-US-001 #1～4         | 文档 / 夹具                          | `requirements-test`、`requirements-check`；Admin 同名目标                                                                                                                                                                                       | 通过；Admin 原有 42 条门禁用例不变，当前目录仍通过                                                          |
| MODEL-US-002 #1～8         | 模拟 fetch                           | [agent-session.spec.ts](../apps/api/src/agent-session.spec.ts)、[router.spec.ts](../apps/api/src/edge/router.spec.ts)                                                                                                                           | 通过：配置、合法与非法的 `chatId`、会话已关闭、实例故障、跨站写入、旧接口 404                               |
| MODEL-US-002 #3、#4、#8    | 真实 Worker 运行时                   | [test-worker.mjs](../apps/api/scripts/test-worker.mjs)：wrangler 本地运行时，经出站代理访问模拟的 Trigger.dev，Chromium 不登录就发出第一条消息                                                                                                  | 通过                                                                                                        |
| MODEL-US-002 #9            | 类型检查 / 测试 / 打包               | `aiao-model-design-api` 的 `typecheck`、`test`、`build`                                                                                                                                                                                         | 通过：`typecheck`、`test`（覆盖率达到 api 的 80% 门槛）；`build` 由 `verify` 复跑                           |
| MODEL-US-002 #12、#13      | 模拟 fetch                           | [agent-session.spec.ts](../apps/api/src/agent-session.spec.ts)「开发环境密钥」、[router.spec.ts](../apps/api/src/edge/router.spec.ts)：公网地址拒绝开发环境密钥并返回 503，本机回环地址与 `tr_prod_` / `tr_stg_` / `tr_preview_` 密钥不受影响   | 通过；AI 面板显示网关原因见 web 的会话服务与面板单测                                                        |
| MODEL-US-101 #1～10        | 纯函数 / 离线智能体                  | `aiao-model-design-agent:test` 与 `aiao-model-design-model-ops:test`：[chat.spec.ts](../apps/agent/src/chat.spec.ts)（`mockChatAgent` + `MockLanguageModelV4`）、工具、模型解析、私有包测试；各自的 `typecheck`                                 | 通过；agent 6 个文件 52 例（语句 93.07%、分支 82.95%）、model-ops 5 个文件 21 例（语句 98.05%、分支 88.2%） |
| MODEL-US-101 #12           | 离线智能体                           | [client-data.spec.ts](../apps/agent/src/client-data.spec.ts)；[chat.spec.ts](../apps/agent/src/chat.spec.ts) 的「会话预热」：不带 clientData 启动                                                                                               | 通过                                                                                                        |
| MODEL-US-102 #1、#2、#4～7 | 假传输 + 真实 SQLite                 | [agent-conversation.service.spec.ts](../apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts)、[agent-model-store.spec.ts](../apps/web/src/app/model-designer/__tests__/integration/agent-model-store.spec.ts) | 通过                                                                                                        |
| MODEL-US-102 #3            | 假传输                               | 同上：重开时用保存的游标续流、补写漏掉的输出                                                                                                                                                                                                    | 通过；实例侧见下方真实环境                                                                                  |
| MODEL-US-102 #8、#9        | 检索 / lint / 类型检查 / 单测 / 构建 | 旧模块无残留引用；`lint --max-warnings=0`、`typecheck`、`test`、`build`                                                                                                                                                                         | 通过；生产构建无警告，初始包 806.78 kB；Angular 侧 68 个测试文件 647 例                                     |
| MODEL-US-102 #11～13       | 假传输 + 真实 SQLite                 | 会话服务测试（fork 记录、刷新后恢复、缺记录时报错、各类失败显示原因、连按只发一条）；[agent-branch-repository.spec.ts](../apps/web/src/app/model-designer/__tests__/integration/agent-branch-repository.spec.ts)                                | 通过                                                                                                        |
| MODEL-US-103 #1～5         | 假传输 / 离线智能体                  | 会话服务测试（基线、改名、丢弃分支）；[readback.spec.ts](../apps/agent/src/readback.spec.ts) 与智能体测试（注入位置、前缀不变）                                                                                                                 | 通过                                                                                                        |
| MODEL-US-104 #2、#3        | 假传输                               | 会话服务测试：回填后续轮、刷新后仍可作答                                                                                                                                                                                                        | 通过                                                                                                        |
| MODEL-US-104 #1、#4        | 离线智能体 / 映射 / 服务             | 提问让本轮以待回答的工具调用结束；问题映射；准备期间与生成中拒绝重复提交                                                                                                                                                                        | 通过；浏览器侧见下方真实环境                                                                                |
| MODEL-US-003 #1、#2、#9    | 结构 / Nx 项目发现                   | `requirements-check`；`pnpm nx show project` 读出六个项目的 root、sourceRoot、tags 与 targets；`git check-ignore`                                                                                                                               | 通过                                                                                                        |
| MODEL-US-003 #3、#4、#5    | 依赖图 / lint / affected             | `nx graph`：只有 web→model-ops、agent→model-ops 两条产品内依赖；在 model-ops 导入 `@angular/core` 被 `layer:domain` 约束拦下；改 model-ops 时 affected 列出 model-ops、web、agent，改 api 时只列 api                                            | 通过                                                                                                        |
| MODEL-US-003 #6、#7        | 安全门禁 / 聚合门禁                  | [check-web-secrets.spec.mjs](../scripts/check-web-secrets.spec.mjs)；`aiao-model-design:security-check`（含本机 `.dev.vars` 取值比对）；`aiao-model-design:verify`                                                                              | 通过                                                                                                        |

## AI 用量限额

[MODEL-US-006](stories/platform/MODEL-US-006-usage-limits.md)，2026-12-27，Node 26.13.1。没有部署，没有连真实 Trigger.dev 实例或模型。

| AC                   | 验证层级                  | 入口                                                                                          | 结论 |
| -------------------- | ------------------------- | --------------------------------------------------------------------------------------------- | ---- |
| #1～4、#10、#11、#13 | 纯逻辑 / 模拟 fetch       | `aiao-model-design-api:test`、`aiao-model-design-agent:test`（`mockChatAgent`）               | 通过 |
| #5                   | 组件单测 / Chromium       | `aiao-model-design-web:test`、`aiao-model-design-web-e2e:e2e`（脚本化智能体）                 | 通过 |
| #5、#7               | 本地 workerd + 真实浏览器 | `aiao-model-design-api:test-worker`：Durable Object 并发记账、429、面板经真实会话传输显示原因 | 通过 |
| #12                  | 服务单测                  | `aiao-model-design-web:test`：真实的 `TriggerChatTransport`，实例用假接口顶替                 | 通过 |
| #6                   | 模拟 fetch / Node         | api、agent 测试与 `dev-test`                                                                  | 通过 |
| #8、#9               | 真实环境                  | 部署后执行                                                                                    | 未做 |

本机的 Playwright 1.66.1 缺对应版本的 Chromium（下载没有完成），e2e 与 `test-worker` 用的是相邻版本 1259 的 headless shell。

## 真实环境验收（2026-11-12 历史记录）

2026-11-12 在本机执行。实例是按官方 Docker 文档搭的自建 Trigger.dev v4.8.3（webapp 与 worker 同机，端口只绑 127.0.0.1），智能体经 `aiao-model-design-agent:deploy` 部署（产品根目录拆分后从新位置重新部署为 `20261112.2`，下表场景在新结构下全部重跑），生产环境变量配 `AGENT_MODEL=deepseek:deepseek-flash` 与 `.dev.vars` 里的 DeepSeek 中转（新版走 `/chat/completions`，可用）。浏览器是 Chromium，打开验收用的 Worker：真实 Worker 代码、真实实例与模型，只有 Supabase 由模拟服务应答一个验收账号（经出站代理，与当时的 `test-worker` 同一做法）。登录一步已随 D-12 移除，只作历史记录；会话流、智能体与 AI 分支的结论不依赖它。

| AC                  | 场景                                                   | 当前结论                                                                                                                                                     |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MODEL-US-002 #10    | 真实浏览器登录后创建会话并收到回复                     | 会话签发 200，回复从实例的 `/realtime/v1/sessions/<chatId>/out` 到达；当日登录走模拟 Supabase 身份；真实本地账号复核见文末 2026-11-15 记录                   |
| MODEL-US-002 #11    | 按 README 部署智能体                                   | 通过；部署出 1 个任务，run 容器能加载配置并执行                                                                                                              |
| MODEL-US-101 #11    | 真实 DeepSeek 建电商订单模型，关系成对、校验无问题     | 通过；26 s，工具 `add_entities` → `link_entities` → `add_index`×3 → `validate_model`，4 个实体、3 对关系，回放 ops 后独立检查成对与校验均无问题              |
| MODEL-US-102 #3     | 生成中刷新页面，实例从保存的游标重放、ops 不重复不遗漏 | 通过；出流中刷新（已完成 2 个工具），重开后从游标续流补完其余工具；刷新后才到达的索引出现在合并后 main 的 SQL 里；实体不重复，再刷新一次也没有残留的 AI 分支 |
| MODEL-US-102 #10    | 真实浏览器生成模型并合并 AI 分支                       | 通过；第一个写入工具完成时画布即出现实体，其余工具逐个完成；合并前后画布上的实体卡片（字段、关系）与连线逐项一致                                             |
| MODEL-US-102 #11    | AI 分支未合并就刷新                                    | 通过；刷新后恢复合并入口，后续写入接着原分支，合并后回到 main                                                                                                |
| MODEL-US-104 #1、#4 | 浏览器里显示问题与选项，作答后与生成中选项禁用         | 通过；智能体给出 3 个选项，作答前没有实体也没有 AI 分支；点选后 46 ms 内禁用，强制再点一次，实例只收到一次回答                                               |
| MODEL-US-003 #8     | 拆分后从新位置部署并重跑上述场景                       | 通过；`20261112.2` 部署成功，电商订单建模、生成并合并、中途刷新续流与提问作答在新结构下全部通过                                                              |

验收过程中修掉的问题（离线测试覆盖不到，均已补测试）：

1. `trigger.config.ts` 读不到 `TRIGGER_PROJECT_REF` 就抛错，而部署镜像里的索引进程只拿到实例上配置的环境变量，部署必然失败。改为放占位值，项目 ref 交给 CLI 覆盖（MODEL-US-002 #11）。
2. SDK 在 Worker 建会话触发的预热 run 上也按 schema 解析 clientData，必填的 schema 让预热直接失败。改为整体可缺省，每一轮仍要求有快照（MODEL-US-101 #12）。
3. 数据库的检出分支会持久化，刷新后仍停在 AI 分支上，但会话服务的分支状态只在内存里：合并入口消失，续流写入还会在 AI 分支上再 fork 一层。改为 fork 时写 `AgentBranch` 记录、启动时恢复（MODEL-US-102 #11）。
4. 点下选项到真正发出请求之间不算忙，连点会重复回填。改为发送、回答、重试从调用起就算忙（MODEL-US-102 #13、MODEL-US-104 #4）。

本机搭实例时的几处绕法只因为实例跑在本机 Docker Desktop 上，部署到有公网域名的服务器时不需要：`API_ORIGIN` 设为 `http://host.docker.internal:8030`，让 run 容器与宿主机上的 CLI 用同一个地址（CLI 进程靠一个只改 DNS 解析的预加载模块）；本地构建时让 CLI 把 `host.docker.internal` 指向 127.0.0.1，并加 `--local-build --network host`；buildx 构建器经 Docker Desktop 的代理拉镜像。

## 本地开发环境

MODEL-US-004 按去掉 Supabase 之后的编排验收（[D-12](decisions.md#d-12去掉登录api-暂不限制)）。#1～#5 由 Node 测试覆盖，#6～#9 于 2026-12-20 在本机 Docker Desktop、Node 26 和 Chromium 上复验通过，#10 于 2026-12-23 验证。旧编排（含本地 Supabase 与测试账号）上的真实运行记录归档在 [local-dev-environment-2026-11-12](plans/local-dev-environment-2026-11-12.md)，不作为这四条的证据。

| 故事与 AC        | 验证层级           | 入口                                                                                                                                                                                                        | 当前结论                                                                                                                                                                                             |
| ---------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MODEL-US-004 #1  | Node 测试          | [check-ports.spec.mjs](../scripts/dev/check-ports.spec.mjs)                                                                                                                                                 | 通过：占用端口时报出服务名与地址，占用者仍在监听                                                                                                                                                     |
| MODEL-US-004 #2  | Node 测试 / 检索   | [prepare-dev.spec.mjs](../scripts/dev/prepare-dev.spec.mjs)、[services.spec.mjs](../scripts/dev/services.spec.mjs)；检索仓库里的 Supabase 目录、账号脚本与 `supabase-*` 目标                                | 通过：本地 Worker 的 `.dev.vars` 只含 `TRIGGER_*`，`dev` 与 `dev-config` 不依赖 Supabase，仓库里没有 Supabase 栈与测试账号                                                                           |
| MODEL-US-004 #3  | Node 测试          | [prepare-dev.spec.mjs](../scripts/dev/prepare-dev.spec.mjs)                                                                                                                                                 | 通过：生成的密钥与导航页权限 600、被 git 忽略；导航页不含 Trigger.dev 密钥                                                                                                                           |
| MODEL-US-004 #4  | Node 测试          | [agent-environment.spec.mjs](../scripts/dev/agent-environment.spec.mjs)、[local-agent-config.spec.mjs](../scripts/dev/local-agent-config.spec.mjs)、[agent-dev.spec.mjs](../scripts/dev/agent-dev.spec.mjs) | 通过：密钥类型决定接入方式，配置不完整或无效时明确报错                                                                                                                                               |
| MODEL-US-004 #5  | Node 测试          | [open-dashboard.spec.mjs](../scripts/dev/open-dashboard.spec.mjs)                                                                                                                                           | 通过：`AIAO_DEV_OPEN=false` 时不打开浏览器                                                                                                                                                           |
| MODEL-US-004 #6  | Chromium           | `pnpm nx dev aiao-model-design`，打开 Worker 根路径                                                                                                                                                         | 通过。设计器、配置、Trigger.dev 三个入口均可达，320、375、390、1280 像素宽均无横向滚动。AI 可输入。临时修改并还原 Web 入口，页面两次自动重载                                                         |
| MODEL-US-004 #7  | 本地 Production    | 使用本机实例地址与生产环境密钥重启 `nx dev`                                                                                                                                                                 | 通过。导航页显示已部署版本和实例地址，Worker 签发会话并收到回复，详见 [MODEL-US-005 #12](#去掉登录)                                                                                                  |
| MODEL-US-004 #8  | 本地 Development   | 从唯一的开发环境恢复配置，运行 `nx dev`                                                                                                                                                                     | 通过。`dev-agent` 连上本机实例，显示 `Local worker ready`，版本 `20261219.1`，任务 `model-designer`                                                                                                  |
| MODEL-US-004 #9  | 终端 / Docker      | 开发和生产密钥模式各运行一次，Ctrl-C 后检查监听端口、容器和项目                                                                                                                                             | 通过。生产密钥模式显式启用 `NX_TUI=true`，可见 Web、Worker、智能体与 Trigger.dev 任务。两轮退出后 4400、8788 均释放，10 个常驻容器和项目数据保留                                                     |
| MODEL-US-004 #10 | Node 测试 / Docker | [trigger-local.spec.mjs](../scripts/trigger/trigger-local.spec.mjs)；2026-12-23 在 macOS、Docker 29.9.3 上执行 `trigger-up`、`docker login` 与 `docker push localhost:8040/…`                               | 通过。10 个常驻容器健康，webapp 与 supervisor 的 registry 地址都是 `localhost:8040`，探测镜像推送成功；同一台机器上 `localhost:5000` 由隔空播放应答 HTTP 403，应答检查能识别出来。没有重新部署智能体 |

## AI 对话面板

2026-12-14 在本分支执行（Node 26）。浏览器层跑在 web 的 `build-agent-fixture` 构建上：网关与会话传输换成脚本化智能体，工具产出照常写进本地 RxDB 的 AI 分支（[D-07](decisions.md#d-07验收分层)）。这一层证明界面与会话服务、AI 分支的接线，不涉及智能体与模型。

| 故事与 AC               | 验证层级                  | 入口                                                                                                                                                                                                                                                                                             | 当前结论                                                                                                                       |
| ----------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| MODEL-US-105 #1、#2、#6 | 假传输 / 映射             | [agent-conversation.service.spec.ts](../apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts)、[agent-messages.spec.ts](../apps/web/src/app/model-designer/services/agent-messages.spec.ts)：首条消息建会话并命名、不可用时不建、新对话不建空记录、自由回答回填 | 通过                                                                                                                           |
| MODEL-US-105 #3～#11    | 组件（真实渲染）          | [components/ai/](../apps/web/src/app/model-designer/__tests__/components/ai/ai-chat-panel.component.spec.ts) 下 10 个组件用例、[ai-drawer.component.spec.ts](../apps/web/src/app/adapters/ai-drawer.component.spec.ts)、工具栏与快捷键用例、翻译键一致性                                         | 通过                                                                                                                           |
| MODEL-US-105 #1～#12    | Chromium + 脚本化智能体   | [ai-panel.spec.ts](../apps/web-e2e/src/ai-panel.spec.ts)：新对话与建议、按顺序的回复与操作组、自由回答、失败重试、丢弃确认与合并结果、对话记录与删除确认、入口不可用的原因                                                                                                                       | 2026-12-14 的记录：与生产构建冒烟一起 7 例通过；`--repeat-each=2` 14 例通过；去掉登录后用例有增减，复跑见[去掉登录](#去掉登录) |
| MODEL-US-105 #13        | lint / 类型 / 单测 / 构建 | web 的 `lint`、`typecheck`、`test`、生产构建与 `build-agent-fixture`；生产产物检索脚本化智能体标识                                                                                                                                                                                               | 通过；0 警告；72 个文件 713 例；生产产物里没有 `md-agent-fixture`，fixture 产物里有                                            |

走查与验证中修掉的问题（改版前同样存在）：

1. 存在 AI 分支时一轮失败没有任何提示：重试按钮只在 `idle` 时出现，而有 AI 分支时状态是 `previewing`；失败原因（`chat.error`）从来不显示。
2. Markdown 正文的列表、段落样式从未生效：正文经 `innerHTML` 插入，不带组件的样式作用域属性，仿真封装下选择器匹配不上。
3. 在 AI 输入框里按 ⌘/Ctrl+Z 会撤销模型：设计器在 document 上监听撤销快捷键，没有排除输入框。
4. 「滚动到底部」的平滑滚动被紧随其后的一次瞬时滚动盖掉：自动滚动的 effect 追踪了跟随状态。
5. 一条助手消息的正文合并后放在工具卡片之前，提问作答后的续轮内容排在问题卡片之前，本轮总结要往上翻。

### 自由回答与真实模型（2026-12-20）

Chromium 使用独立的空白浏览器数据目录打开线上设计器，不登录发送订单与商品的建模请求。Worker 签发会话返回 200，Trigger.dev Cloud 的会话流返回 `ask_user`，询问直接多对多还是经过订单明细。在输入框回答「经明细，请在明细实体上添加数量 quantity 和折扣 discount 字段。」后，同一会话继续生成，用户消息仍只有一条。面板显示 3 项新增，重开后在画布确认 `Order`、`Product`、`OrderItem`，明细里有整数 `quantity`、数字 `discount` 和指向订单、商品的两条关系。此轮使用线上已部署的智能体，未合并测试模型。

## 去掉登录

2026-12-15 完成离线与本地运行时验证（Node 26）。2026-12-20 使用独立的 Chromium 数据目录复验 #12、#13，未替换公网部署。

| 故事与 AC                       | 验证层级                                   | 入口                                                                                                                                                                                                                                                                                                                                           | 当前结论                                                                                                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MODEL-US-005 #1～#4             | 模拟 fetch                                 | [router.spec.ts](../apps/api/src/edge/router.spec.ts)、[agent-session.spec.ts](../apps/api/src/agent-session.spec.ts)：`pnpm nx run aiao-model-design-api:test`                                                                                                                                                                                | 通过：无凭据签发、请求自带的 cookie 与 `Authorization` 不转给实例、非法 `chatId` 400、登录入口不再由 Worker 处理、跨站写入 403（类型 `forbidden`）                                                                                                                                |
| MODEL-US-005 #3、#5             | 真实 Worker 运行时                         | [test-worker.mjs](../apps/api/scripts/test-worker.mjs)：`pnpm nx run aiao-model-design-api:test-worker`；wrangler 本地运行时、出站代理与 Chromium，Trigger.dev 实例是桩                                                                                                                                                                        | 通过：`/login.html`、`/bff/auth/session` 不再是 Worker 接口，无凭据签发 200，开发代理放行同源、拒绝跨站，真实浏览器不登录就发出第一条消息                                                                                                                                         |
| MODEL-US-005 #6～#8             | 组件 / 服务 / 网关                         | [agent-conversation.service.spec.ts](../apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts)、[agent-gateway.spec.ts](../apps/web/src/app/adapters/agent-gateway.spec.ts)、[components/ai/](../apps/web/src/app/model-designer/__tests__/components/ai/ai-chat-panel.component.spec.ts) 下的面板与空状态用例 | 通过：入口状态只有连接中、未配置、不可用与旧会话只读；`chatId` 为 `md-<会话 ID>`；网关不带凭据；面板头部没有账号入口                                                                                                                                                              |
| MODEL-US-005 #9                 | Chromium + 脚本化智能体                    | [ai-panel.spec.ts](../apps/web-e2e/src/ai-panel.spec.ts)：`pnpm nx run aiao-model-design-web-e2e:e2e`                                                                                                                                                                                                                                          | 通过：打开面板就能输入、没有指向登录的链接；夹具的「未配置」模式说明原因、输入框禁用                                                                                                                                                                                              |
| MODEL-US-005 #10、#11           | 检索 / Node 测试                           | 检索 Supabase、登录页与测试账号；`pnpm nx run aiao-model-design:dev-test`、`pnpm nx run aiao-model-design:security-test`                                                                                                                                                                                                                       | 通过：Supabase 栈、账号脚本、`supabase-*` 目标与 `login.*` 都已不存在；准备脚本、导航页渲染与安全门禁不再涉及 Supabase 凭据                                                                                                                                                       |
| MODEL-US-005 #1、#3、#4（线上） | 线上 Worker + Trigger.dev Cloud，无浏览器  | 2026-12-15 把去掉登录的 Worker 部署到 Cloudflare（版本 `c591ea8c-ab57-4b85-a501-11a0405b0a82`）后，对 `https://aiao-model-design.aiao.io` 做 curl 冒烟                                                                                                                                                                                         | 通过：`/health` 200；`/api/agent/config` 启用且不是 503；不带任何凭据的 `POST /api/agent/session` 返回 200 与令牌；跨站写入 403（`forbidden`）；非法 `chatId` 400；`/bff/auth/session` 与 `/login.html` 不再是登录接口或页面。冒烟只建了一个 `md-deploy-smoke-…` 会话，没有发消息 |
| MODEL-US-005 #12                | 本机自建实例 + Chromium                    | 在本地 Production 部署 `20261219.5`，经 `nx dev` 打开空白设计器，不登录请求新增 `LibraryBook`                                                                                                                                                                                                                                                  | 通过。签发、会话输入与输出流均返回 200，任务进入 `EXECUTING`，随后成功结束。画布出现 `LibraryBook`，AI 分支显示 `+1` 且可合并                                                                                                                                                     |
| MODEL-US-005 #13                | 线上 Worker + Trigger.dev Cloud + Chromium | 同一浏览器数据目录先使用登录版构建，再换当前生产构建，各测一次已完成的旧对话和中途关页的对话                                                                                                                                                                                                                                                   | 通过。历史仍可见，打开时不连接旧流。发送后 Worker 按新 ID 签发 200，输入与输出流均正常，新会话无法回答旧会话中的代号                                                                                                                                                              |

### 环境与复现（2026-12-20）

- #12 使用 Docker Desktop 上的 Trigger.dev 和本机 Ollama 的 Qwen3 8B，经兼容接口调用。为使任务容器访问宿主机，实例 API、S2 和对象存储地址使用 `host.docker.internal`。这轮验证会话和画布写入，DeepSeek 的独立验收记录见上文。
- #13 在独立 Chromium 环境中切换静态资源。先从 `864249f` 构建登录版前端，只对已移除的 `/bff/auth/session` 提供合成用户身份。Worker 签发和会话读写均访问真实服务。让模型记住「蓝鲸」，一组收到回复后关页，另一组等输入写入成功、仍显示「思考中」时关页。两组分别在原浏览器目录换用当前前端，打开旧会话后询问代号。
- 修复前，旧令牌访问新会话返回 403，重新签发后仍带着旧事件 ID 等待，超过 100 秒没有发出新消息。修复后打开历史时没有发出续流请求。发送时 `chatId` 从 `md-<用户 ID>-<会话 ID>` 变为 `md-<会话 ID>`，两次均收到不知道代号的回复。[服务回归](../apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts)还覆盖旧提问和免登录版同会话续流。

### 自建实例空闲后的续聊（2026-12-20）

在 #12 的浏览器会话中，首轮回复后约 20 分钟任务变为 `COMPLETED_SUCCESSFULLY`。重开后仍在原 AI 分支。询问模型中已有的实体，原会话输入流返回 200，实例启动新任务。发送到浏览器确认收到包含 `LibraryBook` 的新回复约 38 秒，待合并计数仍为 `+1`。这是本机一次端到端观测，包含任务启动和模型推理时间。

## 对话提速与思考过程

2026-12-16。先在线上量出一轮对话的时间花在哪里（部署前的基线），再按 [D-13](decisions.md#d-13对话提速的取舍) 做 [MODEL-US-106](stories/agent/MODEL-US-106-faster-turns-visible-reasoning.md) 的改动。

**基线的测法**：线上是 Worker `aiao-model-design.aiao.workers.dev` 加 Trigger.dev Cloud 项目 `test`（`proj_ileswxbjqspiwsjvtqor`）的 Production，智能体版本 `20261213.1`（`@trigger.dev/sdk` 4.8.3）。读了线上 run 的 trace（`retrieveRunTrace`）和会话的输入、输出流记录（`/realtime/v1/sessions/<chatId>/{in,out}/records`，每条记录带服务端时间戳）；又从本机经系统代理（与浏览器同一条路）向线上发了两组探测消息，会话是 `md-perf-probe-20261215162117` 与 `md-perf-probe-20261215162317`。

12/15 23:59 真实的一轮（「用户和用户地址的模型」，模型里已有 4 个实体），消息到达 Trigger.dev 记为 0：

| 阶段                                            | 用时   |
| ----------------------------------------------- | ------ |
| 收到消息 → 模型开始输出                         | 0.85s  |
| 第 1 步：思考 3257 字（界面只显示「思考中…」）  | 3.48s  |
| 第 1 步：生成 add_entities 的参数（1.6KB）      | 1.13s  |
| 第 2 步 link_entities、第 3 步 validate_model   | 0.87s  |
| 第 4 步：最终回复 635 字                        | 1.87s  |
| 步与步之间的等待，共 3 次（工具执行与下次首字） | 1.37s  |
| 回复结束 → 本轮结束（写会话快照）               | 0.59s  |
| **合计**                                        | 10.16s |

探测（本机经代理，从开始请求算到收到第一条输出）：

| 场景                     | 发出到第一个字 | 说明                                                                                                               |
| ------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------ |
| 新对话的第一条消息       | 4.1～4.8s      | 经 Worker 建会话 1.1s，第一次追加消息 1.4～2.4s（到 api.trigger.dev 的新连接）；run 冷启动 2.5～3.2s，与前两步重叠 |
| 上一轮结束后 45 秒内续聊 | 0.4～0.8s      | run 还没挂起                                                                                                       |
| 上一轮结束后 3 分钟续聊  | 10.5s          | run 已挂起，trace 里 `wait.forToken()` 在消息到达约 10s 后才结束；12/13 一次真实对话的同类续聊是 10.9s             |

输出流一轮约 250KB（1829 条记录，每个 token 一条）。本机经代理下载 0.5～1.3s，直连 api.trigger.dev 要 15～30s；浏览器如果直连，回复会明显拖后。

**改动的验收**（离线与浏览器夹具层，Node 26）：

| 故事与 AC           | 验证层级                   | 入口                                                                                                                                                                                                                                                                                                                                               | 当前结论                                                                                                                                                                                      |
| ------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MODEL-US-106 #1、#2 | 映射 / 组件（真实渲染）    | [agent-messages.spec.ts](../apps/web/src/app/model-designer/services/agent-messages.spec.ts)、[ai-reasoning.component.spec.ts](../apps/web/src/app/model-designer/__tests__/components/ai/ai-reasoning.component.spec.ts)、[ai-message.component.spec.ts](../apps/web/src/app/model-designer/__tests__/components/ai/ai-message.component.spec.ts) | 通过：思考块按顺序、相邻合并、打断工具分组；生成时展开、结束收起、用户的选择优先；思考进行中不另显示进度行；复制不含思考                                                                      |
| MODEL-US-106 #3     | Chromium + 脚本化智能体    | [ai-panel.spec.ts](../apps/web-e2e/src/ai-panel.spec.ts)：`pnpm nx run aiao-model-design-web-e2e:e2e`                                                                                                                                                                                                                                              | 通过：与生产构建冒烟一起 8 例；另用 Playwright 截图看过生成中（展开、实时更新）与结束后（收起、可展开）的样子                                                                                 |
| MODEL-US-106 #4～#6 | Node 测试（mockChatAgent） | [tools.spec.ts](../apps/agent/src/tools/tools.spec.ts)、[chat.spec.ts](../apps/agent/src/chat.spec.ts)、[definition.spec.ts](../apps/agent/src/definition.spec.ts)：`pnpm nx run aiao-model-design-agent:test`                                                                                                                                     | 通过：新问题附在工具结果末尾并回到模型，原有问题不重复；提示词不再以 validate_model 收尾；OpenTelemetry 集成只注册一次                                                                        |
| MODEL-US-106 #10    | lint / 类型 / 单测 / 构建  | `pnpm nx run aiao-model-design:verify`                                                                                                                                                                                                                                                                                                             | 通过：25 个依赖任务全部通过，含需求门禁、全部项目的 lint 与类型检查、agent 58 例、web 73 个文件 718 例、model-ops 59 例、api 21 例、web 构建与 Worker 打包、密钥扫描、test-worker 与 e2e 8 例 |
| MODEL-US-106 #7～#9 | 线上                       | 部署后按上面的方法复测，见下方「部署后复测」                                                                                                                                                                                                                                                                                                       | 通过                                                                                                                                                                                          |

**部署**（2026-12-16 01:18～01:19（UTC+8），用户确认后执行；部署时改动来自 `ac41fb6`，之后由 [PR #8](https://github.com/aiao-io/aiao-model-design/pull/8) 合入 `main`，对应提交为 `e22d40e`）：

| 对象                        | 命令                                                                                                            | 结果                                                                                                                                                                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 智能体（Trigger.dev Cloud） | `TRIGGER_PROJECT_REF=proj_ileswxbjqspiwsjvtqor pnpm nx run aiao-model-design-agent:deploy -- --profile default` | 先跑 agent 的测试与类型检查；部署 `20261215.1`（部署 `idisjax3`），替换 `20261213.1`。回退：`trigger promote 20261213.1`。已挂起的旧会话仍跑旧版本，直到 run 结束                                                                                      |
| Worker 与 Web（Cloudflare） | `pnpm nx run aiao-model-design-api:deploy`                                                                      | 版本 `d1074ec5-4c79-43a8-8a8b-26785881d2d9` 100% 发布，替换 `c591ea8c-ab57-4b85-a501-11a0405b0a82`（回退：`wrangler rollback`）。`aiao-model-design.aiao.workers.dev` 与 `aiao-model-design.aiao.io` 都返回新的 `main-UQNOUJ2R.js`，含「思考过程」文案 |

**部署后复测**（与基线同样的方法，本机经代理；会话 `md-perf-after-20261215171922`、`md-perf-after-20261215172022`，预热会话 `md-perf-preload-20261215171922`、`md-perf-preload-20261215172022`）：

| 故事与 AC       | 测什么                 | 结果                                                                                                                                                                                                                                                                                                                     |
| --------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MODEL-US-106 #7 | run trace              | 通过：每轮有 `invoke_agent deepseek-flash`，下面每一步一个 `chat deepseek-flash` span 和每次工具执行的 `execute_tool <工具名>` span；span 上有 `gen_ai.client.operation.time_to_first_chunk`（这一轮三步分别 0.49s、0.85s、0.49s）、耗时与 token 数（含命中缓存的输入 token）。整轮的 token 合计记在 `chat turn` span 上 |
| MODEL-US-106 #8 | 续聊与预热             | 通过：上一轮结束 3 分钟后续聊，发出到第一条输出 0.60s（部署前 10.5s）；trace 里这 3 分钟一直是 `idle`，没有进入 `wait.forToken()`。只建会话不发消息的预热 run 热机 30.00s 后进入 `wait.forToken()` 挂起                                                                                                                  |
| MODEL-US-106 #9 | 真实 DeepSeek 建模一轮 | 通过：空模型上「用户和用户地址的模型」：add_entities → link_entities 与 add_index（同一步并行）→ 回复，3 次模型调用（基线 4 次），没有收尾的 validate_model。从智能体开始处理到本轮结束 7.3s（基线 9.5s）；第一步思考 1811 字、2.8s。基线那一轮的模型里已有 4 个实体，上下文更长，两者不完全等价                         |

复测中另外看到的两点，都与本次改动无关：带 12/15 快照（已有 `Customer`）发同一句话时，模型改为先用 ask_user 问「用户」和 `Customer` 的关系，符合提示词对需求分叉的要求；那一轮 DeepSeek 第一次给 ask_user 的参数 JSON 末尾多了 `]}`，SDK 把解析错误还给模型，模型下一步重发成功。

## 选中的实体作为上下文

| 故事与 AC            | 验证层级                   | 入口                                                                                                                                                                                                                                                     | 当前结论                                                                     |
| -------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| MODEL-US-107 #1～#3  | 组件（真实渲染）           | [ai-chat-panel.component.spec.ts](../apps/web/src/app/model-designer/__tests__/components/ai/ai-chat-panel.component.spec.ts)、[ai-composer.component.spec.ts](../apps/web/src/app/model-designer/__tests__/components/ai/ai-composer.component.spec.ts) | 通过：显示、逐个去掉、焦点去向；空格、Delete、Backspace 不传给画布           |
| MODEL-US-107 #4～#6  | 假传输 / 纯函数            | [agent-conversation.service.spec.ts](../apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts)、[selection.spec.ts](../packages/model-ops/src/selection.spec.ts)                                                         | 通过：只发仍在模型里的 ID、没有选中时数据不变、重试与回答沿用原消息          |
| MODEL-US-107 #8、#9  | Node 测试（mockChatAgent） | [chat.spec.ts](../apps/agent/src/chat.spec.ts)、[readback.spec.ts](../apps/agent/src/readback.spec.ts)、[outline.spec.ts](../packages/model-ops/src/outline.spec.ts)、[inline-text.spec.ts](../packages/model-ops/src/inline-text.spec.ts)               | 通过：名称取自本轮快照；换行与结束标签写进名称、显示名等字段后，块的结构不变 |
| MODEL-US-107 #7、#10 | Chromium + 脚本化智能体    | [ai-panel.spec.ts](../apps/web-e2e/src/ai-panel.spec.ts)：`pnpm nx run aiao-model-design-web-e2e:e2e`                                                                                                                                                    | 通过：键盘去掉、改名后发送、刷新后对话记录仍标出                             |
| MODEL-US-107 #11     | 线上 + 真实 DeepSeek       | 部署智能体与网页后，在设计器里选中实体发送                                                                                                                                                                                                               | 未验证：还没有部署                                                           |

## 隐藏生成代码入口

2026-12-16，按 [D-14](decisions.md#d-14生成代码入口暂时隐藏) 去掉工具栏上「生成代码」的两个入口，代码生成本身保留；代码在 `next` 分支的 `c23373e`。

| 验证层级         | 入口                                                                                                                                                                                     | 结论                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 组件（真实渲染） | [designer-toolbar.component.spec.ts](../apps/web/src/app/model-designer/__tests__/components/designer-toolbar.component.spec.ts)                                                         | 通过：桌面工具栏与窄屏「更多」菜单都没有「生成代码」，「生成 SQL」两处都在；web 73 个文件 719 例 |
| Chromium         | `pnpm nx run aiao-model-design-web-e2e:e2e`；另用 Playwright 截了桌面与窄屏的工具栏                                                                                                      | 通过：8 例                                                                                       |
| 线上             | `pnpm nx run aiao-model-design-api:deploy`，Worker 版本 `c8541de9-932e-4532-9245-affc7d0564cc`（替换 `d1074ec5-…`）；再用 Chromium 经代理打开 `aiao-model-design.aiao.io` 与 workers.dev | 通过：两个地址都是新的 `main-BFI4X2BX.js`，按钮里没有「生成代码」，「生成 SQL」两处都在          |

## 评审与回归（2026-12-20）

[PR #20](https://github.com/aiao-io/aiao-model-design/pull/20) 的 `pnpm nx run aiao-model-design:verify --parallel=1` 通过。Web 73 个测试文件共 724 例通过，Chromium 9 例通过。

- [写入失败的处理](reviews/aiao-model-design-web/RV-01a27116803f7977bc96eec5e89957b5-ai-output-marked-applied-after-write-failure.md)经服务、SQLite 和操作卡片复核。失败的调用单独保存，重新打开仍能看到未写入的原因。相同调用不会重放，用户可基于当前模型重新发起操作。
- [跨模型写入保护](reviews/aiao-model-design-web/RV-01a2711b6e2d733296e4a1800a6f081f-ai-branch-cross-model-write.md)经 Chromium 验证。待合并时切换和新建模型均被拦截，合并后可以切回原模型。

## 验收边界

- 自建实例的 `turnTimeout` 配置为 15 分钟。上面的实测包括运行时等待时间，未单独量化空闲资源消耗或任务恢复耗时。
- Web 覆盖率：2026-12-20 的结果为语句 90.53%、分支 83.94%、函数 87.72%、行 92.22%，已高于仓库 80% 门槛（2026-11-21 时分支 64.33%、函数 77.90%）；`designer.component.ts`、AI 抽屉等容器仍主要靠浏览器用例覆盖。

## 2026-11-15 复核

本节与下一节里的登录、本地 GoTrue 与测试账号属于已移除的流程，只作历史记录。

- 执行 `pnpm nx run aiao-model-design:verify --output-style=stream` 通过：产品门禁及 66 个依赖任务全部通过，包含需求门禁、model-ops / agent / web / api 的 lint、typecheck、test、构建、Worker 运行时测试与 web 构建产物密钥扫描。
- 通过 `pnpm nx dev aiao-model-design --output-style=stream` 启动本地环境；使用本地 GoTrue 中已确认邮箱的 `designer@aiao.test` 在真实 Chromium 页面登录，`POST /bff/auth/signin` 返回 200，随后设计器加载成功并完成 `GET /bff/auth/session` 与 `GET /api/agent/config`。
- 当时的复核使用了未接入本地自托管实例的 Worker 配置，因此只确认了真实本地账号登录链路和本地 worker 启动链路；该次记录不覆盖后续的本地自托管验收。
- 同日修复本地 Trigger 开发会话启动参数：移除当前 `trigger.dev` CLI 4.8.x 不支持的安装向导参数，并显式传入 `--project-ref`；`aiao-model-design:dev-test` 30/30 通过。真实 `trigger dev` 进程仍需 `.dev.vars` 中的有效 `tr_dev_*` 密钥和实例地址才能启动。
- 使用临时合法格式的开发 key、已有 Trigger CLI profile 和项目 ref 做本地探测，`nx dev aiao-model-design` 同时达到 Trigger `Local worker ready`、Web `http://localhost:4400/` 与 Worker 开发导航 `http://127.0.0.1:8788/`；未发送 AI 消息，探测结束后恢复原 `.dev.vars`。

## 2026-11-15 本地自托管 Trigger 复核

登录与测试账号的部分属于已移除的流程（见上一节说明）；实例一侧的会话创建、会话流与画布写入不依赖它。

- `pnpm nx run aiao-model-design:trigger-up --output-style=stream` 已真实启动官方 Docker 自托管栈；`trigger-status` 显示 webapp、supervisor、Postgres、Redis、Electric、ClickHouse、MinIO、registry、s2-lite 与 Docker socket proxy 均运行，webapp 健康检查返回 HTTP 200。
- 本地控制台已创建组织、`model-design` 项目和 Development API key；`aiao-model-design:dev-agent` 通过本地 `self-hosted` profile 启动，日志显示 `Local worker ready`，注册任务为 `model-designer`。
- 本地 API 真实运行验证：`GET /api/agent/config` 返回 `enabled: true`、本地 API 地址与 `model-designer`；用本地 Supabase 的 `designer@aiao.test` 登录后，`POST /api/agent/session` 返回 200 和真实 `publicAccessToken`。这条验证经过真实 GoTrue、Worker 与本地 Trigger.dev `/api/v1/sessions`，不是模拟 fetch。
- `s2-lite` 已发布到 `0.0.0.0:8050`，webapp 使用宿主机可达的 `REALTIME_STREAMS_S2_ENDPOINT`；宿主机和 webapp 容器访问该 endpoint 均得到 HTTP 404，证明网络连通。旧的 `http://s2/v1` 与 `http://minio:9000` 本地配置会在启动时迁移；用户自定义 S2 endpoint 会保留。
- `pnpm nx run aiao-model-design:dev-test --output-style=stream` 通过，当前 **37/37**；覆盖 Trigger 凭据初始化、endpoint 迁移、自定义 endpoint 保留、新版 `tr_dev_sk_` 密钥格式和本地项目 ref 自动读取。
- 使用真实本地账号在真实 Chromium 中发送“创建一个 Customer 实体，包含 email 属性，然后校验模型。”：Trigger 会话创建成功，回复经本地自托管实例的 S2 会话流到达；画布新增 `Customer`，包含 `email` 属性，AI 同时执行模型校验并报告原有 5 个占位实体的问题。对应 run 为 `run_cmwhgavcg00013go1hiuam3u3`，它在回复后继续等待下一轮会话消息，符合持久会话设计；日志中没有 S2 DNS、MinIO provider 或 snapshot 上传错误。
- 上述真实浏览器证据补齐 MODEL-US-002 #10，并解除 MODEL-US-102、MODEL-US-103、MODEL-US-104 的硬依赖阻塞；四条 story 的所有 AC 均有证据，状态更新为 `Done`。未提交任何本地密钥。

## 2026-11-21 Web smoke 复核

- 执行 `pnpm nx run aiao-model-design-web-e2e:e2e --output-style=stream` 通过。测试使用 Web 生产构建产物和 Chromium，验证设计器入口、创建实体、刷新后从 IndexedDB 恢复实体，以及切换到表格视图。
- `aiao-model-design:verify` 已接入 `aiao-model-design-web-e2e:e2e`，后续产品聚合门禁会自动执行这条浏览器 smoke test。
- 当前 Web 单元测试为 66 个测试文件、627 个测试；覆盖率为语句 80.03%、分支 64.33%、函数 77.90%、行 82.93%。本轮补充了表格记录构建、单元格变更、表格列定义、画布同步、表格 Shell 与设计器状态服务测试，产品门禁已通过，分支与函数覆盖率债务仍待继续收敛。

## 2026-12-13 线上 AI 无法执行：复盘与修复

线上设计器（`aiao-model-design.aiao.io`）的画布、表格与登录都正常，登录后 AI 建模却没有任何回应。排查在 Trigger.dev Cloud（项目 `test`，`proj_ileswxbjqspiwsjvtqor`）与 Cloudflare 上做：

- `GET /api/agent/config` 返回 `enabled: true`、`apiUrl: https://api.trigger.dev`，Worker 的 `TRIGGER_SECRET_KEY` 等 secret 都在，所以界面上看不出任何异常。
- Development 环境有 3 条 `model-designer` run，标签是设计器的会话，全部 `EXPIRED`（`Run expired because the TTL (10m) was reached`），没有版本也没有开始时间；Production 没有任何 run，项目的 Production 一栏是 `Not deployed`。
- Production 环境变量里 `AGENT_MODEL=deepseek-v4-flash`：缺少 `provider:` 前缀，`resolveModel` 会抛「模型规格应写成 provider:model」。

三处叠在一起：Worker 配的是 **Development** 环境密钥，会话创建的 run 只在开发环境排队，等不到本机的 `trigger dev`；Production 从没部署过智能体；就算换成 Production 密钥，第一轮也会因为模型规格错误而失败。

处理（线上，2026-12-13 12:31～12:35（UTC+8），本机 `default` profile 与 wrangler 登录态）：

| 步骤                                                                                                   | 结果                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trigger env set AGENT_MODEL deepseek:deepseek-flash --env prod`                                       | 旧值 `deepseek-v4-flash` 已换掉                                                                                                                            |
| `pnpm nx run aiao-model-design-agent:deploy -- --profile default`                                      | 部署 `20261213.1`（node-24），Production 不再是 `Not deployed`                                                                                             |
| Worker 的 `TRIGGER_SECRET_KEY` 换成该项目 Production 环境密钥（`wrangler secret put`，值不落盘不回显） | 新 Worker 版本 `212564ff-…` 已 100% 发布；`/api/agent/config` 仍返回 `enabled: true`                                                                       |
| 冒烟：用 Production 密钥按 Worker 的方式建会话，再用 `TriggerChatTransport` 发一轮建模请求             | 会话 201、`pendingVersion=false`；run 在 Production 以 `20261213.1` 执行，`add_entities`、`validate_model` 输出与助手回复到达，一轮 6.8 s；冒烟 run 已取消 |

当时未覆盖线上设计器发消息的浏览器复核。去掉登录后补测了[线上自由回答](#自由回答与真实模型2026-12-20)与[自建实例的匿名建模](#去掉登录)。

代码侧同步补了两处，防止同类问题再无声出现（MODEL-US-002 #12、#13）：公网上的 Worker 配了 `tr_dev_` 开发环境密钥时，`/api/agent/config` 与 `/api/agent/session` 返回 503 并说明原因，只有本机回环地址允许开发环境密钥；README 补了 Trigger.dev Cloud 的部署步骤，并注明：经 Nx 部署时不能在 `--` 后写 `--env`（与 `run-commands` 自己的 `env` 选项重名，报 `Property 'env' does not match the schema`），`trigger deploy` 默认就是 Production。守卫随 PR 合并后需要重新部署 Worker 才在线上生效。
