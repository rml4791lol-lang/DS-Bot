# Tier and tickets (#81)

The host side of the superagent base: the three tiers hold at runtime, a delegated work
is a Ticket with a Mandate, the report has six states, and a project folder's `.anbot/`
loads only after the folder is trusted. No interface changed.

## Run it
```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" npm test   # the unit tests, including the new files
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --test \
  test/tier-and-tickets.test.js test/work-report.test.js
```
The smoke bench is the same as always:
`CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 dev/bench.sh smoke 3178 8878 reset && node dev/smoke.mjs smoke 3178`.

## How it is built
- **Tier.** `tierOf` in `src/shared/left-column.js` is the only layer rule. `tools.js`
  uses it for a professional Bot's Session: the eight ask-the-user tools are left out of
  the team-tool registration, `ask_user_question`, `browser_handoff` and `computer_handoff`
  are masked as global tools, and `ctx.tools.guard` refuses all eight with the line that
  sends the question to the Bot that assigned the work.
- **User channel.** `channel.js` `sendUser` refuses a professional Bot's own chat, its
  earlier parts, its group Session and a group member Session; `bot-task-send` refuses a
  follow-up to its background task; `task-note` keeps the note on the task and does not
  post it into the group; `answer-question`, `view-reply` and `browser-give-back` refuse
  too (no card should exist, but stale data must not become a door). In `groups.js`
  `openingCall`, a user message can only select Main Bots; a professional member's `@`
  is not a call.
- **Ticket and Mandate.** `openWork` (`handoffs.js`) takes `acceptance`,
  `evidenceRequired`, `scope` and `budget` as optional strings and stores only those
  given. `delegate_work` takes `acceptance`, `evidence_required`, `scope`, `budget`; it
  appends `[Acceptance]`, `[Evidence required]`, `[Scope]`, `[Budget]` to the receiver's
  request and stores the same fields on the work. `docs/design/data-contract.md` names
  the row `ticket`; the mandate uses the work's existing `from`, `to`, `toSession`,
  `toTaskId` fields; tools and folders come from the target Session.
- **Report.** `src/host/work-report.js` `reportOf(work)` maps the existing work facts to
  `progress`, `waiting`, `ready`, `blocked`, `failed`, `dropped`. `ready` needs evidence
  (`verification.evidenceIds` or `work.evidence`); without it the report is `waiting` and
  says why. `taskViewOf` (`bot-tasks.js`) adds it to each background task row, and
  `taskPage` (`parts.js`) adds it to `bot-task-read`, under the field `report`.
- **Trust.** `state.trustedFolders` is a string array in the team file, normalized at
  load (`store.js`). `src/host/trusted-folders.js` has the pure `folderKey`,
  `isTrustedFolder` and `trustFolder`. `approveFolder` (`folders.js`) records the folder
  after a user approval (and the team workspace); `setTeamWorkspace` records it too.
  `workflowDefinitionsView(folder)` merges `<folder>/.anbot/workflows/` only when trusted;
  otherwise it returns the global list plus `warnings: [{ folder, reason: 'untrusted' }]`.
  Without a folder it returns the old array unchanged, so the saved-workflow panel is
  untouched.

## Verify
- `test/tier-and-tickets.test.js`: tool registration and guard per tier; direct chat,
  earlier part, group Session, group `@`, everyone-mode selection and task follow-up;
  Ticket fields stored and omitted; delegate pass-through; roster `report`; trust gate
  before and after `approveFolder`.
- `test/work-report.test.js`: one test per state, plus `ready` without evidence.
- `test/blocking-question.test.js`: updated to the tier refusal for a professional Bot.

## Pitfalls met
- **#71 is not on `main`.** The project `.anbot/workflows` scope the brief points at lives
  only on `anbot/feat/71-workflow-by-name`; `main` reads the global `<Anbot home>/workflows`
  only. This slice therefore adds the minimal project read (`listProjectDefinitions`) and
  the trust check at the `workflow-definitions` seam; when #71 lands, its `scopesFor` must
  call `isTrustedFolder` before reading the project dir.
- **Global vs scoped masking.** `restrict()` only masks inherited (global) tools; a team
  tool is hidden by not registering it. `hideBotUnusedTools` now passes a small extra set
  (the professional global tools, plus `workflow` in a group); `hiddenTeamToolsFor` does
  the team-tool half. Mixing the two causes either a doubled mask or a scoped name that
  makes `restrict()` throw.
- **Group `everyone` mode is not the same as the no-user rule.** The tier rule removes
  professional members from user calls, but `everyone` mode still lets every Main Bot
  answer. A test pins that line; changing it is a product decision.
- **The smoke chats with Writer and Coder directly.** They were professional Bots; the
  smoke now promotes both to Main Bots (and keeps Coder a Main Bot after its toggle test)
  and adds one step proving a professional Bot's chat is refused. Writer becoming a Main
  Bot adds the four main-only tool descriptions to its prompt, so the `长文 19` condense
  calibration moved; it is now two rounds of `长文 15`, with the measured numbers in the
  comment block above that loop.
