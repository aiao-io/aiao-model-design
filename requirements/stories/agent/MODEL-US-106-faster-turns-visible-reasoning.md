---
id: MODEL-US-106
title: 对话提速与思考过程可见
status: Done
priority: High
epic: MODEL-EPIC-001
created: 2026-12-16
updated: 2026-12-16
tags: [agent, designer, performance, observability]
dependsOn: [MODEL-US-101, MODEL-US-105]
capabilities: []
---

# 用户故事：对话提速与思考过程可见

## 作为/我想要/以便

**作为** 用 AI 建模的设计器用户
**我想要** 看到模型此刻在想什么，隔几分钟再追问时也不用先干等十秒
**以便** 一轮对话不再长时间只显示「思考中…」，续聊和建模都更快。

现状（2026-12-16 在线上测得：Trigger.dev Cloud 项目 `test`，智能体版本 `20261213.1`；方法与数据见[验收台账](../../verification-report.md#对话提速与思考过程)）：

- 模型的思考内容一直随会话流发到浏览器（12/15 的一轮「用户和用户地址的模型」，第一步思考 3257 字、3.5 秒），但面板的消息映射把 `reasoning` 片段丢掉了，这段时间只显示「思考中…」。
- 每轮结束后 run 只热机 30 秒（SDK 默认），之后在 Cloud 上挂起。隔 3 分钟再发消息，要先等检查点恢复：发出到第一个字 10.5 秒（12/13 一次真实对话是 10.9 秒）；45 秒内续聊只要 0.4～0.8 秒。
- 一轮建模串行调用 4～6 次模型，每次从发请求到出第一个字约 0.5～0.8 秒；提示词要求收尾时再调一次 validate_model，多一次往返。
- 线上 trace 里整轮模型调用只有一个 `sessions.pipe()`，看不出每一步的耗时，这次只能靠会话流记录的时间戳还原。

## 范围边界

### In Scope

- web：助手消息按发生顺序显示思考块，生成时展开并实时更新，结束后收起、可展开；复制不含思考。脚本化智能体的「博客」脚本先思考。
- agent：修改类工具成功后对整个模型再校验一次，把这次修改带来的新问题附在结果末尾；提示词去掉收尾的 validate_model 步骤，validate_model 留给用户要求检查模型时用。
- agent：每轮结束后热机 5 分钟（`idleTimeoutInSeconds: 300`），Worker 建会话时触发的预热 run 仍只热机 30 秒（`preloadIdleTimeoutInSeconds: 30`），取舍见 [D-13](../../decisions.md#d-13对话提速的取舍)。
- agent：注册 `@ai-sdk/otel`，每次模型调用在 run trace 里成为单独的 span。
- 部署到线上后，按同样的方法复测并记入验收台账。

### Out of Scope

- 降低思考强度（`reasoningEffort`）、新对话预热（输入框获得焦点时就建会话）：有质量或成本取舍，2026-12-16 用户选择暂不做，见 D-13。
- 显示思考用时：UI 消息里没有时间戳，刷新后无法还原。
- 会话流的体积：一轮约 250KB（每个 token 一条记录），经代理下载 0.5～1.3 秒，直连 api.trigger.dev 要 15～30 秒。这是浏览器到 Trigger.dev 的网络路径问题，不在本故事处理。

## 验收标准

| #   | 前置条件                                       | 操作                                         | 预期结果                                                                                                                              | 状态 |
| --- | ---------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 模型先思考再输出，本轮进行中                   | 观察助手消息                                 | 思考按发生顺序显示为单独的块：生成时展开、实时更新、标题为「思考中…」，不另显示进度行；思考夹在两次工具调用之间时，操作组分成前后两组 | ✅   |
| 2   | 本轮结束，或打开带思考的历史对话               | 查看助手消息                                 | 思考块收起成一行「思考过程」，点开看全文；用户展开或收起过的块按用户的选择；复制只复制正文                                            | ✅   |
| 3   | `build-agent-fixture` 构建，「博客」脚本先思考 | 运行 `aiao-model-design-web-e2e:e2e`         | Chromium 里思考块排在正文之前，本轮结束后收起，点开显示思考内容；其余 AI 面板用例照常通过                                             | ✅   |
| 4   | 智能体的修改通过了逐项校验                     | 这次修改让模型出现新问题（如没有属性的实体） | 工具结果末尾列出这些新问题，模型在同一轮的下一步看到；修改前就有的问题（包括用户留下的）不重复报告；没有新问题时结果不变              | ✅   |
| 5   | 智能体定义                                     | 解析 `model-designer.md`                     | 建模顺序不再以 validate_model 收尾，提示词写明新问题要当场修；validate_model 仍在工具清单里                                           | ✅   |
| 6   | 智能体装了 `@ai-sdk/otel`                      | 加载智能体并跑一轮                           | 加载时注册一次 OpenTelemetry 集成，run 启动时 SDK 不再重复注册                                                                        | ✅   |
| 7   | 部署到 Trigger.dev Cloud                       | 发一轮建模请求                               | run trace 里每次模型调用都有单独的 span，带首字时间与 token 数                                                                        | ✅   |
| 8   | 部署到 Trigger.dev Cloud，一轮已结束           | 3 分钟后发下一条消息；另建一个会话不发消息   | 续聊从发出到第一个字不超过 1 秒（部署前 10.5 秒）；不发消息的预热 run 30 秒后挂起                                                     | ✅   |
| 9   | 部署到 Trigger.dev Cloud，真实 DeepSeek        | 新对话提一个建模需求                         | 收尾不再单独调用 validate_model；本轮的模型调用次数与各阶段耗时记入验收台账，和部署前那一轮（4 次调用、10.2 秒）对比                  | ✅   |
| 10  | web、agent                                     | 运行 lint、typecheck、test、web 构建与 e2e   | 全部通过                                                                                                                              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- #1、#2：`apps/web/src/app/model-designer/services/agent-messages.spec.ts`（思考块的合并、分组、流式标记与当前动作）、`__tests__/components/ai/ai-reasoning.component.spec.ts`（生成时展开、结束后收起、用户的选择优先、按原文显示）、`__tests__/components/ai/ai-message.component.spec.ts`（块的顺序、思考进行中不显示进度行）。
- #3：`apps/web-e2e/src/ai-panel.spec.ts` 的第一个用例。
- #4：`apps/agent/src/tools/tools.spec.ts`「修改后的整体校验」、`apps/agent/src/chat.spec.ts`（新问题随工具结果回到模型）。
- #5：`apps/agent/src/definition.spec.ts`。#6：`apps/agent/src/chat.spec.ts`「模型调用的 trace」。
- #7～#9：2026-12-16 部署智能体 `20261215.1` 与 Worker 后在线上复测通过：trace 里每次模型调用一个 span（带首字时间与 token 数）；3 分钟后续聊首字 0.60 秒；预热 run 30 秒后挂起；真实 DeepSeek 建模一轮 3 次模型调用、没有收尾校验。数据见[验收台账](../../verification-report.md#对话提速与思考过程)。
- #10：命令与结果见[验收台账](../../verification-report.md#对话提速与思考过程)。
- 实现已随 [PR #8](https://github.com/aiao-io/aiao-model-design/pull/8) 合入 `main`，10 条 AC 均有对应证据。

## 技术笔记

- **思考块**：`toChatItems` 把 `reasoning` 片段收成 `{ kind: 'reasoning', text, streaming }`，相邻的合成一段，空白片段跳过。`streaming` 只在本轮仍在进行、且片段处于 `streaming` 时为真，停止或中断的轮次不会一直显示思考中。思考是独立的块，会打断工具调用的分组，块的顺序与实际发生的顺序一致。当前动作：最后一个有内容的片段是正在输出的正文或思考时为空（块本身就是进度）；刚开始、还没有字的思考仍算「思考中」。
- **`lib-ai-reasoning`**：用户没点过时展开与否跟着 `streaming` 走；生成时内容区用 `flex-col-reverse`，滚动停在最新一行；按原文显示，不渲染 Markdown。
- **新问题**：`commit()` 在 `applyOps` 成功后，对修改前、后的草稿各跑一次 `validateModel`，只把修改后新出现的问题附在 summary 末尾。模型经 `toModelOutput` 看到，界面展开操作组时也能看到。
- **热机**：`idleTimeoutInSeconds` 300、`preloadIdleTimeoutInSeconds` 30，`turnTimeout` 仍为 15 分钟。Cloud 上 run 热机期间按机器计费、占一个并发名额；自建实例没有 checkpoint，run 本来就一直占着 worker，不受影响。
- **trace**：`chat.ts` 在模块加载时 `registerTelemetry(new OpenTelemetry())`。静态导入才能把 `@ai-sdk/otel` 打进部署包（SDK 自己的自动注册是运行时动态导入）；SDK 在 run 启动时发现已注册，不再注册第二次。span 会记录提示词与输出（含模型快照），只存在本项目的 Trigger.dev 里。

## 实现文件

- `apps/web/src/app/model-designer/services/agent-messages.ts` — 思考块与当前动作。
- `apps/web/src/app/model-designer/components/ai/ai-reasoning.component.ts`、`ai-message.component.ts`、`ai-chat.types.ts` — 思考块的显示。
- `apps/web/src/app/model-designer/i18n/` — `reasoning` 文案。
- `apps/web/src/e2e-fixture/scripted-agent.ts` — 脚本化智能体的思考片段；收尾不再调用校验。
- `apps/agent/src/tools/support.ts`、`apps/agent/src/tools/validate-model.ts`、`apps/agent/src/model-designer.md` — 修改后的整体校验与提示词。
- `apps/agent/src/chat.ts`、`apps/agent/package.json` — 热机时长与 `@ai-sdk/otel`。

## References

- [MODEL-US-101](MODEL-US-101-modeling-tools-agent.md)、[MODEL-US-105](MODEL-US-105-chat-panel-experience.md)
- [D-04](../../decisions.md#d-04结构约束放在工具里)、[D-07](../../decisions.md#d-07验收分层)、[D-13](../../decisions.md#d-13对话提速的取舍)
