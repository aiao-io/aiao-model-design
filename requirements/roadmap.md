# 模型设计器路线图

状态见 [status-overview](status-overview.md)，本页不维护第二份状态。整个史诗在同一个分支、同一个 PR 里推进。

## 当前批次：真实环境复验

2026-12-15 去掉了登录，API 暂不限制访问（[D-12](decisions.md#d-12去掉登录api-暂不限制)）；2026-12-16 按线上测得的耗时做了对话提速（[D-13](decisions.md#d-13对话提速的取舍)）。代码、离线测试与浏览器夹具层的验收已经跟上，剩下的都要真实环境：

| 故事                                                                                                | 待做                                                                                           | 前置                                              |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| [MODEL-US-106](stories/agent/MODEL-US-106-faster-turns-visible-reasoning.md) 对话提速与思考过程可见 | 已完成：AC 全部通过、已部署并在线上复测，2026-12-16 已合并到 main                              | 无                                                |
| [MODEL-US-005](stories/platform/MODEL-US-005-remove-login-open-api.md) 移除登录，API 暂不限制访问   | #12 不登录的真实浏览器 + 真实实例发出第一条消息；#13 去掉登录前创建的本地会话继续发送          | 去掉登录的 Worker 部署到真实实例，或本机 `nx dev` |
| [MODEL-US-004](stories/platform/MODEL-US-004-local-dev-environment.md) 本地开发环境与开发导航       | #6～#9 在去掉 Supabase 的新编排上真实运行 `nx dev`：导航页、热更新、两种密钥的智能体接入、停止 | 本机 Docker 与本地自托管 Trigger.dev              |

## 已完成

离线验收、本机自建 Trigger.dev、真实 DeepSeek 会话和真实 Chromium 全流程在去掉登录之前完成，证据见[验收台账](verification-report.md)；其中经已移除的登录流程进入的部分只作历史记录。MODEL-EPIC-001 的 MODEL-US-001、002、101～106 与 MODEL-EPIC-002 的 MODEL-US-003 已完成。2026-12-14 追加的 [MODEL-US-105](stories/agent/MODEL-US-105-chat-panel-experience.md) 只改 web 的界面与会话服务，浏览器层用脚本化智能体验收（[D-07](decisions.md#d-07验收分层)）。

| 故事                                                                                                | 完成证据                                                    |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| [MODEL-US-002](stories/platform/MODEL-US-002-trigger-session-gateway.md) 会话签发与部署             | 本地自托管 Trigger 栈、真实浏览器经会话流收到回复通过       |
| [MODEL-US-102](stories/agent/MODEL-US-102-designer-durable-session.md) 设计器接入持久会话           | AI 分支写入、刷新续流、合并与丢弃通过                       |
| [MODEL-US-103](stories/agent/MODEL-US-103-manual-edit-readback.md) 手动修改回读                     | 回读差异、改名、丢弃分支和多轮注入通过                      |
| [MODEL-US-104](stories/agent/MODEL-US-104-clarifying-questions.md) 需求澄清提问                     | 提问选项、回填续轮、刷新恢复和重复点击保护通过              |
| [MODEL-US-105](stories/agent/MODEL-US-105-chat-panel-experience.md) AI 对话面板体验                 | 组件与服务单测、脚本化智能体构建上的 Chromium 用例通过      |
| [MODEL-US-106](stories/agent/MODEL-US-106-faster-turns-visible-reasoning.md) 对话提速与思考过程可见 | 组件、服务、真实 Trigger.dev Cloud 与真实 DeepSeek 复测通过 |

正式部署时，按[应用 README](../README.md#部署) 配置生产实例；这属于部署操作，不构成本地需求未完成。

## 不排期目标

Worker 代理会话流、多标签页协作、后台任务唤醒智能体（如从现有数据库反向建模）见 [future-requirements](future-requirements.md)，具体场景出现后再立故事。
