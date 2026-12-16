# Smoke test: the chat during a workflow run

`ds-bot/dev/smoke.mjs` drives the team through `POST /api/bot` on a mock bench, checking
state and the mock log per step. This note covers the workflow step's 15-second chat flake.

## Run it

```sh
cd ds-bot
DSH_HARNESS=<a dsh checkout at the pinned version> CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 \
  dev/bench.sh smoke <web-port> <mock-port> reset
node dev/smoke.mjs smoke <web-port>
dev/bench.sh smoke <web-port> <mock-port> stop
```

The bench prints the web URL with a token; do not copy it into a report. Data stays in
`.dsh-test-smoke/` in this checkout; never point the bench at a real `DSH_HOME`.

## What the step waits for

1. `跑长工作流` starts the `smoke-long` run (thirty sequential children) behind an
   approval. Wait until the run reports at least three started members.
2. `想想` goes to Chief's own chat. The step waits for the mock's log entry whose
   `session` is Chief's chat Session and whose `last` contains `想想`. The mock writes
   that entry when the request arrives, before it answers, so this measures when the
   chat's own turn reached the model, not what the model said.
3. At that moment the run must still be `running`. The step no longer requires the run's
   member count to grow at that instant, because that raced the next child's start. The
   later wait for `kept.agents >= during.agents + 2` after the chat turn is stopped shows
   the run kept starting members; it does not show one started during the chat turn.
4. The step then sends `慢慢说`, stops the chat turn, and requires the run to still hold
   what finished.

## Why it used to fail under load

Two defects in the check. The chat itself was not late: on the runs measured here its
request reached the mock 22–24 ms after the turn began. The original failing run left no
log; this is a timestamped counterexample plus the old check's condition, not a replay.

- The old wait matched any mock reply whose text started with `想了一下`. Workflow
  children answer with that too: their prompt carries the workspace instructions, and
  the mock's `想想|思考|think` rule matched the word "thinking" inside the repository's
  `AGENTS.md`. The step could pass on child noise without the chat answering.
- The old check also required `during.agents > running.agents` at the instant the wait
  ended. The check reads the log immediately after the send, then every 200 ms. Measured:
  the chat request reached the mock 22–24 ms after `turn/start`; the next workflow child
  started 116 ms after it on an idle run, 296 ms after it at load 10–14. The immediate
  read can see the chat request before the child registers and then sees three members;
  the next poll, after the child started, sees four and passes. The next child's start
  grew with load (116 → 296 ms); the send acknowledgement delay was not measured. The
  issue read the joined failure text as the 15-second wait running out; it was not.

A run that only checks the reply text cannot tell these apart. The think trigger is now
anchored to the start of the message and the step keys on the Session, so a child call
cannot stand in for the chat; the mock answers each request on its own timer, no queue.

## Diagnose a failure

- `.dsh-test-smoke/mock.jsonl`: usually one line per model request with `t` (request
  arrival), `session` (DSH session header), `last` (prompt tail) and `out` (scripted
  reply). The `fail`, `overflow`, `auth` and `rejectedImages` lines are refusals and may
  have no `session` or `out`.
- A child call names its own Session. Chief's chat request carries `session-<id>`, which
  is the chat Session id; take that value from the mock line and find the matching
  `sessions/<cwd>/<sessionId>/` directory. `bot/state.json`'s `sessionId` is the Bot's
  current chat part and can differ after a part switch.
- `.dsh-test-smoke/sessions/<cwd>/<sessionId>/session.v4.jsonl.zstd`: zstd-compressed
  session log. `user/message`, `turn/start` and `turn/end` times tell whether the turn
  started; `tool-workflow/agent-start` times give the run's member start times.
- Compare the mock request time with the chat Session's `turn/start`: a gap of seconds
  would mean the chat turn was queued behind something in the host or DSH.

## Pitfalls

- A run needs a freshly reset bench; the context-line steps are calibrated to the
  prompt size, so changing Bot-visible text moves the long-reply sizes.
- Leave the bench's ports free for others; use one pair per concurrent bench and stop it.
- Child prompts include the repository's `AGENTS.md`, so any mock trigger that matches
  a common English word can fire on workflow children as well.
