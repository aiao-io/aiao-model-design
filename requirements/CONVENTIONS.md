# 应用级约定（Conventions）

沿用平台仓库 aiao-io/aiao 根的 [CONVENTIONS](https://github.com/aiao-io/aiao/blob/555ccb5a68171c8db7c1cc2ae2eb78eb41c8a996/requirements/CONVENTIONS.md) 与[需求管理说明](https://github.com/aiao-io/aiao/blob/555ccb5a68171c8db7c1cc2ae2eb78eb41c8a996/requirements/README.md)，本文件只定义模型设计器的增量规则。目录结构来自 [app-template](https://github.com/aiao-io/aiao/blob/555ccb5a68171c8db7c1cc2ae2eb78eb41c8a996/requirements/app-template/README.md)。本目录是产品根（即本仓库根）的需求目录：按[治理办法](application-governance.md)的多应用结构，web、api、agent 三个应用与私有包共用 `MODEL` 前缀；只属于一个子应用的行为，在故事的范围或实现文件里标明归属。

## 文档类型与编号段

| 类型          | ID 与文件名                            | 目录                                               |
| ------------- | -------------------------------------- | -------------------------------------------------- |
| 用户故事      | `MODEL-US-XXX-description.md`          | `stories/<domain>/`                                |
| 史诗          | `MODEL-EPIC-XXX.md`                    | `epics/`                                           |
| Review        | `RV-<uuid>.md`，状态沿用 平台根规范    | `reviews/<projectKey>/`；`reviews/` 顶层只放旧记录 |
| Code scanning | `CS-XXX-描述.md`，编号对应 GitHub 告警 | `code-scanning/`                                   |

| 领域        | 编号段            | 范围                                 |
| ----------- | ----------------- | ------------------------------------ |
| `platform/` | MODEL-US-001～099 | 应用治理、会话签发、部署与工程基线   |
| `agent/`    | MODEL-US-101～199 | 建模智能体、工具、会话接入与人机协作 |

新增领域时再分配编号段，不预建没有故事的目录。

## 命名规范

文件名与上表的 ID 一致，不使用字母后缀的子故事。大故事在正文内分交付阶段；计划、调研与验收记录放 `plans/`；辅助文件不带 story frontmatter，不计入状态统计。

## 状态定义

故事五态 `Backlog` / `In Progress` / `In Review` / `Done` / `Blocked` 与平台根一致，YAML 是唯一真相源。`Done` 表示已合并，且当前承诺的 AC 都有同层证据。需要真实 Trigger.dev 实例或真实模型才能关闭的 AC，在拿到真实环境证据前保持 ⚠️ 或 ⬜，所属故事不能标 `Done`。

Epic 使用 `Backlog` / `In Progress` / `Done`。Review 使用 平台根规范的状态；Code scanning 使用 `Open` / `Resolved` / `Dismissed`，真相源为 GitHub。

## 工作流

1. 从 [story.template.md](stories/story.template.md) 创建故事，填写 frontmatter、范围、连续编号的 AC 与实现入口。
2. 应用内的硬依赖写 `dependsOn: [MODEL-US-101]`，平台能力写 `capabilities: [rx:US-301]`，没有依赖写空数组。平台故事的状态不能代替本应用的验收。
3. 改故事后同步 Epic、状态总览、路线图、能力矩阵和验收台账，并更新 `updated`。
4. 运行应用结构门禁与相关代码验证。当前承诺的 AC 全部 ✅ 时，在实现 PR 里把 YAML `status` 改成 `Done` 并补 PR 链接，合并即生效；`In Review` 只留给仍有未 ✅ 的当前承诺 AC、或硬依赖尚未 `Done` 的故事。

门禁只认扁平 YAML 值与行内数组。要引入候选 AC、继承 AC 等新格式时，先补齐门禁支持与回归夹具，再登记。

## 提交与 PR 关联方式

```text
feat(aiao-model-design): run the modeling agent on trigger.dev

Refs: MODEL-US-101
```

PR 描述用 `## Related Stories` 列出故事。story ID 不是 GitHub issue 编号，不要写 `Closes #MODEL-US-101`。涉及公共包的改动与应用功能在同一个 PR 里评审、合入，沿用平台根合并治理。

## 需求门禁

在仓库根目录运行：

```bash
pnpm nx run aiao-model-design:requirements-test
pnpm nx run aiao-model-design:requirements-check
```

脚本入口为 [check-requirements.mjs](../scripts/check-requirements.mjs)，只绑定应用前缀 `MODEL`；校验逻辑在 [app-requirements.mjs](../scripts/audit/app-requirements.mjs)：故事字段、ID 与文件名、AC、依赖环与关闭条件、平台引用、派生视图和本地链接。平台引用 `capabilities: [rx:US-XXX]` 对照 [平台故事镜像索引](external/README.md) 校验。下表四份模板不计入故事统计，但门禁要求它们齐全、按 `MODEL` 前缀实例化（不残留 `<APP>`）；模板里的相对链接按复制后的落点解析（story 在 `stories/<domain>/`、review 在 `reviews/<projectKey>/`），必须能打开，`<domain>`、`XXX`、`*`、`...` 这类占位链接除外。需求文档（含模板、frontmatter、代码块）里出现的每一处平台仓库引用（`github.com/aiao-io/aiao`、拆仓来源 `github.com/aiao-io/rxdb`，以及它们的 `raw.githubusercontent.com` 写法）都会被检查，不论写法、也不论 GitHub 是否把它渲染成链接（[platform-links.mjs](../scripts/audit/platform-links.mjs) 在原文上逐行扫描，先解码 HTML 实体、把 `\` 换成 `/`、解码 `%XX` 里的字母数字和 `-._~`，主机按浏览器的规则归一化，协议可有可无，owner、repo 之间的多个斜杠与路径里的空段都折叠）。路径段一直读到 `/`、空白、`?`、`#` 或 ASCII 定界符 ``< > " ' ` ( ) [ ] { } |`` 为止，中文、全角标点都算在段里：`pull/275，已合并` 的第 2 段是 `275，已合并`，按「无法识别」报错，这在 GitHub 上本来就是坏链接，在 URL 后加空格即可。判定：文件引用（`blob` / `tree` / `raw` / `blame`，以及 `raw.githubusercontent.com`）的 ref 必须是 [check-requirements.mjs](../scripts/check-requirements.mjs) 里 `PLATFORM_COMMITS` 为该仓库登记的 40 位 SHA（aiao-io/aiao 的提交不能用在 aiao-io/rxdb 的链接上，反之亦然）；仓库根、`pull/<N>`（及子页 `files` / `commits` / `checks`）、`issues/<N>`、`commit/<40 位 SHA>`、`actions/runs/<N>` 放行；路径里任何位置出现 `.` / `..`（含 `%2e`）一律报错；其余写法报「无法识别」。报错带行号和原文片段。只有模板允许把 ref 写成 `<…>` 或 `XXX` 占位符；模板里带占位符的链接只跳过可达性检查。门禁只校验钉没钉登记的 SHA，不离线核对路径是否存在。两道门禁是根项目 `aiao-model-design` 的 Nx 目标，CI 的 main job 每次都跑（`.github/workflows/ci.yml` 的「Requirements and script gates」），本地 `pnpm nx run aiao-model-design:verify` 也包含它们；它们不是各应用 `test` 目标的前置任务。

## 变更步骤

1. 修改对应故事的范围、AC、YAML `updated` 与 `status`。
2. 同步所属 Epic 的目标勾选、`status-overview.md`、`roadmap.md`；产品能力变了再更新 `capability-matrix.md` 与 `verification-report.md`。
3. 检查本地链接并运行应用门禁；文档不能用平台故事的 ✅ 代替本应用实测。

## 模板位置

| 类型          | 模板                                                                 |
| ------------- | -------------------------------------------------------------------- |
| Story         | [story.template.md](stories/story.template.md)                       |
| Epic          | [epic.template.md](epics/epic.template.md)                           |
| Review        | [review.template.md](reviews/review.template.md)                     |
| Code scanning | [code-scanning.template.md](code-scanning/code-scanning.template.md) |
