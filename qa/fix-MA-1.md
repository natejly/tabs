# MA-1: A first chat works with any connected route

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/ma-1`, branch `feat/ma-1-any-route` (from origin/build f1961cda9). Design: `design/model-agnostic.md` section MA-1. Checked against the worktree; line numbers below are current.

## Scope
A user with no Claude plan but one working route (ChatGPT, local server, Cursor or Grok) gets a first chat, a true Health row and an onboarding step that offers their route, without opening Settings. Nothing stored is rewritten; Background (`lowModel`) semantics do not change; no edit to loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts. Out of scope: MA-2 (hosted endpoints), MA-3 (caps).

## Findings

| id | status | where | fix plan |
|---|---|---|---|
| MA-1-1 default model is Claude whatever is connected | confirmed | `protocol/src/index.ts:48,684` (`DEFAULT_MODEL = 'claude-cli:claude-opus-5-5'`, settings default); `server/src/settings.ts:604-608` `globalModel()` returns `DEFAULT_MODEL` for an unknown value and never picks a connected route; its comment promises an OpenAI default the code lacks | add pure `firstUsableModel` and a read-time hook (see Plan 1-2) |
| MA-1-2 stored default and an owner choice of Opus are the same string | confirmed (design limit, not a bug) | `settings.ts:606`; router refuses Claude with plan off, `providers/router.ts:27-29` ("Turn on Claude plan in Settings → Models first.") | accepted: replace only when stored == `DEFAULT_MODEL` AND plan is off AND a route is connected; replacing a model that cannot run is never worse |
| MA-1-3 `hasModelRoute` ignores local, Cursor, Grok; Health uses it with the global model | confirmed | `plugins/onboarding/models.ts:6-9` (ChatGPT sharing flag or plan only); `plugins/health/check.ts:58-60` fix text names two routes, reads `ctx.settings.get().model`; also `check.ts:70` (unattended-jobs row) and `plugins/onboarding/index.ts:42` (`detected.models`) | route test becomes "any route connected"; Health text lists every route and shows the effective model |
| MA-1-4 onboarding Connect lists two routes | confirmed | `desktop/.../onboarding/Connect.tsx:14-17` (`ROWS` claude, chatgpt); `connectLogic.ts:3` (`Route = 'claude' \| 'chatgpt' \| 'key'`); `done()` at `Connect.tsx:37` already counts any connected non-local provider as `key` | add a Local model row and a hint row for Cursor and Grok |
| MA-1-5 `allProviders` already knows every route | confirmed (supporting fact) | `providers/keys.ts:69-75`, `usableModels` `keys.ts:62-68`; connected flags at `keys.ts:35-40,57-61` | reuse; it is async, so a sync read needs a cache (Plan 2) |
| MA-1-6 Background must never switch silently | confirmed (constraint) | `providers/background.ts:17-19`; `settings.ts:610-617` `lowModel` calls `globalModel()` | see Risks: `lowModel`'s fallback for a Bot with no model reads `globalModel()`; the new effective model flows there for an untouched default only, which is the model the Bot actually runs on. Pin with a test |

Refuted: none. Already fixed: none.

## Plan
1. `providers/keys.ts`: pure `firstUsableModel(list: ProviderInfo[]): string | undefined`, order openai, local, cursor, grok; first model of the first connected route; claude-cli is not in the list (plan on keeps Claude). Helper only, no I/O.
2. Sync read for `globalModel()` (it has no ctx and `allProviders` is async). Copy the existing `lowFallback` pattern: `Settings.routeFallback?: () => string | undefined`, set by the onboarding plugin (or createCtx) from a small cache of the last `allProviders` result, refreshed on start, on `onProvidersChanged`, and on a short interval. `globalModel()`: if `get().model === DEFAULT_MODEL` and `routeFallback?.()` returns a model, return it; else today's value. Plan state is part of the hook (returns undefined when the plan is enabled). Nothing is written. Fix the stale comment above `globalModel`. Generic hook, own commit.
3. `onboarding/models.ts`: `hasModelRoute` = plan enabled or any provider in the cached `allProviders` connected (a sync version over the same cache, so Health and onboarding agree); keep an async variant if the cache is cold.
4. `health/check.ts:58-60`: summary names every route (Claude plan, ChatGPT, a local server, Cursor, Grok) with `SETTINGS_PATHS`; shows the Bot's own model when one is in scope, else the effective global model.
5. `Connect.tsx` and `connectLogic.ts`: add `local` to `Route` and a "Local model" row that opens the existing local setup (`api` route already used by Settings > Models); one-line hint row for Cursor and Grok ("Turn on in Settings > Connections > Apps"); rows come from a known list (no free text); "Dev mode" wording where a dev term appears; i18n through `t()`.

## Tests (each must fail on the parent commit)
- `server/src/settings.test.ts`: stored default + plan off + fake ChatGPT route gives that route's first model; same with local only, Cursor only, Grok only; ChatGPT beats local when both are connected; plan on keeps Claude; owner-chosen non-default is never replaced; nothing connected keeps `DEFAULT_MODEL`; stored value is not rewritten (`get().model` unchanged); `lowModel` does not change for an owner-set Background model.
- `providers/keys` test: `firstUsableModel` order and empty case.
- `server/src/onboarding.test.ts` and a health test with a fake `allProviders`: local-only, Cursor-only, Grok-only each give `detected.models === true` and no "No model is connected" row; nothing connected keeps the row and its text names all routes.
- Renderer unit test for the new Connect rows and `done()` (no real sign-in).
- Manual QA (real sign-ins, gated): fresh data root with only a ChatGPT login, then only a local server: first chat answers without opening Settings; Health shows no model warning.

## Risks
- The cache can be cold at first read, so the first request after start may still see Claude; mitigated by refreshing on start and `onProvidersChanged`, and the router error text names the fix.
- A Bot with its own model, and an owner who picked Opus on purpose, are untouched; an owner who picked Opus with the plan off and a ChatGPT login now runs on ChatGPT instead of an error (accepted, never worse).
- Ids from a listing are not always stable (local); effective model is read each time, never stored.

## Blocking in review
Any rewrite of the stored model or silent change of the Background model; a provider-name test where a connected-route test fits; Claude special-casing beyond "plan off"; feature code in the protected core files.

## Owner calls
None. Decided: order ChatGPT, local, Cursor, Grok (design); replace only the exact default with plan off.

Depends on: nothing. MA-2 and MA-5 rebase on `keys.ts` and `settings.ts`.

## Round 1
Changed: providers/keys.ts (firstUsableModel), settings.ts (routeFallback hook, public globalModel), plugins/onboarding/{models,index}.ts (route cache, hook wiring, halt), plugins/health/check.ts (text, effective model), desktop onboarding Connect.tsx, connectLogic.ts, Onboarding.tsx. Tests: onboarding/models.test.ts, desktop test/connectRoutes.test.ts, health/check.test.ts text. Proof of failure recorded below. Decisions: route cache lives in the onboarding plugin (hook only in settings); cursor and grok are hint rows, local row opens Settings, Models when no server runs; hasModelRoute keeps the sync flag and plan checks and adds the cache. Left out: real-sign-in manual QA (gated).
Proof: with settings.ts and health/check.ts restored to the parent, models.test.ts fails "the untouched default reads as the connected route model" and "local, Cursor and Grok each count as a model route"; restored after, tree clean. Desktop connectRoutes.test.ts imports new exports (fails on parent by import). Run results: server models+health 28 pass 0 fail; desktop connectRoutes 2 pass; server and desktop typecheck clean.
