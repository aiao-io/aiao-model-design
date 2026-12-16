# 模型设计器状态总览

真相源为各 story 的 YAML `status`，应用能力不继承平台故事的状态。

## 状态汇总

| 状态           | 数量 |
| -------------- | ---- |
| ✅ Done        | 8    |
| 🚧 In Progress | 3    |
| 👀 In Review   | 0    |
| 📝 Backlog     | 0    |
| 🚫 Blocked     | 0    |
| **合计**       | 11   |

## 进行中（3 条）

- [MODEL-US-106 对话提速与思考过程可见](stories/agent/MODEL-US-106-faster-turns-visible-reasoning.md)：10 条 AC 都有证据，2026-12-16 已部署（智能体 `20261215.1`、Worker `d1074ec5-…`）并在线上复测通过；代码已提交到 `next`，合并到 main 后标为 Done。
- [MODEL-US-005 移除登录，API 暂不限制访问](stories/platform/MODEL-US-005-remove-login-open-api.md)：离线与浏览器夹具层的 AC 已有证据；不登录的真实浏览器 + 真实实例（#12）与去掉登录前创建的会话（#13）待真实环境验收。
- [MODEL-US-004 本地开发环境与开发导航](stories/platform/MODEL-US-004-local-dev-environment.md)：去掉本地 Supabase 改了 `nx dev` 的编排，真实运行（#6～#9）待在新编排上复跑；#1～#5 的 Node 测试已有证据。

## 待评审（0 条）

无。

## 按 Epic 索引

### MODEL-EPIC-001 持久建模智能体

- ✅ [MODEL-US-001 应用需求管理与结构门禁](stories/platform/MODEL-US-001-application-requirements.md)
- ✅ [MODEL-US-002 Trigger.dev 会话签发与自建部署](stories/platform/MODEL-US-002-trigger-session-gateway.md)
- ✅ [MODEL-US-101 结构化建模工具与智能体定义](stories/agent/MODEL-US-101-modeling-tools-agent.md)
- ✅ [MODEL-US-102 设计器接入持久会话](stories/agent/MODEL-US-102-designer-durable-session.md)
- ✅ [MODEL-US-103 手动修改回读](stories/agent/MODEL-US-103-manual-edit-readback.md)
- ✅ [MODEL-US-104 需求澄清提问](stories/agent/MODEL-US-104-clarifying-questions.md)
- ✅ [MODEL-US-105 AI 对话面板体验](stories/agent/MODEL-US-105-chat-panel-experience.md)
- 🚧 [MODEL-US-005 移除登录，API 暂不限制访问](stories/platform/MODEL-US-005-remove-login-open-api.md)
- 🚧 [MODEL-US-106 对话提速与思考过程可见](stories/agent/MODEL-US-106-faster-turns-visible-reasoning.md)

### MODEL-EPIC-002 产品工程结构

- ✅ [MODEL-US-003 产品根目录与多应用拆分](stories/platform/MODEL-US-003-product-root.md)
- 🚧 [MODEL-US-004 本地开发环境与开发导航](stories/platform/MODEL-US-004-local-dev-environment.md)
