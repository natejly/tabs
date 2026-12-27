# Cost budget: per-provider and per-feature spend limits

> Later change: all spending limits were removed (daily, per Bot, per provider and feature, crew cost and coding session budgets). What this page says about them is history.

Date: 2026-10-21. Branch `cost-budget` (off `build`). Extends the existing daily caps (H1) instead of replacing them.

## What exists

- `packages/server/src/usage.ts`: per-call ledger `usage(day, agent_id, source, model, …, usd)`; `check(agentId)` refuses when
  `budget.dailyUsdTotal` / `budget.dailyUsdPerBot` is reached; `pause()` flags stop heartbeats and routines for the day.
- `withGuards` in `claude.ts` runs `check` before every model call and `record` after. Refusals audit `budget_refusal`.
- The Claude Code plugin (branch `claude-code-plugin`, not yet in build) records with `source: 'claude-code'`.
- Usage page: today bars per Bot, 7/14/30-day chart, breakdown tables, "Daily caps" editor. Phone push: `plugins/notify/push.ts` (ntfy).

## Scope

1. **Limits** (all daily USD, 0 = off, day = `settings.timezone`), stored in `settings.budget`:
   - `dailyUsdTotal`, `dailyUsdPerBot` (unchanged)
   - `perProvider: { anthropic?, openai?, fireworks? }` — provider from `providerOf(model)`
   - `perFeature: { chat?, routines?, tasks?, heartbeat?, agents?, 'claude-code'?, background? }` — feature from the usage `source`:
     user→chat, routine→routines, task→tasks, heartbeat→heartbeat, agent/crew-router→agents, claude-code→claude-code, everything else→background
   - `hardStop: boolean` (default true = today's behaviour). Off = limits only alert, calls keep going.
   - `ntfy: boolean` (default true) = also push alerts to the phone when the notify plugin is configured.
2. **Alerts** at 50 %, 80 % and 100 % of every active limit, fired once per limit, threshold and day:
   - audit `budget_alert {key, pct, spent, cap}`
   - inbox item (`kind: 'info'`, id `budget:<key>:<day>`, href `usage`) so the app shows it
   - ntfy push (title "Boathouse budget", one line, no private data) when `budget.ntfy` and the phone is set up
   - evaluated after every `Usage.record` (so Claude Code sessions, reviewer and prewarm calls count too)
3. **Hard stop**: `check(agentId, { source, model })` returns the first reached limit in order total → bot → provider → feature.
   With `hardStop` off it returns nothing (alerts only). Scopes `total`/`bot` keep pausing routines; `provider`/`feature` just refuse.
4. **Budget view** on the Usage page: a "Budget" section with bars per provider and per feature (rows with a limit or spend today),
   warn banner when a limit is reached, and the editor grows: per-provider and per-feature amounts (selects where the set is fixed),
   "Stop calls at the limit" toggle, "Push alerts to phone" toggle (hint when the phone is not set up).

## API

- `GET /api/usage` → `today: { total, perBot, perProvider, perFeature }`, `budget` (full), unchanged `rows`.
- `PUT /api/settings { budget: Partial<Budget> }` merges into the stored budget (nested records replace whole).
- Protocol: `BUDGET_FEATURES`, `BudgetFeature`, `featureOf(source)`, `Budget` fields above, `DEFAULT_BUDGET`.

## Not in scope

Monthly windows, per-Bot custom caps, configurable thresholds, a new SSE channel (inbox + audit are enough),
wiring the Claude Code runner's pre-session `check` (lands with that branch: call `ctx.usage.check(agentId, { source: 'claude-code', model })` before starting/resuming).

## Tests

`packages/server/src/budget.test.ts`: provider/feature buckets, hard stop on/off, alert thresholds fire once, inbox + ntfy push (fake `net.fetch`),
`claude-code` source lands in its feature. `packages/desktop/src/test/budget.test.ts`: the pure row builder for the budget view. Existing
`hardening.test.ts` H1 cases must keep passing.
