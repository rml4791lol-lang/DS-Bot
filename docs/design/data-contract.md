# 桌面端数据契约

界面只读契约；简单逻辑实现的是同一份契约，换真实现时界面不动；不写假数据。

- 状态只有三个。**已有**：`main` 上已有代码，给文件和标识符。**这次做**：本程序按最简单的真实逻辑建，给 issue。**还没接**：没有真实来源，界面留空或写明「还没接」。
- 字段名和 [GLOSSARY.md](../../GLOSSARY.md) 一致；一个概念一个名字。
- 设计说明给了类型的字段照设计说明；没给的照代码的惯例：记录自己的时间戳（`createdAt`、`endedAt`、`at` 这一类）是 Unix 毫秒的 `number`；按 DSH 的定时任务服务原样透传的字段（`scheduledAt`、`time`）是 `string`。
- 名册通过 `useRoster` 读（`ds-bot/src/client/index.js` 的 `face().hooks.roster`，索引在 `ds-bot/src/client/sources.js` 的 `indexRoster`）；工作流、定义和定时任务走 `POST /api/bot`（`ds-bot/src/host/channel.js`）。
- 原型里的演示数据只用于看界面，不是来源。图鉴第一版在 PR #108 的演示数据源上，不按它合；见 ADR-024。

## Bot（名册条目）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `state.bots[id]`（`ds-bot/src/host/roster.js` `buildBot`）；`bots[].id`（`ds-bot/src/host/channel.js` `view`） | 已有（`roster.js`） |
| `name` | `string` | `buildBot` 的 `cleanName` | 已有（`roster.js`） |
| `role` | `string` | `buildBot` 的 `role` | 已有（`roster.js`） |
| `color` | `string?` | `buildBot` 的 `color`（只存用户选过的） | 已有（`roster.js`） |
| `avatar` | `object?` | `buildBot` 的 `avatar`；`cleanAvatar` | 已有（`roster.js`） |
| `model` | `string?` | `buildBot` 的 `model` | 已有（`roster.js`） |
| `effort` | `string?` | `buildBot` 的 `effort` | 已有（`roster.js`） |
| `workDir` | `string?` | `buildBot` 的 `workDir` | 已有（`roster.js`） |
| `extraDirs` | `string[]?` | `buildBot` 的 `extraDirs` | 已有（`roster.js`） |
| `sectionId` | `string?` | `buildBot` 的 `sectionId`；`state.sections` | 已有（`roster.js`） |
| `instructions` | `string` | `buildBot` 的 `instructions` | 已有（`roster.js`） |
| `createdAt` | `number` | `buildBot` 的 `createdAt` | 已有（`roster.js`） |
| `createdBy` | `string \| null` | `buildBot` 的 `createdBy` | 已有（`roster.js`） |
| `capabilities` | `string[]` | `buildBot` 的 `capabilities`；`capabilities.js` 按名字增删 | 已有（`roster.js`） |
| `packs` | `string[]` | `buildBot` 的 `packs`；`store.js` 把名字去重 | 已有（`roster.js`） |
| `agentPreset` | `string?` | `buildBot` 的 `agentPreset` | 已有（`roster.js`） |
| `presetBinding` | `object?` | `buildBot` 的 `presetBinding` | 已有（`roster.js`） |
| `skillShortlist` | `string[]?` | `buildBot` 的 `skillShortlist`；`readSkillShortlist`（`ds-bot/src/host/skill-shortlist.js`） | 已有（`roster.js`） |
| `spec` | `object?` | `buildBot` 的 `spec`；`SPEC_FIELDS`（`ds-bot/src/host/bot-contract.js`） | 已有（`bot-contract.js`） |
| `sessionId` | `string` | `view` 的 `sessionId: rt.chatOf(bot.id)` | 已有（`channel.js`） |
| `parts` | `string[]` | `view` 的 `parts`（`segments`） | 已有（`channel.js`） |
| `tasks` | `object[]?` | `view` 的 `taskViewOf`；`ds-bot/src/host/bot-tasks.js` | 已有（`channel.js`） |
| `waiting` | `boolean?` | `view` 的 `kickoff` | 已有（`channel.js`） |
| `engine` | `string?` | `view` 的 `localAgentBadge`；`ds-bot/src/host/local-agents/index.js` 返回 provider id，`agent-cards.js` 按字符串比 | 已有（`channel.js`） |
| `lastAt` | `number?` | `view` 的 `chatTail` | 已有（`channel.js`） |
| `preview` | `string?` | `view` 的 `chatTail` | 已有（`channel.js`） |
| `main` | `boolean` | `isMainOf(roster, id)`（`ds-bot/src/client/sources.js`） | 已有（`sources.js`） |
| `managers` | `string[]?` | 设计说明 §10.1；第一个是所属负责人 | 这次做（#94） |
| `dexNo` | `number?` | 设计说明 §6；创建顺序，不回收 | 这次做（#93） |
| `remark` | `string?` | 设计说明 §6；用户唯一能改的字段 | 这次做（#93） |
| `archived` | `boolean?` | 设计说明「左栏的顺序」；原型 `docs/design/desktop-prototype/src/data.js` 的 `archived` | 这次做（#96） |
| `createdVia` | `'proposal'?` | 从草案建出的 Bot 记录上的来源（`buildBot`；`proposals.js` 的 `agree`） | 这次做（#98） |
| `isNew` | `boolean?` | `view` 从事实推：`createdVia === 'proposal'` 且任何 Goal 里都没有分给它的任务（`isNewBot`，`proposals.js`） | 这次做（#98） |

品级不在 Bot 上：原型里的 `bot.grade` 是演示值，页面读下面的 Grade 记录。负责人没有单独的记录，就是 `mainBotIds` 里的一个 Bot 条目。

## Proposal（草案）与 Proposal card（草案卡）

草案是 Anbot 从用户一句话整理出的建 Bot 计划；用户同意之前名册里没有这个 Bot。记录存在 `state.proposals[id]`，通道 `state` 的 `proposals` 原样给出（索引最多 200 条，按 `createdAt` 留最新）。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `proposeBot` 的 `proposal-<uuid>`；`ds-bot/src/host/proposals.js` | 这次做（#98） |
| `state` | `'proposed' \| 'created' \| 'dropped'` | `PROPOSAL_STATES`；`proposeBot` / `agreeProposal` / `dropProposal` | 这次做（#98） |
| `name` | `string` | `propose_bot` 的 `name` | 这次做（#98） |
| `does` | `string` | `propose_bot` 的 `does`；写进新 Bot 的 `spec.domain` 和 `instructions` | 这次做（#98） |
| `not` | `string` | `propose_bot` 的 `not`；写进 `spec.notResponsible` | 这次做（#98） |
| `leadId` | `string` | `propose_bot` 的 `lead_id`（主 Bot id）；同意后是新 Bot 的 `managers[0]` | 这次做（#98） |
| `model` | `string?` | `propose_bot` 的 `model`，已按模型目录解析；没给时取负责人的模型（负责人跑本地 agent 时不取，留给用户定） | 这次做（#98） |
| `skills` | `{ name, purpose }[]` | `propose_bot` 的 `skills`，最多 5 个 | 这次做（#98） |
| `done` | `string` | `propose_bot` 的 `done`；写进 `spec.dod` | 这次做（#98） |
| `why` | `string` | `propose_bot` 的 `why` | 这次做（#98） |
| `firstTasks` | `{ task, done, evidence }[]` | `propose_bot` 的 `first_tasks`，恰好 2 条；同意后作为工单派给新 Bot | 这次做（#98） |
| `ask` | `{ what, value }?` | `propose_bot` 的 `ask`，最多一个；同意即用户批准 | 这次做（#98） |
| `engine` | `'model' \| 'local'` | `propose_bot` 的 `engine`，缺省 `model` | 这次做（#98） |
| `category` | `'research' \| 'thinking' \| 'industry'?` | 仅 Anbot 直属的草案；同意时写进新 Bot | 这次做（#98） |
| `changes` | `{ field, from, to }[]` | `reviseProposal` 比较前后；`field` 是卡上的英文标签（`Name`、`Lead` 等） | 这次做（#98） |
| `conflict` | `'name'?` | 同意前名字被占；记录仍 `proposed`，卡上写「已经在团队里了」 | 这次做（#98） |
| `from` | `string` | 提议时会话里用户的原话 | 这次做（#98） |
| `by` | `string` | 提交这份草案的 Anbot id；`revise_bot_proposal` 只改它自己提的 | 这次做（#98） |
| `sessionId` | `string` | 草案卡所在的会话（Anbot 自己的 chat） | 这次做（#98） |
| `callId` | `string?` | `propose_bot` 调用的 `callId`，卡用它挂到那次调用 | 这次做（#98） |
| `createdAt` / `updatedAt` | `number` | Unix 毫秒 | 这次做（#98） |
| `botId` | `string?` | `created` 后的 Bot id；卡上的「去看看」用它 | 这次做（#98） |

草案卡不是另一个存储：它跟着 `propose_bot` 调用出现在会话里，内容从 `state.proposals` 读，所以随记录变。状态是 `proposed` 时出三个动作：同意（`proposal-agree { id }`）、改一下、算了（`proposal-drop { id }`）；两个通道调用只有用户能点，返回改后的草案记录。改一下是客户端发一条用户消息 `Revise the Bot proposal (id: <id>): <用户的话>`，模型据此调 `revise_bot_proposal`。「新建」由 `isNew` 推出，不另存。

## Lead（负责人）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `mainBotIds` | `string[]` | `state.mainBotIds`（`ds-bot/src/host/store.js`） | 已有（`store.js`） |
| `mainBotId` | `string \| null` | `view` 的 `mainBotIds[0] ?? null`（`ds-bot/src/host/channel.js`） | 已有（`channel.js`） |
| `isMain` | `boolean` | `isMainOf`（`ds-bot/src/client/sources.js`） | 已有（`sources.js`） |
| `routes` | `Route[]` | `routesOf(goals, leadId, offers)`（原型 `docs/design/desktop-prototype/src/routes.js`）；设计说明 §10.3 | 这次做（#95） |

`state.mainBotIds[0]` 是 Anbot，其余是负责人。群 Goal 存在 `room.goal`，页面用 `room.admin` 找到它；负责人自己的 Goal 存在负责人自己的名册条目上，和 `bot.tasks[]` 同一层（这次做 #95）。

## Route（路径 / Goal）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `newGoal` 的 `id`；`goalId()`（`ds-bot/src/host/goals.js`） | 已有（`goals.js`） |
| `revision` | `number` | `newGoal` 的 `revision`；`touchGoal` | 已有（`goals.js`） |
| `status` | `'drafting' \| 'active' \| 'paused' \| 'complete' \| 'stopped' \| 'needs-review'` | `newGoal`、`startGoal`、`passGoal`、`stopGoal`（`goals.js`） | 已有（`goals.js`） |
| `title` | `string` | `newGoal` / `startGoal` 的 `title` | 已有（`goals.js`） |
| `brief` | `string?` | `newGoal` 的 `brief` | 已有（`goals.js`） |
| `objective` | `string` | `startGoal` 的 `objective` | 已有（`goals.js`） |
| `acceptance` | `string` | `startGoal` 的 `acceptance` | 已有（`goals.js`） |
| `constraints` | `string[]` | `startGoal` 的 `constraints` | 已有（`goals.js`） |
| `stages` | `Stage[]` | `startGoal` 的 `stages`；`buildStage` | 已有（`goals.js`） |
| `current` | `number` | `startGoal` 的 `current`；`passGoal` 推进 | 已有（`goals.js`） |
| `checks` | `object[]?` | `cleanChecks`；`normalizeAcceptanceChecks`（`ds-bot/src/host/task-evidence.js`） | 已有（`task-evidence.js`） |
| `verification` | `object?` | `verifyAcceptance`（`task-evidence.js`） | 已有（`task-evidence.js`） |
| `by` | `string` | `newGoal` 的 `by`（`'user'` 或 Bot id） | 已有（`goals.js`） |
| `createdAt` | `number` | `newGoal` 的 `createdAt` | 已有（`goals.js`） |
| `updatedAt` | `number` | `newGoal` 的 `updatedAt`；`touchGoal` | 已有（`goals.js`） |
| `startedAt` | `number?` | `startGoal` 的 `startedAt` | 已有（`goals.js`） |
| `endedAt` | `number?` | `completeGoal` / `stopGoal` 的 `endedAt` | 已有（`goals.js`） |
| `summary` | `string?` | `completeGoal` 的 `summary` | 已有（`goals.js`） |
| `evidence` | `string?` | `completeGoal` 的 `evidence` | 已有（`goals.js`） |
| `reason` | `string?` | `stopGoal` 的 `reason` | 已有（`goals.js`） |
| `pausedBy` | `string?` | `pauseGoal` 的 `pausedBy` | 已有（`goals.js`） |
| `nudges` | `number` | `newGoal` 的 `nudges` | 已有（`goals.js`） |
| `idle` | `boolean?` | 自动推进没有进展时写的 `idle`（`goals.js`） | 已有（`goals.js`） |
| `events` | `object[]` | `touchGoal` 的 `events` | 已有（`goals.js`） |
| `counter` | `object` | `newGoal` 的 `counter`（`stage`、`task`） | 已有（`goals.js`） |
| `leadId` | `string` | 设计说明 §10.3；群 Goal 取 `room.admin`，负责人自己的 Goal 取条目 id | 这次做（#95） |

## Stage（阶段）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `buildStage` 的 `id`（`s…`） | 已有（`goals.js`） |
| `title` | `string` | `buildStage` 的 `title` | 已有（`goals.js`） |
| `acceptance` | `string` | `buildStage` 的 `acceptance` | 已有（`goals.js`） |
| `status` | `'pending' \| 'active' \| 'passed'` | `buildStage`、`passGoal`（`goals.js`） | 已有（`goals.js`） |
| `tasks` | `Task[]` | `buildStage` 的 `tasks` | 已有（`goals.js`） |
| `reworks` | `number` | `buildStage` 的 `reworks`；`reworkGoal` | 已有（`goals.js`） |
| `feedback` | `string?` | `reworkGoal` 的 `feedback` | 已有（`goals.js`） |
| `checks` | `object[]?` | `buildStage` 的 `checks` | 已有（`goals.js`） |
| `verification` | `object` | `buildStage` 的 `verification`；`verifyStage` | 已有（`goals.js`） |
| `evidence` | `string?` | `passGoal` 的 `stage.evidence` | 已有（`goals.js`） |
| `passedAt` | `number?` | `passGoal` 的 `passedAt` | 已有（`goals.js`） |
| `state` | `'done' \| 'working' \| 'review' \| 'blocked' \| 'evolve' \| 'next'` | `stageState`（原型 `docs/design/desktop-prototype/src/routes.js`）；设计说明 §10.3 | 这次做（#95） |

负责人页不直接画 Stage，画 `routes.js` 的 `nodeOf()` 节点：`label`（阶段标题）、`state`（上表的推导值）、`how`（`acceptance`）、`by`（任务上的 `botId` 去重）、`note`（`stage.note`；宿主现在不写这个字段，只有原型演示数据有，还没接）、`reworks`、`passed`（`stage.evidence`）、`evidence`（任务证据按时间倒序）。除 `note` 外，这些节点的字段是页面形状，这次做（#95）。

## Task（任务）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `buildStage` 的 `tasks[].id`（`t…`） | 已有（`goals.js`） |
| `botId` | `string` | `cleanStages` 的 `botId` | 已有（`goals.js`） |
| `task` | `string` | `cleanStages` 的 `task` | 已有（`goals.js`） |
| `status` | `'pending' \| 'working' \| 'reported' \| 'done' \| 'needs-review'` | `TASK_LABEL`（`goals.js`）；`taskGoal` | 已有（`goals.js`） |
| `checks` | `object[]?` | `cleanStages` 的任务级 `checks` | 已有（`goals.js`） |
| `verification` | `object` | `buildStage` 的 `verification`；`verifyStage` | 已有（`goals.js`） |
| `evidence` | `Evidence[]` | `evidenceFromEvents`（`task-evidence.js`）；`addEvidence` / `reconcileEvidence` 把它追加到 `task.evidence[]`（`goals.js`） | 已有（`goals.js`） |
| `note` | `string?` | `taskGoal` 的 `note` | 已有（`goals.js`） |

`verification` 的字段：`state`、`status`、`manual`、`checkEvidence`、`evidenceIds`、`checks`、`missing`、`reason`、`verifiedAt`、`artifactDigests`、`diffDigests`（`verifyAcceptance`，`task-evidence.js`）。`checks[]` 的 `kind` 只有 `command`、`artifact`、`diff` 三种，`required` 默认真（`normalizeAcceptanceChecks`）。

## Evidence（证据）

### 任务证据（已有）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `evidenceFromEvents` 的 `ev:assistant:…`、`ev:tool-result:…`、`ev:artifact:…` | 已有（`task-evidence.js`） |
| `state` | `'reported' \| 'executed'` | `evidenceFromEvents` | 已有（`task-evidence.js`） |
| `trust` | `'reported' \| 'executed' \| 'verified'` | `evidenceFromEvents`；`completeGoal` 标 `verified` | 已有（`task-evidence.js`） |
| `kind` | `'reported' \| 'executed' \| 'verified'` | 同上 | 已有（`task-evidence.js`） |
| `source` | `'assistant' \| 'tool-result' \| 'deliverable'` | `evidenceFromEvents` | 已有（`task-evidence.js`） |
| `at` | `number \| null` | `event.time` | 已有（`task-evidence.js`） |
| `actor` | `{ botId?: string, sessionId: string }?` | 调用方传入的 `actor`；`goals.js` 的 `addEvidence` 传 `{ sessionId }`，`reconcileEvidence` 传 `{ botId, sessionId }`，`workflow-runs.js` 不传 | 已有（`task-evidence.js`） |
| `summary` | `string` | `contentText` / `file.path` | 已有（`task-evidence.js`） |
| `record` | `object` | `{ sessionId, seq, callId?, tool?, path? }` | 已有（`task-evidence.js`） |
| `command` | `object?` | `{ text, exitCode?, outputDigest? }`（`toolResultFacts`） | 已有（`task-evidence.js`） |
| `diff` | `object?` | `{ paths, digest? }`（`toolResultFacts`） | 已有（`task-evidence.js`） |
| `artifact` | `object?` | `{ path, digest }`（`evidenceFromEvents`） | 已有（`task-evidence.js`） |

### 成长证据（这次做）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | 设计说明 §2；`来源:单元编号` | 这次做（#87、#93） |
| `botId` | `string` | 设计说明 §2 | 这次做（#87、#93） |
| `at` | `string` | 设计说明 §6 的 `Evidence` 类型（ISO 8601 时间） | 这次做（#87、#93） |
| `source` | `'handoff' \| 'goal' \| 'run' \| 'blind' \| 'eval'` | 设计说明 §6 的 `Evidence` 类型；§2 的来源表还列了用户评价，§6 的类型没有 `user`，用户评价另存，不混进这个字段 | 这次做（#87、#93） |
| `ref` | `{ type: string, id: string }` | 设计说明 §2 的 `ref` | 这次做（#87、#93） |
| `outcome` | `'done' \| 'failed' \| 'dropped' \| 'unjudged'` | 设计说明 §2 | 这次做（#87、#93） |
| `completion` | `boolean \| null` | 设计说明 §2 | 这次做（#87、#93） |
| `fit` | `object` | `{ rework, corrections, violations, overBudget, overTime, ok }`；设计说明 §2 | 这次做（#87、#93） |
| `fitItems` | `object[]` | `{ key: 'firstPass' \| 'noCorrection' \| 'inScope' \| 'inBudget', ok, ref? }`；设计说明 §2 | 这次做（#87、#93） |
| `blind` | `boolean` | 设计说明 §2 | 这次做（#87、#93） |
| `difficulty` | `1 \| 2 \| 3` | 设计说明 §2；v1 只记录，不进公式 | 这次做（#87、#93） |
| `predict` | `object?` | `{ info, success, by, at }`；设计说明 §2 | 这次做（#87、#93） |
| `model` | `string` | 设计说明 §2 | 这次做（#87、#93） |

成长证据按天只追加，放 `ledger/evidence-<日期>.jsonl`（设计说明 §8）；这个文件还没有。任务证据在 `task.evidence[]` 里，属于工作记录，不是成长证据的替身。

## Grade（品级）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `letter` | `'F' \| 'E' \| 'D' \| 'C' \| 'B' \| 'A'` | 设计说明 §3、§6 的 `Grade` | 这次做（#87、#93） |
| `start` | `Grade` | 设计说明 §3、§6；起点 | 这次做（#87、#93） |
| `cappedBy` | `'completion' \| 'fit' \| null` | 设计说明 §6；短板定级时是弱的那个维度 | 这次做（#87、#93） |

`Grade` 只有这三项；`dims`、`evidence`、`windowDays` 在 DexEntry 上，和 `grade` 同层（设计说明 §6）。品级是证据推出来的状态，不是存起来给人改的字段（设计说明 §1、§3）。`next` 在 BotDetail 上。

## Dex（图鉴）

### DexEntry（卡片）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `no` | `number` | 设计说明 §6；`bot.dexNo` | 这次做（#93） |
| `id` | `string` | `state.bots[id]`（`roster.js`） | 已有（`roster.js`） |
| `name` | `string` | `buildBot` 的 `name` | 已有（`roster.js`） |
| `title` | `string` | 设计说明 §6；称号来自名称库 | 还没接 |
| `tier` | `'anbot' \| 'main' \| 'pro'` | 从 `state.mainBotIds` 推（设计说明 §10.1） | 这次做（#93） |
| `origin` | `'builtin' \| 'native' \| 'market' \| 'custom'` | 设计说明 §6 | 还没接 |
| `role` | `string` | `buildBot` 的 `role` | 已有（`roster.js`） |
| `status` | `'working' \| 'idle'` | 从 `botState`（`ds-bot/src/client/mark.js`）和 `activity`（`ds-bot/src/client/index.js` 的 source）推；设计说明 §6 | 这次做（#93） |
| `tags` | `{ kind: 'fixed' \| 'earned' \| 'remark', text: string }[]` | 设计说明 §6；名册现在只有 `sectionId` | 还没接 |
| `avatar.shape` | `string?` | `avatar.shape`（`roster.js`） | 已有（`roster.js`） |
| `avatar.image` | `string?` | `avatar.image`（`roster.js`） | 已有（`roster.js`） |
| `avatar.persona` | `string?` | 设计说明 §7；`avatar.persona` 还没接进运行时 | 还没接 |
| `figure` | `object?` | 设计说明 §6、§7；`{ frames, sizes, layers, model, paletteSeed }` | 还没接 |
| `grade` | `Grade` | 本文件的 Grade | 这次做（#87、#93） |
| `dims` | `object[]` | `{ key: 'completion' \| 'fit', lower, upper, samples, passed }[]`；设计说明 §6 | 这次做（#87、#93） |
| `evidence` | `number` | 证据条数；设计说明 §6 | 这次做（#87、#93） |
| `windowDays` | `number` | 默认 180 天窗口；设计说明 §3、§6 | 这次做（#87、#93） |
| `form` | `{ id, kind, name }` | 设计说明 §4、§6 的 `FormRecord` | 还没接 |
| `shiny` | `boolean` | 设计说明 §4、§6 | 还没接 |
| `offers` | `Offer[]` | 设计说明 §6；非空就是可进化 | 还没接 |
| `quote` | `string?` | 设计说明 §5 | 还没接 |

### BotDetail（详情）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `remark` | `string` | 设计说明 §6；`bot.remark` | 这次做（#93） |
| `lineage` | `FormRecord[]` | 设计说明 §4、§6 | 还没接 |
| `loadout` | `string[]` | 设计说明 §6；从 `skillShortlist`、`packs`、`capabilities` 读 | 这次做（#93） |
| `quotes` | `Quote[]` | 设计说明 §5 | 还没接 |
| `entry` | `string` | 设计说明 §6；图鉴词条 | 还没接 |
| `next` | `{ letter: Grade, need: Need[] }` | 设计说明 §6；离下一档还差什么 | 这次做（#87、#93） |

`Need` 有三种：`{ kind: 'samples', dim, left }`、`{ kind: 'bound', dim, lower, line }`、`{ kind: 'closed' }`（设计说明 §6）。

## Offer（进化邀请）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | 设计说明 §4、§6 的 `Offer` | 还没接 |
| `kind` | `'enhanced' \| 'variant'` | 设计说明 §4、§6 | 还没接 |
| `at` | `string` | 设计说明 §4、§6 | 还没接 |
| `branches` | `Branch[]` | 设计说明 §4、§6 | 还没接 |

`Branch`：`id`、`title`、`changes: string[]`、`name?`、`shape?`、`gatedBy?`（`{ dim: 'completion' \| 'fit', minGrade: Grade }` 或 `{ pack: string }`），全部还没接（设计说明 §4、§6）。设计说明 §4 的叙述还提过邀请的 `botId` 和 `state`；§6 的接口类型没有这两个字段，本契约按 §6 的接口类型，`botId` 归 DexEntry，`state` 还没接。

## Module（模块声明）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | 原型 `docs/design/desktop-prototype/src/data.js` 的 `MODULES[].id` | 这次做（#97） |
| `name` | `string` | 同上的 `name` | 这次做（#97） |
| `what` | `string` | 同上的 `what` | 这次做（#97） |
| `by` | `string[]` | 同上的 `by`（Bot id） | 这次做（#97） |
| `on` | `boolean` | 同上的 `on` | 这次做（#97） |
| `line` | `string` | 同上的 `line` | 这次做（#97） |
| `plugin` | `string \| null` | 同上的 `plugin`；`null` 是还不能启用 | 这次做（#97） |

原型 `data.js` 的注释说 `page` 是卡片打开的页，但 `MODULES` 的元素没有 `page` 字段；本契约以实际字段 `on`、`plugin` 为准。模块页的「Bot 做了什么」和「设置记录」两组行（`[when, botId, text, ok]`、`[when, who, text, ok|null]`）只有原型演示数据（`docs/design/desktop-prototype/src/workbench.js`），没有真实来源，还没接。

## Workflow run（工作流运行）

### 索引条目（`state.workflow.runs`）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `open` 的 `id`；`ds-bot/src/host/workflow-runs.js` | 已有（`workflow-runs.js`） |
| `status` | `'running' \| 'completed' \| 'cancelled' \| 'failed' \| 'interrupted'` | `open`、`settle`、`OUTCOME`（`workflow-runs.js`） | 已有（`workflow-runs.js`） |
| `by` | `'model' \| 'user'` | `open` 的 `by`；工具结果事件把用户发起的改成 `user` | 已有（`workflow-runs.js`） |
| `botId` | `string` | `open` / 工具结果事件的 `ownerOf` | 已有（`workflow-runs.js`） |
| `sessionId` | `string` | `open` / 工具结果事件 | 已有（`workflow-runs.js`） |
| `at` | `number` | `open` 的 `at` | 已有（`workflow-runs.js`） |
| `jobId` | `string?` | 工具结果事件的 `result.value.jobId` | 已有（`workflow-runs.js`） |
| `callId` | `string?` | 工具结果事件 / `callOf` | 已有（`workflow-runs.js`） |
| `definitionId` | `string?` | 工具结果事件的 `askedFor.definitionId`；`saveFromRun` | 已有（`workflow-runs.js`） |
| `name` | `string?` | `describe` 的 `meta.name` | 已有（`workflow-runs.js`） |
| `description` | `string?` | `describe` 的 `meta.description` | 已有（`workflow-runs.js`） |
| `whenToUse` | `string?` | `describe` 的 `meta.whenToUse` | 已有（`workflow-runs.js`） |
| `phases` | `string[]?` | `describe` 的 `titlesOf(meta)` | 已有（`workflow-runs.js`） |
| `agents` | `number?` | `settle` 的 `record.members.size` | 已有（`workflow-runs.js`） |
| `endedAt` | `number?` | `settle` 的 `endedAt` | 已有（`workflow-runs.js`） |
| `reason` | `string?` | `settle` 的 `reason` | 已有（`workflow-runs.js`） |
| `tokens` | `number?` | `tokensOfRun` | 已有（`workflow-runs.js`） |
| `dismissed` | `boolean?` | `dismiss` | 已有（`workflow-runs.js`） |

### 运行详情（`workflowRunView` / `runView`）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `description`、`whenToUse`、`definitionId`、`dismissed` | 同上 | `view`（`workflow-runs.js`） | 已有（`workflow-runs.js`） |
| `script` | `string?` | `record.script`；`callOf` / `restore` | 已有（`workflow-runs.js`） |
| `args` | `object?` | `record.args` | 已有（`workflow-runs.js`） |
| `phase` | `{ index: number, total: number } \| null` | `runView` 的 `phase` | 已有（`workflow-runs.js`） |
| `phases` | `object[]` | `runView` 的 `phases` | 已有（`workflow-runs.js`） |
| `agents` | `{ started, settled, failed }` | `runView` 的 `agents` | 已有（`workflow-runs.js`） |
| `ms` | `number` | `runView` 的 `ms` | 已有（`workflow-runs.js`） |
| `log` | `{ at, text }[]` | `record.log`；DSH 的 workflow/log 事件 | 已有（`workflow-runs.js`） |
| `artifacts` | `string[]` | `record.members` 的 `paths` | 已有（`workflow-runs.js`） |
| `resumedFrom` | `string?` | 设计说明 `2026-12-02-workflow-plugins.md` §3 | 还没接（#68） |
| `budget` | `object?` | 设计说明 `2026-12-02-workflow-plugins.md` §9 | 还没接（#74） |

`phases[]` 的字段：`title`、`state`（`'pending' \| 'active' \| 'done' \| 'failed' \| 'interrupted'`）、`started`、`settled`、`failed`、`detail?`、`at?`、`members[]`。`members[]` 的字段：`seq`、`label`、`childId?`、`phase?`、`state`（成员结局或 `'running' \| 'interrupted'`）、`at?`、`endedAt?`、`ms?`、`tokens?`、`paths?`。都来自 `runView`，已有（`workflow-runs.js`）。

## Workflow definition（工作流定义）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `readDefinition` 的 `fallbackId`；`ds-bot/src/host/workflow-definitions.js` | 已有（`workflow-definitions.js`） |
| `name` | `string` | `parseDefinition` 的 `meta.name` | 已有（`workflow-definitions.js`） |
| `description` | `string` | `parseDefinition` 的 `meta.description` | 已有（`workflow-definitions.js`） |
| `whenToUse` | `string?` | `parseDefinition` 的 `meta.whenToUse` | 已有（`workflow-definitions.js`） |
| `phases` | `{ title, detail?, provider?, model? }[]` | `cleanPhases` | 已有（`workflow-definitions.js`） |
| `args` | `object?` | `parseDefinition` 的 `meta.args` | 已有（`workflow-definitions.js`） |
| `script` | `string` | `parseDefinition` 的 `script` | 已有（`workflow-definitions.js`） |
| `updatedAt` | `number` | `readDefinition` 的 `updatedAt` | 已有（`workflow-definitions.js`） |
| `hasArgs` | `boolean` | `summaryOf` 的 `hasArgs` | 已有（`workflow-definitions.js`） |
| `params` | `object?` | 设计说明 `2026-12-02-workflow-plugins.md` §6 | 还没接（#71） |

定义现在只从 `<Anbot 数据目录>/workflows/<id>.wf.js` 读（`definitionsDir`，`workflow-runs.js`）；随产品的、项目里的两处作用域还没接（#71）。

## Session star map（会话星图）

会话星图读的会话记录是每轮的请求、步骤和工具调用；`traceOf` 在 `ds-bot/src/client/star-trace.js`，`mapOf` 在 `star-model.js`。下面的字段是插件里的形状，状态全部是这次做（#110）。

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string \| null` | `traceOf` 的 `session` 事件；#110 | 这次做（#110） |
| `title` | `string` | DSH 的 session/title 事件 | 这次做（#110） |
| `createdAt` | `number \| null` | `session` 事件 | 这次做（#110） |
| `model` | `string` | DSH 的 model/selection、request/context 事件 | 这次做（#110） |
| `turns` | `Turn[]` | DSH 的 turn/start 到 turn/end 事件 | 这次做（#110） |
| `calls` | `number` | DSH 的 tool/call 计数 | 这次做（#110） |
| `failed` | `number` | DSH 的 tool/result 的 `isError` 计数 | 这次做（#110） |
| `unfinished` | `number` | DSH 的 turn/end 时还没有 tool/result 的调用 | 这次做（#110） |
| `replaced` | `number` | `surfaceOp !== 'append'` 的压缩替换 | 这次做（#110） |

`Turn`：`n`、`start`、`end`、`done`、`endReason`、`prompt`、`notes`、`steps`、`report`、`state`（`'open' \| 'done' \| 'stopped'`）。`prompt` / `notes` 是 `{ text, time }`。`report` 是这一轮模型最后一段话的截断（`model.js` 的 `mapOf`），`state` 由 `turn.done` 和 `endReason` 推。`Step`：`n`、`start`、`end`、`done`、`thinking`、`text`、`usage`、`contextWindow`、`calls`；`usage` 是 `{ input, output, cacheRead }`。`Call`：`callId`、`name`、`args`、`start`、`end`、`done`、`isError`、`result`、`status?`。`done` 是结束事件到达的标记：结束事件没有 `time` 时 `end` 仍是 `null`，但 `done` 为真，界面不把它当成进行中。这些都来自 DSH 会话日志和 `traceOf`，这次做（#110）。

星图和摘要另外读这些推导字段（原型 `model.js` 的 `mapOf`、`whyOf`、`outcomeOf`）：

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `steps[].gi` | `number` | `mapOf` 给每一步的全局序号 | 这次做（#110） |
| `stars[].id`、`kind`、`key`、`label`、`title`、`dir` | `string` | `mapOf` 的 `stars[]` | 这次做（#110） |
| `stars[].visits` | `object[]` | `{ star, step, call, did }` | 这次做（#110） |
| `stars[].pages` | `string[]` | 网页星记下的地址 | 这次做（#110） |
| `stars[].firstGi`、`lastGi` | `number` | 第一次和最后一次到访 | 这次做（#110） |
| `stars[].written` | `boolean` | 写过文件的星 | 这次做（#110） |
| `stars[].ok`、`failed`、`pending` | `number` | 调用结果计数 | 这次做（#110） |
| `stars[].state` | `'working' \| 'failed' \| 'mixed' \| 'done'` | 由计数推 | 这次做（#110） |
| `stars[].shape` | `'outline' \| 'solid'` | 只读的星是空心 | 这次做（#110） |
| `stars[].revisit` | `number` | `visits.length - 1` | 这次做（#110） |
| `stars[].verb`、`caption` | `string` | 第一次到访的词和「动词 + 名字」 | 这次做（#110） |
| `stars[].major` | `boolean` | 改过、失败、网页、子代理、提问 | 这次做（#110） |
| `context[]` | `{ gi, ratio, usage, window }[]` | 每一步的上下文占用 | 这次做（#110） |
| `stats` | `{ turns, steps, places, majors, filesWritten, failed, calls }` | `mapOf` 的 `stats` | 这次做（#110） |
| `why` | `{ text, said }` | `whyOf`：模型自己的话；没有就空 | 这次做（#110） |
| `outcome` | `{ tone, text }` | `outcomeOf`：这一步的结果 | 这次做（#110） |

`digest`（星图摘要）是一个 `string`：每轮一行请求，每步写「为了什么、做了什么、结果」，每轮的汇报也写进去（#110）。它由上面的会话记录生成，不另调模型；没有想法的那一步写「没说原因」（#110）。固定标签在 `DIGEST_ZH`，其余句子取自中文词表；界面语言不是中文时摘要仍是中文。这次做（#110）。

真正的读取路径是当前会话的 DSH 事件：`sessionQuery.readSession`（`ds-bot/src/host/star-events.js` 的 `readSessionEvents`）。每次最多 `STAR_EVENTS_PAGE`（2000）条原始事件，返回 `hasMore` 和下一次的 `cursor`；页面按序合并各页，不再要转发服务。只允许本团队的 Bot 会话、群会话和已收纳的 DSH Agent 会话。

## Advisor（顾问）

### 配置

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `enabled` | `boolean` | issue #111；默认关 | 这次做（#111） |
| `advisor` | `{ kind: 'model' \| 'bot', ref: string }` | issue #111；默认指向上级，Anbot 之上关着 | 这次做（#111） |
| `triggers` | `('plan' \| 'stage' \| 'turn' \| 'stuck' \| 'manual')[]` | issue #111；定完计划后、每阶段后、一轮结束前、失败或卡住、手动 | 这次做（#111） |
| `maxPerTurn` | `number` | issue #111；每轮最多几次 | 这次做（#111） |
| `dailyTokens` | `number` | issue #111；每天最多花多少 token | 这次做（#111） |
| `include` | `{ diff: boolean, tests: boolean }` | issue #111；默认只看摘要，可加改动和测试输出 | 这次做（#111） |
| `delivery` | `'owner' \| 'subject' \| 'stop'` | issue #111；只给我看 / 同时发给主模型 / 严重问题先停 | 这次做（#111） |

### 意见

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | issue #111；每次意见一条 | 这次做（#111） |
| `at` | `number` | issue #111；记进会话 | 这次做（#111） |
| `botId` | `string` | issue #111；被看的主模型 | 这次做（#111） |
| `sessionId` | `string` | issue #111；记进它看的会话 | 这次做（#111） |
| `advisor` | `{ kind, ref }` | 同配置的 `advisor` | 这次做（#111） |
| `trigger` | `'plan' \| 'stage' \| 'turn' \| 'stuck' \| 'manual'` | 同配置的 `triggers` | 这次做（#111） |
| `digest` | `string` | 本文件的 `digest`；顾问默认只看它 | 这次做（#111） |
| `verdict` | `'must' \| 'should' \| 'may'` | issue #111；必须改、建议、可改可不改 | 这次做（#111） |
| `reason` | `string` | issue #111；每条带理由 | 这次做（#111） |
| `delivery` | `'owner' \| 'subject' \| 'stop'` | 同配置的 `delivery` | 这次做（#111） |
| `adopted` | `boolean \| null` | issue #111；采没采纳也记 | 这次做（#111） |

顾问是花钱的地方：默认关、有上限、默认只看星图摘要（issue #111）。专业 Bot 当顾问时，意见只发给它顾问的那个模型，不直接跟人说话。

## Intent reader（解读）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | issue #113；每次解读一条 | 这次做（#113） |
| `at` | `number` | issue #113 | 这次做（#113） |
| `sessionId` | `string` | issue #113；发起派活的会话 | 这次做（#113） |
| `want` | `string` | issue #113「我想要什么」 | 这次做（#113） |
| `object` | `string` | issue #113「对象是什么」 | 这次做（#113） |
| `constraints` | `string[]` | issue #113「有什么约束」 | 这次做（#113） |
| `missing` | `string[]` | issue #113「还缺什么」 | 这次做（#113） |
| `assignee` | `string` | issue #113「该交给谁」；接手的负责人或专业 Bot | 这次做（#113） |
| `risks` | `string[]` | issue #113「有什么风险」 | 这次做（#113） |
| `corrected` | `boolean` | issue #113；结果给我看一眼，我能当场纠正 | 这次做（#113） |
| `corrections` | `string[]` | issue #113；当场改了什么 | 这次做（#113） |

英文名定为 `intent reader`，中文名「解读」，出现在发起派活的对话里、派活之前的一张卡；结果同时交给接手的负责人（ADR-021、词表）。简单聊天不触发；每轮和每天有上限（issue #113）。

## Plan（套餐）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `'free' \| 'basic' \| 'pro'` | `state.plan.id`；`PLAN_TIERS`、`normalizePlan`（`ds-bot/src/host/plan.js`）；不认识的 id 退回 `free` | 这次做（#103） |
| `since` | `number` | `state.plan.since`（Unix 毫秒）；`normalizePlan`（`plan.js`）；老数据没有这条时在加载时写入 | 这次做（#103） |
| `name` | `string` | `PLAN_TIERS[].name`（`plan.js`）；英文源，界面用 `t()`；三档是 Free、Basic、Pro | 这次做（#103） |

只读接口 `plan`（`POST /api/bot`）的形状：

```json
{
  "current": { "id": "free", "since": 1796449355415 },
  "plans": [{ "id": "free", "name": "Free" }, { "id": "basic", "name": "Basic" }, { "id": "pro", "name": "Pro" }],
  "counts": { "professionalBots": 2, "scheduledTasks": 1, "workFolders": 2 }
}
```

- `counts.professionalBots`：`state.bots` 去掉 `mainBotIds` 后的条数（`planCounts`，`plan.js`）。
- `counts.scheduledTasks`：`schedulesView().tasks.length`（`ds-bot/src/host/schedules.js`）；服务不在时是 0。
- `counts.workFolders`：Bot 记录上的 `workDir` 与 `extraDirs` 去重后的条数（`planCounts`，`plan.js`）。

价格、计费周期和额度没有真实来源：页面在价格处写 Not connected yet（还没接），其它档的数值写 Not decided yet（还没定）；这一版没有写入路径，套餐不限制任何东西。原型 `docs/design/desktop-prototype/src/pages.js` 的 `PLANS[].price`、`per`、`includes` 是占位，不是契约（#115、#103）。

## Scheduled task（定时任务）

| 名称 | 类型 | 来源（文件和标识符） | 状态 |
|---|---|---|---|
| `id` | `string` | `entry.id`（`ds-bot/src/host/schedules.js`） | 已有（`schedules.js`） |
| `sessionId` | `string` | `sessionOf(entry)` | 已有（`schedules.js`） |
| `title` | `string` | `entry.title` | 已有（`schedules.js`） |
| `prompt` | `string` | `entry.prompt` | 已有（`schedules.js`） |
| `kind` | `'at' \| 'after' \| 'every' \| 'daily' \| 'weekly' \| 'cron'` | `timingOf`（建的时候）；`requestOf` 认得 `after` 和 `at`（`ds-bot/src/host/schedules.js`） | 已有（`schedules.js`） |
| `status` | `string` | `entry.status`（DSH 服务） | 已有（`schedules.js`） |
| `scheduledAt` | `string` | `entry.scheduledAt` | 已有（`schedules.js`） |
| `time` | `string?` | `entry.time` | 已有（`schedules.js`） |
| `weekdays` | `number[]?` | `entry.weekdays` | 已有（`schedules.js`） |
| `everySeconds` | `number?` | `entry.everySeconds` | 已有（`schedules.js`） |
| `timeZone` | `string?` | `entry.timeZone` | 已有（`schedules.js`） |
| `expression` | `string?` | `entry.expression` | 已有（`schedules.js`） |
| `botId` | `string?` | `ownerOf` 的 `botId` | 已有（`schedules.js`） |
| `roomId` | `string?` | `ownerOf` 的 `roomId` | 已有（`schedules.js`） |
| `state` | `'scheduled' \| 'overdue' \| 'paused' \| 'finished'` | `schedulesView` 推 | 已有（`schedules.js`） |
| `by` | `string` | 原型 `docs/design/desktop-prototype/src/data.js` 的 `SCHEDULES[].by` 是原型自己的字段 | 还没接 |

## 页面写入

界面写这些：Bot 的 `managers`、`dexNo`、`remark`、`archived`（这次做）；Goal 的进度由 Bot 的 `group_goal` 工具写，界面只发暂停、继续、终止、清除；工作流运行由 `workflow-run-cancel`、`workflow-run-dismiss`、`workflow-run-save`、`workflow-run-again`、`workflow-definition-remove` 写（`ds-bot/src/host/channel.js`）；定时任务由 `schedules` 系列写（`schedules.js`）。界面不写证据、不写品级、不写形态（设计说明 §1、§3、§4）。
