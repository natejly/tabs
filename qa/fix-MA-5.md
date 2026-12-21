# MA-5: Background work runs on any model

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/ma-5`, branch `feat/ma-5-background`. Branched from `origin/feat/ma-3-caps` (343c5440d), not `origin/build`: MA-5 needs MA-3's `structuredOutput` flag, `caps.ts` and `fireworks.ts`, and MA-3 is not on build yet. That branch already contains MA-1 (79b33580c) and MA-2 (fa9bf5343), both on build. When MA-3 merges, merge `origin/build` into this branch (a merge commit, never a rebase). Design: `design/model-agnostic.md` section MA-5. Paths: `S/` = `packages/server/src/`, `R/` = `packages/desktop/src/renderer/src/`, `P/` = `packages/protocol/src/`. Line numbers were read in the worktree at 343c5440d. No product code changed in this step.

## Scope

Every helper already asks `settings.lowModel(agent)` and names no model (callers: titles, memory capture, activity line, role, branch names, page watch, steer ack, Auto mode and more). The gaps are underneath it: a fixed model id per provider, structured output that only some wires can do, one fallback rule that skips two cases, and Auto mode that waits 3 s on a model that may take longer.

In: `tierModel(provider, 'low')` from the provider's own list, `routing.ts` `MEDIUM`, `migrateOpenAi`, `review()` text-JSON fallback on the Chat Completions wire (`fireworks.ts`, used for `local`, `fireworks` and custom endpoints) and on the OpenAI wire, moving `reviewJson` into `wire.ts`, `lowFallback` for a `claude-cli` Bot, Auto mode "slow Background model", stale comments, the Health line.
Out: the `structuredOutput` data itself and its Dev mode editor (MA-3, reused as is, never redefined), tool-list gating (MA-4), small windows (MA-6).

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| MA-5-1 low tier is a fixed id per provider | confirmed | `S/providers/models.ts:79-95` (`OPENAI_CHEAP`, `FIREWORKS_LOW`, `TIERS`); `tierModel` returns `TIERS[p][tier]` for a built-in and the Bot's own id for a custom provider. `local` is `local:default` (a made-up id, a 404 on Ollama). Callers: `settings.ts:621`, `providers/background.ts:31`, `routing.ts:2` | `tierModel(provider, 'low', own)` first reads the models the provider last listed (new `listedFor(provider)` in `registry.ts`, next to `listedModel` at `:18`; `noteModels` already keeps every list). Pick the cheapest priced model by `priceOf` (`in + out`, the `cost` rule at `background.ts:22`); no prices: the smallest by a size hint in the id or label (`7b`, `mini`, `nano`, `flash`, `haiku`, `small`), else the first listed that is not a bigger sibling; no list cached: `TIERS` exactly as today. `medium` is unchanged (the Bot's own model for a non-built-in). A listed model that fails `isChatModel` is skipped. Same answer as today for `anthropic` and `claude-cli` (their rows are the tier, and their list is the table), so no behaviour change for a Claude user |
| MA-5-2 `routing.ts` `MEDIUM` knows two providers | confirmed | `S/routing.ts:11` (`MEDIUM` has `claude-cli` and `openai`); `tierModel` at `:14` returns the Bot's own model for any other provider (`?? botModel`) | Drop `MEDIUM`. `tierModel('medium', ...)` calls `providerTier(providerOf(botModel), 'medium', botModel)`. Result for `claude-cli` and `openai` is the same as today (the `TIERS` medium); `fireworks` and `local` now resolve through the same rule as low (the larger/priciest listed one is NOT picked: medium stays the Bot's own model when it is not a built-in with a table row, so a local Bot never jumps models). Add: the medium tier of a `local` or custom provider is the Bot's own model |
| MA-5-3 `migrateOpenAi` rewrites by name | confirmed | `S/providers/models.ts:168-173` (`OLD_CHEAP`, `/^(gpt-[345]\|o\d\|chatgpt)/`), run at boot from `settings.ts:491-499` and `agents.ts:259` | Rewrite only when the id is no longer in the OpenAI list the provider last returned. With no list cached (offline at boot) leave the id alone; today it rewrites. `cheap` slots keep the `OLD_CHEAP` shape only as the reason to look, never to rewrite a listed id. Stored values stay untouched when kept |
| MA-5-4 `review()` on the Chat Completions wire has no text fallback | confirmed | `S/providers/fireworks.ts:150-166` (`review` always sends `response_format: json_schema`, then `JSON.parse(text)`); this wire serves `fireworks`, `local` and custom endpoints (`router.ts:20`, `createFireworks`); a host that rejects `response_format` returns a 400 and every helper fails | When `capsOf(req.model).structuredOutput` is false, send no `response_format`; put the schema in the prompt ("Answer with one JSON object that matches this JSON schema, and nothing else") and parse with `reviewJson`. When it is true and the host answers 400 whose body names `response_format`, `json_schema` or `schema`, retry once in text mode and remember `structuredOutput: false` for that model for this process only (a `Map` in `caps.ts`, read by `resolve()` after the owner's override and before the table, `from` reports `learned`, never written to settings). A second failure is an error as today |
| MA-5-5 `review()` on the OpenAI wire sends strict schema always | confirmed | `S/providers/openai.ts:104-118` (`text.format json_schema strict`) | Same rule: structured when `structuredOutput` is true (default true for `openai`), text JSON when an owner override says false, and the one-retry-on-400 path. Default behaviour for an ordinary OpenAI model does not change |
| MA-5-6 `reviewJson` lives in the CLI client | confirmed | `S/plugins/cli-chat/client.ts:159-167` (`reviewJson`), `:158` (`firstJson`), `jsonObjects` above; used at `:447`; tests at `client.test.ts:15,291` | Move `jsonObjects`, `firstJson` and `reviewJson` to `S/providers/wire.ts` (exported). `cli-chat/client.ts` imports them (and keeps re-exporting `reviewJson` and `firstJson` so `client.test.ts` and any other importer still resolve; the unit tests move to `wire.test.ts`, the old ones stay and pass through the re-export). Check `claude-plan/client.ts` for its own JSON parse before deciding whether it should use the same function (read in the fix round; not a finding unless it has a copy) |
| MA-5-7 `lowFallback` skips `claude-cli` and connected `openai` | confirmed | `S/plugins/local/index.ts:219` (the arrow function; the design cites `:191`, the line moved): returns undefined for `claude-cli`, `opencode`, CLI chats, a connected ChatGPT and when no local server runs | A `claude-cli` Bot with the plan off (`planConfig(ctx).enabled` is false, `plugins/onboarding/models.ts:25` uses it; `claude-plan/client.ts:769` `runsUnattended` is `deps.enabled()`) and a local server running gets `firstListedLocal(ctx)`. With the plan on it stays undefined. Cursor, Grok, `opencode` keep their own tier. The Bot's own model is never changed; only the Background model is. `lowModel` still returns the owner's pick first (`settings.ts:616-618`), so this only fills the Automatic case. Rule from K1: it is returned only when the Bot's own provider cannot run at all (plan off), never to replace a working provider. The existing `openai` rule (a connected ChatGPT plan keeps its tier) stays |
| MA-5-8 Auto mode waits 3000 ms on any Background model | confirmed | `S/automode.ts:14-15` (`AUTO_ATTENDED.timeoutMs` 3000), `:104-122` (`ctx.claude.review`, any throw becomes `ask()`); `plugins/cli-chat/client.ts:416-432` spawns a process per review (`REVIEW_MS` 120000 at `:31`) | Whether it always times out is UNVERIFIED (no timing run; a manual line below). No automode.ts edit for the wait itself. Add `slowReview?(model): boolean` to `ClaudeClient` (`claude.ts:109-118`), implemented by the CLI chat client (true), the Claude plan client (true), the router (delegates by provider), the Chat Completions and OpenAI wires (false). In `automode.ts` (a three-line read before the call, not a provider-name test) a `slowReview` model returns `ask()` with a reason string "The Background model is too slow for Auto mode" instead of spending the 3 s and spawning a process. The design says "no edit" to `automode.ts`; the smallest that satisfies "uses the owner's ask fallback and says why" is this read. Decision recorded below |
| MA-5-9 Cursor and Grok never offered as Background | confirmed, policy | `S/providers/background.ts:27` (`!/^(cursor\|grok):/.test(m.id)` and `runsUnattended`) | Keep. It is policy (the owner's own CLI sign-in answers chats they are in), not capability. Replace the name regex with the existing `runsUnattended(model, 'routine') === false` test only (the regex duplicates it for the router case `ATTENDED.has`); the router already refuses unattended for CLI chats (`router.ts:54`), so the name test is dead weight. Behaviour unchanged. Add the Health line below |
| MA-5-10 stale comment says the plan is attended-only | confirmed | `S/providers/background.ts:6-8` ("a model that only runs attended chats (Claude plan)"); the plan runs unattended when on (`claude-plan/client.ts:769`); only Cursor and Grok are attended-only (`router.ts:54`). `models.ts:11-13` comment is MA-2's (already fixed there, re-read in the fix round) | Rewrite `background.ts:6-8` to say Cursor and Grok chats only run when the owner is in the chat; the Claude plan runs unattended when on |
| MA-5-11 Health does not say which model helpers use | confirmed | `S/plugins/health/check.ts:58-73` (names the global model and unattended jobs only) | Add one informational row to the Health check: "Background work runs on <label>", and for a Cursor or Grok Bot "runs only when you are in the chat" (policy). Source: `settings.lowModel(main)` and `runsUnattended`. Chip text through `t()` if the row has a renderer string; the server row text is English as the siblings are |
| MA-5-12 single-slot local servers may serialise chat and helpers | UNVERIFIED, not fixed here | K1 section 4 item 9; no code evidence | Manual QA only. Written down in the PR body if seen; no fix without a measured stall |
| `lowModel` names no model | confirmed, fine | `S/settings.ts:616-622` (the owner's pick, else `lowFallback`, else `tierModel`); the callers listed in the grep of `ctx.settings.lowModel` all go through it | Nothing to change |
| MA-3 `structuredOutput` flag exists | confirmed | `S/providers/caps.ts:22,90-97,121-125,139`; `P/index.ts` `ModelOverride`, `ModelCapsInfo.from.structuredOutput` | Reuse. Add only the `learned` value to `CapSource` and to `from`, and the session-only Map in `caps.ts` |

Refuted: none. Already fixed: none. The design's `fireworks.ts:119-131` is now `:150-166`, `openai.ts:106-111` is `:104-118`, `local/index.ts:191` is `:219`, `cli-chat/client.ts:158,416-447` is `:158-167,416-447`.

## Plan

1. **Registry** (`registry.ts`): `listedFor(provider): ModelInfo[]`.
2. **`models.ts`**: `lowTier(provider, own)` (cheapest priced, else size hint, else first listed, else `TIERS`); `tierModel` uses it for `low`; `migrateOpenAi` checks the cached OpenAI list; `TIERS`, `OPENAI_CHEAP`, `FIREWORKS_LOW` stay as the no-list fallback. `routing.ts`: remove `MEDIUM`.
3. **`wire.ts`**: export `reviewJson`, `firstJson`, `jsonObjects`; add `reviewViaText(post, req)` shared by both wires (prompt tail, parse, error text). `fireworks.ts` and `openai.ts` `review()` pick structured or text from `capsOf`, retry once on a 400 naming the schema, and call `learnText(model)` in `caps.ts`.
4. **`caps.ts`**: `learned` Map (module scope, reset by a test hook), read in `resolve()` for `structuredOutput` only, reported as `from.structuredOutput = 'learned'`. Never passed to settings.
5. **`local/index.ts`**: `lowFallback` rule for `claude-cli` with the plan off.
6. **`automode.ts`**, **`claude.ts`**, **`router.ts`**, **`cli-chat/client.ts`**, **`claude-plan/client.ts`**: `slowReview` and the Auto read.
7. **`background.ts`**: comment, drop the name regex.
8. **Health**: one row.
9. **i18n and desktop**: only if the Health row gets a renderer string (Models page "Background" line). Check `R/` for where the Background pick is shown and add one sentence there only if a place exists; otherwise server-side only.

## Tests planned (each fix test fails on the parent commit, proved per pkg-common)

`S/providers/models.test.ts`
1. Low tier from a fake list: cheapest priced wins; no prices picks the smallest by size hint; empty list falls back to `TIERS` exactly (existing line 72 `tierModel('cursor', ...)` keeps passing); a custom provider with a list gets its cheapest model, with no list its own model.
2. `migrateOpenAi`: an id present in the listed OpenAI models is kept; an id absent from a cached list is rewritten; no cached list keeps the id.

`S/routing.test.ts`
3. `tierModel('medium', ...)`: `claude-cli` and `openai` unchanged; a `fireworks` or `local` Bot keeps its own model; no `MEDIUM` table (a source scan fails if the name returns).

`S/providers/fireworks.test.ts`, `openai.test.ts`
4. Fake server that rejects `response_format` with a 400: `review()` retries once without it and returns the parsed object; the server sees two requests; the second has the schema in the prompt and no `response_format`. Fails on parent (throws).
5. Fake server that accepts it: exactly one request, `response_format` sent (the schema path).
6. `structuredOutput: false` owner override: first request already text mode. After a learned fallback, `capsOf(model).structuredOutput` is false and `from.structuredOutput` is `learned`; `settings.get()` shows no new override.
7. A second 400 (text mode also refused) is a provider error, not a loop (one retry only).

`S/providers/wire.test.ts` (and `plugins/cli-chat/client.test.ts` keeps its cases)
8. `reviewJson` cases moved: one object wins, a quoted example loses to the last object, a fenced reply, an array is not an answer. `cli-chat/client.ts` re-export still resolves.

`S/plugins/local/runtime.test.ts` (extends the lowFallback test at `:80`)
9. `lowFallback('claude-cli')`: plan off and local running gives a listed local model; plan on gives undefined; plan off and no local gives undefined; `openai` connected, `opencode`, Cursor and Grok unchanged. `lowModel(agent)` never changes `modelFor(agent)`, and an Automatic `reviewerModel` is the only case that falls back (an owner pick is returned first).

`S/automode.test.ts`
10. A client with `slowReview` true: the verdict is `ask` with the "too slow" reason and `review` is never called. A normal client unchanged. A review that throws is still `ask` (existing).

`S/providers/background.test.ts`
11. `backgroundChoices` still leaves out Cursor, Grok and plan models when they cannot run unattended, with the name regex removed (the same existing test).

`S/plugins/health/*.test.ts`
12. The Background row names the model; a Cursor Bot adds the "only when you are in the chat" text.

Source scan
13. A test reads `S/routing.ts` and `S/providers/models.ts` and fails on a model id literal outside the `TIERS` block and `OPENAI_DEFAULT`/`OPENAI_CHEAP`/`FIREWORKS_LOW` constants (the blocking-in-review rule made mechanical).

Commands (run in the worktree, through heavy.sh, with `--test-timeout=120000` and a temp data root; do not run the full server suite, only the files above plus `pnpm test:scoped --no-e2e`):
`HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm -C packages/server exec tsx --test --test-timeout=120000 <files>` with `BOATHOUSE_DATA_ROOT=$(mktemp -d)` under `$TMPDIR`; typecheck `pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`, and the desktop one only if `R/` is touched.

Manual and gated (not run in the isolated root): a local-only user (no keys, plan off, one Ollama or LM Studio model): titles, memory capture and the activity line produce output; a local server that rejects `response_format`; Auto mode with a CLI-backed Background model (does it really always time out; record the timing); a single-slot local server running a chat and a helper at once.

## Risks

- The cheapest-priced pick can choose a weak model for work that needed judgement (a validated routine step runs low then medium, so a bad low result falls through to the medium tier; Auto mode asks when unsure). Mitigation: the owner's Background pick always wins; unpriced and unlisted cases keep today's `TIERS`.
- `migrateOpenAi` no longer rewrites a stale id when the list is not cached; a removed model then fails at call time with a visible provider error rather than being swapped at boot. The ChatGPT plan serves ids the catalog lacks, which is why the rule is "absent from the list the provider returned", not "absent from the catalog".
- Text-mode JSON is less reliable than a schema; `reviewJson` takes the last object and every caller already validates the fields (see `automode.ts:112-114`). A wrong shape is an error or `ask`, never an allow.
- A learned `structuredOutput: false` lasts for the process, so one transient 400 turns the schema path off for that model until restart. Only a 400 whose body names the schema counts, not a 5xx or a timeout.
- `lowFallback` for `claude-cli` must never fire while the plan is on or for the owner's explicit pick. It changes only the Background model, never the Bot's, and says so in Health.
- `ClaudeClient` gains an optional method; fakes omit it (read as not slow).
- Shares `caps.ts`, `fireworks.ts`, `wire.ts` and `settings.ts` with MA-3 and MA-4: this branch builds on MA-3. If MA-4 lands first, merge it in.

## Blocking in review

A model id added to `TIERS` or `MEDIUM`; a silent Background switch (anything that changes the Bot's own model, or changes a working provider's Background model while Automatic); writing a learned capability into the owner's settings; a provider-name comparison added to `automode.ts`.

## Decisions (made here, from DECISIONS.md and the design)

- Branch base is `origin/feat/ma-3-caps` because MA-5 waits for MA-3, which is not on build.
- Cheapest priced first, then size hint, then the old table: the design's order. Medium stays the Bot's own model for any provider without a built-in row, so a local or custom Bot never jumps models.
- Learned `structuredOutput` is a session-only Map reported as `learned`, never in settings (design, "Blocking in review").
- Auto mode: the design says "no edit" to `automode.ts` but also wants the owner's ask fallback with a reason when the client is slow. The smallest reading that does both is one read of `slowReview` from the client capability object (no provider name). Recorded here; the reviewer can object.
- Health row is informational and server-side English like its siblings.
- Cursor and Grok stay out of Background as policy, stated in Health.

## Owner calls

None. The timing of a CLI-backed review in Auto mode and the single-slot local server stall are UNVERIFIED, gated manual QA; they do not block building.

Depends on: MA-1, MA-2 (in the base), MA-3 (`structuredOutput`, `caps.ts`, `fireworks.ts`). Order: after MA-3 and MA-4's sequence; before MA-6.
