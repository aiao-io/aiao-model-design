# 外部需求索引

平台故事（`US-XXX`）在 [aiao-io/aiao](https://github.com/aiao-io/aiao) 的根 `requirements/`（0.0.29 及更早在 aiao-io/rxdb）。本仓库故事用 `capabilities: [rx:US-XXX]` 引用平台能力，需求门禁（`pnpm nx run aiao-model-design:requirements-check`）对照本目录的镜像索引校验这些 ID 真实存在。

| 文件                                                 | 内容                                                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [rx-platform-stories.json](rx-platform-stories.json) | aiao-io/aiao 的 0.0.31 发布提交 `595bb8c`（tag v0.0.31）里全部平台故事的 `id`、`title`、`path` 与固定提交 GitHub 链接 |

索引是生成物，不要手改。平台新增或调整了要引用的平台故事时，在 aiao-io/aiao 的本地检出上重新生成：

```bash
node scripts/requirements/sync-rx-platform-stories.mjs --aiao <aiao-io/aiao 本地检出> --commit <sha>
```

换提交后，需求文档里指向平台故事的固定提交链接一并更新，新提交也要登记进 [check-requirements.mjs](../../scripts/check-requirements.mjs) 的 `PLATFORM_COMMITS.aiao`。
