# 模型设计器决策

## D-01：应用需求独立管理

模型设计器使用 `MODEL-US-*` / `MODEL-EPIC-*` 编号，在本目录独立统计和验收。平台能力（版本控制、分支合并等）在平台仓库 aiao-io/aiao 的根 requirements，用 `capabilities` 引用；平台故事完成不代表本应用已接线或验收。结构门禁的校验逻辑在 `scripts/audit/app-requirements.mjs`（拆仓前与 rxdb 的 Admin 应用共用，拆仓后由本仓库维护），只绑定本应用前缀。

## D-02：智能体运行在自建 Trigger.dev，Worker 只签发会话

建模 AI 改为 Trigger.dev 的 `chat.agent` 持久会话，实例为自建部署（Docker 自托管的 webapp 与 worker）。Cloudflare Worker 只保留两件事：静态资源、为 `chatId` 签发 Trigger.dev 会话令牌（以 `TRIGGER_SECRET_KEY` 调用实例的 `POST /api/v1/sessions`）；不做登录，见 [D-12](#d-12去掉登录api-暂不限制)。浏览器拿到会话令牌后直接与实例的会话流通信。

旧的 `POST /api/ai/model/generate` / `POST /api/ai/model/chat` 与客户端的增量 JSON 解析链路整体删除，不保留兜底。未配置 Trigger.dev 时，Worker 的 `GET /api/agent/config` 返回不可用，设计器禁用 AI 入口，与未注入远程 schema 等适配器时的处理一致。

## D-03：本地模型是真相源

浏览器本地 AiaoRx 中的设计是模型真相源。每次发送消息时，浏览器把当前模型快照随消息元数据发出；智能体在服务端草稿上执行工具，草稿只活在当前轮，下一轮重新以浏览器快照为准。

工具输出携带操作日志 `ops`。浏览器按 `toolCallId` 幂等地把 ops 写进 AI 分支：首个写入到达时才 fork 分支，重放或重连时同一个 `toolCallId` 只写一次。合并或丢弃 AI 分支由用户决定，这是智能体自己完成不了的「第二把钥匙」；智能体不直接改动用户所在的分支。

会话状态（UI 消息、已写入的 `toolCallId`、回读基线、流游标）存在新的 `log: false` 实体里，不进版本化域，丢弃 AI 分支不会连带丢掉对话。迁移前的本地会话只读展示。

## D-04：结构约束放在工具里

模型只用名称引用实体、属性和关系（实体名在一个设计内唯一，属性名、关系名在实体内唯一），由工具解析成 ID。新对象的 UUID 由工具生成；`link_entities` 一次调用同时创建两端关系，关系种类互逆、`mappedPropertyId` 互相指向；删除实体时级联删除指向它的两端关系。命名、保留字、重名、枚举值与关系配对由前后端共享的纯函数 `packages/model-ops`（`@aiao-model-design/model-ops`） 校验，校验不过整批拒绝，并把逐条错误返回给模型。

提示词只写建模判断（范式、命名空间、何时提问），不再承担「严禁单向关系」「UUID 必须互相引用」这类结构约束。

## D-05：模型可切换，默认 DeepSeek

`apps/agent/src/model-designer.md` 的 frontmatter 以 `provider:model` 声明默认模型 `deepseek:deepseek-flash`。部署环境变量 `AGENT_MODEL` 可覆盖，当前支持 `deepseek`（`DEEPSEEK_API_KEY`，可选 `DEEPSEEK_BASE_URL`）与 `anthropic`（`ANTHROPIC_API_KEY`）。未知供应商或缺少对应密钥时，启动该轮直接报错，不静默换模型。模型密钥只配置在 Trigger.dev 实例的环境变量里，Worker 不再持有。

## D-06：自建实例的运行约束

自建 Trigger.dev 不支持 checkpoint，空闲的会话 run 不会挂起释放资源，而是占着 worker 等到 `turnTimeout` 再退出；下一条消息由会话触发续跑 run，从实例对象存储里的会话快照恢复对话历史。因此：

- `turnTimeout` 设为 15 分钟，限制空闲占用；更长的停顿由续跑 run 接上。
- 不依赖跨 run 的内存状态。草稿不放 `chat.local`：`tools` 选项每轮以本轮快照新建草稿并绑定工具（D-03）。
- 会话流使用实例自带的 s2-lite（realtime streams v2），无需额外配置。

Worker 不判定会话归属（[D-12](#d-12去掉登录api-暂不限制)）：`chatId` 是浏览器生成的 `md-<本地会话 ID>`，Worker 只校验它的格式。令牌按会话授权，读写仅限该会话。

## D-07：验收分层

TDD 的主力是离线测试：共享纯函数单测，`mockChatAgent` 配合模拟语言模型驱动智能体的真实轮次循环与工具调用，Worker 以模拟 fetch 测试会话签发，Angular 以假的 `ChatTransport` 测试写入 AI 分支与会话恢复。这些都不需要网络或 Trigger.dev 账号。

需要真实自建实例、真实 DeepSeek 或真实浏览器会话流的 AC 单独成行，拿到真实环境证据前保持待验，并记在[验收台账](verification-report.md)。离线证据不能代替真实环境证据。

AI 面板的界面交互（2026-12-14，[MODEL-US-105](stories/agent/MODEL-US-105-chat-panel-experience.md)）在浏览器层验收：web 的 `build-agent-fixture` 构建用 fileReplacements 把 `src/app/agent-providers.ts` 换成 `src/e2e-fixture/` 的脚本化智能体（网关与会话传输），按消息关键词回放预先写好的回复，工具产出照常写进本地 AiaoRx 的 AI 分支；`aiao-model-design-web-e2e` 在它上面跑 Chromium 用例，生产构建的冒烟用例不变。这一层证明界面与会话服务、AI 分支的接线，不证明智能体或模型的行为；本地预览用 `pnpm nx run aiao-model-design-web:serve:agent-fixture`（4430 端口）。

## D-08：AI 分支的 fork 记录持久化

数据库的检出分支会持久化，刷新页面后仍停在 AI 分支上。会话服务的分支状态如果只在内存里，合并入口会消失，续流写入还会在 AI 分支上再 fork 一层，合并时只合回外层的 AI 分支。所以 fork 时把分支、父分支与 fork 前的快照写进 `AgentBranch`（`log: false`，停在 AI 分支上也读得到），合并或丢弃后删除。服务启动时若当前检出的是 AI 分支，就按这条记录恢复预览；找不到记录时说明原因，交给用户在分支管理里处理，不去猜父分支。

## D-09：产品根目录与按运行时拆分

按[应用级需求与项目治理办法](application-governance.md)，模型设计器是多个 Nx 应用组成的一个产品，产品根放在仓库根的 `aiao-model-design/`（2026-11-12 用户拍板，三个选项是原地、仓库根与新建 `products/`）。按运行时拆成三个应用：`apps/web`（浏览器）、`apps/api`（Cloudflare Worker）、`apps/agent`（Trigger.dev）；web 与 agent 共用的模型操作抽成私有包 `@aiao-model-design/model-ops`。三者共用需求前缀 `MODEL` 与本目录。

产品根保留 `aiao-model-design` 这个 Nx 项目，承载需求门禁、安全门禁与聚合验证 `verify`；子项目名加后缀。应用之间不互相 import 源码，api 部署时只读取 web 的构建产物。私有包只放纯函数，经 tsconfig paths 按源码消费，不进公开 API 基线与发布流程。

2026-12-14 拆出独立仓库后，产品根目录提升为仓库根：`aiao-model-design/` 这一层不再存在，`apps/`、`packages/`、`requirements/` 直接位于仓库根，上述决定的其余部分不变。

## D-10：本地开发环境

2026-11-12 用户拍板（AskUserQuestion），参照 aiao-media 的 `nx dev`：

- **智能体按密钥类型自动接入**：未配置 `TRIGGER_SECRET_KEY` 时，开发启动先从本地 Trigger 数据库恢复唯一的 Development key 与项目 ref，回填忽略文件；无 key 时禁用 AI，多项目无法唯一选择时明确报错。开发环境密钥（`tr_dev_`）默认连接本地 `http://127.0.0.1:8030` 并顺带启动 `trigger dev`（用 README 约定的 `self-hosted` 登录配置或 `TRIGGER_ACCESS_TOKEN`，需要 `.env.agent`）；其他环境密钥必须显式配置实例地址，并使用实例上已部署的版本。配置无效时在启动服务前报错，不当作未配置。本地开发由 `trigger-up` 自动拉起官方 Docker 自托管栈；首次建项目、登录 Trigger.dev 控制台与创建 Development API key 保留为一次性人工初始化，之后 `nx dev` 自动恢复并复用。
- **本地不需要账号服务**：设计器与 Worker 都没有登录（[D-12](#d-12去掉登录api-暂不限制)），本地环境只有 Worker、Web 与自托管 Trigger.dev 栈。原先为登录起的本地 Supabase（Postgres、GoTrue 与 Kong）、测试账号与导航页上的数据库连接都已删除。

开发导航由本地 Worker 在根路径提供：`dev-config` 把 Worker 的静态资源目录换成生成的导航页，Web 走 Angular 开发服务器，把 `/api/**` 代理给 Worker，所以 `nx dev` 不需要先构建 web。Web 4400、Worker 8788 两个端口固定，被占用时报错退出，不自动换端口。导航页只由绑定 127.0.0.1 的本地 Worker 提供，不进 web 构建产物，也不含任何服务端密钥。

## D-11：取消版本管理功能，待重新设计

2026-11-13 用户拍板：取消设计器的版本管理功能，后续重新设计。现有实现把「另一个模型设计」当快照做实体集对比，并用它整体覆盖回滚目标设计——这与平台版本控制（US-301）和 AI 分支（D-08）语义重叠、方向未定，先撤下入口避免误导。

移除范围：`version-manager` 弹窗组件与其测试、`DesignDiffService` 与其测试、`ModelDesignService.rollback` 与二次确认文案、工具栏两处入口与 i18n 版本管理文案。`copy` 与快照克隆工具保留，复制设计不受影响；AiaoRx 自带的版本管理器插件（撤销/重做、AI 分支的 fork/merge/discard）不受影响，D-08 中「交给用户在版本管理里处理」同步改为「分支管理」。

重新设计时的输入：平台 US-301 版本控制、AI 分支的 fork 记录恢复（D-08），以及 SQL 执行弹窗已有的 rollback-only 预检。

## D-12：去掉登录，API 暂不限制

2026-12-15 用户拍板：去掉登录功能，每个人都可以用 API，暂时不限制，未来再说。

- **删掉的**：Worker 的 `/bff/auth/*`、Supabase 会话校验与 `SUPABASE_URL`、`SUPABASE_ANON_KEY` 绑定；web 的登录页、AI 面板里的账号入口、`AgentGateway.currentUserId` 与「未登录」状态；本地开发环境里只为登录而起的 Supabase 栈与测试账号。编辑与保存模型本来就不需要登录，不受影响。
- **留下的**：`POST /api/agent/session` 只校验 `chatId` 的格式（`md-` 开头的安全字符），不看调用方；`chatId` 由浏览器按 `md-<本地会话 ID>` 生成。跨站的浏览器写请求仍被拒绝（403）。
- **代价**：
  - 没有归属。`chatId` 里的会话 ID 是唯一把会话令牌限定到一个会话的东西：知道某个 `chatId` 的人就能为它申请令牌，读写那个会话。会话 ID 是本地 AiaoRx 生成的 UUID v7（毫秒时间戳加 74 位随机数），无法枚举，但它不是专门为保密设计的密钥，不再有「Worker 只为本人签发」的保证。
  - 任何能访问 Worker 的人都能用 Worker 的 `TRIGGER_SECRET_KEY` 在实例上创建会话，花你的模型与算力费用。2026-12-27 起有限流与配额（[D-17](#d-17登录之前先限流与配额)），能限住总量、单个来源的速度和它当天的份额，但仍然分不出是谁：换着地址来的人（默认五个来源）就能把全站当天的额度用完，其他人当天用不了。
  - 同源检查只挡浏览器里的跨站页面，挡不住脚本直接调用。
- **何时重看**：部署对公网开放，或费用开始要紧时。谁能用、怎么认证、配额多少，都留到那时设计（见 [future-requirements](future-requirements.md)）；本决策不预设方案，也不为它预留接口。
- **升级影响**：去掉登录之前创建的本地会话，`chatId` 从 `md-<用户 ID>-<会话 ID>` 变成 `md-<会话 ID>`，对应实例上的另一个会话。聊天记录保存在浏览器本地，仍可查看；去掉登录时正在进行的那一轮无法续流。智能体的对话历史存在实例的会话里（传输每次只发最新一条消息，智能体没有注册 `hydrateMessages` 从浏览器补历史），所以在新会话里继续旧对话时，智能体看不到之前的轮次，只有每轮随消息带去的当前模型快照。这条的真实环境验证见 [MODEL-US-005](stories/platform/MODEL-US-005-remove-login-open-api.md)。

## D-13：对话提速的取舍

2026-12-16 用户拍板：线上一轮对话慢，按测得的耗时（[验收台账](verification-report.md#对话提速与思考过程)）做四项改动，另外两项暂不做。落在 [MODEL-US-106](stories/agent/MODEL-US-106-faster-turns-visible-reasoning.md)。

- **做的**：
  - 显示思考过程。思考本来就随会话流发到了浏览器，只是界面没有显示。
  - 每轮结束后热机 5 分钟：`idleTimeoutInSeconds` 从 SDK 默认的 30 秒改为 300 秒。在 Trigger.dev Cloud 上，过了热机时间 run 会挂起，下一条消息要先等约 10 秒的检查点恢复。代价是热机期间按机器计费（按线上 run 的计费折算约 $0.0000338/s，每轮最多约 1 美分），并占一个并发名额。Worker 建会话时触发的预热 run 仍只热机 30 秒（`preloadIdleTimeoutInSeconds`）：API 不限制调用方（D-12），不能让每次建会话都空转 5 分钟。
  - 修改类工具当场报告这次修改带来的新问题，提示词去掉收尾的 validate_model，每轮少一次模型往返。这是 D-04 的延续：结构问题由工具发现并还给模型。
  - 注册 `@ai-sdk/otel`，每次模型调用都进 run trace，之后查慢直接看 trace。代价是 span 会记录提示词与输出（含用户的模型快照），存在本项目的 Trigger.dev 里。
- **暂不做的**：降低思考强度（`reasoningEffort: 'low'`，可能影响建模质量，要先对比）；新对话预热（输入框获得焦点就建会话，没发消息的 run 也会空转计费）。
- **何时重看**：热机的费用或并发名额开始要紧时；部署后复测（MODEL-US-106 #7～#9）显示首轮或建模一轮仍然慢时。

## D-14：生成代码入口暂时隐藏

2026-12-16 用户：生成代码的功能暂时不可用，先隐藏按钮。

- **改动**：工具栏去掉「生成代码」的两个入口（桌面工具栏按钮、窄屏「更多」菜单项），以及只为它们存在的 `generateCode` 输出和设计器模板上的绑定。代码生成本身（`CodeGeneratorService`、`designer-generate.ts`、代码预览）与「生成代码」文案保留；「生成 SQL」不受影响。
- **何时恢复**：生成代码可用后，给工具栏加回 `generateCode` 输出与两个入口，在设计器模板上重新绑定 `state.onGenerate()`。
- **已恢复**（2026-12-24）：两个入口、`generateCode` 输出和模板绑定都已加回，范围是预览和下载 ZIP。标题保留，免得已有链接失效。
  - **坏在哪里**（2026-12-24 在正式构建的 Chromium 里复现）：没有关系的普通实体能生成；带关系或树实体的模型，预览里只有一条错误。原因不在浏览器，也不在 `@aiao/rx-client-generator`，而在 `CodeGeneratorService` 把设计数据交给生成器时没有换算：`mappedPropertyId` 是对端逆关系的 ID，却当成属性名传了过去；关系类型与级联动作存的是枚举的键（`ONE_TO_MANY`、`NO_ACTION`），生成器认枚举的值（`1:m`、`NO ACTION`）；目标实体的命名空间没有传；树实体要用的 `TreeRepositoryGenerator` 没有注册。单元测试把生成器换成了桩，桩接受任何元数据，所以没有发现。
  - **同时收紧的校验**：映射属性指向已删除的关系、或不是逆关系的关系时，模型校验报「关系必须指定映射属性」，不再带着它去生成代码。
  - **怎么防止再坏**：[code-generation.spec.ts](../apps/web-e2e/src/code-generation.spec.ts) 在正式构建的 Chromium 里建模型、生成、下载 ZIP 并解包；[code-generator.generated-code.spec.ts](../apps/web/src/app/model-designer/__tests__/services/code-generator.generated-code.spec.ts) 用真实的生成器核对换算。
  - **仍然没有的**：下载客户端包（tgz）和发布 npm 包。Worker 没有对应接口，应用也没有注入 `CLIENT_PACKAGE_ADAPTER`，预览里不显示这两个按钮。
  - **做 tgz 时要先修的**：`CodeGeneratorService.toClientDesignContract` 把 `mappedPropertyId`（对端逆关系的 ID）原样写进 `mappedProperty`，与上面修好的是同一类问题。它只供客户端包使用，目前没有入口会走到，所以只登记。

## D-15：SQL 预览以运行时的规则为准

2026-12-24：「生成 SQL」要和「生成代码」描述同一个数据库。之前两边各写一套换算，SQL 里 `ON DELETE SET_NULL` 是语法错误，外键列按目标实体命名（`user_id`），生成的客户端却按关系命名（`authorId`）。

- **表名与列名**：没填表名时用实体名（`BlogPost`）。没填列名时，属性列用属性名（`publishedAt`），外键列用「关系名 + Id」（`authorId`），`EntityBase` 的列是 `createdAt`、`updatedAt`、`createdBy`、`updatedBy`。自己填的表名和列名照用。依据是 `@aiao/rx` 的 `transitionMetadata`，[client-sql-schema-consistency.spec.ts](../apps/web/src/app/model-designer/__tests__/services/client-sql-schema-consistency.spec.ts) 拿它的结果核对。
  - 之前默认的表名和列名都是 snake_case。已经用旧 SQL 建过库的，再次生成时表名和列名都会不同；要沿用旧名字，在设计里填上表名和列名。填了命名空间的实体，表会换到对应的 schema；外键列会变成不可空，已有空值的行要先处理；一对一的外键列会加唯一索引，已有重复引用的行也要先处理。没选删除动作的外键从 `NO ACTION` 变成运行时的默认值，一对一是 `CASCADE`：删除被引用的行会连同引用它的行一起删。
  - 表名查重忽略大小写：PostgreSQL 里 `User` 与 `user` 是两张表，客户端本地的 SQLite 里是同一张。
- **命名空间**：表建在实体命名空间（转成小写）对应的 schema 里，SQL 开头先 `CREATE SCHEMA IF NOT EXISTS`。没填或填 `public` 时不写 schema。
- **外键列是否可空**：默认不可空，与运行时一致。级联动作（删除或更新）选了 `SET_NULL` 时可空，生成代码也同时标成可空：否则 PostgreSQL 里删除父行必然报错。设计里目前没有单独的「可空」选项。
- **外键延迟检查**：外键都带 `DEFERRABLE INITIALLY DEFERRED`，提交事务时才检查。双向一对一的两边都不可空，要在同一个事务里插入。
- **唯一索引**：唯一属性与一对一的外键列各建一个唯一索引，名字与 PGlite 适配器一致：`idx_<命名空间>_<表名>_<属性名或关系名>`，没填命名空间时是 `public`。
- **外键约束名**：与 PGlite 适配器一致，`<命名空间>.<表名>_<列名>_fk`。
- **多对多**：每组关系另建一张中间表，规则与运行时的 `SchemaManager` 一致，[many-to-many-schema.spec.ts](../apps/web/src/app/model-designer/__tests__/integration/many-to-many-schema.spec.ts) 让真实的 AiaoRx 装载同一份设计来核对。
  - 表名是两个实体名按字母序用 `_` 连接（`Post_Tag`），不看填写的表名；两端在不同命名空间时，schema 也这样连接（`blog_public`）。
  - 有 `EntityBase` 的列和两个外键列「关系名 + Id」，都不可空，删除任意一端时关联行跟着删。关系上填的列名与级联动作在中间表上不起作用。
- **树实体**：表里有 `EntityBase` 的列，外加 `parentId`，它引用自己，删除父节点时连同子节点一起删。`hasChildren` 是查询时算出来的，不建列。
- **级联动作**：设计里存枚举的键（`SET_NULL`），SQL 与生成代码都换成枚举的值（`SET NULL`）。
  - 没选删除动作时，SQL 写运行时的默认值：一对一 `CASCADE`；多对一 `RESTRICT`，外键可空时 `SET NULL`。关系面板的选项写明「默认（RESTRICT）」，表格里留空；之前两处都显示 `NO_ACTION`，与生成的代码不符，也没法真的选 `NO_ACTION`。
- **建表会撞名的设计先拦下**：生成代码与生成 SQL 前都检查，指出是哪条关系。比较时忽略大小写，因为客户端本地的 SQLite 不区分。
  - 外键列与另一条关系的外键列、属性列或基类的列同名。常见的是关系叫 `author`，又有属性叫 `authorId`。
  - 同两个实体之间有两组多对多，或中间表与已有实体同名；多对多两端的关系同名。
  - 多对多缺少互相指向的另一端。其他关系没有反向时，仍可以生成 SQL。
- **默认值**：按属性类型读取。`string`、`enum`、`uuid`、`date` 照原样当文本，填 `42` 得到字符串 `42`，填 `"a"` 会连引号一起保留；其余类型按 JSON 解析。日期的 `now()` 与 `CURRENT_TIMESTAMP` 写成函数调用，取写入时刻。
- **只写一处**：换算都在 [design-metadata.ts](../apps/web/src/app/model-designer/utils/design-metadata.ts)，生成代码与生成 SQL 共用。
- **怎么验证**：`pnpm nx run aiao-model-design-web:test-sql` 把生成的 SQL 放到 PostgreSQL 上执行，再查建出来的表。仓库没有安装 PGlite，数据库借用本地 Trigger.dev 栈里的 Postgres，所以需要 Docker，不进 `verify`，CI 在 dev-stack job 里跑。
- **还没对齐的**：
  - 选了更新动作时，SQL 会写 `ON UPDATE`；PGlite 适配器建表不写，等于 `NO ACTION`；SQLite 适配器总是写，没选时是 `RESTRICT`。平台自己的两个适配器就不一致，SQL 跟哪边要先定。运行时不改主键，平时没有影响。
  - 两个属性填了同一个列名，或属性填的列名与基类的列相同时，运行时建库会报错；SQL 预览与生成代码都不提示。

## D-16：选中的实体按 ID 发送，模型文字按数据处理

2026-12-24：把画布上选中的实体作为对话上下文发给智能体，落在 [MODEL-US-107](stories/agent/MODEL-US-107-selection-context.md)。

- **只发 ID**：名称等内容一律从本轮快照里取（D-03）。实体改名或删除后不会留下过时的引用，也不用对两份数据做核对。
- **默认带上**：选中就带，不需要的逐个去掉。去掉只影响要发送的消息，不改画布上的选中；取消选中后重新选中，又会带上。
- **重试与回答沿用原消息**：这两种情况是同一个请求的继续，用那条消息当时选中的实体，不看画布此刻选中了什么。
- **模型文字写成单行数据**：名称、显示名、默认值、枚举值与命名空间都可以由用户随意填写，或来自别人给的模型。写进回读块和模型概要时，换行写成 `\n`，`<` 写成 `&lt;`，内容就不能另起一行，也写不出 `</model_state>` 来冒充块的结尾。只转义 `<`，因为写不出它就写不出标签；其余字符保持原样，概要仍然好读。提示词同时写明这些文字是数据。
  - 之前概要直接拼接原文，显示名里写一行 `</model_state>`，后面的文字在智能体看来就在块外面。
  - 转义挡住的是冒充结构。模型仍会读到文字本身，会不会照做还取决于提示词和模型，要在真实模型上验证（MODEL-US-107 #11）。
- **何时重看**：要支持选中属性、关系，或用 `@` 点名实体时。

## D-17：登录之前先限流与配额

2026-12-27 负责人决定：接入统一登录之前，先在本应用这边加限流和配额，控制费用和滥用。落在 [MODEL-US-006](stories/platform/MODEL-US-006-usage-limits.md)。D-12 的其余部分不变：仍然不登录、不判定会话归属。

**限什么。** 只限申请会话挡不住：拿到令牌后浏览器直接连实例的会话流，可以一直发消息。所以分两处执行。

| 限额（默认值）                         | 在哪执行           | 说明                                    |
| -------------------------------------- | ------------------ | --------------------------------------- |
| 每个来源每小时新开会话（20）           | Worker 申请会话时  | 固定窗口                                |
| 每个来源每分钟续签已有会话（30）       | Worker 申请会话时  | 与新开分开计，正常刷新不占新开次数      |
| 每个会话的轮数（40）、token（200 万）  | 智能体调用模型前后 | 不按天重置，用完换新对话                |
| 全站每天新开会话（200）                | Worker 申请会话时  | 挡住换着来源只开会话（预热 run 也计费） |
| 全站每天轮数（1000）、token（1000 万） | 智能体调用模型前后 | 按 UTC 自然日，次日恢复                 |
| 每个来源占全站每天各项的比例（20%）    | 同上三处           | 不然一个来源开 5 个会话就能用完全站额度 |

**计数放在一个 Durable Object 里**（`QuotaStore`，SQLite 存储，全站一个实例）。智能体经 `/api/quota/*` 记账，用共享密钥 `QUOTA_SECRET` 认证。比较过的其他放法：

- **Cloudflare Rate Limiting 绑定**：周期只能是 10 或 60 秒，按机房分别计数且是近似值（[官方说明](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)），记不了小时、天和会话总量。
- **KV**：跨机房最长约 60 秒才一致，同一个键每秒只能写一次，没有原子加一（[官方说明](https://developers.cloudflare.com/kv/concepts/how-kv-works/)），并发下会超额。
- **智能体那边**：run 的内存在续跑时清零；会话的 metadata 与运行配置可能被会话令牌改写（见下文「管不到的」），不能当账本；再引入一个数据库则多一套部署。
- **Durable Object**：单实例串行执行，检查加记数是原子的；`wrangler` 本地运行时里能完整测试。

**代价。**

- 每次申请会话、每一轮各多一次 Worker 请求和一次 Durable Object 调用，每次模型调用多两次（预扣、校正）。免费档的 [Durable Object 每天请求数与写入行数有上限](https://developers.cloudflare.com/durable-objects/platform/pricing/)，用完后调用报错，这里表现为不能用 AI。被拒绝的请求同样消耗这些额度。
- 单个对象的吞吐有[软上限](https://developers.cloudflare.com/durable-objects/platform/limits/)（约每秒 1000 请求），访问它还要多一跳网络。
- 智能体要能访问 Worker。Worker 不可达或配置不对时，AI 停止回复：问不到额度就不调用模型。
- 会话记录里有开会话的来源地址。30 天没用过的在换日时删掉；之后再打开这个对话，续签会按新会话重新登记，轮数和 token 从头算。
- 这次上线前就在用的会话没有登记，浏览器续签令牌之前（最长约一小时）会被提示开新对话。

**一致性与准确度。**

- 轮数和会话数是开始前原子扣减的，不会超。
- token 先扣后用：调用模型前按提示词（系统提示、历史、工具清单）的字节数估算输入并预扣，剩下的放不下就不调用；返回用量后换成真实数字。一轮中途用完时不再发起下一次调用。
- 中途停止的调用拿不到用量：预扣不退，已经生成的输出按同样的折算补记，所以反复发送再停止也会用完 token 额度。模型流自己报错、或 run 中途被终止时只留下预扣，漏记这一次的输出。
- 输出事先不知道多长，没有预扣，所以 token 会超出上限；超出量最多是同时进行中的那些调用的输出。轮数和会话数不受影响。
- 预扣是估算：DeepSeek 公布的折算是中文 0.6、英文 0.3 token 一个字符，这里按 1 和 0.33 算，略微偏高；纯数字、生僻符号会偏低，附件按 URL 传时估不出来，供应商不返回的思考过程也算不到。只影响拿不到用量的调用；预扣与校正隔着零点时，新一天还会少算这一次多扣的部分。
- 供应商报错时 AI SDK 会自动重试，一共试 3 次，每次都预扣。供应商长时间故障会白白用掉一部分额度。
- 单次提示词不另设大小上限：放不下剩余额度的提示词直接被拒，也不占额度；单条消息由 Trigger.dev 限制在 1 MiB。
- 会话 ID 只认 Worker 登记过的，并且智能体取开跑时的 ID：浏览器在消息里改 `chatId` 换不出新额度。
- 来源只认 Cloudflare 写的 `CF-Connecting-IP`，IPv6 按 /64 计。同一出口的多个用户共用次数和当天份额；换 IP 的人能拿到新的，由全站总额兜底。用量算在开会话的来源上，从别处续签也不变。
- `chatId` 最长 67 个字符：它是计数存储的键，不限长时，几十个带超长 `chatId` 的申请就能写入上百 MB，[写满后](https://developers.cloudflare.com/durable-objects/platform/limits/)所有人都用不了。

**管不到的。**

- 持会话令牌的一方能不能直接调实例的 `POST /api/v1/sessions`，改写自己会话的运行配置（机器规格、时长、锁定版本等），官方文档说法不一，也没有在真实实例上核实过（MODEL-US-006 #9）：
  - 说不能的：随 SDK 4.9.10 附带的 [client protocol](https://trigger.dev/docs/ai-chat/client-protocol) 写明，这个接口要「Secret API key, or JWT with `write:sessions` super-scope plus a matching `tasks:{taskIdentifier}` scope」，而会话令牌只有 `read:sessions:{externalId}` 与 `write:sessions:{externalId}`。
  - 说能的：[Create session](https://trigger.dev/docs/management/sessions/create) 写「a public token carrying write:sessions for the session you are creating」就可以（网页经搜索结果看到，没能直接打开）。client protocol 又写明，重复调用时带的 `triggerConfig` 会写回会话，对之后的 run 生效。
  - 如果能：算力费用不受本限额约束；锁到加限额之前部署的旧版本时，模型调用也不检查限额。
- 限额只管 AI，不管静态资源。需要挡洪水请求时仍要用 Cloudflare 平台层的规则。

**何时重看**：接入统一登录时（按用户记账）；DO 免费额度或单实例吞吐不够时；MODEL-US-006 #9 核实出可以绕过时。
