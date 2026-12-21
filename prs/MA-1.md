# MA-1: a first chat works with any connected route

## What changed and why
A user with no Claude plan but one working route (ChatGPT, a local server, Cursor or Grok) now gets a first chat, a true Health row and an onboarding step that offers their route, without opening Settings.

- `providers/keys.ts`: pure `firstUsableModel(list)`; order ChatGPT, local, Cursor, Grok; Claude is never a candidate.
- `settings.ts` (generic hook, no feature names): `routeFallback?: () => string | undefined`; `globalModel()` (now public, used by Health) returns that model only when the stored model is exactly the default and the hook answers. The stored value is never rewritten. Background (`reviewerModel`) logic is unchanged; `lowModel` for an untouched default follows the model the Bot actually runs.
- `plugins/onboarding/models.ts` and `index.ts`: a small cache of the last `allProviders` result (refreshed on start, on `onProvidersChanged`, every 20 s); `hasModelRoute` is true for plan, shared ChatGPT or any connected route; the plugin feeds `routeFallback` (undefined while the plan is on).
- `plugins/health/check.ts`: the "No model is connected" row names every route and shows the effective model; the unattended-jobs row and onboarding `detected.models` use the same route test.
- Desktop onboarding Connect: a Local model row (opens Settings, Models when no server runs) and hint rows for Cursor and Grok; a connected local, Cursor or Grok route lets the step continue.

Findings: MA-1-1 to MA-1-6.

## Tests
- `server/src/plugins/onboarding/models.test.ts`: order and empty case of `firstUsableModel`; default read as each route's model (ChatGPT, local, Cursor, Grok, ChatGPT beats local), stored value untouched; plan on keeps Claude; owner-chosen model kept; nothing connected keeps the default; Background pick unchanged; Health and `hasModelRoute` for local, Cursor and Grok; no-route row names all routes.
- `desktop/src/test/connectRoutes.test.ts`: Connect logic for the new rows and continue condition.
- `health/check.test.ts`: summary text updated.

## Behaviour the owner will notice
An owner who picked Opus with the plan off and a ChatGPT login now runs on ChatGPT instead of getting an error (accepted: replacing a model that cannot run is never worse). Onboarding shows a Local model row and Cursor and Grok hints.

Manual QA (gated, real sign-ins): fresh data root with only a ChatGPT login, then only a local server: first chat answers and Health shows no model warning.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
