---
id: MODEL-US-005
title: 移除登录，API 暂不限制访问
status: Done
priority: High
epic: MODEL-EPIC-001
created: 2026-12-15
updated: 2026-12-20
tags: [worker, web, dev-env, auth]
dependsOn: [MODEL-US-002, MODEL-US-102]
capabilities: []
---

# 用户故事：移除登录，API 暂不限制访问

## 作为/我想要/以便

**作为** 模型设计器的用户和维护者
**我想要** 不用登录就能用 AI 建模，Worker 的 API 对所有访问者开放、暂时不做限制
**以便** 先把建模智能体用起来，访问控制留到真正需要时再设计（[D-12](../../decisions.md#d-12去掉登录api-暂不限制)）。

## 范围边界

### In Scope

- Worker：删除 `/bff/auth/*` 与 Supabase 会话校验（`apps/api/src/edge/auth.ts`）；`POST /api/agent/session` 只校验 `chatId` 的格式（`md-` 开头的安全字符），不要求任何凭据；`SUPABASE_URL`、`SUPABASE_ANON_KEY` 不再是 Worker 的绑定；`run_worker_first` 只剩 `/api/*` 与 `/health`；同源写入检查保留，拒绝的响应类型为 `forbidden`。
- web：删除 `login.html`、`login.js`、`login.css`；AI 面板头部没有账号入口，AI 入口没有「未登录」状态与登录引导；`AgentGateway` 只有 `config()` 与 `session(chatId)`，请求不带凭据；`chatId` 由 `md-<用户 ID>-<会话 ID>` 改为 `md-<会话 ID>`；脚本化智能体夹具去掉 `signed-out` 模式；开发代理不再转发 `/bff/**`。
- 本地开发环境：删除只为登录而起的本地 Supabase 栈（`infra/supabase/`、`scripts/supabase/`、测试账号脚本、`supabase-*` 与 `dev-supabase` 目标）；导航页去掉登录页、测试账号与数据库连接；本地 Worker 的 `.dev.vars` 只含 `TRIGGER_*`；CI 的本地栈冒烟、安全门禁与 Dependabot 配置同步去掉 Supabase。
- 文档：[D-12](../../decisions.md#d-12去掉登录api-暂不限制) 记录决策与代价；README 注明 API 目前没有访问控制；受影响的故事（MODEL-US-002、004、102、105）与派生视图改成现状。

### Out of Scope

- 任何形式的访问控制、认证、配额或限流：本故事不做。限流与配额后来由 [MODEL-US-006](MODEL-US-006-usage-limits.md) 补上；谁能用、怎么认证留到需要时再设计，候选方向见 [future-requirements](../../future-requirements.md)。
- 把去掉登录之前创建的会话在实例上的状态搬到新的 `chatId`：`chatId` 变了就是实例上的另一个会话，本故事只要求本地记录仍可查看、可继续发送（#13）。
- 清理已部署 Worker 上遗留的 `SUPABASE_*` secret：它们不再被读取，部署说明里提示可以删除，不属于代码改动。
- 本机 `nx dev` 去掉 Supabase 之后的真实运行：由 [MODEL-US-004](MODEL-US-004-local-dev-environment.md) #6～#9 承担。

## 验收标准

| #   | 前置条件                                                               | 操作                                                                               | 预期结果                                                                                                                                                                                                               | 状态 |
| --- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | Worker 已配置 Trigger.dev；请求不带 cookie、`Authorization` 等任何凭据 | `POST /api/agent/session`，`chatId` 为合法的 `md-<会话 ID>`                        | 200，只返回 `publicAccessToken`；实例只收到 Worker 的密钥，请求自带的 cookie 与 `Authorization` 不转给实例                                                                                                             | ✅   |
| 2   | 同上                                                                   | 请求体不是 JSON、`chatId` 缺失、没有 `md-` 前缀、含非法字符或只有前缀              | 400，不调用实例                                                                                                                                                                                                        | ✅   |
| 3   | 去掉登录之后                                                           | 请求 `/bff/auth/signin`、`/bff/auth/session`、`/bff/auth/signout` 与 `/login.html` | 都不再由 Worker 处理，交给静态资源（单页应用回退，不是登录页）；Worker 的绑定里没有 `SUPABASE_URL`、`SUPABASE_ANON_KEY`                                                                                                | ✅   |
| 4   | 跨站页面或脚本带跨站 `Origin` / `Sec-Fetch-Site: cross-site`           | 向 `/api/agent/session` 发写请求                                                   | 403（类型 `forbidden`），不调用实例；其他 `/api/*` 仍是 404，方法不对仍是 405                                                                                                                                          | ✅   |
| 5   | 本地                                                                   | `aiao-model-design-api:test-worker`：wrangler 本地运行时、出站代理与 Chromium      | 健康检查、配置、旧接口 404、非法 `chatId` 400、无凭据签发 200 通过；`/login.html` 与 `/bff/auth/session` 不再是 Worker 接口；开发代理放行同源、拒绝跨站；真实浏览器不登录就发出第一条消息，Worker 签发令牌（实例为桩） | ✅   |
| 6   | AI 配置可用                                                            | 打开设计器与 AI 面板                                                               | 面板直接可输入，头部没有账号或登录入口；构建产物里没有登录页                                                                                                                                                           | ✅   |
| 7   | Worker 未配置 AI，或网关出错                                           | 打开 AI 面板                                                                       | AI 入口的状态只有连接中、未配置、不可用与旧会话只读：说明原因、不引导登录；不可用时给出原因与重试；输入框禁用                                                                                                          | ✅   |
| 8   | AI 可用                                                                | 新建会话并发送消息                                                                 | 浏览器以 `md-<会话 ID>` 为 `chatId` 向 Worker 申请令牌；`AgentGateway` 只有 `config` 与 `session`，请求不带 `credentials`                                                                                              | ✅   |
| 9   | `build-agent-fixture` 构建                                             | `aiao-model-design-web-e2e:e2e`                                                    | 打开面板就能输入，界面上没有指向登录的链接；夹具的「未配置」模式说明原因、输入框禁用                                                                                                                                   | ✅   |
| 10  | 仓库检出                                                               | 检索 Supabase、登录页、测试账号相关的代码、脚本、compose 与配置                    | `infra/supabase/`、`scripts/supabase/`、测试账号脚本、`supabase-*` 目标与 `login.*` 都不存在；`nx dev` 不依赖它们；本地 Worker 的 `.dev.vars` 只含 `TRIGGER_*`                                                         | ✅   |
| 11  | 本地                                                                   | `aiao-model-design:dev-test` 与 `aiao-model-design:security-test`                  | 通过：准备脚本、导航页渲染与安全门禁不再读取 Supabase 凭据                                                                                                                                                             | ✅   |
| 12  | 自建实例已部署智能体；Worker 是去掉登录之后的构建，没有 `SUPABASE_*`   | 真实浏览器打开设计器，不登录，发送第一条消息                                       | `POST /api/agent/session` 返回 200，会话创建成功，回复从实例的会话流到达，工具产出写进画布的 AI 分支（真实环境）                                                                                                       | ✅   |
| 13  | 浏览器里有去掉登录之前创建的会话（游标里的令牌属于旧 `chatId`）        | 打开它并继续发送                                                                   | 历史消息仍在、可以继续对话；令牌由 Worker 按新的 `md-<会话 ID>` 重新签发，实例上另建会话，智能体看不到旧会话的历史轮次；去掉登录时中途的那一轮不续流（真实环境）                                                       | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- Worker（#1～#4）：`apps/api/src/edge/router.spec.ts`（「不需要登录」「已移除的登录入口」「跨站写入与故障处理」）与 `apps/api/src/agent-session.spec.ts`（`startAgentSession` 的校验与失败分支）。
- Worker 运行时（#3、#5）：`apps/api/scripts/test-worker.mjs`，真实的 wrangler 本地运行时与 Chromium；Trigger.dev 实例是出站代理后面的桩，不是真实实例。
- web（#6～#9）：`__tests__/services/agent-conversation.service.spec.ts`（入口状态、`chatId`）、`adapters/agent-gateway.spec.ts`、`__tests__/components/ai/` 下的面板与空状态用例、`apps/web-e2e/src/ai-panel.spec.ts`（脚本化智能体构建上的 Chromium 用例）。
- 清理与门禁（#10、#11）：仓库检索；`scripts/dev/*.spec.mjs`、`scripts/trigger/*.spec.mjs` 与 `scripts/check-web-secrets.spec.mjs`。
- #12 在本机自建实例的 Production 环境用 Chromium 验证，匿名签发成功，工具新增的实体出现在画布和待合并的 AI 分支。
- #13 在同一浏览器数据目录依次打开登录版和当前构建，使用真实 Worker 与 Trigger.dev Cloud。完成和中途关页的旧轮次都能查看，继续发送时只进入新会话。复验步骤与环境见[验收台账](../../verification-report.md#去掉登录)。

## 技术笔记

- **为什么 `chatId` 不再含用户 ID**：没有用户身份可放。`md-<会话 ID>` 里的会话 ID 来自本地 `AgentConversation.id`（UUID v7），令牌按会话授权，所以会话 ID 现在是唯一把令牌限定到一个会话的东西；这是 D-12 接受的代价，不是实现疏漏。
- **仍然有的保护**：令牌读写仅限一个会话；同源写入检查拒绝浏览器里的跨站页面；Worker 不持有模型密钥，web 构建产物不含服务端密钥（`security-check`）。没有的保护：调用方身份、归属、配额与限流。
- **没有留的接口**：不保留 `AgentGateway` 里的用户相关方法或 Worker 的认证扩展点；将来要加访问控制，按当时的方案设计，不沿用被删掉的 Supabase 链路。
- **旧会话的游标**随本地消息保存。新游标记录所属 `chatId`，旧格式根据 Trigger.dev 令牌的会话 scope 识别缓存归属，签发与授权仍由 Worker 和实例处理。发现会话 ID 已变更时，保留本地历史，未答提问只显示文字，重置事件游标和回读基线。下次发送时按 `md-<会话 ID>` 重新签发。传输只发最新一条消息，智能体没有注册 `hydrateMessages`，新会话收不到旧对话。
- **已部署的 Worker**：重新部署后不再读取 `SUPABASE_URL`、`SUPABASE_ANON_KEY`；旧 secret 可以用 `wrangler secret delete` 清掉。

## 实现文件

- `apps/api/src/edge/router.ts`、`apps/api/src/agent-session.ts` — 路由、同源检查与会话签发；`apps/api/src/edge/auth.ts` 已删除。
- `apps/api/wrangler.jsonc`、`apps/api/.dev.vars.example`、`apps/api/scripts/test-worker.mjs` — `run_worker_first`、环境变量示例与 Worker 运行时测试。
- `apps/web/src/app/adapters/agent-gateway.ts`、`model-designer/interfaces/designer.interface.ts`、`model-designer/services/agent-conversation.service.ts` — 网关、入口状态与 `chatId`。
- `apps/web/src/app/model-designer/components/ai/`、`i18n/` — 面板头部与空状态、翻译。
- `apps/web/src/e2e-fixture/`、`apps/web-e2e/src/ai-panel.spec.ts`、`apps/web/proxy.conf.cjs` — 脚本化智能体、浏览器用例与开发代理。
- `project.json`、`scripts/dev/`、`scripts/check-web-secrets.mjs`、`.github/` — 本地开发环境、安全门禁与 CI。
- `README.md`、`AGENTS.md`、`requirements/` — 部署与本地运行说明、目录约定、决策与故事。

## References

- [PR #20](https://github.com/aiao-io/aiao-model-design/pull/20)
- [D-12](../../decisions.md#d-12去掉登录api-暂不限制)
- [MODEL-US-002](MODEL-US-002-trigger-session-gateway.md)
- [MODEL-US-004](MODEL-US-004-local-dev-environment.md)
- [MODEL-US-102](../agent/MODEL-US-102-designer-durable-session.md)
