# MA-3: Capabilities from data, one source, and the owner can correct them

Worktree `/Users/natejly/Desktop/personal-agent/wt.noindex/ma-3`, branch `feat/ma-3-caps`. Branched from `origin/feat/bc-1-vision-screen` (e78656295), then merged `origin/feat/ma-1-any-route` (clean merge). Design: `design/model-agnostic.md` section MA-3. Paths: `S/` = `packages/server/src/`, `R/` = `packages/desktop/src/renderer/src/`, `P/` = `packages/protocol/src/`. Line numbers were read in the worktree. No product code changed in this step.

## Scope

Every "can this model do X" answer comes from `capsOf(model)` and nowhere else. The owner can correct each answer in Dev mode and sees where it came from. Cursor and Grok stop being excluded by name and are excluded by data (`imageResults: false`).

In: `caps.ts`, `ModelOverride` and its validation, the two wires that keep a private image rule, `offersScreen`, the `local` list parse (modality and tool keys), `usage.ts` cost for priced `local:` models, the picker chips, the effort control, Model details.
Out: tool-list gating by `tools` (MA-4), `structuredOutput` consumers and the Background JSON path (MA-5), small windows (MA-6), hosted endpoints (MA-2, already specced). `imageResults` and `structuredOutput` are added here as data and read only by `offersScreen` in this package. A "Test this model" button is optional, Dev mode only, never automatic (see Plan 9).

## Findings

| id | status | file:line | fix plan |
|---|---|---|---|
| MA-3-1 `tools`, `documents`, `parallelTools` cannot be overridden | confirmed | `P/index.ts:94` (`ModelOverride` has only contextWindow, vision, reasoning, priceIn, priceOut); `S/settings.ts:58` (zod object lists the same five); `S/providers/caps.ts:100-111` (`resolve` reads only `o.contextWindow`, `o.vision`, `o.reasoning`). `tools` is a constant `true` in every `base()` row (`caps.ts:60-67`) and is read only at `S/claude.ts:352` | Add optional booleans `tools`, `documents`, `parallelTools`, `imageResults`, `structuredOutput` to `ModelOverride` and to the zod schema. `resolve()` reads them (override > list > table > default). `from` gains an entry per new field. Default of `tools` stays `true` |
| MA-3-2 `imageResults` and `structuredOutput` do not exist | confirmed | `caps.ts:9-30` (`ModelCaps`), `P/index.ts:138-150` (`ModelCapsInfo`, `from`) | Add both to `ModelCaps`, `capsInfo` and `ModelCapsInfo`. Defaults: `imageResults` true for `anthropic`, `claude-cli`, `openai`, and for any model whose `vision` is true on `fireworks`, `local` and custom endpoints; false for `cursor` and `grok`. `structuredOutput` true for `anthropic`, `claude-cli`, `openai`; false for `local`, custom, `fireworks`, `cursor`, `grok` until overridden or probed. The two `from` fields report `override`, `provider` or `built-in` |
| MA-3-3 `local` vision is a name regex that misses `gemma3:12b` | confirmed | `caps.ts:50` (`VISION = /vl\|vision\|llava\|maverick\|scout\|gemma-3/i`), used at `:64` (fireworks) and `:65` (local). `gemma3:12b` has no hyphen so it does not match; any id containing `vl` matches (`qwen2.5-vl` right, `shelvl` wrong) | One exported table `VISION_IDS` in `caps.ts` of anchored family patterns widened to current families (gemma3 and gemma-3, qwen-vl and qwen2.5-vl and qwen3-vl, llava, llama3.2-vision, llama-4, pixtral, minicpm-v, internvl, moondream, mistral-small3.1 and later, gpt-4o, gpt-4.1, gpt-5, gpt-6, claude, gemini). Matching is on the last path segment, with word boundaries, not a bare `vl`. Result is three-valued internally (`true`, `false` for a known text-only family, `undefined` for unknown). Unknown reads as "no" for the wire and as "unknown" in the picker. The owner can extend the table (Plan 4) |
| MA-3-4 the endpoint list never fills vision or tools | confirmed | `S/plugins/local/runtime.ts:110-141` (`reported` reads window keys only; `listAt` returns `id`, `label`, `contextWindow`); `ModelInfo` already has `vision?` (`P/index.ts:~126`) and `registry.ts:17` `noteModels` stores it | `listAt` reads the fields hosts publish: `architecture.input_modalities` (OpenRouter), `modalities`, `capabilities.vision` and `capabilities.tool_use` (LM Studio `capabilities` array of strings), `supported_parameters` containing `tools` (OpenRouter), Ollama `/api/show` `capabilities` array (`vision`, `tools`). Fill `vision` and a new `tools` on `ModelInfo`. Which hosts publish which key is UNVERIFIED for any host not run here; the parse is tolerant (unknown shape gives nothing). `caps.resolve` reads `l.vision` (already) and `l.tools` |
| MA-3-5 two sources for one fact (fireworks) | confirmed | `S/providers/fireworks.ts:10` private copy of the regex and `:13` `fireworksCaps(model).images = VISION.test(model)`; `:80-81` the stream path already uses `capsOf(req.model).vision`. `fireworksCaps` is consumed by `toChatRequest`'s default argument and by the wire `Caps` contract | Delete the private regex. `fireworksCaps(model).images` returns `capsOf(model).vision`. Keep `toChatRequest(req, id, images)` signature |
| MA-3-6 OpenAI wire always sends images and ignores an owner "cannot read images" | confirmed | `S/providers/openai.ts:16` (`caps.images: true`) and `:34` (`parts(m, true)`), also `:38` result images always pushed. `wire.ts:95` swaps an image for `IMAGE_NOTE` only when `images` is false | `toResponsesRequest` takes `images` from `capsOf('openai:' + model).vision` (default true for built-ins, so no behaviour change unless the owner overrides). Result images follow `imageResults`. The caps object `images` field becomes the same call. ChatGPT plan path (`:95`) already routes images to the key; keep |
| MA-3-7 computer tool gated by provider name | confirmed | `S/plugins/computer/index.ts:70-71` (`provider === 'anthropic' \|\| 'claude-cli'` returns true; `'cursor' \|\| 'grok'` returns false; test `computer-tool.test.ts:145-165` pins "an owner override cannot flip them") | `offersScreen(model)` = `capsOf(model).vision && capsOf(model).imageResults`. Same answers today with no name. The existing test asserts that an owner `vision: true` on `cursor:auto` does not add `computer`; it still holds because `imageResults` is false, and a new test shows an owner `imageResults: true` plus `vision: true` does (the owner took responsibility; Dev mode, `from` says "your value"). The Claude-always rule falls out of the table rows (`vision` and `imageResults` true), so the first two lines go. The `provider` argument is removed from the signature |
| MA-3-8 cost for `local:` ignores an owner price | confirmed | `S/usage.ts:99-100` (`billing` is `'local'` for any `local:` id and cost is 0 for `local`); `P/index.ts:94` already has `priceIn/priceOut`; `models.ts:119-130` `priceOf` already reads overrides and listed prices | `record()`: for a model with `billing === 'local'` compute `estimateUsd` only when `isPriced(model)` came from an owner or listed price; unpriced stays 0. Billing label stays `local`. The Models page already prints "unpriced" through `rowPriced` (`usage.ts:188`); no new UI wording. History is never rewritten (`usage.ts:26` rule) |
| MA-3-9 effort control special-cases Claude | confirmed | `R/components/ComposerModel.tsx:70-78` (`always = model.startsWith('anthropic:') \|\| 'claude-cli:'`, caps only fetched otherwise) | Drop `always`. Fetch caps for every model; Claude rows resolve `reasoning: true` from the table so the control stays. While the fetch is in flight, keep the previous value (no flicker) |
| MA-3-10 picker shows no capability | confirmed | `R/components/ModelSelect.tsx` has no caps; `R/api.ts:622` `modelCaps(model)` fetches one model at a time | Small chips per row in the model picker: Images (yes, no, "unknown"), Tools, window (`128K`). Read a batch: new `GET /api/providers/caps` without `model` returns caps for the models in the connected list (one call per picker open, cached in the component). Chip text goes through `t()`. Unknown vision shows "Images: unknown", not "no". Dev mode only shows the source (`from`) in the tooltip |
| MA-3-11 Model details lacks the new fields and a tri-state for unknown | confirmed | `R/components/ModelDetails.tsx:28-48,55-60` (context, vision, reasoning, prices) | Add tri-state selects (Detected, Yes, No) for tools, documents, parallel tools, images in tool results, structured output. `vision` shows the three states in the "Now:" line: reads, cannot read, unknown. Each line shows its `from` label (`FROM` map already exists, add `unknown`). Selects, not free text. Wording "Dev mode" |
| MA-3-12 CUSTOM_VISION must not be reused as is | confirmed (design constraint) | `caps.ts:52` (`CUSTOM_VISION` includes a bare `vl`, `gpt-4o`, `claude`, `omni`) used at `:66` for every custom endpoint | Replace with `VISION_IDS` only; custom endpoints (OpenRouter-style ids like `google/gemini-2.5-flash`, `qwen/qwen2.5-vl-72b`) match on the last path segment, and the endpoint's own modality field wins when sent (MA-3-4) |
| MA-3-13 `REASONING` regex lives in caps.ts only | confirmed, fine | `caps.ts:53` `REASONING = /^(o\d\|gpt-[56])/`, used only at `:64` for `openai` | Move into one exported `REASONING_IDS` next to `VISION_IDS` (design asks for both tables). No behaviour change; order override > table stays |
| MA-3-14 `from` omits tools, documents, parallelTools | confirmed | `P/index.ts:~145` `from` has contextWindow, vision, reasoning, price | Extend `from` to every owner-correctable field. Existing consumers read only the four present keys, so adding keys is compatible |
| `S/claude.ts:352` is the only reader of `tools` | confirmed, informational | `S/claude.ts:352` (`req.tools.length && !caps.tools`) | Nothing to change. After MA-3-1 an owner `tools: false` makes the fallback model eligible only if it has tools; MA-4 adds the tool-list gate |
| `fireworks.ts:13` and `openai.ts:34` vision pair is the only duplicate | confirmed by Grep for the regex literal across `packages/` | none outside `caps.ts` and `fireworks.ts` | A test greps the sources (Grep over `S/` for the regex source text) so a copy cannot come back (Tests 14) |
| Cursor/Grok `imageResults` real behaviour | UNVERIFIED, gated | `S/plugins/cli-chat/client.ts:324,403` (prompt names an image only; whether the CLI's MCP drops image parts) | `imageResults` stays false in the table. A real Cursor or Grok image round trip is a manual gated test; only a pass changes the table |

Refuted: none. Already fixed: none (BC-1 added `capsOf(model).vision` to `offersScreen` and the `model` argument; MA-1 touched neither caps nor wires).

## Plan

1. **Protocol and settings** (`P/index.ts`, `S/settings.ts`): the five new `ModelOverride` booleans; `ModelInfo.tools?: boolean`; `ModelCapsInfo` gains `imageResults`, `structuredOutput` and the wider `from`. The zod schema stays `.strict()`-compatible with saved rows (all new keys optional). No stored value is rewritten.
2. **`caps.ts`**: `ModelCaps` + `capsInfo` + `resolve()` gain the fields in order override, list, table, default. Export `VISION_IDS`, `REASONING_IDS` and a small `matchesFamily(table, id)` helper that strips the provider and path prefix and anchors. `base()` rows carry `imageResults` and `structuredOutput`. Vision resolution returns true, false or unknown internally; `ModelCaps.vision` stays a boolean (unknown is false) and `capsInfo` carries `visionKnown: boolean` so the picker can say "unknown".
3. **Owner-extendable table**: `Settings.visionModels?: string[]` is not added (a new setting for one table is more than the design asks). Instead the owner's per-model `vision` override is the extension point, and the picker shows "unknown" with a one-click Dev mode link to Model details. Decision recorded below.
4. **Wires**: `fireworks.ts` and `openai.ts` call `capsOf`; remove the private regex; `imageResults` gates result images on both wires (`wire.ts parts()` already takes one flag for the whole message; add a second flag for tool-result images, default equal to the first so other callers are unchanged).
5. **`offersScreen`** in `S/plugins/computer/index.ts`: caps only (MA-3-7).
6. **`local/runtime.ts`**: parse modality and tool-support fields (MA-3-4) in `listAt` and for Ollama via the existing `/api/show` call (read `capabilities` from the same response that `ollamaWindow` already fetches, so no extra request). `local/index.ts` `listedLocal` already passes the merged list to `noteModels` after MA-2; if MA-2 has not merged, this package adds the fields only and relies on `keys.ts:46` (no MA-2 dependency).
7. **`usage.ts`**: priced local models cost money (MA-3-8).
8. **Renderer**: `ComposerModel.tsx` (MA-3-9), `ModelSelect.tsx` chips (MA-3-10), `ModelDetails.tsx` (MA-3-11), `api.ts` batch caps call, server route `GET /api/providers/caps` without `model` (read route, no owner gate needed; same class as the existing one; add the route class entry if `routeclass.test.ts` lists it).
9. **Optional, in this package only if the rest is green**: Dev mode "Test this model" button in Model details. One tiny tool-call turn and one tiny image turn on the chosen model, run only on click, shows the result next to each field and offers to save it as an override. It costs tokens, so the label says so. Never run on its own, never on a timer, never when the model is added. If it is not done, it is recorded in the PR body as left out, not as a failure.
10. **i18n**: new strings through `t()`; add keys to the locale files the same way MA-1 did.

## Tests planned (each fix test must fail on the parent commit, proved per pkg-common)

All server tests use `node:test` with fakes; no network, no real model.

`S/providers/caps.test.ts`
1. Precedence for each new field (`tools`, `documents`, `parallelTools`, `imageResults`, `structuredOutput`): override beats list beats table beats default; `from` reports each source.
2. `gemma3:12b` and `qwen2.5-vl:7b` and `llama3.2-vision` resolve to vision by the table; `shelvl`, `mistral-7b`, `llama3.1:8b` do not; an unknown id gives `visionKnown: false` and `vision: false`.
3. A list that reports modalities wins over the table (list says text-only for a table-vision id, and the reverse).
4. A path-prefixed hosted id (`google/gemini-2.5-flash`, `qwen/qwen2.5-vl-72b`) resolves by last segment on a custom endpoint.
5. Defaults: `imageResults` false for `cursor:auto` and `grok:default`; true for `claude-cli:`, `openai:`, `local:` vision models; `structuredOutput` false for `local:`.

`S/providers/fireworks.test.ts`, `openai.test.ts`
6. An owner "cannot read images" override swaps the image for `IMAGE_NOTE` on the OpenAI wire and on the Chat Completions wire. Fails on parent (OpenAI wire always sends).
7. An owner `imageResults: false` removes tool-result images on both wires and keeps user-sent images.
8. `fireworksCaps(model).images` equals `capsOf(model).vision` for a list of ids (no private regex).

`S/plugins/computer/computer-tool.test.ts` (extend the BC-1 table)
9. Gating table: `openai:gpt-5`, `local` vision model, `local` text model, `cursor:auto`, `grok:default`, each with no override, with `vision: true`, with `vision: true, imageResults: true`, with `imageResults: false`. Existing BC-1 assertions keep passing.

`S/plugins/local/*.test.ts`
10. `listAt` fills `vision` and `tools` from OpenRouter-style `architecture.input_modalities` and `supported_parameters`, from an LM Studio-style `capabilities` array, and from an Ollama `/api/show` `capabilities` array (fake server); an unknown shape adds nothing; the window keys still work.

`S/usage.test.ts`
11. `local:` with an owner price costs money and keeps billing `local`; without a price it costs 0 (existing line 60 stays); a history row recorded earlier is unchanged.

`S/settings.test.ts`, `S/routeclass.test.ts`
12. The five new override fields validate (booleans only), unknown keys are rejected as today, old saved rows still load.
13. The batch caps route is read-only and answers for a non-owner as the single-model route does.

Source scan
14. A test that reads `S/providers/*.ts` and `S/plugins/computer/index.ts` and fails if the vision regex family text appears outside `caps.ts` (blocking-in-review rule made mechanical).

Renderer (the desktop test runner already used for `connectRoutes.test.ts`)
15. `useEffortSupport` follows caps for a Claude id and a non-Claude id (no `startsWith`); chips show "unknown" for unknown vision; Model details builds the override object for the new tri-states and drops "Detected" ones.

Manual and gated (not run in the isolated root): a real local VLM whose name matches nothing (the QA round picks one) shows the screen tool after its list metadata is read or after one owner toggle; a real Cursor or Grok image round trip, until it passes `imageResults` stays false.

## Risks

- Widening `VISION_IDS` can make a text-only model look vision-capable (an image then reaches a server that rejects it). Mitigation: anchored family names only, unknown stays "no", the owner override and the list both win, and the existing failure surfaces as a visible provider error, not a silent drop.
- Narrowing the old regex (a bare `vl`, `omni`, `gpt-4o` on `local`) could turn vision off for a model that worked by luck. Mitigation: the new table covers every id the old regex matched that is a real vision family; the QA round lists local and hosted ids from the app's own model lists and compares old and new answers.
- `offersScreen` now depends on two flags. For every built-in row the answer is identical to BC-1 (checked by Test 9). Only owner overrides can change it, and only through the new field.
- `P/index.ts:94` is also edited by the bot-full-control work (grants, settings) and by MA-5 (`structuredOutput`): MA-5 must reuse the field added here, not redefine it. `caps.ts` and `fireworks.ts` are shared with MA-5; MA-3 lands first.
- The batch caps route returns data for every connected model on each picker open: small and local, cached in the component.
- Host metadata keys (modalities, tool support) are UNVERIFIED per host; a wrong guess in the parser is harmless because absent or odd data gives nothing and the table or default applies.
- Billing: a priced `local:` model now records a non-zero `usd`. Budget caps (`usage.ts:125`) then count it, which is the intent when the owner set a price. Unpriced stays free.

## Blocking in review

A new provider or model name test anywhere outside `caps.ts` and the wire clients; a regex copied into a second file; an override field with no Dev mode editing or no `from` reporting; any change to what the Cursor or Grok CLI sends; an automatic probe or a probe that spends tokens without a click; `imageResults` true for Cursor or Grok without a recorded live pass.

## Decisions (made here, from DECISIONS.md and the design)

- Defaults: `tools` true (try, then fail visibly), `vision` and `imageResults` unknown reads as no, `structuredOutput` false for generic endpoints. From the design, section 1.1.
- Owner extension of the vision table is the per-model override, not a new global list setting (smallest change that meets "owner-correctable"; no new setting surface).
- `visionKnown` is carried in `ModelCapsInfo` so "unknown" is a real third state in the UI, as the design requires.
- The optional "Test this model" button is built last, only on click, Dev mode only; skipped cleanly if time runs out and said so in the PR body.
- Cost uses an owner or listed price for `local:`; billing label unchanged.

## Owner calls

None. The one open real-world check (does a Cursor or Grok CLI pass image tool results through?) is gated QA and does not block building: the data stays `imageResults: false` until it passes.

Depends on: BC-1 (`offersScreen`, `types.ts`) and MA-1 (merged in). Order: before MA-4 and MA-5.

## Round 1

Start: worktree was clean at 6be2129a9; merged origin/build (clean, 11 commits). No review existed; this round finished the spec's scope.

### What changed (files)

- `packages/protocol/src/index.ts`: `ModelOverride` gains `tools, documents, parallelTools, imageResults, structuredOutput`; `ModelInfo.tools`; `ModelCapsInfo` gains `visionKnown, imageResults, structuredOutput`, `CapSource`, and `from` for every correctable field (`from.vision` can be `unknown`). (MA-3-1, 2, 14)
- `packages/server/src/settings.ts`: the five booleans in the override schema (still strict; old rows load).
- `packages/server/src/providers/caps.ts`: `VISION_IDS` (anchored family table, last path segment, `true`/`false`/unknown), `REASONING_IDS`, `matchesFamily`; `resolve()` reads override > list > table > default for every field; `imageResults` and `structuredOutput` rows; `CUSTOM_VISION` and the private `VISION` regex are gone; `capsInfo` carries `visionKnown`. (MA-3-1, 2, 3, 12, 13, 14)
- `providers/wire.ts`: `parts(m, images, resultImages = images)`. `providers/fireworks.ts`: private regex deleted, `fireworksCaps` goes through `capsOf`, `toChatRequest` takes a result-image flag, stream passes `caps.imageResults`. `providers/openai.ts`: `toResponsesRequest` reads `capsOf('openai:' + model)` for images and result images. (MA-3-5, 6)
- `plugins/computer/index.ts`: `offersScreen` = `vision && imageResults` from `capsOf`; no provider-name rules. (MA-3-7)
- `plugins/local/runtime.ts` + `local/index.ts`: `abilities()` parses OpenRouter `architecture.input_modalities` / `supported_parameters`, `modalities`, LM Studio / Ollama `capabilities` (array or object); Ollama reads it from the `/api/show` call it already makes (one request, as before). `listedLocal` passes `vision` and `tools` on. (MA-3-4)
- `usage.ts`, `providers/models.ts`: a `local:` model with an owner (or listed) price costs money; billing label stays `local`; unpriced is $0. (MA-3-8)
- `plugins/providers/index.ts`: `GET /api/providers/caps` without `model` returns caps for every usable connected model. (MA-3-10)
- Renderer: `lib/capChips.ts` (chips, effort rule, override builder), `ComposerModel.tsx` (no `startsWith`, one batch fetch per picker open, chips per row), `modelpicker.css`, `api.ts` (`providerCaps`), `ModelDetails.tsx` (tri-state selects for tools, documents, parallel tools, images in tool results, structured output, plus the existing ones; "Now:" lines with a source for each; images show reads / cannot read / unknown). (MA-3-9, 10, 11)

### Tests (all `node:test`, fakes only)

`providers/caps.ma3.test.ts` (tests 1-5, 8, 14), `providers/wires.ma3.test.ts` (6, 7), `plugins/computer/computer-tool.test.ts` MA-3 9, `plugins/local/runtime.test.ts` MA-3 10, `usage.test.ts` MA-3 11, `routeclass.test.ts` MA-3 12 and 13, desktop `src/test/capChips.test.ts` (15). Proof that they fail without the fix is recorded in the PR body.

### Decisions

- A custom-provider prefix is rewritten onto the Claude plan by `splitModel` today, so "hosted ids on a custom endpoint" is exercised through `local:` ids with a path (an OpenRouter-style endpoint behind the local runtime). The table still matches on the last segment for any provider.
- `openai` with no model id named claims no vision (`id ? true : false`); with a model every catalog row reads images. This keeps the BC-1 rule "no model known, no screen for OpenAI" while Claude with no model keeps the screen, without a provider name test: `offersScreen` asks `capsOf(model || provider + ':')`.
- `priceOf` now also reads a listed price for `local:` ids (was custom endpoints only), so "owner or listed price" holds.
- Locale catalogs are not edited by hand: new `t()` strings fall back to English until `pnpm i18n` refreshes the catalogs in the integration batch.

### Left out

- Plan 9, the optional Dev mode "Test this model" button: not built (it spends tokens and was marked optional, last, only if everything else is green and time allows). It is recorded in the PR body as left out.
- A real Cursor or Grok image round trip, and a real local VLM check: gated manual QA, not run in the isolated root. `imageResults` stays false for both.

## Round 3

Review 2 blocking items were both "not verified" (screenshots), not code defects.

- `packages/desktop/e2e/pr/feat-ma-3-caps.spec.ts`: the flow is now `run(page, env, theme, width)`; a second test sets the window to 760x480 (`setMainSize`, asserts innerWidth/innerHeight) and runs it. Model details part now selects the long id and `mystery-model` in turn, scrolls to the "Now:" hint, asserts "unknown" for the model with no modalities, asserts no hint line is clipped (scrollWidth, card right edge) and nothing spills, and shots `details-now-<long|unknown>-<theme>-<width>.png`.
- Result: small-dark and large-light, 4 of 4 pass (log /private/tmp/ma3r3/pw.log). Shots copied to audit-1219/shots/MA-3/ and read: picker rows (long name ellipsized, chips inside), contrast and solid states, details and "Now:" lines at 760 wide. No clipping.
- Not changed: the minor items of review 1 and 2; no source change this round, so no new failing-before test applies (the spec is the verification item).
- Seen, cosmetic and pre-existing (ModelPicker used in Model details): at 760 the select value is cut without an ellipsis and the chevron overlaps its last letter on a long id.

## Round 2

Start: clean at 1aca94756; merged origin/build (31 commits, clean).

### What changed

- `providers/models.ts` `priceOf`: `listedModel(model)` for every provider, no provider test (no `'local'` literal left). `providers/caps.ts`: the `from.price` line drops its provider test; unused `isBuiltin` import removed. (review item 3)
- Test `caps.ma3.test.ts` MA-3 15: models.ts has no `'local'` literal, caps.ts at most one. Proof: with the parent versions of models.ts and caps.ts checked out over the commit, it fails (7 pass, 1 fail); restored, clean.
- `packages/desktop/e2e/pr/feat-ma-3-caps.spec.ts`: a stub endpoint publishing modalities for a very long id, a text-only id and an id with nothing; opens the picker (by its chord), Increase Contrast, Reduce Transparency state, and Model details; asserts no chip or control spills out. Shots in `audit-1219/shots/MA-3/`, all opened and read (review item 1). Passes at small-dark and large-light.
- Full suite (review item 2): see the PR body. The failing files re-run alone on branch and on origin/build give the same single failure.

### Decisions

- Model details stays one column in the narrow control column (a two-column grid collapses at that width, tried and reverted).
- The model button shrinking to zero width at 900 wide is pre-existing layout and belongs to MA-6; recorded, not changed.
- The review's minor items (gemma3:1b/270m regex width, imageResults derived from resolved vision, effort control seed) are left for a later round: none is blocking and each changes behaviour covered by the round 1 tests.

## Round 4 (review 3 blockers)

Files: `packages/desktop/src/renderer/src/styles.css`, `components/ModelDetails.tsx`, `e2e/pr/feat-ma-3-caps.spec.ts`.

- **Select text under the chevron.** Cause: the settings rule `.settings .settings-page :is(input..., select) { padding-inline: var(--s-3) }` (specificity far above the select's own `padding-right: var(--s-8)`) reset the right padding to 12px, so text ran under the chevron in every settings select. Fix: that rule now applies to inputs only (selects get their padding from the rules below it), and the base `select` rule gets `min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`. Long values now end in an ellipsis clear of the chevron.
- **760-wide blank left half.** Cause: the Edit/Hide button and the form were two flex items in the narrow right control column of a non-block row. Fix: `SettingRow block` plus one full-width column, so the label and description sit on top, the Hide button below, and the form at the full card width. Decision: this layout is intended at all widths (the earlier two-column grid stays reverted).
- Decision: the selects change is global to Settings (same bug everywhere); it only adds the missing padding and ellipsis.
- Tests: e2e (both tests, small-dark and large-light) now assert for the Model to describe select: computed padding-right >= 28px, `text-overflow: ellipsis`, `white-space: nowrap`, overflow hidden or clip, and that the form starts in the left third of the card. Proof: at ee3c67196 source (styles.css and ModelDetails.tsx checked out from the parent, rebuilt) the small-dark test fails with "padding-right clears the chevron, expected >= 28, received 12" (log /private/tmp/ma3r4/proof.log). Restored with `git checkout HEAD --`, tree clean.
- Passing run (log /private/tmp/ma3r4/pw.log): 4 of 4. Desktop typecheck clean (/private/tmp/ma3r4/tc.log). `pnpm test:scoped --no-e2e` (/private/tmp/ma3r4/scoped.log): 3 pass, 0 fail.
- Re-shot all 12 details shots into audit-1219/shots/MA-3/ (details-*, details-now-long-*, details-now-unknown-*); checked the 760 long-id and 1600 unknown shots by eye.

## Round 5 (main-session note after review 4: merge build, two ability bugs)

- **Merge** of origin/build 05f2bb194 (merge commit 928a337d0, parent a606bd537). Two conflicted files, hunks combined:
  - `plugins/local/index.ts` `listedLocal`: build's typed-id merge (hand-typed ids ride along, listed id wins, `served` map from `all`, `noteModels(... pays: 'local')`) kept; MA-3's `vision`/`tools` carried on each model row (typed ids have none).
  - `plugins/local/runtime.ts` `listAt`: build's `key` parameter and the guarded JSON parse kept; MA-3's `Listed` return type and `...abilities(m)` kept (two hunks).
  - Auto-merged (read, typecheck clean): openai.ts, wire.ts, settings.ts, usage.ts, usage.test.ts, fireworks.ts, protocol index.ts, api.ts.
- **Gemma sizes**: `caps.ts` `VISION_IDS` gets a false row `^gemma-?3[-:_](?:1b|270m)(?![0-9a-z])` ahead of the `^gemma-?3` true row. Names still reading as vision, unchanged: gemma3 bare, gemma3:latest, 4b, 12b, 27b, gemma-3-*-it, gemma3n and every other `gemma3...` id.
- **imageResults**: `resolve()` no longer uses the host list's `l?.vision`; the default is the resolved `vision` (override, then list, then table), so an owner correction moves tool-result images with it. An explicit `imageResults` override still wins.
- **useEffortSupport**: left (no cached value to seed from in a line or two); recorded in the PR body.
- Tests: `providers/caps.ma3.test.ts` 16 (every gemma size) and 17 (both directions, list and override). Proof: with caps.ts from a606bd537 both fail (8 pass, 2 fail; /private/tmp/ma3r5/proof.log). Re-proof of the changed local hunks: with build's runtime.ts and index.ts, runtime.test.ts MA-3 10 fails (/private/tmp/ma3r5/proof2.log). Both restored, tree clean.
- Passing on the merged head: server run of caps.ma3, wires.ma3, usage, computer-tool, routeclass and plugins/local/*.test.ts (includes MA-2's hosted, hostedBehaviour, endpointkey, complete): 131 pass plus my test 16 after a test-order fix; caps alone 10 pass (/private/tmp/ma3r5/srv.log, caps.log). snapshot.golden and providers/complete: 11 pass (gold.log). Desktop capChips and ModelSelect: 4 pass (desk2.log). Typecheck of all packages clean (tc.log).
- `pnpm test:scoped --no-e2e`: 154 + 3 pass, 0 fail (scoped.log). e2e feat-ma-3-caps after rebuilding out/ on the merged tree: small-dark and large-light, 4 of 4 pass (pw.log).
- No unexpected red test in the files run, so the build red-list comparison needed no action. Full package suites were not run (batch integration check).

## Round 6 (review 5 blocking item)
- caps.ts resolve(): imageResults default is now `(b.imageResults ?? true) && !!vision`. Cursor/Grok (base false) stay false; openai, anthropic, claude-cli follow an owner or host-list vision correction; an explicit imageResults override still wins.
- Also `l = listedModel(full) ?? listedModel(model)`: `anthropic:` ids are normalised to `claude-cli:` in `full`, so a list row keyed by the raw id was missed.
- Test `caps.ma3.test.ts` 18: openai:gpt-4o, anthropic:claude-sonnet-4-5, claude-cli:claude-sonnet-4-5, override and list forms, explicit imageResults override, Cursor with vision override stays false. Proof: with caps.ts from 928a337d0, test 18 fails (10 pass, 1 fail; /private/tmp/ma3r6-proof.log). Restored, tree clean.
- Passing: caps.ma3 + caps + complete tests 27 pass (/private/tmp/ma3r6-caps.log).
- Decision: raw-id list fallback is in scope because the review named the list form for anthropic.

## Round 7
- Merged origin/build (merge 343c5440d). One conflict, packages/server/src/providers/caps.ts: kept MA-3's resolve() (`...rest`, resolved vision, imageResults etc.) and build's `isLocalRun(provider)` on the contextWindow line (import already present). `pnpm ui:ref` wrote no change (REFERENCE.md current).
- Verified after the merge: typecheck all packages clean (/private/tmp/ma3r7-tc.log); caps.ma3 + wires.ma3 + computer-tool 47 pass (/private/tmp/ma3r7-caps.log); `pnpm test:scoped --no-e2e` 155 + 3 pass, 0 fail (/private/tmp/ma3r7-scoped.log); e2e feat-ma-3-caps 2 of 2 pass (/private/tmp/ma3r7-pw.log).
- Fail without fix: caps.ts from 928a337d0, caps.ma3 test 18 fails (10 pass, 1 fail; /private/tmp/ma3r7-proof.log). Restored with git checkout HEAD --, tree clean.
- Nothing else changed.
