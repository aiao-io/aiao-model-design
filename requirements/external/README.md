# 外部需求索引

平台故事（`US-XXX`）留在 [aiao-io/rxdb](https://github.com/aiao-io/rxdb) 的根 `requirements/`。本仓库故事用 `capabilities: [rxdb:US-XXX]` 引用平台能力，需求门禁（`pnpm nx run aiao-model-design:requirements-check`）对照本目录的镜像索引校验这些 ID 真实存在。

| 文件                                                     | 内容                                                                                                  |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [rxdb-platform-stories.json](rxdb-platform-stories.json) | rxdb 拆仓提交 `3e75ddd35`（0.0.29 发布）里全部平台故事的 `id`、`title`、`path` 与固定提交 GitHub 链接 |

索引是生成物，不要手改。rxdb 新增或调整了要引用的平台故事时，在 aiao-io/rxdb 的本地检出上重新生成：

```bash
node scripts/requirements/sync-rxdb-platform-stories.mjs --rxdb <aiao-io/rxdb 本地检出> --commit <sha>
```

换提交后，需求文档里指向 rxdb 的固定提交链接一并更新，新提交也要登记进 [check-requirements.mjs](../../scripts/check-requirements.mjs) 的 `RXDB_COMMITS`。
