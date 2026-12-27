# 模型设计器路线图

状态见 [status-overview](status-overview.md)，本页不维护第二份状态。整个史诗在同一个分支、同一个 PR 里推进。

## 已完成

下表的故事均有验收证据，详见[验收台账](verification-report.md)。2026-12-15 移除登录（[D-12](decisions.md#d-12去掉登录api-暂不限制)），12 月 16 日完成对话提速并在线上复测（[D-13](decisions.md#d-13对话提速的取舍)）。12 月 20 日在去掉 Supabase 的编排上复验本地开发环境、匿名建模和登录版会话升级。旧登录流程的记录仅供追溯。

| 故事                                                                                                | 完成证据                                                    |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| [MODEL-US-001](stories/platform/MODEL-US-001-application-requirements.md) 应用需求管理              | 需求门禁、故事索引与链接校验通过                            |
| [MODEL-US-002](stories/platform/MODEL-US-002-trigger-session-gateway.md) 会话签发与部署             | 本地自托管 Trigger 栈、真实浏览器经会话流收到回复通过       |
| [MODEL-US-003](stories/platform/MODEL-US-003-product-root.md) 产品工程结构                          | 应用、浏览器测试和共享包按 Nx 边界验证通过                  |
| [MODEL-US-004](stories/platform/MODEL-US-004-local-dev-environment.md) 本地开发环境与开发导航       | 两种密钥、导航、热更新和退出后保留实例均通过实测            |
| [MODEL-US-005](stories/platform/MODEL-US-005-remove-login-open-api.md) 移除登录                     | 匿名会话写入画布、登录版历史对话继续发送通过                |
| [MODEL-US-101](stories/agent/MODEL-US-101-modeling-tools-agent.md) 建模工具与智能体                 | 离线用例与真实模型验证通过                                  |
| [MODEL-US-102](stories/agent/MODEL-US-102-designer-durable-session.md) 设计器接入持久会话           | AI 分支写入、失败提示、续流、跨模型保护、合并与丢弃通过     |
| [MODEL-US-103](stories/agent/MODEL-US-103-manual-edit-readback.md) 手动修改回读                     | 回读差异、改名、丢弃分支和多轮注入通过                      |
| [MODEL-US-104](stories/agent/MODEL-US-104-clarifying-questions.md) 需求澄清提问                     | 提问选项、回填续轮、刷新恢复和重复点击保护通过              |
| [MODEL-US-105](stories/agent/MODEL-US-105-chat-panel-experience.md) AI 对话面板体验                 | 组件、服务、Chromium 与线上自由回答验证通过                 |
| [MODEL-US-106](stories/agent/MODEL-US-106-faster-turns-visible-reasoning.md) 对话提速与思考过程可见 | 组件、服务、真实 Trigger.dev Cloud 与真实 DeepSeek 复测通过 |

正式部署时，按[应用 README](../README.md#部署) 配置生产实例；这属于部署操作，不构成本地需求未完成。

## 待验收

- [MODEL-US-006](stories/platform/MODEL-US-006-usage-limits.md) AI 用量限额：代码与离线验证已完成。部署后还要在 Cloudflare 与真实实例上验证 #8、#9。
- [MODEL-US-107](stories/agent/MODEL-US-107-selection-context.md) 选中的实体随消息发给智能体：代码与离线验证已完成。部署智能体与网页后，还要用真实模型验证 #11。

## 不排期目标

Worker 代理会话流、多标签页协作、后台任务唤醒智能体（如从现有数据库反向建模）见 [future-requirements](future-requirements.md)，具体场景出现后再立故事。
