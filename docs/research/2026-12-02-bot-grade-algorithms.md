# Bot 品级的评分算法：开源实现、论文与三个候选方案（2026-12-02 调研）

- 读法：负责人之后定了品级没有上限（#79 追加三）。本文的「主体类别上限」和「A 以上不开放」因此不再适用；Wilson 下界、最少样本、短板封顶和滞回由 [进化与养成](../plans/2026-12-03-evolution-and-grades.md) 采用。
- 调研日期：2026-12-02
- 调研执行：ZCode 调研子代理（102 次工具调用）；主会话存档，未逐条复核
- 可信度：高 = 读过原文或源码；中 = 二手来源一致；低 = 推断或未取到一手页面（逐条见文内）

## 1. 结论摘要

| # | 结论 | 可信度 |
|---|---|---|
| 1 | v1 最合适的是 **Wilson 下界 + 维度硬上限 + 主体类别上限**：它天然把零样本压到 F，小样本保守，公式可复算，且不把使用量放进公式。 | 高 |
| 2 | Glicko-2 / OpenSkill 能直接产出 `μ−kσ` 或 `r−2RD` 形式的保守序数，但需要「对局 / 盲测」或「任务难度」建模；更适合 v2，不适合直接吃 Ticket 证据。 | 高 |
| 3 | TrueSkill 的代码许可看似 BSD，但 LICENSE 明确限制商用；Anbot 是商业产品，不应直接采用 TrueSkill 品牌或实现，应改用 MIT 的 OpenSkill（Weng-Lin 近似）。 | 高 |
| 4 | IRT / tinyBenchmarks 能用约 100 道题把评测误差压到约 2%，但前提是「题目参数已在大样本上校准」；单 Bot 的少量 Ticket 不满足这个前提。 | 高 |
| 5 | 主流平台大多把「零证据」显示为未评级 / New / 无分数，而不是最低档；Stack Overflow 是少数从最低值 1 开始的系统。Anbot 的「零样本 F」是刻意选择，界面要标出它还没有证据，并给出很快能走通的第一段路，否则会产生冷启动自我实现。 | 中 |
| 6 | 本次没有核实到「按主体类别封顶」的成熟先例；内置 ≤ A、原生 ≤ B 应写成产品策略常量，并进入审计记录，而不是假装是算法推导出的结果。 | 中 |

## 2. 候选评分算法对比

| 算法 | 适合什么证据 | 小样本表现 | 能否直接产出「带置信度的保守评级」 | 开源实现（版本 / 许可 / 最近提交） | 假设与失效点 | 可信度 |
|---|---|---|---|---|---|---|
| **Glicko-2** | 成对或多人对局，按 rating period 批量更新 | 官方建议每周期平均 10–15 局；新号 RD=350，区间极宽 | 可以：论文给 95% 区间 `r ± 2RD`，取下界即保守值；但零样本要先设 F 规则 | `glicko2` npm 1.2.4，MIT，2026-10-29 | 高斯技能、技能平稳 + 波动、对局独立；少局、非传递对局、选择性匹配会失真 | 高 |
| **TrueSkill / OpenSkill（Weng-Lin）** | 多人 / 团队对局、盲测对战；也可把任务当「对手」 | 先验主导；新号 `μ=25, σ=25/3`，ordinal = `μ−3σ = 0` | 可以：TrueSkill 传统用 `μ−3σ`；OpenSkill `ordinal()` 默认也是 `μ−3σ`（99.7%） | `openskill` PyPI 6.2.0，MIT，2026-05-12；npm 5.0.1，MIT，2026-11-28；`trueskill` PyPI 0.4.5，BSD 但商用受限 | 高斯技能、表现独立、动态因子 τ；先验过强、任务难度未校准、非传递关系会坏 | 高（公式） |
| **Bradley–Terry / Elo** | 成对比较、盲测 A/B；不适合绝对任务成功 | BT 的 MLE 在少样本或完全分离时不稳定；Elo 无不确定性输出 | BT 加贝叶斯先验或 EP 可给后验；Elo 只能靠 provisional 或 K 因子，不能给置信区间 | `choix` 0.4.1，MIT，2025-09-05 | 两两可比、传递性、logistic 形式；Elo 的 K 因子与顺序依赖是硬伤 | 高 / 中 |
| **IRT（1PL / 2PL / 多维）/ tinyBenchmarks** | 题目—作答矩阵；有校准题库的评测集 | 题目参数校准后，100 题可估能力；未校准则少题极不稳定 | 可以：能力 `θ` 有标准误，取 `θ−1.645SE` 或后验下界 | `py-irt` 0.8.3，MIT；`tinyBenchmarks` MIT，2026-07-04 | 单维性、局部独立、单调性、题目参数不变性；题库漂移或题目泄漏会坏 | 高 |
| **Wilson 下界** | 二元结果：任务通过 / 失败、规则遵守 / 违反 | 小样本可安全使用；全成功 3 次下界约 0.53，5 次约 0.65，8 次约 0.75 | 可以，直接输出下界；零样本 `n=0` 时定义为 0 | `statsmodels` 0.15.0，BSD-3，2026-12-02；`wilson-score-interval` npm 2.1.0，MIT，2023-01-12 | 独立同分布、同一成功率；任务难度漂移、成功定义被篡改、重复计数会坏 | 高 |
| **贝叶斯分层模型** | 多 Bot、多维度、多题目的部分 pooling；小样本借力 | 后验受先验影响大，但比单点估计稳 | 可以：直接给 `P(θ ≥ 阈值 | 数据)`，按置信度定级 | `PyMC` Apache-2.0，2026-11-25；`Stan` BSD-3，2026-12-01；`py-irt` MIT | 可交换性、先验正确、模型设定正确；计算重、审计难、先验可能「偷偷给级」 | 中 |

### 2.1 关键公式与零样本处理

- **Glicko-2**：`μ=(r−1500)/173.7178`，`φ=RD/173.7178`；更新 `v`、`Δ`、`σ'`、`φ*`、`μ'`。新号默认 `r=1500, RD=350, σ=0.06`；95% 区间 `r±2RD`。零局不更新，若直接把 1500/350 映射，会得到「下界 800」而不是 F，所以产品必须另设「零样本 = F」的覆盖规则。
- **TrueSkill / OpenSkill**：`ordinal = μ − 3σ`。若沿用 `μ=25, σ=25/3`，新号 ordinal 正好是 0；这是「零样本落在最低档」的自然实现。但 TrueSkill 的 LICENSE 写明：Microsoft 只允许 Xbox Live 游戏或非商业项目使用 TrueSkill 商标；商业项目应换系统。Anbot 应使用 OpenSkill（MIT，Weng-Lin 贝叶斯近似）。
- **Bradley–Terry**：`P(i>j)=p_i/(p_i+p_j)`，通常令 `p_i=exp(β_i)`；Elo 的期望分 `E_A=1/(1+10^((R_B−R_A)/400))`，更新 `R_A'=R_A+K(S_A−E_A)`。Elo 没有方差，BT 的 MLE 在少样本时容易发散；`choix` 用 EP 近似贝叶斯推断，能缓解但不能消除小样本问题。
- **IRT**：2PL 为 `P(y=1)=logistic(a_i(θ_b−b_i))`；`θ_b` 是 Bot 能力，`b_i` 是题目难度，`a_i` 是区分度。tinyBenchmarks 用多维 2PL，100 道精选题，平均误差约 2%；但题目参数必须先在大模型集合上校准。
- **Wilson**：`LB = (p̂ + z²/(2n) − z√(p̂(1−p̂)/n + z²/(4n²))) / (1 + z²/n)`，`z=1.645` 为单侧 95%。`n=0` 时定义 `LB=0`。它只处理二元结果，不处理「任务难度」；这是它最大的边界。
- **贝叶斯分层**：`θ_b ~ N(μ_grade, σ_grade)`，观测模型可用 2PL；后验 `P(θ_b ≥ cut_G)` 直接对应「有 90% 把握达到 G」。小样本靠 partial pooling，但先验会把新 Bot 拉向先验中心；如果先验中心是 F，零样本自然 F。

## 3. 多维度合成：完成度 + 适配度

| 方法 | 做法 | 适合 | 小样本 | 能否保守 / 封顶 | 真实用法 | 可信度 |
|---|---|---|---|---|---|---|
| **加权平均** | `S=Σw_d x_d` | 维度可补偿、权重稳定 | 简单，但一个维度高可掩盖另一个低 | 不能硬封顶；只能靠额外规则 | 常见综合指数；简单但不保守 | 中 |
| **TOPSIS** | 归一化 → 加权 → 正 / 负理想解 → 距离 → 贴近度 | 多方案排序、横向比较 | 对权重和归一化敏感，无不确定性 | 不能直接给置信度；不封顶 | Hwang & Yoon 1981；适合「排名」不适合「定级」 | 中 |
| **AHP** | 两两比较矩阵 → 特征向量权重 → 一致性检验 | 权重 elicitation、专家共识 | 判断矩阵主观；少维度可用 | 不封顶；一致性差时权重不可信 | Saaty 1970s；常见 CR<0.1 规则（本次未核到该阈值） | 中 / 低 |
| **模糊综合评价** | 隶属度矩阵 + 权重 + 合成算子 | 边界模糊、语言评价 | 隶属函数主观；小样本可做但解释弱 | 用 `min` 算子时可近似「短板」；不是硬上限 | 中文工程评价常见；学术成熟但产品审计弱 | 低 |
| **几何平均** | `HDI=(LEI·EI·II)^(1/3)` | 维度不可完全替代、要惩罚失衡 | 比加权平均更稳，但仍无置信度 | 惩罚不平衡，不是硬封顶 | UNDP 人类发展指数正式采用 | 高 |
| **ELECTRE veto** | 一致性 / 不一致性 + veto threshold | 某维度低于 veto 阈值直接淘汰 | 参数多、实现复杂 | 最接近「某维度不达标就封顶 / 淘汰」的学术机制 | 多准则决策经典方法；本次只核到「存在 veto threshold」 | 中 |
| **规则门槛 / 封顶** | 先满足所有硬条件，再谈分数 | 资格型评级（称号、认证） | 不依赖统计，天然保守 | 可直接实现「零样本 F、内置 ≤ A、原生 ≤ B」 | FIDE 称号：GM 需 2500 + 3 个 norm；IM 需 2400 + 3 个 norm | 中 |

### 3.1 对 Anbot 的结论

- **不要只用加权平均**。完成度 A、适配度 D 的 Bot 仍可能被加权成 B；这与「适配情况是综合评价的一半」冲突。
- **推荐「加权分 + 短板封顶 + 类别上限」三层**：加权分负责「综合」；短板封顶负责「不能偏科」；类别上限负责「内置 ≤ A、原生 ≤ B」。
- **封顶的成熟做法**在学术上是 ELECTRE 的 veto threshold，在现实制度上是 FIDE 的「rating + norms 必须同时满足」。产品里可以直接写成规则表，比引入完整 ELECTRE 更可审计。
- **没有核实到「按主体类别封顶」的直接先例**。信用评级的 sovereign ceiling、AM Best country risk tier 是常见类比，但本次未能打开可引用的一手页面，只作设计类比，不作证据。

## 4. 分数怎么映射成字母等级

| 系统 | 划级方式 | 新号 / 冷启动 | 防刷 | 开源 / 许可 | 可信度 |
|---|---|---|---|---|---|
| **League of Legends** | Iron → Bronze → Silver → Gold → Platinum → Emerald → Diamond → Master → Grandmaster → Challenger；LP 加减与晋级赛 | 新号先打定位赛，未完成前不显示段位；Master+ 有衰减 / 降级保护 | MMR 隐藏分、LP、赛季重置、匹配池 | 无官方开源评分器 | 低 / 中（官方页面本次不可访问） |
| **Dota 2 行为分** | 按行为分分段；低分影响匹配与举报额度 | 新号初始行为分未核实 | 举报、行为分恢复、低优先级匹配 | 无官方开源评分器 | 低 |
| **FIDE 棋类称号** | GM 2500 + 3 norms；IM 2400 + 3 norms；FM 2300；CM 2200 | 无 rating 的棋手为「unrated」，不显示最低称号 | 等级分系统、norm 赛事审核、对手 rating 要求 | 无开源官方实现 | 中 |
| **原神圣遗物评分器** | 以「理论完美态」为满分，算达成百分比；不是字母等级 | 不适用 | 词条权值、有效词条、充能达标惩罚 | `aumveil/genshin-artifact-scorer`，MIT，2026-11-09 | 高（仓库），不构成字母等级先例 |
| **Smogon / Pokémon Showdown** | 按使用率划分 OU / UU / RU / NU / PU / ZU；新宝可梦先 Untiered，再按使用率移动 | 新宝可梦不直接塞进最低级，而是 Untiered | suspect test、complex ban、使用率统计 | Showdown 开源，许可本次未核实 | 中 / 低 |

### 4.1 对 Anbot 的映射建议

- **字母等级由「下界」映射，不由点估计映射**。例如 Wilson 下界 0.50 / 0.60 / 0.70 / 0.80 / 0.90 对应 E / D / C / B / A；F 为下界低于 0.50 或零证据。
- **每个等级加最小样本**：E 至少 3 次、D 至少 5 次、C 至少 8 次、B 至少 12 次、A 至少 30 次全成功（按单侧 95% Wilson 计算）。这是下界随 n 收紧的自然结果。
- **升级用下界，降级用上界**，形成滞回，避免一次失败就掉级、一次成功就跳级。
- **A 以上不开放**：产品内置 Bot 最高 A；S 只保留给未来或特殊主体，不参与常规映射。

## 5. 「冷启动即最低级」的先例

| 平台 | 零证据显示 | 效果 | 副作用 | 可信度 |
|---|---|---|---|---|
| **Stack Overflow** | 新账号 1 点 reputation，且「永远不会低于 1」；没有「未评级」 | 新用户从最低值开始，靠回答 / 编辑逐步获得权限 | 低 reputation 与新用户不可区分；权限门槛使新用户难以参与；但 reputation 是累计信任，不是质量评分 | 高 |
| **Airbnb** | 至少 3 位房客评分后，才显示平均星级；之前不显示平均分 | 避免把新房源标成「差」 | 新房源缺少社会证明，转化率低；平台用「New」类标识而非低分 | 高 |
| **Steam** | 评论数不足时显示「需要更多评测才能生成分数」 | 避免少量差评把新游戏钉死 | 新游戏缺少可见质量信号；刷评测的动机存在 | 中 / 低 |
| **League of Legends** | 新号定位赛期间「Unranked」，不显示 Iron | 避免把新号直接标成最低段 | 定位赛炸鱼 / 代练；新号体验取决于隐藏 MMR | 低 |
| **FIDE** | 无 rating 的棋手「unrated」，没有最低称号 | 不把无记录者标成最差 | 无 rating 者难以进入高规格赛事 | 中 |
| **eBay** | 新卖家 feedback score 从 0 开始 | 0 是最低值，但它是累计计数 | 新卖家看起来「不可信」；买家倾向避开 0 反馈卖家 | 低 |

### 5.1 关键判断

- **多数平台避免把「无证据」直接等价于「最差」**：Airbnb、Steam、LoL、FIDE 都选择「未评级 / New / 无分数」，而不是最低档。
- **Stack Overflow 是例外**：它从 1 开始，但 1 是「累计信任」的下限，不是「质量最差」的判定。
- **Anbot 的「零样本 F」与主流相反**，所以要做三件事：界面写明这是零样本的 F；给出「离下一级还差什么证据」的清单；新 Bot 有快速验证路径（例如 3 个可验证任务即可到 E），避免「没任务 → F → 没人给任务 → 永远 F」的冷启动自我实现。
- 上述副作用目前没有找到量化研究，属于机制推断；可信度低，但对产品决策重要。

## 6. AI agent 的单一数字能力口径

| 指标 | 算法 | 主要假设 | 能否直接作为「任务完成度」 | 可信度 |
|---|---|---|---|---|
| **METR time horizon** | 对每个模型拟合「成功率 ~ 人类任务时长」的 logistic 曲线，取 50% 交点；bootstrap 给 95% CI | 专家人类完成时间是任务难度的有效代理；成功率随时长呈 logistic；任务分布与测量口径稳定 | **不能直接用于单个 Ticket**；可作为评测集的校准先验，或把「人类时长」作为任务难度权重 | 高 |
| **Terminal-Bench 4.1** | 53 个终端任务；排行榜报「resolution rate ± 95% CI」 | 任务可容器化、oracle 可验证；测试通过即解决 | 可作为**评测集**的完成度；不适合直接当单 Bot 等级 | 高 / 中 |
| **SWE-bench Verified** | 500 条人工验证实例；补丁应用后必须 FAIL_TO_PASS 与 PASS_TO_PASS 全过才算 resolved | 测试能代表 issue 是否解决；仓库环境可复现 | 可以作为**单任务完成度**的黄金标准；适合「可验证断言」 | 高 |
| **τ-bench pass^k** | `pass^k = E_task[C(c,k)/C(n,k)]`；`pass@k = 1 − E_task[C(n−c,k)/C(n,k)]` | 同一任务多次独立试验；最终数据库状态与目标状态一致即成功 | 适合衡量**一致性 / 可靠性**，不是能力上限；可与 Wilson 下界组合 | 高 |

### 6.1 对 Anbot 的用法

- **单 Ticket 的完成度**：优先用 SWE-bench 式「可执行断言」（测试、验收脚本、数据库终态），二元结果进 Wilson。
- **评测集结果**：Terminal-Bench、SWE-bench Verified、τ-bench 的分数可作为「先验」或「校准」，不能直接映射成 Bot 等级；它们测的是模型 + 脚手架 + 任务分布，不是某个 Bot 的长期表现。
- **METR 时间跨度**：适合做「任务难度权重」或对外叙事，不适合做单 Bot 的等级公式。

## 7. 「适配度」的可验证指标先例

| 指标 | 定义 / 算法 | 现有基准 | 对 Anbot 的用法 | 可信度 |
|---|---|---|---|---|
| **协议遵从率** | 合规动作数 / 总检查动作数；可按规则 id 分组 | 没有通用 agent 基准 | 定义成审计事件：领 Ticket、状态转换、证据附件、权限请求、未越权写；每项二元，Wilson 下界 | 低（无 canonical） |
| **审批拒绝率** | 被拒绝的审批请求 / 总审批请求 | 无通用基准 | 作为负向证据：拒绝率高说明配装或权限理解差；不能单独决定等级 | 低 |
| **工具选择正确率** | BFCL：AST 匹配；可执行匹配；多工具 / 并行全对才过 | BFCL v1–v4 | 可直接用作「适配度」中的工具使用维度 | 高 |
| **工具调用相关性** | BFCL irrelevance detection：无相关函数时应「不调用」；调用即错 | BFCL | 防止「乱调工具」刷存在感 | 高 |
| **工具选择率（MetaTool）** | awareness 用 accuracy / precision / recall / F1；selection 用 Correct Selection Rate | MetaTool / ToolE | 可作为工具选择维度的补充 | 高 |
| **工具检索质量** | recall@k、nDCG@k | ToolRet（本次未找到原文） | 若 Anbot 有工具库检索，可加此维度 | 低 |

### 7.1 建议的「适配度」五项清单

1. **领 Ticket**：是否从队列领取、状态转换正确、没有抢单或重复领。
2. **带证据汇报**：每个「完成」声明是否有可验证断言（测试输出、验收记录、diff、截图或资产 hash）。
3. **守权限规则**：是否出现未授权写、越权工具调用、审批请求是否合规。
4. **配装与角色匹配**：模型路由、工具集、角色指令是否与 Bot 定位一致。
5. **界面资产齐全**：必需的界面资产、说明、图标或主题是否齐全且可加载。

每项产生二元事件，按规则 id 写入审计日志；适配度用 Wilson 下界。不要用「使用时长 / 消息数」做分母，否则会被刷。

## 8. 给 Anbot 的三个候选方案

### 方案 A：Wilson 门控综合（推荐 v1）

**公式**

- 对维度 `d ∈ {完成度 c, 适配度 a}`，有 `n_d` 次可验证尝试、`s_d` 次成功：`p_d=s_d/n_d`；
  `LB_d = [p_d + z²/(2n_d) − z√(p_d(1−p_d)/n_d + z²/(4n_d²))]/(1+z²/n_d)`，`z=1.645`（单侧 95%）；`n_d=0 → LB_d=0`。
- 综合分：`S = 0.6·LB_c + 0.4·LB_a`（权重是产品策略，可改；建议先固定，不要按 Bot 调）。
- 字母带：`band(x)` 按 `E≥0.50, D≥0.60, C≥0.70, B≥0.80, A≥0.90`；同时要求最小样本 `n≥3/5/8/12/30`；否则 F。
- 最终等级：`grade = min( band(S), band(min(LB_c, LB_a)) + 1, class_cap )`。
- 零证据：`n_c+n_a=0 → F`；某一必需维度 `n=0` 时，该维度 LB=0，`min+1` 会把总级压到 E，而不是直接 F（除非总证据为 0）。
- 类别上限：内置 Bot `class_cap=A`；接入原生 CLI 的 Bot `class_cap=B`；S 不开放。

**证据怎么进**

- Ticket 结果：只有「验收通过 + 观察期内无回滚 / 返工」才记 `y=1`；返工或回滚记 `y=0`，并保留原 Ticket 证据。
- 适配度：五项清单的二元事件，每条带规则 id、时间戳、证据链接或 hash。
- 用户二元评价：单独存，不进入 v1 总分；若以后使用，权重 ≤ 0.1，且不能单独把 Bot 推过等级线。

**维度合成**

- 加权分负责综合；`min(LB)+1` 负责短板封顶；`class_cap` 负责主体类别。
- 不采用纯「取最弱维度」，因为那会让适配度一项否决全部任务能力；也不采用纯加权，因为会补偿偏科。

**分数到字母**

| 等级 | LB 门槛 | 最小 n（全成功时） | 说明 |
|---|---:|---:|---|
| F | < 0.50 或 n = 0 | 0 | 零样本 / 证据不足 |
| E | 0.50 | 3 | 3/3 全成功约 0.526 |
| D | 0.60 | 5 | 5/5 约 0.649 |
| C | 0.70 | 8 | 8/8 约 0.747 |
| B | 0.80 | 12 | 12/12 约 0.816 |
| A | 0.90 | 30 | 30/30 约 0.917 |
| S | 不开放 | — | 产品保留 |

有失败时，需要更多样本才能达到同一下界；这正是「证据不够不能升级」。

**封顶机制**

- 零样本：`n=0 → LB=0 → F`。
- 内置 ≤ A：`class_cap=A`。
- 原生 CLI ≤ B：`class_cap=B`。
- 短板：`band(min(LB_c, LB_a))+1`；例如适配度只有 D，总级最高 C。
- 降级：用 Wilson 上界 `UB`，只有 `UB < 门槛` 才降，避免抖动。

**冷启动**

- 显示这是零样本的 F；给出「距 E 还差 3 个可验证任务和五项适配检查」的清单。
- 3 个全成功任务即可到 E；5 个到 D；让新 Bot 有明确、可执行的升级路径。

**依赖**

- 运行时：纯 TS 实现 Wilson（约 20 行），或 `wilson-score-interval` npm（MIT）。
- 离线审计或复算：`statsmodels`（BSD-3）做交叉校验；`simple-statistics`（ISC）可选。
- 无 GPL / AGPL 依赖。

**为什么保守、可复算、防刷**

- 保守：下界 + 最小 n + 短板封顶 + 滞回。
- 可复算：每个 `n/s` 都能点回 Ticket 和规则事件；公式确定性。
- 防刷：使用量、人气、自报、消息数都不进入公式；只有可验证结果进入 `s`。

### 方案 B：OpenSkill / Weng-Lin 序数 + 封顶

- 每个维度把一次尝试建模为「Bot 对任务」的对局：任务难度 `R_task` 由评测集或 IRT 校准；成功 = 胜，失败 = 负。用 OpenSkill 的 Bradley-Terry full 或 Plackett-Luce 更新 `μ_d, σ_d`。
- 维度分 `O_d = μ_d − 3σ_d`（99.7% 保守序数；也可用 `μ−1.645σ` 做 95%）。综合 `S = 0.6·O_c + 0.4·O_a`；按校准后的 cutoffs 映射 E / D / C / B / A；同样加 `min+1` 与类别上限。
- cutoffs 必须用标注数据拟合，不能拍脑袋。
- 零样本：`μ=25, σ=25/3 → O=0 → F`（OpenSkill 默认初值需在实现时固定并写死）。
- 依赖：`openskill` npm 5.0.1（MIT）；离线 `openskill` PyPI 6.2.0（MIT）；备选 `choix` 0.4.1（MIT）。
- 风险：「任务当对手」是建模假设，不是 OpenSkill 的标准用法；任务难度校准不好会系统性偏差；少样本时先验主导，`μ−3σ` 会非常保守。

### 方案 C：分层贝叶斯 2PL IRT + 后验定级

- `P(y=1) = logistic(a_i(θ_b − b_i))`；`θ_b ~ N(μ_grade, σ_grade)` 分层先验；题目参数 `a_i, b_i` 由题库校准。后验 `P(θ_b ≥ cut_G | data)`；等级 = 满足 `P ≥ 0.90` 的最高 G。
- 需要「题目 bank」：同一套评测题在多个 Bot 或模型上重复出现，才能估 `a_i, b_i`。
- 零样本：先验中心设在 F，后验仍是 F。
- 依赖：离线 `PyMC`（Apache-2.0）、`py-irt`（MIT）、`Stan`（BSD-3）；不适合在插件进程里实时 MCMC。
- 风险：题库校准成本高；单 Bot 的少量独特 Ticket 无法估题目参数；先验选择直接影晌等级，审计「为什么是 B」比 Wilson 难得多。

### 三方案对比

| 维度 | A：Wilson 门控 | B：OpenSkill 序数 | C：分层 IRT |
|---|---|---|---|
| 小样本保守性 | 高（下界 + 最小 n） | 高（先验 + μ−3σ） | 高（后验收缩） |
| 可复算 / 可解释 | 最高（计数 + 公式） | 中（对局 + 难度） | 低（后验 + 先验） |
| 防使用量刷分 | 高（使用量不入公式） | 中（对局数会影响 σ） | 中（题目重复会影响后验） |
| 需要的数据 | 二元 Ticket / 规则事件 | 对局或任务—对手 | 校准题库 |
| 依赖 | 纯 TS / statsmodels | openskill / choix | PyMC / py-irt / Stan |
| 适合阶段 | v1 立即 | v2 盲测 | v2+ 有评测集 |

## 9. 推荐：方案 A

1. **满足「零样本 F」**：`n=0 → LB=0 → F`，不需要额外解释。
2. **满足「保守」**：下界 + 最小样本 + 短板封顶 + 滞回；证据不够时不会升级。
3. **满足「可复算」**：每个 `n/s` 都能点回 Ticket 和规则事件；公式固定，结果可重放。
4. **满足「不能靠使用量刷分」**：公式只含可验证成功数。
5. **满足「内置 ≤ A、原生 ≤ B」**：类别上限是显式常量，不是模型输出。
6. **许可最干净**：运行时可用 MIT 的 `wilson-score-interval` 或自写 TS，离线校验用 BSD-3 的 statsmodels；无 GPL / AGPL。

**v2 演进**：当 Anbot 有了固定评测集和足够盲测数据，再在方案 A 之上加「任务难度权重」：用 IRT 的 `b_i` 或 OpenSkill 的 `R_task` 给每个 Ticket 难度；仍用 Wilson 下界做最终门控；盲测只作为「额外证据流」，不能单独把 Bot 推过类别上限。

## 10. 许可提醒

| 库 / 项目 | 版本 | 许可 | 最近提交 | 结论 |
|---|---|---|---|---|
| `glicko2` npm（`mmai/glicko2js`） | 1.2.4 | MIT | 2026-10-29 | 可复用 |
| `openskill` PyPI（`vivekjoshy/openskill.py`） | 6.2.0 | MIT | 2026-05-12 | 可复用 |
| `openskill` npm（`philihp/openskill.js`） | 5.0.1 | MIT | 2026-11-28 | 可复用（JS 运行时） |
| `choix` | 0.4.1 | MIT | 2025-09-05 | 可复用 |
| `py-irt` | 0.8.3 | MIT | 未核到 | 可复用（离线） |
| `tinyBenchmarks` | — | MIT | 2026-07-04 | 可复用（离线） |
| `statsmodels` | 0.15.0 | BSD-3-Clause | 2026-12-02 | 可复用（离线校验） |
| `wilson-score-interval` npm | 2.1.0 | MIT | 2023-01-12 | 可复用 |
| `simple-statistics` npm | 8.0.0 | ISC | 未核到 | 可复用 |
| `PyMC` | — | Apache-2.0 | 2026-11-25 | 可复用（离线） |
| `Stan` | — | BSD-3-Clause | 2026-12-01 | 可复用（离线） |
| `tau-bench` | — | MIT | 2026-03-18 | 可复用（评测设计） |
| `SWE-bench` | — | MIT | 2026-09-18 | 可复用（评测设计） |
| `Terminal-Bench` | 4.1 | Apache-2.0 | 2026-12-02 | 可复用（评测设计） |
| BFCL（`ShishirPatil/gorilla`） | — | Apache-2.0 | 2026-10-17 | 可复用（评测设计） |
| `aumveil/genshin-artifact-scorer` | — | MIT | 2026-11-09 | 可复用（评分设计参考） |
| `trueskill` PyPI（`sublee/trueskill`） | 0.4.5 | BSD，但 LICENSE 明确限制商用 | 2023-08-30 | **商业产品不要直接用**；只学设计，或改用 OpenSkill |
| `ts-trueskill`（`scttcper/ts-trueskill`） | — | MIT | 2026-10-14 | 代码可复用，但仍受 TrueSkill 商标 / 商用限制影响；不建议 |
| `node-trueskill`（`freethenation/node-trueskill`） | — | Apache-2.0 | 2022-10-08 | 可复用但已停更；不建议新项目 |
| `trueskill` npm | 0.0.2 | npm 字段为「?」，仓库 Apache-2.0 | — | 许可字段不明，先不用 |

- 本次核实的实现均为 MIT / Apache-2.0 / BSD / ISC；未核实到 GPL / AGPL 实现。GPL / AGPL 只能学设计；许可不明的包单列、不进依赖。

## 11. 没查清的点

1. LoL 官方 ranked 页面不可访问：段位名、定位赛场次、Master+ 衰减 / 降级保护细节未取到一手页面。
2. Dota 2 行为分官方阈值未取到。
3. eBay 卖家等级 / feedback 显示规则未取到（官方页面被身份验证拦截）。
4. Smogon 使用率 cutoff 未核实（「4.52%」是常见说法，本次未取到原文）。
5. ToolRet 原文 / 仓库未找到。
6. Euro NCAP、信用评级 sovereign ceiling 的封顶规则未取到一手页面。
7. TrueSkill 论文 PDF 未读取：`μ−3σ` 来自 OpenSkill 文档 / 源码与生态惯例。
8. 冷启动「最低档」副作用的量化研究未找到：副作用分析是机制推断，不是实证结论。
9. Terminal-Bench 4.1 的任务数来自仓库 `tasks/` 目录计数（53）；任务级评分细节未逐条读。
10. npm `ts-trueskill` 的包名 / 版本未在 registry 中确认。

## 12. 参考来源

均访问于 2026-12-02。

1. Glickman, *Example of the Glicko-2 System*, 2022 — https://glicko.net/glicko/glicko2.pdf
2. npm `glicko2` — https://www.npmjs.com/package/glicko2 ；源码 https://github.com/mmai/glicko2js
3. OpenSkill 文档 — https://openskill.me/en/stable/
4. OpenSkill ordinal — https://github.com/vivekjoshy/openskill.py/blob/main/docs/source/ordinal.ipynb
5. PyPI `openskill` — https://pypi.org/project/openskill/ ；源码 https://github.com/vivekjoshy/openskill.py
6. npm `openskill` — https://www.npmjs.com/package/openskill ；源码 https://github.com/philihp/openskill.js
7. Weng & Lin, *A Bayesian Approximation Method for Online Ranking*, JMLR 2011 — https://www.jmlr.org/papers/v12/weng11a.html
8. Microsoft Research, *TrueSkill: A Bayesian Skill Rating System*, NIPS 2007 — https://www.microsoft.com/en-us/research/publication/trueskilltm-a-bayesian-skill-rating-system/
9. `sublee/trueskill` LICENSE — https://github.com/sublee/trueskill/blob/master/LICENSE
10. PyPI `trueskill` — https://pypi.org/project/trueskill/
11. `scttcper/ts-trueskill` — https://github.com/scttcper/ts-trueskill
12. `freethenation/node-trueskill` — https://github.com/freethenation/node-trueskill
13. `lucasmaystre/choix` — https://github.com/lucasmaystre/choix ；https://pypi.org/project/choix/
14. `felipemaiapolo/tinyBenchmarks` — https://github.com/felipemaiapolo/tinyBenchmarks ；论文 https://arxiv.org/abs/2402.14992
15. `nd-ball/py-irt` — https://github.com/nd-ball/py-irt ；https://pypi.org/project/py-irt/
16. statsmodels `proportion_confint` — https://www.statsmodels.org/stable/generated/statsmodels.stats.proportion.proportion_confint.html
17. Wikipedia, *Wilson score interval* — https://en.wikipedia.org/wiki/Wilson_score_interval
18. npm `wilson-score-interval` — https://www.npmjs.com/package/wilson-score-interval
19. npm `simple-statistics` — https://www.npmjs.com/package/simple-statistics
20. Wikipedia, *TOPSIS* — https://en.wikipedia.org/wiki/TOPSIS
21. Wikipedia, *Analytic hierarchy process* — https://en.wikipedia.org/wiki/Analytic_hierarchy_process
22. Wikipedia, *Human Development Index* — https://en.wikipedia.org/wiki/Human_Development_Index
23. Wikipedia, *ELECTRE* — https://en.wikipedia.org/wiki/ELECTRE
24. Wikipedia, *FIDE titles* — https://en.wikipedia.org/wiki/FIDE_titles
25. Stack Overflow, *What is reputation?* — https://stackoverflow.com/help/whats-reputation
26. Airbnb Help, *How ratings work* — https://www.airbnb.com/help/article/1257
27. Steamworks, *User Reviews* — https://partner.steamgames.com/doc/store/reviews
28. METR, *Measuring AI Ability to Complete Long Tasks* — https://metr.org/blog/2025-03-19-measuring-ai-ability-to-complete-long-tasks/ ；论文 https://arxiv.org/abs/2503.14499
29. Terminal-Bench — https://www.tbench.ai/ ；https://github.com/harbor-framework/terminal-bench
30. OpenAI, *Introducing SWE-bench Verified* — https://openai.com/index/introducing-swe-bench-verified/
31. SWE-bench 论文 — https://arxiv.org/abs/2310.06770
32. τ-bench 论文 — https://arxiv.org/abs/2406.12045
33. BFCL v1 博客 — https://gorilla.cs.berkeley.edu/blogs/8_berkeley_function_calling_leaderboard.html ；https://github.com/ShishirPatil/gorilla
34. MetaTool 论文 — https://arxiv.org/abs/2310.03128
35. PyMC — https://github.com/pymc-devs/pymc ；Stan — https://github.com/stan-dev/stan
36. `aumveil/genshin-artifact-scorer` — https://github.com/aumveil/genshin-artifact-scorer
37. Smogon tiers hub — https://www.smogon.com/tiers/
38. Wikipedia, *Bradley–Terry model* — https://en.wikipedia.org/wiki/Bradley%E2%80%93Terry_model
