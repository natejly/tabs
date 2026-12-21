## P24 Usage, limits and prices (full, second pass)

Built in this pass (branch feat/parity-p24-rest; the first pass, #1622, built the cache card):
- providers-52 / settings-misc-34: Usage page View switch (Cost / Tokens / Limits, keys C / T / L), Period keys Mod+Shift+1-5, a 90-day period, Daily/Hourly bars (hourly for up to 30 days, `granularity` on the range report), per-bucket token totals per Bot, "By speed" card (standard vs fast tier, recorded per call in a new `usage_calls.tier` column from Claude Code fast mode and Codex service tier) and "Cost by type" card (input, output, cache reads, cache writes).
- providers-54 / settings-misc-37: model price overrides (in, out, cache read, cache write; win over the table and Model details), model aliases (count one model id as another, no chains), include/exclude model filter, and "Usage history kept" retention (30/60/90/180/365 days or forever; daily totals stay). UI is the new model table on the Usage page (pages/UsageModels.tsx); settings are the `usageConfig` object with server validation, defaults and registry rows (usage.model-prices, usage.model-aliases, usage.model-filter, usage.retention).
- providers-55 / settings-misc-36: pooled Limits view (GET /api/usage/limits, ?refresh=1): Claude plan, Codex, Cursor and Grok windows, the same account counted once, fresher reading wins, expired windows dropped, a pace line against an even burn. Cursor and Grok quota windows are parsed from the CLI status text and are labelled unverified.

Left out:
- settings-misc-36 "Use reset" credit redemption and /usage-limits slash command: reason 4, owned by P116 (Reset credits and external quota sources), not merged.
- providers-53 and settings-misc-35 (CLI history import, consent): not rows of P24; the backlog marks them not applicable.

Settings added: usageConfig = { priceOverrides: {}, aliases: {}, filter: { mode: 'off', models: [] }, retentionDays: 90 } (retention default unchanged from the old fixed 90 days).

QA later: Usage page View and Period switches, hourly bars on 7d/30d, speed card after a Fast run, price override changes a model's cost, alias folds two models into one row, filter hides a model, retention select, Limits view with a signed-in Claude/Codex, Cursor/Grok parsing against the real CLIs, glass/dark layout.

Typecheck: protocol clean; server and desktop show only the errors already in audit-1219/baseline. Unit tests: usage range/limits (16 pass), planBars (7 pass).
