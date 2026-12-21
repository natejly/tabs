# MA-3: capabilities from data, one source, and the owner can correct them

Branch `feat/ma-3-caps` into `build`. Spec: `audit-1219/qa/fix-MA-3.md` (Round 1).

## What changed and why

Every "can this model do X" answer now comes from `capsOf(model)`. The owner can correct each answer in Dev mode (Settings, Models, Model details) and sees where it came from. Cursor and Grok are excluded from the screen tool by data (`imageResults: false`), not by name.

- Protocol and settings: `ModelOverride` gains `tools`, `documents`, `parallelTools`, `imageResults`, `structuredOutput` (all optional booleans, strict schema, old rows load). `ModelCapsInfo` gains `visionKnown`, `imageResults`, `structuredOutput` and a `from` entry for every correctable field.
- `caps.ts`: one exported `VISION_IDS` family table (anchored on the last path segment, three-valued: reads, text-only, unknown) replaces both name regexes; `REASONING_IDS` beside it. `gemma3:12b` now reads images; `shelvl` does not. Unknown reads as "no" for the wire and "unknown" in the picker.
- Wires: the Chat Completions wire and the OpenAI Responses wire both read `capsOf`. An owner "cannot read images" now swaps images for the note on OpenAI too; `imageResults: false` removes tool-result images and keeps user images. The private fireworks regex is gone.
- Screen tool: `offersScreen` is `vision && imageResults` from caps.
- Local list parse: reads OpenRouter, LM Studio and Ollama (`/api/show`, same request as before) modality and tool keys. Tolerant: an odd shape adds nothing. Which host publishes which key is UNVERIFIED for any host not run here.
- Cost: a `local:` model with an owner or listed price now records a cost; billing label stays `local`; unpriced stays free; history is not rewritten.
- `GET /api/providers/caps` without `model` returns caps for every connected model (read route).
- Renderer: picker chips (Images / Tools / window; "Images: unknown" is never "no"; Dev mode adds the source in the tooltip), effort control follows caps for every model, Model details has tri-state selects (Detected, Yes, No) for tools, documents, parallel tools, images in tool results, structured output, with a "Now:" line and source for each.

## Findings

MA-3-1 to MA-3-14 (see spec). Informational rows unchanged.

## Tests

Server (`node:test`, fakes): `providers/caps.ma3.test.ts` (1-5, 8, 14), `providers/wires.ma3.test.ts` (6, 7), `computer-tool.test.ts` (9), `local/runtime.test.ts` (10), `usage.test.ts` (11), `routeclass.test.ts` (12, 13). Desktop: `src/test/capChips.test.ts` (15).

Proof they fail without the fix (parent sources checked out over the committed fix, tests run, then restored): with the wire, usage, computer, local files reverted, eight tests fail (MA-3 6 twice, 7, 8, 9, 10, 11 and the source scan 14). With `caps.ts`, `settings.ts`, the providers route and `ComposerModel.tsx` reverted, `caps.ma3.test.ts` fails to load and MA-3 12 and 13 fail.

Checks run: typecheck (all five packages) clean; `pnpm test:scoped --no-e2e` all green except `snapshot.golden.test.ts`, which also fails on `origin/build` (its golden lacks `html_render`, which build ships; unrelated, not regenerated here).

## Owner will notice

- Local vision models are detected from current family names and from the server's own list; `gemma3:12b` shows the screen tool without a toggle.
- Model picker rows show small chips; Dev mode shows where each value came from.
- A `local:` model with a price set in Model details now shows spend and counts against budget caps.
- An owner "cannot read images" on an OpenAI model is now honoured.

## Round 2 (review 1 blockers)

- Round 3 screenshots (opened and read): the same spec now also runs at the smallest window the app allows (760x480, window.ts minWidth/minHeight), small-dark and large-light projects, 4 of 4 pass. New shots in `audit-1219/shots/MA-3/`: `picker-*-760`, `picker-contrast-*-760`, `picker-solid-*-760`, `details-*-760`, and `details-now-long-*` / `details-now-unknown-*` at 760, 900 and 1600 (Model details scrolled to the "Now:" lines with their source: "from the provider's list", "built in", "default", "unknown"; the unknown-images model reads "unknown images (unknown)"). Assertions: no hint line is clipped, nothing spills past the card. No clipping seen. Cosmetic, pre-existing and not changed: the "Model to describe" select shows its value cut without an ellipsis, and the chevron overlaps the last letter on a long id.
- Screenshots (round 2, opened and checked; spec `packages/desktop/e2e/pr/feat-ma-3-caps.spec.ts`, small-dark 900 wide and large-light 1600 wide, both pass with overflow assertions): `audit-1219/shots/MA-3/` has `picker-*` (long name wraps and ellipsizes, "Images" / "No images" / dashed "Images: unknown" chips, all inside the card), `picker-contrast-*` (Increase Contrast), `picker-solid-*` (Reduce Transparency state, html.glass-solid), `details-*` (Model details with the new selects; one narrow column, scrolls, nothing clipped). Observation, not changed here (small windows are MA-6): at 900 wide the composer's model button shrinks to zero width, so the picker is reached with its chord there.
- Full server suite: the 74 files that had failures in the review run were re-run on this branch and on origin/build (worktree wt.noindex/ma-3-base). Under load both runs had cancelled files; the 11 files that differed were re-run alone, one at a time: the branch fails 1 test ("Mac set to never: host_shell...") and so does origin/build, which also had 4 cancelled files. Branch failures are a subset of build's.
- Plugin-id literals: `priceOf` calls `listedModel` for every provider; the `from.price` line has no provider test. `models.ts` has no `'local'`, `caps.ts` is back to build's single one. New test MA-3 15 fails on the old source. `coreimports.test.ts` still fails on build for unrelated files (agents.ts, usage.ts ...), not on models.ts.

## Left out

- Optional "Test this model" button (spec Plan 9): not built. It spends tokens and was last and optional.
- Locale catalogs: not edited. The new MA-3 strings are in no catalog (neither i18n/en.json nor the ten files under src/shared/locales: de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh-Hans), so they are not filled. src/test/i18n.test.ts requires no key from any catalog: a key a locale lacks shows English, per DECISIONS.md "Locale catalogs are soft files"; `scripts/i18n.mjs release-check` is what asks for all of them before a release. `pnpm i18n` refreshes them in the integration batch.
- `GET /api/providers/caps` with no `model` returns an array (caps for every usable connected model); with `model` it returns one object.
- The select CSS change applies to every select in Settings and the base `select` rule (`min-width: 0`, `overflow: hidden`, `text-overflow: ellipsis`, `white-space: nowrap`, and the settings input-padding rule no longer hits selects).
- `useEffortSupport` still starts from null (no cached value to seed from in a line or two); the effort control can flicker once on first mount.
- Gated manual QA (real Cursor or Grok image round trip; a real local VLM whose name matches nothing): not run. `imageResults` stays false for Cursor and Grok until a live pass.

## Round 4
- Settings selects no longer run text under the chevron (a padding rule outranked the select's right padding); long values ellipsize. Model details is now one full-width block, label and Hide on top, form below (no blank left half at 760). e2e asserts both. Shots: audit-1219/shots/MA-3/details-*.png.

## Round 5
- Merged origin/build 05f2bb194 (MA-2 hosted servers landed). Conflicts in plugins/local/index.ts and runtime.ts resolved keeping both MA-2 (typed ids, key only on the same origin, JSON guard) and MA-3 (vision/tools pass-through).
- gemma3:1b and gemma3:270m now read as text-only; 4b, 12b, 27b, gemma3n and bare gemma3 still read images.
- `imageResults` follows the resolved vision (owner correction, then host list, then table): marking a model "cannot read images" stops images in its tool results, and the reverse.
- Tests: caps.ma3.test.ts 16 and 17 (fail on the parent caps.ts); runtime.test.ts MA-3 10 fails on build's runtime.ts and index.ts.

## Notes
- The branch was merged with build acd7a00bc on 2026-12-21 to resolve conflicts in packages/desktop/src/renderer/src/components/modelpicker.css (NM-S1 tokens kept, MA-3 chip rules written with them), with the typecheck passing (protocol, server, desktop; also removed a duplicate key in server routeclass.test.ts that build already had), and it landed without further QA on the owner's instruction.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
