# DS-Bot architecture decisions

Snapshot: 2026-12-02. These are product-architecture decisions for the AI-OS refactor, not implementation plans. The detailed message/turn blueprint remains [`docs/design/architecture.md`](docs/design/architecture.md).

The system-level target and deployment configuration are in [`docs/design/personal-ai-os.md`](docs/design/personal-ai-os.md).

Status values: **Accepted**, **Superseded**, **Proposed**. Every accepted decision names a reopen condition so it can be challenged by evidence instead of preference.

---

## ADR-001 — DSH is the only Agent Runtime and a mutable substrate

- **Status:** Accepted
- **Context:** DS-Bot currently runs every Bot through DSH Sessions and the DSH agent loop. Hermes Agent, OpenCode, Pi, Goose, LangGraph and Temporal all provide competing loop/session/state models. DSH is also the shared substrate for general Session, Turn, Tool and UI contracts, so treating it as permanently frozen would force product-specific workarounds into DS-Bot.
- **Decision:** DSH remains the only Agent Runtime and is a mutable foundation. General Session, Turn, Tool and UI contracts should land in DSH first when they are shared concerns; Bot-team organization, product semantics and the control center remain DS-Bot concerns. DSH changes happen in an independent DSH branch with a synchronized pinned version, cross-repo tests and a rollback path. DS-Bot does not add a second Agent Runtime.
- **Consequences:**
  - Model calls, tool calls, step boundaries, cancellation, compaction and Session replay remain DSH responsibilities.
  - DS-Bot owns Bot identity, teams, rooms, handoffs, memory semantics and the control center.
  - External runtimes may be run as independent products or external services, but may not be embedded as a second execution authority.
  - Production installs are never patched in place; a DSH change is released as a versioned dependency that both repositories can test and roll back.
- **Reopen condition:** DSH cannot expose a required lifecycle fact through a documented plugin API after a minimal compatibility spike; the proof must include the missing API and why a wrapper cannot recover it.

## ADR-002 — DS-Bot remains the only product and organization authority

- **Status:** Accepted
- **Context:** Hermes Bot Mode, OpenMausBot and DS-Bot all define rosters, Bot profiles, group membership and admin roles. Combining their models would create two sources of truth.
- **Decision:** Main Bots, member Bots, groups, admins, sections, model choice, workspace and capability attachment remain DS-Bot state. DSH provides execution identity and Session services beneath that state.
- **Consequences:**
  - “Chief Agent” is a product role over Main Bot plus group goals, not a fourth Bot type.
  - External projects cannot own a second roster or a second control center.
  - Any imported algorithm must accept DS-Bot ids and authorization checks at its boundary.
- **Reopen condition:** The product explicitly changes from a Bot/team model to a different primary object; that requires a product-direction decision and a migration design.

## ADR-003 — DSH upgrades are pinned compatibility releases

- **Status:** Accepted
- **Context:** DS-Bot pinned DSH `0.2.2-rc.1` when this was decided, with upstream master at `0.2.2-rc.3`; the pin has moved since (`0.2.2-rc.5` on 2026-12-02) and the rule did not change. Broad refactors increase the chance of missed runtime changes.
- **Decision:** DSH upgrades happen in an isolated branch with a package-level diff, a capability smoke test, host tests, client freshness, and a real Bot turn/group/handoff run. The app continues to ship one pinned DSH version.
- **Consequences:**
  - New DSH capabilities are not assumed to exist merely because upstream has them.
  - The capability map records both the pinned version and upstream inspection version.
- **Reopen condition:** A required security fix or a required ability is only available in a newer DSH release; the same gate still applies.

## ADR-004 — One Task Runtime, built over the existing evidence surfaces

- **Status:** Accepted
- **Context:** DS-Bot already has group goals, handoff work, the task ledger, board archive and resume records. The task-completion design explicitly forbids a third task system. The missing piece is a unified read/write contract, not another application.
- **Decision:** Introduce a single `TaskRuntime` product boundary over:
  - `group.goal` for objectives, acceptance criteria, stages and assignments;
  - `handoff` work for delegation and completion;
  - `task-ledger` for append-only lifecycle measurement;
  - board archive and resume records for evidence and recovery;
  - DSH jobs/workflow only as execution substrates.
- **Consequences:**
  - The UI must not invent a separate task status that contradicts those records.
  - Existing stage semantics remain compatible until a migration is tested.
  - A task graph with `blockedBy` and optional parallel branches is an extension of this model, not a replacement.
  - If the existing records cannot express assignment ancestry, atomic evidence or approval inheritance, OpenMausBot `server/runtime/{types,store,tree,level}.ts` is the conditional C extraction candidate; its server, rooms and ACP engines are not imported.
- **Reopen condition:** A required dependency shape cannot be represented without corrupting existing group-goal revisions or handoff completion invariants.

## ADR-005 — Local durable execution first; Temporal is a conditional backend

- **Status:** Accepted
- **Context:** DSH `dsh-jobs-local` is process-local and DSH workflow explicitly has no journal/resume. DS-Bot has restart-safe handoff results, inflight turn notes and goal state, but no generic multi-step durable executor. Temporal is mature but requires a cluster, persistence and workers.
- **Decision:** Keep DS-Bot's local persisted task path as the default. If a real repeated recovery/duplication failure is measured, add a `TaskRuntime` backend interface and evaluate a Temporal adapter outside the default modular monolith.
- **Consequences:**
  - A Temporal cluster is not shipped with DS-Bot in this phase.
  - Local writes need idempotency keys and evidence references before a backend abstraction is added.
  - Temporal semantics (workflow history, activities, retry/timeout, worker ownership) become the acceptance model for a later adapter.
- **Reopen condition:** A recorded acceptance failure shows a task cannot resume exactly once without a distributed durable executor, and the local path cannot be repaired with a bounded journal/retry change.

## ADR-006 — Single Memory Hub; local Markdown is the source of truth

- **Status:** Accepted
- **Context:** DS-Bot already implements the Agent Memory Repo format with Bot/group/team scopes, BM25 recall, journal, snapshots, review, tidy, undo and move/restore. OpenViking is AGPL and depends on a server/vector stack; importing it would duplicate memory authority.
- **Decision:** `memory.js` and its sibling modules remain the only memory write authority. The canonical format stays Markdown plus append-only journal. OpenViking may be evaluated only as an optional backend behind a future `MemoryAdapter`.
- **Consequences:**
  - No vector database is required for the default product.
  - External retrieval must preserve DS-Bot scopes, provenance, expiry, pinning and undo semantics.
  - OpenViking source is not copied or linked into the Apache-2.0 product.
- **Reopen condition:** Measured recall quality or document volume exceeds the local BM25/Markdown design enough to justify an opt-in external adapter; legal review must approve the AGPL service boundary first.

## ADR-007 — DSH Tool Registry + official MCP is the only tool path

- **Status:** Accepted
- **Context:** DS-Bot registers scoped tools, local-agent tools and MCP capabilities. OpenCode, Goose, Pi and Hermes each have their own tool registries and permission models.
- **Decision:** Every model-visible tool is registered through DSH's tool registry and governed by one DS-Bot/DSH permission path. Outbound MCP goes through DSH's MCP client; DS-Bot's local-agent loopback server must use the official MCP server SDK instead of a hand-written `2025-03-26` protocol.
- **Consequences:**
  - No project-specific tool registry, function-call schema parser or local-agent tool list becomes a second public tool API.
  - Local-agent loopback MCP remains a transport adapter, not a second registry.
  - The DSH client and DS-Bot server SDK versions must be coordinated; two transport/auth implementations do not coexist long-term.
  - Capability packs reference MCP/skills; they do not bypass approval or scoping.
- **Reopen condition:** DSH's tool registry cannot represent a required execution mode or permission fact through a documented extension point.

## ADR-008 — DSH Model Runtime, DeepSeek first; LiteLLM only as an external gateway

- **Status:** Accepted
- **Context:** DSH already has provider registration, DeepSeek adapters, retry and token metering. LiteLLM duplicates routing, fallback, rate limits, cost and provider catalogs in a separate gateway.
- **Decision:** Model selection, provider registration, per-Bot model state, retry and usage remain DSH/DS-Bot responsibilities. LiteLLM is not integrated as a router or proxy. A user-deployed LiteLLM may be configured only as an external OpenAI-compatible endpoint. USD cost support, if required, reuses price data plus a thin DS-Bot adapter.
- **Consequences:**
  - DS-Bot never copies LiteLLM router/proxy/Redis limiter or enterprise code.
  - Model migration and compatibility records belong in the DSH upgrade gate.
  - Cost data from an external gateway is displayed as provider-reported data, not conflated with DSH `token-meter` facts.
- **Reopen condition:** DSH cannot satisfy a required provider/rate-limit/cost policy after the compatibility gate, or an operator explicitly chooses an external gateway.

## ADR-009 — Observability is local-first, OTel via DSH

- **Status:** Accepted
- **Context:** DS-Bot has `usage.sqlite`, diagnostics, chat/task ledgers and turn metrics. DSH exposes `ctx.otel` channels, but mounting the service does not install global collection or consent.
- **Decision:** Local diagnostics and usage remain the default. If export is enabled, DS-Bot uses DSH `ctx.otel` with explicit transport, resource, redaction, queue and shutdown ownership; it does not install a global OpenTelemetry provider or independently upgrade the SDK. The current DSH app uses a coordinated `2.11.0 / 0.222.0 / API 1.9.1` line; upstream 3.1.1 requires a version-coordinated DSH upgrade.
- **Consequences:**
  - No API keys, raw paths or Session content are exported by default.
  - OTel loss/overflow is disclosed; telemetry is never treated as an authoritative task store.
  - An OTel adapter can be removed without changing task/memory behavior.
- **Reopen condition:** A deployment requires a collector and the DSH `dsh-otel` package is present in the pinned app composition; the consent and redaction review still applies.

## ADR-010 — One approval policy and one append-only governance trail

- **Status:** Accepted
- **Context:** DS-Bot has Bot/group permissions, approval cards and secret privacy; DSH has approval service, permission presets and sandbox policy. Goose/OpenCode/Hermes also expose mature approval mechanisms.
- **Decision:** DSH approval/preset/sandbox is the policy engine. DS-Bot actions must pass through that policy, and the product keeps an append-only governance view that records actor, action, target, outcome and evidence reference without storing secrets.
- **Consequences:**
  - A local-agent approval must not bypass the same policy.
  - UI-only approval state is not an audit trail.
  - Existing approval tests remain regression gates when adding tasks, memory, connectors or execution nodes.
- **Reopen condition:** DSH approval cannot express a required group/admin distinction through its documented API; the missing policy dimension must be proven first.

## ADR-011 — Control Center extends the existing client shell

- **Status:** Accepted
- **Context:** DS-Bot already has a React client, shell slots, settings pages, team board, activity feed, sidebar, command palette and theme system. An external dashboard template would be a second navigation and design system.
- **Decision:** Add Dashboard, Chat, Organization and Tasks as views over existing client primitives and current snapshots. Reuse current avatar, status, card, motion, theme and settings patterns.
- **Consequences:**
  - New pages are read-only projections first; mutations go through existing `teamActions` and host endpoints.
  - No second settings tree, icon system, permission matrix or task store.
  - Mock data is visibly labeled `Preview` and cannot be presented as live system state.
- **Reopen condition:** The existing slot/shell cannot host a required full-screen workspace without forking DSH client internals.

## ADR-012 — Evolution Engine builds on learning and task evidence

- **Status:** Accepted
- **Context:** DS-Bot has learning proposals, goal skills and learning cards, but no closed loop from capability gap to measured integration. Hermes and Goose provide useful self-review ideas but no drop-in product module.
- **Decision:** Extend `learning.js` and goal-skills into a measured loop: detect a repeated gap, research a candidate, create a test/prototype, record a reuse decision and promote a skill or adapter only after evidence. All integrations still pass ADR-013.
- **Consequences:**
  - Evolution cannot silently change permissions, models or production code.
  - The code-reuse registry is the memory of the Evolution Engine.
  - A generated skill is not a substitute for a tested adapter when the missing capability is executable behavior.
- **Reopen condition:** A measured evolution workflow outgrows the existing learning/task surfaces and needs its own durable experiment store.

## ADR-013 — External code adoption is evidence-gated

- **Status:** Accepted
- **Context:** “Reuse first” can turn into dependency and license sprawl without a strict adoption process.
- **Decision:** No external code enters the product without: version/commit, source paths, license review, dependency review, integration mode, test evidence, migration/rollback, NOTICE update and a matching registry entry.
- **Consequences:**
  - Code copy is the exception, not the default.
  - The preferred order is existing DSH service, official SDK/protocol, extracted module with adapter, then local implementation.
  - AGPL code requires an explicit standalone-service boundary and legal review; it is not linked into the product.
- **Reopen condition:** Never; the procedure may be simplified, but the evidence gates cannot be removed.

## ADR-014 — Organization reuse is conformance-driven, not wholesale import

- **Status:** Accepted
- **Context:** Hermes Bot Mode, OpenMausBot and DS-Bot overlap heavily. Directly importing any one of them would duplicate canonical chats, room state, mentions or approval.
- **Decision:** Use external organization projects as conformance cases for DS-Bot's existing room, handoff, queue and status semantics. A bounded, license-compatible host-state helper may be extracted after a failing DS-Bot test proves a gap: Hermes group-round/watermark logic or OpenMausBot assignment-ledger/tree/level logic are the only current C candidates. No model loop, server or ACP engine is extracted.
- **Consequences:**
  - No Python/Rust runtime, second Electron app or Hermes gateway dependency is added.
  - External tests can be translated into DS-Bot regression scenarios without copying their code.
  - Any extracted helper must operate on DS-Bot ids and authorization results, not a foreign roster.
- **Reopen condition:** A DS-Bot acceptance test remains failing after a bounded design comparison and the extracted helper is the smallest solution.

## ADR-015 — The Personal Agent is the product; the Bot team is the substrate

- **Status:** Accepted
- **Context:** DS-Bot currently describes itself primarily as a team of long-lived Bots. That model is strong for organization, transparency and execution, but it makes the user reason about rosters, groups, handoffs and task mechanics before receiving value. The Personal Agent thesis is different: the product wins by removing the friction between intent and outcome—context switching, re-explaining context, remembering follow-ups and operating several devices—not by exposing more agents or more chat. A Personal Agent also needs a trust surface that lets a user observe, approve, stop and undo consequential work.
- **Decision:** DS-Bot's primary product subject is one Personal Agent with a stable identity, persistent memory and a single relationship with the user. The Bot team remains the internal execution model behind that relationship. The product must support four inputs—user intent, user-created schedules, explicitly authorized ambient events and task follow-ups—and one trust loop: plan → preview/approval → execute → progress → verify → undo or rollback where possible. Multi-Bot organization is an observability and control surface, not a prerequisite for normal use.
- **Consequences:**
  - Chat remains a primary surface, but it is not the only entry. The control center must expose a small “Now/Inbox” surface for pending events, approvals, progress, results and recoverable failures.
  - The Main Bot can present as the user's single Personal Agent while specialist Bots work behind it. Group and Organization views explain and control the team; they do not become the default task-entry flow.
  - Proactive behavior is trigger-whitelisted. An ambient source needs an explicit user grant, a scope, a retention rule, a rate budget and a way to revoke it. “Record everything” is not an acceptable implementation of context awareness.
  - The TaskRuntime, DSH Sessions, approvals, evidence and task ledger remain the execution and safety substrate; this decision does not create a second runtime or a second task model.
  - Memory stays under the existing single write authority. Personal Agent context is assembled from scoped memory, history and event adapters; it is not copied into a new personal data lake.
  - Local models and local routers are supported through DSH provider configuration. V1 does not build a competing inference engine or model router; the entity that must remain local in the first product promise is sensitive context and governance, not every model weight.
  - Personal Agent success is measured by reduced human friction and trusted completion, not by message count, Bot count, token burn or automation volume.
- **Reopen condition:** Real usage shows that users primarily value explicit multi-Bot orchestration, while proactive, context-aware assistance fails to improve completion, trust or retention. Any reversal still has to preserve the existing execution, evidence and approval guarantees.

## ADR-016 — Orca is a transaction-pattern reference, not a replacement model

- **Status:** Accepted
- **Context:** Orca has useful idempotency, freshness and capability-reporting mechanics, but its orchestration objects (`dispatch`, `gate`, `worker_done`) do not match DS Bot's Goal/admin-pass and living-handoff semantics. Copying them would create a second task model and weaken the behavior DS Bot already gets from room goals, claims, handoff result trees and DSH approvals.
- **Decision:** Borrow transaction properties, not Orca's state machine:
  - Use the existing `requests.js` identity/receipt layer for Goal changes that can otherwise be applied twice; do not build another idempotency store.
  - Expose `lastEventAt` and a `possiblyStalled` view flag as an observational heuristic; never convert it into a cancelled or failed state without a separate timeout policy.
  - Declare local-agent capabilities from what the protocol driver can carry, and report version/sign-in probes that actually exist. Do not invent per-CLI compatibility ranges.
  - Treat plan-quota probes, dispatch ledgers, gates and improved notification delivery as separate upgrades that need a concrete failing test or threat model.
- **Consequences:**
  - `group_goal` change actions can be replayed without advancing a stage twice.
  - The existing `message_bot` request ids, handoff result tree, claims checks and approval cards remain the canonical paths.
  - A local-agent's capabilities may honestly read `planQuota: false` or `subagentSessions: false`; the UI must show that limitation rather than infer a healthy state.
  - Orca source can be used to design tests and conformance cases, but not vendored as a second runtime.
- **Reopen condition:** A real DS Bot task loses Goal/handoff state that the existing `requests.js`, result tree, resume and evidence records cannot recover; the missing operation must be demonstrated with a failing restart or duplicate-side-effect test before introducing a new orchestration object.

## ADR-017 — Workflow capabilities beyond DSH's engine ship as an Anbot plugin behind DSH's engine seam

- **Status:** Accepted
- **Context:** DSH's workflow engine has no journal, so a run cannot be resumed; a subagent cannot ask its orchestrator mid-run; a script cannot read files or git or run a command. Anbot's Bots need these to work the way a professional assistant does. ADR-001 routes shared Session, Turn, Tool and UI contracts into DSH, and a DSH change costs a branch, a synchronized pin, cross-repo tests and a rollback path. On 2026-12-02 the owner chose the plugin route for these capabilities. DSH already defines the engine as a named service with one required method and observe-only events, says that a context holds one engine and that swapping engines means loading another engine plugin, and confines the script in its PTC runtime, which any plugin may inject.
- **Decision:** When the product needs a workflow capability DSH's base engine lacks, Anbot ships it as its own engine plugin behind the same `workflowEngine` seam, with the capabilities as switchable modules of that plugin, instead of changing DSH. The plugin implements DSH's contract unchanged and reaches parity with the base engine before it adds anything. It keeps DSH's confinement: the script still runs in DSH's confined process. Subagents still start on DSH's subagent seam and runs remain DSH jobs, so there is no second Agent Runtime. Bot-team and product semantics (records, surfaces, definitions, schedules, the authoring guide) stay in the `ds-bot` plugin's main entry, its host and client modules; the engine is a second entry of the same package.
- **Consequences:**
  - The `workflow` tool and its `tool-workflow/*` session events do not change when the engine does. Anbot's run records keep those events as the source of a run's lifecycle and add their own annotations for resumed and reused members.
  - The desktop app mounts the engine at launch: it already regenerates a preset overlay on every start, and the engine row replaces DSH's `workflow-ptc` row in that same overlay. DSH upgrades re-derive the overlay, so no copy of the preset is maintained by hand. A profile without the app, such as the user's own DSH with `ds-bot` installed, keeps the base engine.
  - Parts of the engine are ported from `@deepseek-ai/dsh-workflow-ptc` (MIT), so the port follows ADR-013's adoption evidence and a DSH upgrade includes re-porting them and a parity check against the base engine.
  - The execution journal is a bounded local journal, the kind ADR-005 allows before any durable executor is considered; it is not one.
  - A capability that DSH later ships in its base engine retires the matching module here.
- **Reopen condition:** DSH's base engine ships the same capability, so the module only duplicates it; or the plugin route is shown to weaken confinement or break parity with the base engine, in which case ADR-001's DSH-change path applies to that capability.

## ADR-018 — Three tiers: Anbot is the human's single entry and professional Bots never talk to the user

- **Status:** Accepted
- **Context:** ADR-015 makes the Personal Agent the product and lets the Main Bot present as that agent while specialist Bots work behind it. The product still gives every Bot its own chat and lets a user address any group member, so specialist Bots talk to the user as a matter of course. On 2026-12-02 the maintainer made that a hard rule and set the shape around it (#79): Anbot on top as the single entry, one industry Main Bot per industry, professional Bots below; behaviour built on what DSH gives natively, prompts allowed but not relied on. DSH already provides the enforcement: an agent preset is a plugin list, sub-agents take `agentPreset` and `allowedAgentPresets`, and the interception points carry typed decisions (`PreToolDecision`, `ToolGuard`); `dsh-permission-rules` (Apache-2.0) already implements allow, deny and ask on `tools/pre-execute`. DeepSeek's `dsh-superagent-prototype` (MIT) documents the same Router/Worker shape but runs its workers approval-free and leaves long-range memory open.
- **Decision:** Anbot is organized in three tiers. Anbot is the human's single entry and the only agent that coordinates across industries. An industry Main Bot plans and commands one industry and coordinates with other industries through Anbot. A professional Bot does the work and never interacts with the user: its preset carries no ask-the-user tool and the host delivers no user message to it, enforced by the runtime rather than by a prompt; a question goes up to the layer that dispatched the work. Work moves down as a Ticket with a Mandate (goal, acceptance, evidence, scope, budget, tools and folders) and up as a six-state report whose `ready` carries evidence; the layer above verifies before it reports. Anbot and the industry Main Bots are DSH presets that Anbot adapts; professional Bots may share a base preset. Governance is a DSH plugin on the interception points, built on `dsh-permission-rules` with a deny-only `guard` for hard invariants, and its rules are selected per Bot, not per preset. A professional Bot keeps its original name, title and tags; a user may only add remarks. A professional Bot is generally not promoted to a Main Bot; it keeps its specialty.
- **Consequences:**
  - ADR-015 is sharpened, not reversed: the Personal Agent is Anbot, the Bot team is the substrate, and the trust loop (plan → approval → execute → progress → verify → undo) stays.
  - A professional Bot's private chat changes meaning: it is persona chat in a separate session with no work tools or workspace, off by default. In a group only the admin talks to the user and members' lines are progress and results.
  - Because professional Bots may share a preset, anything keyed on presets (permission rules, capability packs, the grade) is keyed on the Bot; the selector of `dsh-permission-rules` (`main`, `subagent` or `preset:*`, with no Bot id) is extended or wrapped.
  - A workflow run's child agents (ADR-017) inherit the no-user-interaction rule; the per-Bot governance applies through the Bot that owns the run.
  - Hard rules live in the governance plugin and in the preset's plugin list; `AGENTS.md`, skills and prompts remain context. A rule that exists only as prose is not a rule.
  - DSH's hooks are alpha and its agent-team and worktree plugins are experimental, so the pin is held and re-verified on every DSH upgrade (ADR-003).
- **Reopen condition:** Runtime enforcement is shown to block a flow the user needs, for example a question only the human can answer that routing through Anbot or a Main Bot answers worse than the Bot asking directly; or DSH ships a native single-interface mode that makes the plugin redundant.

## ADR-019 — Interface work lands from the confirmed prototype; the build commander accepts it before merge

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The 2026-12-04 clickable prototype was confirmed by the owner; `docs/agents/working-rules.md` makes UI first and says the prototype is the archive; #115 orders the desktop interface packages. A subagent can copy a confirmed page into the plugin without making product decisions, but the result still has to be accepted against the prototype, not against a written description.
- **Decision:** A subagent may implement a page 1:1 from the confirmed clickable prototype in `docs/design/desktop-prototype/`, without invention or redesign. The build commander accepts the result against the prototype itself and its screenshots before merge. UI changes that need a different shape go back to the prototype first.
- **Consequences:**
  - The prototype and its screenshots are the acceptance reference; a PR carries the matching screenshots.
  - Code review checks the component and token names against `docs/design/components.md` and `docs/design/ui-standard.md`, not taste.
  - A page that diverges from the prototype is not merged; a deliberate divergence needs a new confirmed prototype.
- **Reopen condition:** The owner confirms a new prototype or explicitly asks for a redesign of a page.

## ADR-020 — Missing backend features get the simplest real logic; no fake data

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #115 asks to build every decided feature and interface into the desktop app; the backend for some of them does not exist yet. The evolution design says a page must not show a number the host cannot produce, and #103 explicitly has no real price or tier source.
- **Decision:** When a feature behind a page has no implementation, build the simplest real logic that implements the same data contract, not a demo. If a real service is missing, the interface leaves the field empty or writes "还没接"; it never fills it with invented data. Demo data stays in the prototype.
- **Consequences:**
  - `docs/design/data-contract.md` marks every field 已有, 这次做 or 还没接; a 这次做 field names its issue.
  - A simple real implementation can be replaced without changing the page shape.
  - A plan price, a grade or a quote with no source is shown as missing, not as an example.
- **Reopen condition:** A real source arrives, or the owner decides to show a clearly labeled placeholder.

## ADR-021 — One data contract and one glossary; one concept, one name

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** `docs/agents/domain.md` expects one `GLOSSARY.md` at the repository root; the evolution design defines the dex interface types in §6 but the terms around them are scattered. #113 asks for the name and interface place of the intent reader to be recorded in an ADR and the glossary.
- **Decision:** Keep one data contract at `docs/design/data-contract.md` and one glossary at `GLOSSARY.md`; one concept has one name. A feature PR updates both when it adds a field or a term. The intent reader is named `intent reader` (解读); its result appears as a card in the conversation that starts the assignment, before the assignment, and is also handed to the lead that takes the work.
- **Consequences:**
  - The glossary, the contract and the ADRs use the same English and Chinese names; a design note's other wording is listed as "also seen as".
  - A field that only exists in a prototype is marked 还没接, not treated as a contract.
  - A new concept is added to the glossary before code uses it.
- **Reopen condition:** A concept genuinely splits into two; the qualified names are added to the glossary first.

## ADR-022 — One session star map component in two places; the lead page keeps three forms

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #110 defines the session star map as one component in two places: each session's own page and the lead page's "what it is doing". #115 item 9 says the lead page keeps the route star map in flat and 3D, with the session star map as a third form. The working rules say visualization forms are kept rather than replaced.
- **Decision:** Build the session star map once and mount it in two places: from a session header as its own page, and on the lead page's "what it is doing". Do not add a left-column entry for it. The lead page keeps all three forms: route star map flat, route star map 3D, and session star map.
- **Consequences:**
  - The same component and data serve both places; no second implementation.
  - The route star map and its 3D form stay unchanged.
  - A session's page is reached from its header, not from the column; modules still do not add column entries.
- **Reopen condition:** The owner moves the session star map or adds a fourth visualization form.

## ADR-023 — The left column is a table of registered main-area pages

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #115 item 2 replaces a growing list of column entries with a rule: whoever registers a main-area page appears in the column. The working rules and the evolution design both say modules must not add entries; the owner's reason is that the column would otherwise grow without end.
- **Decision:** The fixed entries of the left column are a table. A page registers a main-area route; its entry appears. An entry with no page behind it does not appear. #94 adds automation and plugins; #97 (workbench) and #93 (dex) add their own entries in their packages. Modules stay on the workbench page and add no column entry.
- **Consequences:**
  - No dead entry and no entry that opens nothing.
  - New pages declare their entry in one table instead of editing the column by hand.
  - The workbench, automation, dex and plugins are fixed entries; modules are cards.
- **Reopen condition:** A required page cannot register through the table, or the owner decides on a different column shape.

## ADR-024 — PR #108 merges only on a real data source, not on demo data

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** PR #108 carries the first dex page but reads a demo data source; the evolution design records that the host side is not implemented and #115 says #108 must not merge on demo data. #93 is the package that builds the dex page on the real source.
- **Decision:** PR #108 is not merged with its demo data source. #93 rebuilds the dex page on the real contract; fields the host cannot yet produce stay empty or say they are not connected. Demo data remains only in the prototype.
- **Consequences:**
  - The dex page ships only with real roster, grade and evidence data, or with honest gaps.
  - PR #108 is reworked rather than accepted as a preview.
  - The data contract's 这次做 and 还没接 marks are the checklist for #93.
- **Reopen condition:** The owner explicitly accepts a demo-labeled preview as a separate, visible mode.

## ADR-025 — Interface zoom is deferred (#114)

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #114 records why the fourth account-menu item is out of this program. The prototype implemented interface zoom as CSS `zoom`; in the real plugin every menu, context menu, command palette, update card and shell menu measures an element and positions itself in unscaled coordinates, so zoom would misplace every fixed overlay. `docs/agents/prototype-checks.md` records the same trap. A zoom that works in only the account menu is not a working zoom.
- **Decision:** Interface zoom is out of this program and stays in #114. The account menu ships language, theme and mode only; no zoom item. A later change first decides whether the DSH shell or the plugin owns zoom, and if the plugin owns it, sends every fixed overlay through one coordinate conversion.
- **Consequences:**
  - No half-working zoom is shipped.
  - #94's account menu has three interface items, not four.
  - #114 keeps the reason and the work needed to add the item back.
- **Reopen condition:** The owner picks an owner for zoom and schedules the overlay conversion.

## ADR-026 — Bot creation follows design §12.4; AGENTS.md is unchanged

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The evolution design §12.4 says users do not create Bots themselves, leads do not create directly, and every Bot goes through Anbot's draft card. `AGENTS.md` still says a Main Bot can create and change other Bots. #115 item 7 records the conflict and chooses the product flow; the conflict itself stays recorded in #104.
- **Decision:** The product flow follows design §12.4: a user states a need, Anbot prepares one draft card, the user agrees, revises or rejects, and only then is the Bot created under a lead. A lead requests a Bot from Anbot; it does not create one directly. `AGENTS.md` is not changed in this program.
- **Consequences:**
  - The user-facing create form is removed; the existing Bot settings form stays (#98).
  - Anbot direct Bots remain limited to research and thinking types, at most three.
  - The prose conflict between §12.4 and `AGENTS.md` remains visible in #104 until the owner decides.
- **Reopen condition:** The owner changes §12.4 or `AGENTS.md`, or decides the two rules can be reconciled.

## ADR-027 — The account menu keeps the product's real entries

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The confirmed prototype's account menu has interface language, theme and mode, then usage, update and plan. The product already has team activity, classic Agent mode and DeepSeek sign-in/sign-out in the same menu (`sidebar.js` `AccountLauncher`). #115 item 4 says a function that exists must not disappear just because the prototype did not draw it.
- **Decision:** The account menu keeps these real functions in a final group: team activity, classic Agent mode, DeepSeek sign-in/sign-out. The update cloud stays in the footer. The prototype's items stay in their confirmed order. The old launcher's other entries move, they do not vanish: Models and API keys is the composer's **Manage models** chip (`model-menu.js` `ModelChoiceDock` → Settings › Models), Connectors is Settings › Connectors (`settings.js` `ConnectorsPage`), Automation tasks is the column's 自动化 fixed entry (the schedules panel), and Settings is the foot's gear (Settings › Overview). The owner may remove any of these after seeing them.
- **Consequences:**
  - No function disappears. Models and API keys and Connectors left this menu but are reached from the composer and from Settings; 自动化 is a fixed entry and Settings is the foot gear.
  - Sign-out keeps its confirmation and error path (`sidebar.js`).
  - The menu has a prototype part and a product part, separated by a divider.
- **Reopen condition:** The owner removes an entry or asks for a different grouping.

## ADR-028 — The DSH Agent row stays, after the group chats

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** The confirmed prototype's column does not draw the DSH Agent row, but the product has one (`sidebar.js` `AgentRow`) and its Sessions are the entry to the plain Agent mode. #115 item 5 says the row stays so existing session entries do not vanish.
- **Decision:** Keep the DSH Agent row in the new column. It sits after the group chats. The prototype is the reference for the rest of the column; this row is an explicit addition from the existing product.
- **Consequences:**
  - Existing DSH Agent Sessions stay reachable from the column.
  - Agent mode and Bot mode keep their existing switch.
  - The column order is Anbot card, fixed entries, leads and their professional Bots, Anbot direct, group chats, DSH Agent, archived.
- **Reopen condition:** The owner decides to remove the DSH Agent row or move it.

## ADR-030 — Plans: three tiers, a free record, and no limits

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** #103 leaves seven points open: tiers, prices and billing period, limits, what a plan governs, going over a limit, the data, and upgrade/downgrade/expiry. The confirmed prototype shows the page shape but carries made-up names, prices and limits; the product may not ship invented numbers. The owner's brief for #103 says the build commander decides these seven points by best practice and writes them down.
- **Decision:**
  1. Tiers: three, with ids `free`, `basic` and `pro` and the prototype's names Free, Basic and Pro; changing a tier means changing the one table (`PLAN_TIERS` in `ds-bot/src/host/plan.js`).
  2. Prices and billing periods: there is no real source, so this version writes no number; the free tier shows `¥0` and the other tiers say Not connected yet.
  3. Limits: this version's plan limits nothing — professional Bots, scheduled tasks and working folders have no cap; the plan card shows the real counts, not limits.
  4. What the plan governs: nothing in this version; it is one record and one page.
  5. Going over a limit: there is no limit, so this case does not exist.
  6. Data: `state.plan` holds one record `{ id, since }`, the tier table lives in code, the `plan` endpoint is read-only, and an id outside the table falls back to the free tier.
  7. Upgrade, downgrade and expiry: none is connected; the Upgrade button shows a one-line notice that upgrades are not connected yet.
- **Consequences:**
  - No invented price, billing period or limit reaches the product; the page says Not connected yet and Not decided yet where the prototype had numbers.
  - The record starts as `{ id: 'free', since: <now> }` on a fresh team and on old data at load; there is no write path, so nothing can change it yet.
  - The three counts read the roster, DSH's schedule list and the folders saved on Bot records; they are counts, not allowances.
  - A later upgrade flow adds a write path and a real price source without changing the page's shape.
- **Reopen condition:** The owner decides a tier, a price, a billing period, a limit, or the upgrade flow.

## ADR-038 — The tiers are enforced by `tierOf`; a professional Bot never asks the user; folder trust follows folder approval

- **Status:** Accepted — a default the build commander chose on 2026-12-05 under the owner's authorization; the owner may adjust it
- **Context:** ADR-018 fixed the three tiers and the no-user-interaction rule in the decided design, but the runtime still lets a user write to any Bot and offers every Bot the ask-the-user tools. The 2026-12-02 architecture map also says a project folder's `.anbot/` loads only after the folder is trusted. #81 is the first batch of that base; the owner's brief asks for the smallest host-only step, with no new interface.
- **Decision:**
  1. A Bot's layer is judged only by `tierOf` (`ds-bot/src/shared/left-column.js`), in the host and the client. No second tier rule, no per-preset shortcut.
  2. A professional Bot's Sessions carry no ask-the-user tool: `ask_user_question`, `ask_user`, `show_view`, `request_secret`, `request_connector`, `prepare_ds_bot_issue`, `browser_handoff` and `computer_handoff` are not registered (team tools) or are masked (global tools), and the tool guard refuses them with a line that sends the question up to the Bot that assigned the work.
  3. The user channel refuses a professional Bot's chat, its earlier parts, its group Session and a follow-up to its background task, with the user-visible line that a professional Bot does not talk with people and to tell its lead instead. In a group, a user's message calls Main Bots only; a professional member's name is not a call, and the Main Bots read it and hand the work on.
  4. A work is a Ticket with a Mandate: `openWork` stores `acceptance`, `evidenceRequired`, `scope` and `budget` when the caller gives them and omits the field otherwise; the fields are named as in `docs/design/data-contract.md`.
  5. A work's report is one of six states; `ready` requires evidence, and a finished work without evidence reports `waiting` with the reason. The field rides on the roster task view and on `bot-task-read`.
  6. Folder trust follows folder approval: approving a working folder (create or working-folder path, including the team workspace) records its absolute path in `state.trustedFolders`. A `.anbot/` read checks that list first; an untrusted folder's definitions are not loaded and the workflow list says `untrusted`.
- **Consequences:**
  - The product has no per-Bot "may talk to the user" switch: the tier alone decides, so a Bot moved to a Main Bot gains the user path and a Bot moved down loses it.
  - Group `everyone` mode keeps letting every Main Bot answer a user message; professional members never answer and are called only by a Main Bot.
  - A work record carries its original mandate text; no cap or unit is invented when the caller gives none.
  - The trust list is local team data; it is not in the repository, and it does not grant filesystem write permission by itself (the sandbox approval still runs).
- **Reopen condition:** A real flow needs a professional Bot to ask the user directly and routing through its lead answers worse; or the owner decides that every group member, not only a Main Bot, may answer the user.
