MA-2: hosted OpenAI-compatible servers through "Other server"

## Summary
- **MA-2-1:** the models request and the probe send the saved key as `Authorization: Bearer`, only for the Other server and never for Ollama, llama.cpp, LM Studio or MLX.
- **MA-2-2:** the base is used as typed (`.../v1beta/openai`, `.../api/v1`). A saved base that did not answer is retried once with `/v1` appended so old local setups keep working, and the winner is cached per address.
- **MA-2-3:** hand-typed model ids are saved (max 50, no spaces) and merged with the listed ones, and still show when `/models` fails.
- **MA-2-4 and MA-2-5:** the key is registered for log redaction (`rememberSecret`), and listed models reach `noteModels` so their context windows are used.
- **MA-2-6 and MA-2-7:** a 3 second probe timeout for the Other server only, and a Preset select (OpenRouter, Gemini, DeepSeek, Groq, Together, Custom) that only fills the URL, plus an API key field (blank keeps the saved key and shows the last 4) and a Model ids field.
- **Round 4, native-mac guard G-17:** the Preset row now uses the ui `Select` instead of a raw `<select>`, which closes guard G-17 ("raw select outside ui/") that the INT-1223 merge test found. Same options, same value, same saved setting; no guard limit or baseline changed.
- One endpoint only: no new provider, no endpoint list, and no router, `splitModel` or `keys.ts` change.

## Tests
- New: `plugins/local/hosted.test.ts` (11), `plugins/local/hostedBehaviour.test.ts` (6) and desktop `test/hostedPresets.test.ts` (3). `endpointkey.test.ts` now expects the base as typed.
- Fail-without-fix (review 3): with `origin/build`'s `runtime.ts` and `index.ts`, `hostedBehaviour.test.ts` gives 4 fail (Bearer on list and probe, base as typed, caps from the list, `keyForBase` with a resolved base) and 2 pass. The 2 passes are guards that `build` already satisfies.
- Round 4 (review 4): `native-mac-guards.test.ts` plus `hostedPresets.test.ts`: 30 pass, 0 fail. With `SettingsAdvanced.tsx` restored to the old file, G-17 fails (26 pass, 1 fail).
- Review 4: `pnpm --filter @boathouse/desktop typecheck`: exit 0. `pnpm test:scoped --no-e2e`: exit 0 (28 pass in one group, 3 pass in another, 0 fail). Review 3 also ran the server `tsc --noEmit`: exit 0.

## Review
- `audit-1219/qa/reviews/MA-2-1.md`: round 1, changes (a saved key followed an endpoint change to another host, and the tests did not fail for behaviour on the parent).
- `MA-2-2.md`: round 2, changes (a content conflict with `build` in `local/index.ts`).
- `MA-2-3.md`: round 3, pass (head 862729add).
- `MA-2-int1223.md`: the INT-1223 merge test, changes (guard G-17).
- `MA-2-4.md`: round 4, verdict pass, no blocking items, covering fa9bf5343 (which already merges `origin/build` 2b054bbe1). The branch head is fa9bf5343, so it equals the reviewed head. At that review the merge with `build` was clean.

- **Integration (INT-1225):** this head was merged on build bbd7b0f67 together with QF-I, TAB-2, TAB-2b, BG-TS and QF-F1. The merges had no conflicts, both trees typecheck with 0 errors, and no test fails only on the merged tree. An independent check of the raw logs agrees (`audit-1219/recovery/INT-1225.md`). It lands as a merge commit pinned to this head.

## Notes
- `build` has moved since review 4 (24 commits), so merge it into the branch before merging.
- **Key rule:** a saved key is kept on an endpoint change only when the new URL is identical to the saved one (`build`'s rule). Any other URL with a blank key drops it. Chat and embeddings use `keyForBase`, which also matches a cached resolved `/v1` base.
- **Owner will notice:** Settings, Models, Other server shows Preset, API key and Model ids fields, and a saved address is no longer rewritten to end in `/v1` unless it needs it. No screenshots (a form-only change).
- Minor, left open: on cold start an old saved base that serves only `/v1` answers "404 no model" until the first probe runs (about a second). Picking Custom snaps back to a preset while the URL still matches one. A 401 from a wrong key shows an empty list with no message, and a saved key cannot be cleared. One older raw `<select>` (the runtime picker) remains in the same file, within the G-17 limit.
- TAB-2b carries this branch's commits and lands after it.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
