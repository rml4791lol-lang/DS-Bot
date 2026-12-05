# Team reset (fresh team, backup first)

The Team page's foot has one secondary button, **Restart (backup first)**. It opens a
confirmation card; Confirm runs the Host action `team-reset`, Cancel sends no request.

## What the action does

1. Copies the whole Bot data folder (`<DSH_HOME>/bot`, `rt.home`) to its sibling
   `<name>-backup-<timestamp>`. An existing target is never overwritten: a second reset in
   the same millisecond appends `-2`, `-3`, …
2. Counts files and total bytes in the source and in the copy. A mismatch throws
   `bot/reset-backup-mismatch` and stops with every file still in place.
3. Deletes the team through the roster and store's own functions: every group chat
   (`deleteRoom`, its `room.goal` and `pastGoals` go with it), every work ticket
   (`resetWorks` clears open works, closed history, result files and `workSeq`), then every
   Bot (`deleteBot`, whose reset-only `allowMain` option lets the last Main Bot go).
4. Runs the same `bootstrap()` path as a new team's first start, leaving one fresh Anbot.
5. Saves `state.teamReset` with `{ at, backup, files, bytes, deleted }` and returns it; the
   card then shows the backup path, the size and the deleted counts.

DSH has no documented session delete API. The reset uses the documented
`workspaceRegistry.archiveSession(sessionId, { stopActivity: true })` that normal Bot and
group deletion already uses; sessions are archived, not deleted.

The channel refuses the action with `bot/read-only` while another dsh holds the team, the
same gate as every other write.

## Files

- `ds-bot/src/host/team-reset.js`: backup, counts, reset and `rt.resetTeam`.
- `ds-bot/src/host/roster.js`: `deleteBot(id, { allowMain })`; the normal path still refuses
  deleting a Main Bot.
- `ds-bot/src/host/handoffs.js`: `resetWorks`.
- `ds-bot/src/host/channel.js`: `team-reset` endpoint; `view().dataPath` and `view().teamReset`.
- `ds-bot/src/client/team-reset.js`: the button and the confirmation/result card.
- `ds-bot/src/client/settings.js`: mounts it after the Team page's three parts.
- `ds-bot/src/client/team-actions.js`: `resetTeam`; if the shell closed Settings with the
  deleted Session, it reopens the Team page on the result card once.
- `ds-bot/src/client/index.js`: an open Settings page stays put when the roster's Main Bot
  changes; closing Settings lands on the new team.

## How to verify

```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --import ./test/drain.mjs \
  --test --test-timeout=120000 test/team-reset.test.js
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --import ./test/drain.mjs \
  --test --test-timeout=120000 test/team-reset-client.test.js
sh dev/check.sh --only build,lint
CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 DSH_HARNESS=<dsh checkout> dev/bench.sh smoke <web-port> <mock-port> reset && node dev/smoke.mjs smoke <web-port>
dev/bench.sh smoke <web-port> <mock-port> stop
```

The host tests cover: backup counts match and the roster becomes one fresh Anbot; a copy
missing a file fails with the mismatch code and deletes nothing; an unwritable backup leaves
the saved team byte-identical; a read-only host refuses; two resets keep two distinct backups.
The client tests cover: the card appears, Cancel makes no request, Confirm calls `team-reset`
once, the result shows the path and counts, a refusal stays in the card.

The smoke test's last step runs `team-reset` and checks the backup exists with the recorded
file count and bytes, one fresh Main Bot, no group chats and no work tickets.

## Pitfalls

- `deleteBot` is wrapped in `browser-plugins.js`; the wrapper must forward its second
  argument, or the reset loses `allowMain` and hits “A Main Bot cannot be deleted”.
- The backup compares against the source after copying, so it includes whatever the host
  wrote while it was loading (`state.lock`, one-time migrations). Count the source only
  after a `state` call has let the host settle; do not count before starting the runtime.
- The returned `files`/`bytes` equal the copy, not the post-reset folder: running reset
  rewrites `state.json` and adds memory archive rows afterwards.
- A backup is a full second copy. Do not run the reset on a volume without room for it;
  the failure path keeps the team intact.
- In tests and screenshots use only throwaway homes under `/tmp` or `.dsh-test-<name>/`;
  the backup is made beside that home, never beside a real one.
