# Anbot 词表

一个概念只用一个名字；新概念先补词表再写代码。数据契约、ADR 和产品文字里用同一个名字；设计说明里叫法不同的旧说法，写在定义后的「也写作（also seen as）」。

「负责人」在产品界面、数据契约和词表里只指第二层的主 Bot，人叫 owner；设计说明和 `docs/agents/working-rules.md` 这类过程文字里，「负责人」也用来指 owner 本人，按上下文读，新的产品文字不这样用。

本表是产品词表，不是代码符号表：`在哪里` 给代码标识符、数据位置或设计说明的节；字段的完整形状在 [docs/design/data-contract.md](docs/design/data-contract.md)。

| English name | 中文名 | 一句定义 | 在哪里（代码标识符、数据位置、设计说明的节） |
|---|---|---|---|
| Anbot | Anbot | 人唯一的入口；名册里的第一个主 Bot | `state.mainBotIds[0]`（`ds-bot/src/host/store.js`）；`docs/plans/2026-12-03-evolution-and-grades.md` §10.1；原型 `docs/design/desktop-prototype/src/data.js` 的 `bot-anbot` |
| lead | 负责人 | 第二层的主 Bot，管一条行业线；Anbot 是 `mainBotIds[0]`，负责人是 `mainBotIds[1..]`。主 Bot（Main Bot）是 Anbot 和负责人的总称，不是 lead 的同义词 | `state.mainBotIds[1..]`（`ds-bot/src/host/store.js`）；设计说明 §10.1 |
| Main Bot | 主 Bot | Anbot 和负责人的总称；`isMainOf` 对两者都为真 | `state.mainBotIds`（`ds-bot/src/host/store.js`）；`isMainOf`（`ds-bot/src/client/sources.js`）；设计说明 §10.1 |
| professional Bot | 专业 Bot | 不在主 Bot 列表里的 Bot；干活，不直接和用户对话 | `state.bots` 去掉 `mainBotIds`（`ds-bot/src/host/roster.js`）；设计说明 §1、§10.1 |
| Anbot direct | Anbot 直属 | `managers` 里只有 Anbot 的专业 Bot；只收调研和思维型，最多 3 个 | 设计说明 §10.1、§10.2；`managers` 这次做（#94）。也写作（also seen as） 直属 |
| unassigned | 待分配 | 旧数据里还没有 `managers` 的专业 Bot；先列在 Anbot 直属下，用户点一次才写归属 | 设计说明 §10.1；这次做（#94） |
| managers | 管理者 | 专业 Bot 记录上的主 Bot id 列表；第一个是所属负责人，其余是可以一起管它的负责人 | 设计说明 §10.1；字段 `managers` 这次做（#94） |
| route | 路径 | 一条 Goal；路线星图上的一行 | `room.goal`（`ds-bot/src/host/goals.js`）；`routesOf(goals, leadId, offers)`（原型 `docs/design/desktop-prototype/src/routes.js`）；设计说明 §10.3。也写作（also seen as） 路线 |
| stage | 阶段 | 路径上的一段；路线星图的一颗星；负责人页表格的一行 | `goal.stages[]`（`goals.js` 的 `buildStage`）；设计说明 §10.3 |
| task | 任务 | 路径上一个阶段里派给一个 Bot 的一步；一张工单可以拆成几个任务 | `goal.stages[].tasks[]`（`ds-bot/src/host/goals.js`）；设计说明 §10.3；已有 |
| step | 步骤 | 会话星图里模型的一步；从 DSH 的 step/start 到 step/end 事件 | DSH 会话事件；`traceOf`（`ds-bot/src/client/star-trace.js`）；#110。注意：负责人页的界面文字把一行阶段也叫「步骤」，词表里那一行仍是 stage |
| evidence | 证据 | 宿主写下的可核对条目，用于验收、品级和界面下钻 | 任务证据：`task-evidence.js` 的 `evidenceFromEvents`、`task.evidence[]`；成长证据：设计说明 §2、`ledger/evidence-<日期>.jsonl`，这次做（#87、#93）。也写作（also seen as） 任务证据、成长证据 |
| grade | 品级 | F 到 A 的字母等级，由真实证据算，不能手改 | 设计说明 §3、§6 的 `Grade`；这次做（#87、#93）。也写作（also seen as） 进化值（地图层的旧说法） |
| form | 形态 | 一次进化后的样子；`base`、`enhanced`、`variant`、`shiny` 之一 | 设计说明 §4 的 `FormRecord`；还没接 |
| evolution | 进化 | 用户从 2–3 个分支里选一个，或者不进化；不能回头；分强化和变种 | 设计说明 §4；还没接（邀请和记录都还没有宿主） |
| quote | 名言 | 每个 Bot 按场合说的一句；有内置库、用户写的和 Bot 待确认的 | 设计说明 §5 的 `Quote`；还没接 |
| spark | 闪光 | 一种形态，不是第三种进化；规则写在设计说明里，还没实现，界面只给意象 | 设计说明 §4；还没接 |
| dex | 图鉴 | 看进化程度、整体改善点和经验积累的整页；本身是读模型 | 设计说明 §6；#93；这次做（#93） |
| workbench | 工作台 | 左栏的一个固定入口；模块卡片墙和模块页的壳 | 设计说明 §11.2；#97；原型 `docs/design/desktop-prototype/src/workbench.js`；这次做（#97） |
| module | 模块 | 工作台里一张卡背后的完整可视化工具；不向左栏加入口 | 设计说明 §11.1；原型 `docs/design/desktop-prototype/src/data.js` 的 `MODULES`；这次做（#97） |
| publishing desk | 发布台 | 第一个模块样板：多平台排期、账号和数据 | 设计说明 §11.3–§11.4；原型 `MODULES` 里 id 为 `desk` 的项；这次做卡片和壳（#97），工具还没接 |
| workflow run | 工作流运行 | 一次 `workflow` 调用起的后台运行；记录在 `state.workflow.runs` | `ds-bot/src/host/workflow-runs.js`；`docs/plans/2026-12-01-workflow-runs.md` §3–§4 |
| workflow definition | 工作流定义 | 存下来的 `.wf.js`：头部是元数据，正文是脚本 | `ds-bot/src/host/workflow-definitions.js`；`<Anbot 数据目录>/workflows/<id>.wf.js`；设计说明 §8 |
| journal | 执行日志 | 引擎的只追加执行日志，用于续跑和复用成员 | `docs/plans/2026-12-02-workflow-plugins.md` §3；`<Anbot 数据目录>/workflow-journal/<运行 id>.jsonl`；还没接 |
| budget | 预算 | 一次运行或一张工单的用量上限 | 工作流 §9；工单见 `docs/plans/2026-12-02-superagent-architecture.md` §2；还没接（#74、#81） |
| scheduled task | 定时任务 | DSH 的 `schedule` 服务按时间把一条提示送进会话的任务 | `ds-bot/src/host/schedules.js`；`docs/plans/2026-12-01-workflow-runs.md` 的定时绑定另见工作流 §6 |
| session star map | 会话星图 | 一场会话的星图：主干是请求和步骤，星是去过的地方；显示「现在」 | #110；`ds-bot/src/client/star-map.js`、`star-model.js`、`star-trace.js`、`star-page.js`、`star-view.js`；`ds-bot/src/host/star-events.js` |
| digest | 星图摘要 | 会话星图的文字版：每轮一行请求、每步为了什么 / 做了什么 / 结果、每轮的汇报；顾问读它 | #110；`digestOf`（`ds-bot/src/client/star-model.js`）。也写作（also seen as） 摘要、文字摘要 |
| advisor | 顾问 | 另一个模型或 Bot 看主模型做的事并给固定格式意见；是一层配置，不是新的 Bot 类型 | #111；这次做（#111） |
| intent reader | 解读 | 派活前单独分析用户原话的智能体；输出六项固定结果 | #113；这次做（#113）。也写作（also seen as） intent reading（指它的输出） |
| plan | 套餐 | 一个团队当前在哪一档、什么时候开始；档位表在代码里，价格、额度和升级还没接 | `state.plan`（`ds-bot/src/host/store.js`、`plan.js`）；`plan` 只读接口（`ds-bot/src/host/channel.js`）；设计说明「已定的行为·套餐」；#103；这次做记录和页面（#103），价格和升级还没接 |
| ticket | 工单 | 上层交给专业 Bot 的完整工作单元：目标、验收、证据要求、范围、预算、工具和文件夹；一张工单可以挂到路径的一个任务上（`openWork` 的 `goalTask`，`ds-bot/src/host/handoffs.js`，已有）；任务是路径上的一步，工单是交给专业 Bot 去做这一步的完整单元 | ADR-018；`docs/plans/2026-12-02-superagent-architecture.md` §2；`state.works[id]`、`openWork`（`handoffs.js`）；`docs/design/data-contract.md` 的 Ticket；#81；这次做（#81） |
| mandate | 授权 | 工单带的权限范围，和工单一起下去：派活的 Bot、接活的 Bot、目标 Session、Task、可用的工具和文件夹 | ADR-018；`docs/plans/2026-12-02-superagent-architecture.md` §2；`docs/design/data-contract.md` 的 Ticket › Mandate；#81；这次做（#81） |
| report | 汇报 | 工单状态的六态：progress / waiting / ready / blocked / failed / dropped；`ready` 必须带证据，没证据的是 waiting 并带原因 | ADR-018；`reportOf`（`ds-bot/src/host/work-report.js`）；随名册的 `tasks[].report` 和 `bot-task-read` 的 `report`；#81；这次做（#81） |
| trusted folder | 受信任文件夹 | 用户批准过的工作文件夹；只有这种文件夹里的 `.anbot/` 才加载（今天先管工作流定义） | `state.trustedFolders`（`ds-bot/src/host/store.js`）；`trustFolder` / `isTrustedFolder`（`ds-bot/src/host/trusted-folders.js`）；#81；这次做（#81） |
| norms layer | 规范层 | 每类交付物什么叫完成、要什么证据、怎么评的规范库 | `docs/plans/2026-12-02-superagent-architecture.md` §5；#82；这次做（#82） |
| unified data source | 统一数据源 | 记忆、术语、知识、文档共用的本地库；按 Anbot 自己的和每个项目的分层 | `docs/plans/2026-12-02-superagent-architecture.md` §5；#82；这次做（#82） |
| offer | 进化邀请 | 宿主算出的 2–3 个分支，用户选一个或者不进化 | 设计说明 §4、§6 的 `Offer`、`Branch`；还没接 |
| route star map | 路线星图 | 负责人页上的路径图：平面或 3D；一条路径一行，阶段是星 | 设计说明 §10.3；#95；原型 `docs/design/desktop-prototype/src/lead-view.js`；这次做（#95） |
| lead page | 负责人页 | 点开负责人后的主区整页：星图、步骤表、这一步的卡片 | 设计说明 §10.3；#95；这次做（#95） |
