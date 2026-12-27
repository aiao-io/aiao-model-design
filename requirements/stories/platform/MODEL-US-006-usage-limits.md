---
id: MODEL-US-006
title: AI 用量限额
status: In Review
priority: High
epic: MODEL-EPIC-001
created: 2026-12-27
updated: 2026-12-27
tags: [worker, agent, web, quota]
dependsOn: [MODEL-US-005]
capabilities: []
---

# 用户故事：AI 用量限额

## 作为/我想要/以便

**作为** 部署模型设计器的维护者
**我想要** 在接入统一登录之前，限制 AI 会话的申请速度、单个会话的用量和全站每天的总量
**以便** 没有登录的公开部署不会被随意花掉模型费用（[D-17](../../decisions.md#d-17登录之前先限流与配额)）。

## 范围边界

### In Scope

- Worker：按来源限制新开会话与续签令牌的频率，以及它当天最多占全站额度的比例；Durable Object 记账；智能体用的 `/api/quota/*`。
- 智能体：每一轮开始前记一轮，每次调用模型前预扣估算的 token、之后按真实用量校正，额度不够不调用模型。
- web：按原因用中文说明为什么不能用、什么时候恢复；到时间后重试，发出的是原来那条消息。
- 限额可配置，配错时停用 AI 并指出变量名。

### Out of Scope

- 登录、按用户记账、会话归属。
- 静态资源与洪水请求的防护（Cloudflare 平台层规则）。
- 阻止持会话令牌的一方改写实例上的运行配置：能不能改还没核实（#9），能的话 Worker 与智能体都管不到。

## 验收标准

| #   | 前置条件                       | 操作                       | 预期结果                                                                        | 状态 |
| --- | ------------------------------ | -------------------------- | ------------------------------------------------------------------------------- | ---- |
| 1   | 同一来源                       | 连续申请新会话超过上限     | 返回 429、原因与恢复时间，不调用实例；续签已有会话单独计数，不受影响            | ✅   |
| 2   | 请求带伪造的转发头             | 申请会话                   | 来源只认 `CF-Connecting-IP`；公网请求缺它时返回 503，不放行                     | ✅   |
| 3   | 会话的轮数或 token 到上限      | 继续发消息                 | 智能体不调用模型；改消息里的 `chatId`、用没经 Worker 申请的会话都不能换出新额度 | ✅   |
| 4   | 全站当天额度用完               | 任何人发消息或开新对话     | 得到同样的提示；UTC 次日恢复                                                    | ✅   |
| 5   | 超限                           | 查看 AI 面板               | 中文说明原因与恢复时间，不显示成服务不可用；本地模型与对话记录保留              | ✅   |
| 6   | 限额没配置 / 配错 / 缺记账密钥 | 启动后第一次请求           | 没配置用默认值；配错返回带变量名的错误；智能体问不到额度时不调用模型            | ✅   |
| 7   | wrangler 本地运行时            | 并发记账                   | 不超过上限                                                                      | ✅   |
| 8   | 部署到 Cloudflare 与真实实例   | 发消息直到超限             | 来源地址、Durable Object 迁移、智能体记账与面板提示和离线结论一致（真实环境）   | ⬜   |
| 9   | 真实实例，只有浏览器拿到的令牌 | 改写会话的运行配置后发消息 | 确认能否改机器规格、锁到旧版本；能绕过时定处理办法（真实环境）                  | ⬜   |
| 10  | 默认限额，只有一个来源在用     | 开多个会话，尽量用         | 到全站当天额度的 20% 被拒，单独说明原因；别的来源照常使用                       | ✅   |
| 11  | 模型还没返回用量               | 点停止，再发送，反复多次   | 预扣的 token 不退，已经生成的输出按估算补记；剩下的额度放不下时不再调用模型     | ✅   |
| 12  | 申请会话或续签令牌时被拒       | 恢复后点重试               | 发出的是原来那条消息或回答，不是让上一个问题重答                                | ✅   |
| 13  | 任何人                         | 用超长的 `chatId` 申请会话 | 返回 400，不写入计数存储                                                        | ✅   |

验收证据：#1、#2、#6 见 `apps/api/src/agent-session.spec.ts`；#1、#4 见 `apps/api/src/quota.spec.ts`；#3、#6 见 `apps/agent/src/chat.spec.ts` 的「用量限额」；#5 见面板单测、`apps/web-e2e/src/ai-panel.spec.ts` 与 `apps/api/scripts/test-worker.mjs`（真实浏览器经会话传输收到 429）；#7 见 `test-worker`；#10 见 `quota.spec.ts` 的「每个来源的当天份额」；#11 见 `chat.spec.ts` 的「用量限额」与 `quota.spec.ts` 的「调用模型前预扣 token」；#12 见 `agent-conversation.service.spec.ts` 的「没送到实例的发送」（真实的浏览器传输，实例用假接口顶替）；#13 见 `agent-session.spec.ts`、`router.spec.ts` 与 `test-worker`。

## 技术笔记

账本是纯逻辑 `QuotaLedger`，全部同步；`QuotaStore` 只把调用转给它。智能体在模型外套一层中间件记账，一轮里的每一步都经过；先预扣再调用，是因为中途停止的调用拿不到用量。超限原因在会话流里只能是一段错误文本，编码与解码在 `packages/model-ops/src/limits.ts`。

## 实现文件

- `apps/api/src/quota.ts`、`quota-store.ts`、`quota-api.ts`、`quota-setup.ts`、`client-address.ts` — 账本、Durable Object、记账接口、配置与来源。
- `apps/agent/src/quota.ts` — 记账客户端与模型中间件。
- `apps/web/src/app/model-designer/components/ai/` — 超限提示。
- `apps/web/src/app/model-designer/services/agent-conversation.service.ts` — 没送到的消息重试时重发。
- `scripts/dev/local-quota.mjs` — `nx dev` 的额度密钥。

## References

- [D-17](../../decisions.md#d-17登录之前先限流与配额)
