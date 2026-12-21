Applies to commit 343c5440d (origin/feat/ma-3-caps, merge of MA-1, MA-2, MA-3 work). Branch feat/ma-5-background, worktree /Users/natejly/Desktop/personal-agent/wt.noindex/ma-5. Spec: audit-1219/qa/fix-MA-5.md. Spec step only; no product code changed. Worktree clean.

# Where things are (S/ = packages/server/src/)

- Tiers: S/providers/models.ts:79-95 (OPENAI_CHEAP, FIREWORKS_LOW, TIERS, tierModel), :168-173 migrateOpenAi. S/routing.ts:11 MEDIUM, :14 tierModel. Registry of last model lists: S/providers/registry.ts:17-18 (noteModels, listedModel, keyed by full model id; no per-provider accessor yet).
- lowModel: S/settings.ts:616-622 (owner pick, else lowFallback, else tierModel). lowFallback set at S/plugins/local/index.ts:219 (design said :191; moved). firstListedLocal in same file.
- Plan state: planConfig(ctx).enabled (S/plugins/onboarding/models.ts:25); plan client runsUnattended = deps.enabled() (S/plugins/claude-plan/client.ts:769). Cursor/Grok attended-only: S/providers/router.ts:54, cliclient.ts:10 ATTENDED.
- review(): Chat Completions wire S/providers/fireworks.ts:150-166 (serves fireworks, local, custom: router.ts:20), OpenAI wire S/providers/openai.ts:104-118, CLI chat S/plugins/cli-chat/client.ts:416-455 (REVIEW_MS 120000 at :31), reviewJson/firstJson at :158-167.
- structuredOutput (MA-3): S/providers/caps.ts:22,90-97,121-139. Reuse it; only add a session-only learned Map and a `learned` source.
- Auto mode: S/automode.ts:14-15 (3000/15000 ms), :104-122 review call; any throw is ask().
- Background list: S/providers/background.ts (stale comment :6-8, name regex :27). Health: S/plugins/health/check.ts:58-73.
- Tests exist: providers/models.test.ts, routing.test.ts, fireworks.test.ts, openai.test.ts, background.test.ts, automode.test.ts, plugins/cli-chat/client.test.ts (imports reviewJson at :15, cases :291), plugins/local/runtime.test.ts:80 (lowFallback wiring).

# Decisions

- Base is origin/feat/ma-3-caps, not build (MA-3 not merged; MA-1 and MA-2 are on build and in this base). When MA-3 lands, merge origin/build, never rebase.
- Auto mode needs one small read of a new optional `slowReview(model)` on ClaudeClient (no provider names); the design said no edit, spec records why.
- Medium tier stays the Bot's own model for non-built-in providers.

# Verified / not verified

- Verified by reading code only (no tests run, no probe written). Install done: pnpm install --frozen-lockfile via heavy.sh, log $TMPDIR/ma5-install.log.
- UNVERIFIED: CLI-backed review always times out in Auto mode (no timing run); single-slot local server stalls; which hosts reject response_format with a 400 (the fake server test stands in).

# Pitfalls for the fix agent

- Fix agent should check claude-plan/client.ts for its own JSON parse before moving reviewJson.
- Keep re-exporting reviewJson/firstJson from cli-chat/client.ts so client.test.ts still resolves.
- Run daemon tests with --test-timeout=120000 and a temp BOATHOUSE_DATA_ROOT; only the files listed in the spec plus pnpm test:scoped --no-e2e.
- caps.ts, fireworks.ts, wire.ts, settings.ts are shared with MA-3/MA-4; MA-4 may land first, merge it if so.
