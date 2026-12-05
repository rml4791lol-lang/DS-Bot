# Anbot 文档导航

文档只有一张地图：就是这份 `docs/README.md`。新文档先在这里登记，不另建索引。

## 新代理从这里开始

按这个顺序读，不要跳：

1. **规则**：[AGENTS.md](../AGENTS.md) → [在 Anbot 做事的规矩](agents/working-rules.md) → [检查一个可点原型](agents/prototype-checks.md) → [参与开发（中文）](../CONTRIBUTING.zh.md)。界面改动先看 [UI 设计标准](design/ui-standard.md)。
2. **流程**：[Anbot 开发流程](../.agents/skills/anbot-dev-flow/SKILL.md)：issue → worktree → 门禁 → PR → 独立评审 → CI → 合并。分诊看 [issue-triage](../.agents/skills/issue-triage/SKILL.md)。
3. **设计说明**：[已定设计目录](plans/README.md)；这轮夜里的五份是 [Superagent 架构](plans/2026-12-02-superagent-architecture.md)、[工作流插件化](plans/2026-12-02-workflow-plugins.md)、[工作流运行](plans/2026-12-01-workflow-runs.md)、[进化与养成](plans/2026-12-03-evolution-and-grades.md)、[群聊 Goal](plans/2026-11-01-group-goal.md)。产品方向看 [愿景（中文）](vision.zh.md)。
4. **契约和词表**：[GLOSSARY.md](../GLOSSARY.md) 定名字；[桌面端数据契约](design/data-contract.md) 定页面读写的字段和状态。
5. **组件**：[共用组件与变量](design/components.md)；[UI 设计标准](design/ui-standard.md) 是准绳。
6. **开发说明**：[docs/dev/](dev/) 下每个功能一块怎么跑、怎么验、踩过什么坑。
7. **坑**：[DSH 客户端外壳的坑](agents/client-shell-traps.md)；原型页面的坑在 [检查一个可点原型](agents/prototype-checks.md) 的「页面才会暴露的坑」。
8. **确认界面**：[桌面端界面原型（2026-12-04）](design/desktop-prototype/README.md)，含可点 HTML、源码和三张总览截图。

## 这份地图里每份文档做什么

### 契约、词表与组件

| 文档 | 做什么 |
|---|---|
| [GLOSSARY.md](../GLOSSARY.md) | 一个概念一个名字；英文名、中文名、一句定义、代码或设计说明的位置 |
| [桌面端数据契约](design/data-contract.md) | 桌面页读写的字段、类型、来源和三个状态：已有、这次做、还没接 |
| [共用组件与变量](design/components.md) | 现成的按钮、分段、开关、卡片、侧栏、菜单、列表行、标签、左栏；ui-standard 的变量和用途 |
| [UI 设计标准](design/ui-standard.md) | 颜色、字体、间距、圆角、阴影、动效、组件规格、文案和无障碍 |
| [架构决策](../ARCHITECTURE_DECISIONS.md) | ADR：DSH 底座、任务与记忆、工作流、三层、证据门槛，以及 2026-12-05 的默认做法 |

### 上手与使用

| 文档 | 做什么 |
|---|---|
| [README（中文）](../README.zh.md) · [README (English)](../README.md) | 项目简介、安装（桌面应用 / DSH 插件 / Docker）、核心功能与设置入口 |
| [已知问题（中文）](known-issues.zh.md) · [Known issues](known-issues.md) | 常见问题与恢复步骤 |
| [内置用户手册](../ds-bot/src/host/skills/ds-bot-manual/SKILL.md) | 随插件分发的 `ds-bot-manual` 技能和分主题参考 |

### 模块说明

| 模块 | 说明文档 | 职责 |
|---|---|---|
| `ds-bot/` | [ds-bot/README.md](../ds-bot/README.md) | 核心 DSH 插件：服务端宿主、浏览器界面、`auto` 搜索 |
| `app/` | [app/README.md](../app/README.md) | 独立桌面应用：窗口、首次启动与导入、安装包与更新 |
| `mobile/` | [mobile/README.md](../mobile/README.md) | Expo React Native 客户端与浏览器远程导出 |
| `link/` | [link/README.md](../link/README.md) | 端到端加密连接协议与自建中转服务器 |
| `browser-plugins/` | [browser-plugins/README.md](../browser-plugins/README.md) | 可选交互式浏览器后端 |
| `docker/` | [docker/README.md](../docker/README.md) · [README.dev.md](../docker/README.dev.md) | Docker 部署与容器化开发环境 |

### 产品、架构与安全

| 文档 | 做什么 |
|---|---|
| [愿景（中文）](vision.zh.md) · [Vision (English)](vision.md) | 产品定位、两种形态、核心要求与取舍 |
| [安全模型](../SECURITY_MODEL.md) | 信任边界、资产分级、威胁模型与现行防护 |
| [视觉资产地图](anbot-assets.md) | 品牌、模型人格、头像、动效和源文件的现状与缺口 |
| [DSH 让步总账](plans/2026-10-13-dsh-concessions.md) | 因 DSH 自身限制所做的让步与当前边界 |
| [已定设计目录](plans/README.md) | 按领域分类的核心功能设计文档 |
| [架构速览](#架构速览) | 一张请求路径和模块边界图 |

### 其它文档

| 文档 | 做什么 |
|---|---|
| [系统架构](architecture.md) | 进程、请求路径和模块边界 |
| [消息与回合蓝图](design/architecture.md) | 消息、回合和交付的设计细节 |
| [个人 AI OS](design/personal-ai-os.md) | 系统级目标和部署配置 |
| [Bot 运维](design/bot-operations.md) | Bot 的运行、恢复和运维 |
| [Orca](design/orca.md) · [Orca 运行手册](design/orca-runbook.md) | 外部事务模式的参考与运行手册 |
| [工作流运行视觉稿](design/workflow-run.html) | 工作流运行的页面设计稿 |
| [竞品对比](design/agent-comparison.md) | 外部 agent 产品的对比 |
| [开发与运行手册](development-and-runbook.md) | 手动开发、测试台和运行 |
| [能力与扩展](capabilities-and-extensions.md) | 能力包、技能和扩展 |
| [插件开发](plugin-development.md) | 插件接口和开发方式 |
| [自我维护](self-maintenance.md) | 仓库自身的维护流程 |
| [代码复用登记](reuse/README.md) | 外部代码的采纳证据和登记 |
| [Issue tracker](agents/issue-tracker.md) · [Triage labels](agents/triage-labels.md) | issue 在哪里、标签怎么用 |
| [DSH 客户端外壳的坑](agents/client-shell-traps.md) · [检查一个可点原型](agents/prototype-checks.md) | 外壳和原型检查的坑 |
| [桌面端界面原型](design/desktop-prototype/README.md) | 已确认的可点原型、源码和截图 |

### 开发、发版与说明

| 文档 | 做什么 |
|---|---|
| [参与开发（中文）](../CONTRIBUTING.zh.md) · [Contributing](../CONTRIBUTING.md) | 环境、测试命令、分支与 PR 规则、发版步骤 |
| [开发说明（docs/dev）](#开发说明docsdev) | 每个功能怎么跑、怎么验、踩过的坑 |
| [更新日志](../CHANGELOG.md) | 各已发布版本的用户可见变更；PR 不改它 |

## 开发说明（`docs/dev/`）

今天只有下面几篇；每个 PR 随交一份，把自己的行加进这张表。

| 文档 | 这块讲什么 |
|---|---|
| [文档地基（2026-12-05）](dev/2026-12-05-docs-foundation.md) | 这一包文档怎么跑、怎么验、踩过的坑 |
| [工作台与模块页](dev/workbench.md) | 工作台的宿主记录与接口、卡片墙和模块页、怎么跑和验证、踩过的坑 |
| [会话星图开发说明](dev/star-map.md) | 事件 → 轨迹 → 星、组件接口、星图摘要与验证步骤 |
| [发版前真机检查](dev/release-checklist.md) | Windows / macOS / 插件版 / Android 发版前的真机验收清单 |
| [签名与信任说明](dev/release-signing.md) | 各平台签名状态、首次安装放行、Android 上传密钥与签名验证 |
| [源码分发检查](dev/source-distribution-checklist.md) | 源码分发包的检查清单 |
| [左栏](dev/left-column.md) | 三层金字塔、固定入口、底栏与账号菜单、手机端页面的实现与验证 |
| [套餐](dev/plans.md) | 套餐记录、只读 `plan` 接口、套餐页与账号菜单入口的实现与验证 |
| [冒烟测试里的工作流与聊天](dev/smoke.md) | 长工作流跑着时聊天那一步等什么、为什么偶发、怎么判断 |
| [三层与工单](dev/tier-and-tickets.md) | 专业 Bot 不与人对话的运行时保证、Ticket + Mandate、六态汇报、`.anbot/` 信任门禁 |
| [更新日志](../CHANGELOG.md) | 各已发布版本的用户可见变更历史 |

## 架构速览

```text
用户界面（桌面应用窗口 / DSH Desktop / DSH Web / 手机 App / 浏览器远程 / IM / 本地 MCP）
        │
        ▼  POST /api/bot · GET /api/bot/feed · Noise IK 中转 · 127.0.0.1:8797/mcp
ds-bot 服务端宿主（ds-bot/index.js + ds-bot/src/host/）
  ├── 团队与状态：roster · store · home-lock · feed · usage
  ├── 对话与执行：turns · delivery · parts · steward · bot-tasks · handoffs · btw
  ├── 群聊协作：groups · ledger · goals · tasks · group-search
  ├── 记忆与学习：memory · memory-review · memory-tidy · learning · chat-index
  ├── 能力与隔离：tools · capabilities · builtin-packs · connectors · secrets · permissions · privacy
  └── 外部桥接：local-agents · browser · computer · im · phone · mcp-server · deepseek-services
        │
        ▼  仅通过公开插件 API（不修改 DSH）
DeepSeek Harness（DSH 引擎：Agent 循环、Session 存储、模型服务、基础工具与插件系统）
```

- **单 Bot 单连续对话**：每个 Bot（含本地 Agent CLI）对外只有一条连续对话；上下文接近上限时由上下文管家自动压缩或换段，旧段归档可搜；耗时任务走后台异步任务。
- **配置隔离**：每个 Bot 拥有独立保存的配置（模型、思考强度、指令、工作文件夹、权限预设），不同于 DSH 的安装 profile。
- **请求路径**：模型 Bot 走 DSH Agent 循环与模型服务；本地 Agent Bot 走对应 CLI 自身的工具与模型；辅助调用在 Agent 循环外调用模型服务；独立服务（OCR/TTS/ASR）与网页搜索/抓取直接请求对应接口。
