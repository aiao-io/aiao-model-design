<!-- PR 标题和 PR 里每个提交的标题都可能落进 main，都要符合 Conventional Commits（pr-title 检查会查），例如 `feat(web): 画布支持框选`，冒号后恰好一个空格。 -->

## 改了什么

<!-- 改动内容与要解决的问题。 -->

## 关联故事

<!-- 列出 MODEL-US-XXX 故事与相关 issue。故事编号不是 issue 编号，不要写 `Closes #MODEL-US-101`。 -->

## 类型

- [ ] 🐛 修复
- [ ] ✨ 新功能
- [ ] 💥 不兼容变更
- [ ] 📖 文档 / 需求
- [ ] 🧹 重构 / 构建 / CI

## 验证

- [ ] 先写了失败的测试，再写实现。
- [ ] `pnpm nx run aiao-model-design:verify` 通过（需求门禁、脚本单测、lint / typecheck / test / build、test-worker、e2e）。
- [ ] `pnpm nx format:check --all` 通过。
- [ ] 改了 `apps/web/entities` 时跑了 `pnpm nx run aiao-model-design-web:generate-models` 并提交生成物。
- [ ] 改了需求时更新了故事 YAML 与派生视图，`pnpm nx run aiao-model-design:requirements-check` 通过。
- [ ] 改了 `infra/` 或 `scripts/dev` 时在本机跑过 `supabase-up` / `trigger-up` 与对应的 `-status`（CI 的 dev-stack job 也会跑）。

## 不兼容变更说明

<!-- 有不兼容变更时写清影响与迁移方式（例如本地数据、Worker 接口、智能体工具契约）。 -->
