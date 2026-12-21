# P83 Workflow signals, durable store and concurrency pools - full report

## Rows built in this pass
- automation-06 (signals and store): `wait(name, { channel })` wakes on `signal({ workflow, channel }, value)` as well as on a run-addressed signal; a signal sent before the wait opens is buffered (`workflow_signals`, 7 days or `ttl`, expired ones dropped) and the next wait takes the oldest. `signal(address, value, { ttl })` returns `delivered` or `buffered`; `signalAll({ channel, workflow? }, value)` wakes every waiter and buffers nothing. Durable store `workflow_store` with get/set/delete/update (atomic, returning `undefined` deletes)/entries(prefix, schema)/transaction (synchronous, all or nothing)/entry(key, schema) handles, `Option` results as in T3. `store` and `signal*` are refused outside a `step` or `onEnd` (AsyncLocalStorage). Limits: key 200 chars, value 100 KB, 5000 keys. Reachable from: the workflow body (`w.store`, `w.signal`, `w.signalAll`), owner routes (`POST /api/workflows/signal`, `/signal-all`, `GET /signals`, `GET|POST|DELETE /api/workflows/store`), Bot tools (`workflow_signal`, `workflow_store_read`, `workflow_store_write`; only while the Labs flag is on, write and signal go through the automation gate, tainted turns always ask), and the CLI (`tabs workflow signal|signal-all|store list|get|set|delete`).
- automation-07 (pools): `concurrency: N` on a definition caps whole runs across versions (the place stays until the run, onEnd included, ends); `within(pool, { limit }, body)` caps a section across all workflows (`limit: 1` is a lock). FIFO queue, state shown as `waiting` with `waiting.kind = 'queue'`, `pool`, `ahead`. Places are journaled (`@pool:<pool>`, `#2` for a second call) so a restart rebuilds holders and queue; a run asleep inside `within` keeps its place; a paused (flag off), failed or cancelled run gives its within-places back at once and re-takes them ahead of the queue on resume. Nested `within` of the same pool, or of the workflow's own concurrency pool, fails the run ("would wait for itself"). Names starting `@pool:` are reserved and cannot be signalled. Limit mixing follows T3 (a call enters only below its own limit and the smallest limit inside).

## Left out
- None as rows. Deviation: a resumed run with several places re-takes them one by one in replay order, not all at once (T3 takes all together); side-by-side `within` calls in `Promise.all` work, but a run that holds some and queues for another can briefly hold partial places.

## Settings
- None added (rides on `workflowsEnabled`, default false).

## QA later
- Flag on: two runs of a `concurrency: 1` workflow (second queues, ahead count), a `within` lock across two workflows, restart the server while one holds and one waits, cancel the holder.
- Channel signals: send before and after a wait, `signalAll`, the CLI commands against a real server, a Bot calling `workflow_signal` (approval card shows).
- Store from the CLI and from a step; the P84 page does not show queue state yet.
- Baseline typecheck errors in `cli-chat/client.test.ts` exist on origin/build.
