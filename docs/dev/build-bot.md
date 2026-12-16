# Build a Bot from a sentence (#98, host half)

The user says one sentence to Anbot; Anbot submits a draft; only the user's Agree creates the Bot. This half is the host (`ds-bot/src/host/`): the proposal store, the two tools, the two user-channel actions, and the roster facts. The proposal card in the chat is the client half.

## How to run and verify

In `ds-bot/`:

```sh
sh ../scripts/setup.sh --plugin-only          # once, from the worktree root
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test test/proposals.test.js
npm test                                     # all unit tests
node scripts/build-client.mjs --check        # client.js freshness (unchanged here)
npm run lint
```

From the worktree root, the gate:

```sh
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

The smoke bench, on a checkout of the pinned DSH:

```sh
cd ds-bot
DSH_HARNESS=<path to a DSH checkout at the pinned version> CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 dev/bench.sh smoke 3195 8895 reset
node dev/smoke.mjs smoke 3195
dev/bench.sh smoke 3195 8895 stop
```

The smoke steps that matter for this feature: `user makes Mentor a lead`, `one sentence makes a proposal card and creates nothing`, `agree creates Writer under Mentor, new, with its first two work orders`, `a second sentence makes another proposal card`, `a revise message changes that card and records what changed`, `drop ends the proposal and creates nothing`.

## How it is built

- `ds-bot/src/host/proposals.js` (new module, installed before `tools.js`):
  - `state.proposals[id]` holds the record; `proposeBot`/`reviseProposal`/`agreeProposal`/`dropProposal` are on `rt`; `PROPOSALS_MAX = 200` keeps the newest by `createdAt`.
  - `propose_bot`: Anbot only (`mainBotIds[0]`), own chat only. Checks the name against every Bot still recorded, archived ones included (same as `botNameTaken`/`findBot`), the lead (`lead_id`, an id or a name, must be an existing Main Bot; Anbot itself means direct), the direct cap/category from `shared/left-column.js`, the model through `rt.resolveModel` (a draft with no model inherits the lead's, unless the lead runs on a local agent), and skills through `readSkillShortlist`/`fitSkillShortlist`.
  - `revise_bot_proposal`: same checks on the merged record; compares before/after into `changes[{ field, from, to }]` with the card's English labels.
  - `agreeProposal`: only a `proposed` record; calls `rt.createBot` with `createdBy` Anbot, `managers: [leadId]`, `spec` = `{ domain: does, notResponsible: not, dod: done }`, `createdVia: 'proposal'`; idempotent for a second Agree; a taken name sets `conflict: 'name'` and creates nothing; then opens the two `firstTasks` through `rt.openWork` + `rt.deliver`.
- `channel.js`: `state` view gains `proposals` and each Bot's derived `isNew`; the `proposal-agree` / `proposal-drop` endpoints return the changed record. They are user-channel actions, not tools.
- `roster.js`: `createBot` refuses a lead actor (Anbot and the user channel still create); `buildBot` stores `createdVia`. The old "a lead may only name itself" managers rule is gone with it.
- `store.js`: `proposals` defaults to `{}`; `adopt` drops malformed records and keeps 200.
- `builtin-packs.js`: `propose_bot` and `revise_bot_proposal` are in `team-admin`, so non-Main Sessions do not see them.

The card finds its record by `callId === call.callId` (or `sessionId`) in `state.proposals`; the tool result also names `(proposal <id>)`. A revision replaces the record's `changes`, so the original card shows the latest revision.

## The revise message

The card's "Change something" input sends a normal user message:

```
Revise the Bot proposal (id: <proposal id>): <the user's sentence>
```

The model reads it and calls `revise_bot_proposal` with only the fields the sentence changes. The mock model parses `叫X` / `归Y管` after this marker.

## Pitfalls

- `firstTasks` are hand-off work orders, not Goal tasks. `isNew` stays true after Agree until a Goal assigns the Bot a task; the smoke checks exactly that.
- A second Agree returns the created record; do not create again. A name taken between propose and Agree is `conflict: 'name'`, not a failed create.
- `lead_id` may be Anbot's id only for a direct Bot; then `category` must be `research` or `thinking` and the direct cap applies. A new lead cannot share the draft.
- The `engine: 'local'` draft must put the choice in `ask`; Agree is the user's approval for it and for the one folder in `ask`.
- New tool text lengthens Main Bot prompts and can move part boundaries in Chief's chat. Two smoke steps are boundary-sensitive: the background-task fork now accepts a switched part's handoff note (`inherited >= 3`), and the peer-handoff step reads the foreground after the busy turn started. The in-place condense step runs in Writer's chat, which does not see the Main-only tools; re-measure its `19k` size if these tools become visible to more roles.
- The mock's think rule only answers a message that opens with `想想`/`思考`/`think`, and it is checked before the roster rule: a fresh part carries the workspace instructions, whose "team" mention would otherwise make the smoke's chat turn call `list_bots`. The smoke waits for Chief's own chat Session request, not for the reply text, so workflow children that also answer `想了一下` cannot stand in (see `docs/dev/smoke.md`, adopted from PR #130).
- The bench's login line carries a token; never paste it into a report.
