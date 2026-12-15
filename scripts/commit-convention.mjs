/**
 * scripts/commit-convention.mjs
 *
 * 提交与 PR 标题的 type / scope 清单，由 commit-lint.mjs 读取。按本仓库裁剪自 aiao-io/rxdb 的
 * scripts/commitizen.mjs：scope 换成本仓库的 Nx 项目与常用领域，不再有 rxdb 的包名。
 */

export default {
  // prettier-ignore
  types: [
    { value: 'feat',     name: 'feat:     ✨ 新功能' },
    { value: 'fix',      name: 'fix:      🐛 修复错误' },
    { value: 'docs',     name: 'docs:     📖 文档（含 requirements/）' },
    { value: 'refactor', name: 'refactor: ♻️ 不改行为的重构' },
    { value: 'cleanup',  name: 'cleanup:  🧹 代码清理' },
    { value: 'perf',     name: 'perf:     ⚡ 性能' },
    { value: 'test',     name: 'test:     ✅ 测试' },
    { value: 'build',    name: 'build:    📦 构建与依赖配置' },
    { value: 'ci',       name: 'ci:       🤖 CI 与仓库自动化' },
    { value: 'chore',    name: 'chore:    🔨 其他杂活' }
  ],
  // prettier-ignore
  scopes: [
    { value: 'aiao-model-design', name: 'aiao-model-design: 产品根项目（需求门禁、开发栈、verify）' },
    { value: 'web',               name: 'web:               apps/web（aiao-model-design-web）' },
    { value: 'web-e2e',           name: 'web-e2e:           apps/web-e2e' },
    { value: 'api',               name: 'api:               apps/api（Cloudflare Worker）' },
    { value: 'agent',             name: 'agent:             apps/agent（Trigger.dev 智能体）' },
    { value: 'model-ops',         name: 'model-ops:         packages/model-ops' },
    { value: 'requirements',      name: 'requirements:      requirements/ 与需求门禁' },
    { value: 'dev',               name: 'dev:               本地开发栈（infra/、scripts/dev 等）' },
    { value: 'infra',             name: 'infra:             infra/ 下的 Docker 栈' },
    { value: 'deps',              name: 'deps:              依赖升级' },
    { value: 'ci',                name: 'ci:                .github/ 与 CI 脚本' },
    { value: 'release',           name: 'release:           发布与部署' }
  ]
};
