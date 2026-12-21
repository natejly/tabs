# K1: adversarial check of 1-gates.md, 2-providers.md, 3-features.md

Source: `wt.noindex/int-base-1220` (origin/build f1961cda9). Paths are relative to the checkout root. `S/` = `packages/server/src/`, `R/` = `packages/desktop/src/renderer/src/`. Read-only. Where I cite a line I read it myself.

Scope note: I picked the claims that carry the design and checked them. Where a report claim sits in a table row I did not open, I left it out rather than guess. Counts per report are given in each heading.

## Summary

The three reports are mostly right on the gates (provider id checks, `caps.tools` never gating, name regex vision guesses, unreachable custom provider path). They disagree with each other on two facts, and the checkout settles both: (a) the Claude plan DOES run unattended when switched on (1-gates is wrong); (b) spoken replies are NOT dead, the renderer reads aloud with the Mac voice (1-gates is wrong). One claim in 3-features (the desktop has no custom provider code) is half wrong. Several things all three missed are listed in section 4.

## 1. Claims checked in 1-gates.md (18)

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| G1 | `splitModel` sends `anthropic:`, `fireworks:`, bare and unknown prefixes to `claude-cli`; `providerOf` never returns `anthropic` or `fireworks`. | CONFIRMED. Real lines are `S/providers/models.ts:14-22` (report says 17-21). The doc comment at `models.ts:11-13` says an unknown prefix is "returned as-is so the router can refuse it". That comment is stale; the code at `:19-21` rewrites to `claude-opus-5-5`. | `S/providers/models.ts:14-22` |
| G2 | Router has three real branches (`openai`, `local`, else plan) plus cursor/grok. | CONFIRMED | `S/providers/router.ts:22-30` |
| G3 | `capsOf` is the single source and holds the listed fields; owner override then list then table. | CONFIRMED | `S/providers/caps.ts:74-100` (line numbers there are 76-100 in the file) |
| G4 | `local` caps: `tools: true`, `reasoning: false`, `parallelTools: false`, vision from regex `vl|vision|llava|maverick|scout|gemma-3`. | CONFIRMED | `S/providers/caps.ts:50,66` |
| G5 | `ModelOverride` has no `tools`/`documents`/`parallelTools` field. | CONFIRMED | `packages/protocol/src/index.ts:94` (only contextWindow, vision, reasoning, priceIn, priceOut) |
| G6 | Only `claude.ts:352` reads `caps.tools`; the loop and snapshot never do. | CONFIRMED | `grep capsOf` in `S/loop.ts` gives only `:1316,1417,1613`; `S/claude.ts:352` is the only `.tools` read |
| G7 | `forProvider` exists in exactly two plugins (`computer`, `web`); hook receives a provider id only. | CONFIRMED | `S/plugins/computer/index.ts:77`, `S/plugins/web/index.ts:55`, `S/plugins/types.ts:52` |
| G8 | `snapshot.ts:162` and `:193` default a missing provider to `'anthropic'` and `providerCaps(...).toolSearch` decides native tool search. | CONFIRMED. `loop.ts:1096` and `:2173` always pass a provider, so the default only bites a caller that omits it. | `S/snapshot.ts:162,193` |
| G9 | `web/index.ts:64` `=== 'anthropic'` is a dead branch; `SERVER_TOOLS.anthropic` is unreachable. | CONFIRMED | `S/plugins/web/index.ts:10-13,64` |
| G10 | `globalModel()` returns `DEFAULT_MODEL` (Claude) and the comment promising an OpenAI default is not implemented. | CONFIRMED | `S/settings.ts:603-607` |
| G11 | `lowFallback` skips `claude-cli`, `opencode`, cursor/grok and a connected `openai`. | CONFIRMED | `S/plugins/local/index.ts:191` |
| G12 | `hasModelRoute` counts only a shared ChatGPT sign-in or the Claude plan; Health fix text names only those two. | CONFIRMED | `S/plugins/onboarding/models.ts:6-9`, `S/plugins/health/check.ts:59-60` |
| G13 | `TIERS` and `routing.ts` `MEDIUM` are hard-coded model ids and only claude-cli/openai have a medium entry. | CONFIRMED | `S/providers/models.ts:85-91`, `S/routing.ts:11` |
| G14 | `fireworks.ts:13` uses its own `VISION.test` for wire `images`, while `fireworks.ts:81` uses `capsOf`. Two sources for one fact. | CONFIRMED. Impact: `fireworksCaps(...).images` is the wire flag; the actual image drop uses `capsOf(req.model).vision` at `:81`, so the owner override wins at the point that matters. The `images` flag is likely unused for local. UNVERIFIED where `fireworksCaps` is read. | `S/providers/fireworks.ts:10-13,80-81` |
| G15 | "Plan models do not run unattended (`errors.ts:203`, `claude.ts:150`, `background.ts:11-19`)"; "A Claude-only user has no unattended Bot work until they add a second model." | WRONG. The Claude plan client answers `runsUnattended: () => deps.enabled()` (unattended runs are allowed whenever the plan is on). `errors.ts:203` is `wakeLimitedUntil`, a wait-for-reset helper, not a ban. Only cursor/grok are attended-only. The comment at `background.ts:6-8` is stale. | `S/plugins/claude-plan/client.ts:769`, `S/providers/router.ts:38-44`, `S/errors.ts:203-206` |
| G16 | Spoken replies are "off for everyone" and TTS is dead (section 2 "ChatGPT login only", 1.5, fix 10). | WRONG. With no key, `/api/voice` reports `tts: { engine: 'local', voices: [] }` and the comment says "this is the Mac voice until one exists". The renderer already has speech synthesis code. So fix 10 ("add speechSynthesis") duplicates existing work and the "No spoken replies" line should go. | `S/plugins/voice/index.ts:108-109`; speechSynthesis in `R/lib/readAloud.ts`, `R/plugins/voice/ReadAloudBar.tsx`, `R/lib/talk/voice.ts` |
| G17 | Custom provider ids are accepted in settings but cannot route; a stored `myprov:model` silently runs Claude. | CONFIRMED | `S/settings.ts:83`, `S/providers/models.ts:19-21`, `S/providers/router.ts:34-35` |
| G18 | `usage.ts:99` bills any `local:` as local and cost 0; owner price never reaches cost. | CONFIRMED (3-features states the consequence; 1-gates calls it "fine"). It is not fine for a hosted "Other server" endpoint. | `S/usage.ts:99-100` |

## 2. Claims checked in 2-providers.md (16)

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| P1 | Five routable providers: claude-cli, openai, local, cursor, grok; `allProviders` lists only those. | CONFIRMED | `S/providers/keys.ts:69-75`, `S/providers/models.ts:7-9` |
| P2 | `openai` is built with `key: () => undefined` (plan token only); no API-key route. | CONFIRMED | `S/providers/router.ts:17` |
| P3 | `local` takes one URL; model listing sends no auth header. | CONFIRMED. `get` and `getJson` call `f(url, { signal })` with no headers. | `S/plugins/local/runtime.ts:52-64` |
| P4 | `/v1` is always appended unless the URL already ends in `/v1`. | CONFIRMED | `S/plugins/local/runtime.ts:95-100` |
| P5 | `up()` treats 401 as running, so a keyed host looks up but lists no models. | CONFIRMED | `S/plugins/local/runtime.ts:65` |
| P6 | `stream_options.include_usage` is always sent; `reasoning_effort` only when `caps.reasoning`. | CONFIRMED | `S/providers/fireworks.ts:81` |
| P7 | `ModelOverride` has only five fields; no override for tools, parallelTools, documents. | CONFIRMED | `packages/protocol/src/index.ts:94` |
| P8 | `listedModel`/`noteModels` run for `local` and `openai` only; local list never fills `vision`. | CONFIRMED. `noteModels` is called only in `keys.ts:46,59`. No `vision` text exists under `S/plugins/local/`. | `S/providers/keys.ts:46,59`; grep of `S/plugins/local` |
| P9 | Pasted-key providers were removed in `7a1a93e3b` ("Remove pasted API-key providers and claude-code apiKey auth"). | CONFIRMED (subject line matches). Date and file count not checked. | `git log` of that hash |
| P10 | Compaction off Claude is request-time clearing and trimming (`loop.ts:1613-1623`); `ctxtree` defaults on when `contextEditing` is false. | CONFIRMED | `S/loop.ts:1608-1623`, `S/plugins/ctxtree/tree.ts:15-16` |
| P11 | Image drop for blind local/openai models goes through `IMAGE_NOTE`. Local follows `capsOf().vision`. | CONFIRMED. OpenAI always passes `parts(m, true)`, so the owner vision override is ignored on the OpenAI wire (3-features raised it). | `S/providers/fireworks.ts:81`, `S/providers/openai.ts:34`, `S/providers/wire.ts:82,95` |
| P12 | Owner direction "never gated on provider name" matches the gates still left: `computer/index.ts:77`, `web/index.ts:64`. | CONFIRMED, but incomplete: also `snapshot.ts:193`, `ComposerModel.tsx:70`, `models.ts:93` (`warmable`), `models.ts:168-173` (`migrateOpenAi`). | see 1-gates and section 4 |
| P13 | Proposed plugin hook: `setProviderClient` exists and `router.pick` has a fixed branch list; `splitModel` knows chat-CLI prefixes from a constant. | CONFIRMED | `S/providers/models.ts:7-9`, `S/providers/router.ts:22-30` |
| P14 | `Settings.customProviders` and `customProvider()` registry scaffolding still exist; `CustomProvider` type. | CONFIRMED. `registry.ts:14` `customProvider()` is defined; `S/providers/models.ts:2` imports it and does not call it in `splitModel`. | `S/settings.ts:83`, `S/providers/registry.ts:14` |
| P15 | Cursor/Grok `parallelTools` false, vision false. | CONFIRMED | `S/providers/caps.ts:63` |
| P16 | "Hosted OpenRouter fits as `local` Other server"; Groq/Together/DeepSeek/Gemini fail because listing needs a key. | UNVERIFIABLE (depends on third-party hosts). The code-side causes (P3, P4) are confirmed. One gap: a typed-in model id is not possible, as stated. | n/a |

## 3. Claims checked in 3-features.md (18)

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| F1 | `computer` gate is `provider === 'anthropic' || 'claude-cli'` and the non-Claude branch keeps shell tools, handoff and `agent_desktop`. | CONFIRMED | `S/plugins/computer/index.ts:77` |
| F2 | `agent_desktop` acts by element ref only (no coordinates), actions `click, type, key, send, launch, close_app`. | CONFIRMED. This is the main gap against the "like Freefall" goal (mouse and keyboard control of any app). | `S/plugins/computer/desktop.ts:140-150` |
| F3 | The box `computer` tool returns a page map after each action and always takes a screenshot; a text-only model cannot reach the map. | CONFIRMED | `S/plugins/computer/tool.ts:107-135,262-273` |
| F4 | `boathouse_browser` has no `forProvider`; `screenshot` attaches a JPEG and a blind model gets `IMAGE_NOTE` while the tool says it attached. | CONFIRMED | `S/plugins/boathouse-browser/tool.ts:538-539`, `S/providers/wire.ts:82,106` |
| F5 | MCP tool image parts become the text `[image image/png]`. | CONFIRMED | `S/plugins/mcp/servers.ts:393-394` (in `resultText`) |
| F6 | Image input notice: one per owner turn, only for owner-sent images. | CONFIRMED | `S/loop.ts:1313-1316` |
| F7 | Claude plan runs unattended when on; only Cursor/Grok are attended-only. | CONFIRMED (contradicts 1-gates G15; this one is right). | `S/plugins/claude-plan/client.ts:769`, `S/providers/router.ts:38-44` |
| F8 | Dictation is local whisper, spoken replies are the Mac voice, live OpenAI transcription never ready. | CONFIRMED | `S/plugins/transcription/key.ts:4`, `S/plugins/voice/index.ts:107-109` |
| F9 | PDF native only when `caps.documents`, true only for dead `anthropic`; all live routes use extracted text. | CONFIRMED | `S/providers/caps.ts:60-66`, `S/loop.ts:1417` |
| F10 | Web search: only `anthropic` and `openai` have server tools; Claude plan, local, cursor, grok get `web_search` only with a Brave key. | CONFIRMED | `S/plugins/web/index.ts:10-13,30,55-60` |
| F11 | `lowFallback` is never a local model for `claude-cli`; `lowModel` for a local Bot stays on its own model. | CONFIRMED | `S/plugins/local/index.ts:191`, `S/settings.ts:611-617` |
| F12 | Local vision regex misses Ollama `gemma3:12b` (needs `gemma-3`). | CONFIRMED. The regex `/gemma-3/` does not match `gemma3`. Also note the regex `vl` matches any id containing "vl". | `S/providers/caps.ts:50` |
| F13 | "The desktop has no `customProviders` code" and `allProviders` lists no custom provider. | HALF WRONG. `allProviders` lists none (confirmed, `S/providers/keys.ts:69-75`). But the desktop picker has generic code that builds a route row for any provider id outside the fixed set (`mark: 'custom'`, "Your ${name} key"), so a revived provider list would already render. There is no add-provider UI. | `R/components/ComposerModel.tsx:55-61` |
| F14 | Plugin tools reach any provider; `task.ts:23` adds `computer` for a box_shell worker whatever the model. | CONFIRMED | `S/tools/task.ts:23` |
| F15 | Core prompt names the `computer` tool to every model. | CONFIRMED | `S/prompt.ts:32` ("The browser on your own computer (computer tool, box_*)") |
| F16 | `S/loop.ts:~1620` is the place to drop tools when `caps.tools` is false (gap 1 smallest fix). | UNVERIFIED as a design. `tools: snap.params` is built at `loop.ts:1096` and set in the request near `:1625`. Both are core files the repo rules protect, so a generic hook is needed first (see section 5). | `S/loop.ts:1096,1625` |
| F17 | Effort shown always for Claude, others by `caps.reasoning`. | CONFIRMED | `R/components/ComposerModel.tsx:68-78` |
| F18 | Cost for `local:` is always 0; owner price override not used. | CONFIRMED | `S/usage.ts:99-100` |

## 4. Things the reports missed

1. **Stale comments are the real hazards for a designer.** `S/providers/models.ts:11-13` says an unknown prefix is "refused by name" by the router; the code silently runs `claude-opus-5-5`. `S/providers/background.ts:6-8` says the plan is attended-only; `claude-plan/client.ts:769` says otherwise. Fix the comments when the code changes.
2. **`loop.ts:1096` and `:2173` pass only `provider`, never the model, to `buildSnapshot`.** BC-1 adds `model` at those two calls (spec lines 20-21, 49), but `S/plugins/ctxpanel/system.ts:13` and `S/context.ts` build their own snapshots with `providerOf(model)` too. Any new capability gate must be fed at all those call sites, or the context panel will show a different tool list than the turn uses.
3. **`buildSnapshot` is the one place that sees every tool, yet it has no capability filter.** The generic hook BC-1 adds (`forProvider` with a model) is per-plugin. A model-wide filter (drop tools needing vision or tools=false, for example `ToolDef.requires?: ('vision' | 'tools')[]`) does not exist. Without it, each plugin re-implements the gate (computer, browser screenshot, `box_view_image`, `attachment_read`, `htmlpreview`, device screenshot). 3-features lists those tools but proposes per-tool guards.
4. **`ToolDef.keepImages` exists** (`S/tools/types.ts:143`, used by `S/plugins/mac/tools.ts:135`) and `pruneImages(..., 2, ...)` at `S/loop.ts:1610` keeps only 2 images. For a Freefall-style screenshot loop on a 32K local window that means about 2 recent screenshots, and the owner cannot tune it per model. Not mentioned.
5. **Thinking and reasoning blocks cross providers.** `parts()` drops thinking blocks (`S/providers/wire.ts` explicit drop list), but `openai.ts` replays encrypted reasoning from `redacted_thinking` blocks only if `r.m === model` (`S/providers/openai.ts:26-31`). A Bot that switches models mid-session loses reasoning state quietly. Relevant to "any model" because the owner can change a Bot's model any time.
6. **`unattendedAgent` swaps the Bot's model to the Background model** only when the owner picked one (`S/providers/background.ts:17-19`). Automatic never switches silently. A cursor/grok Bot with Automatic gets NeedsUnattendedModel. 3-features gap 8 touches this; the rule "Automatic is never a silent switch" should be kept in any new default-model logic (1-gates fix 1 and 3 would break it if applied to `lowModel`).
7. **Fix 1 of 1-gates (default model from what is connected) has a trap:** `globalModel()` cannot tell "untouched default" from "owner chose Claude Opus" because both store `claude-cli:claude-opus-5-5`. The stored value must be unset-able (empty means auto), or onboarding must write the model when a route connects. Neither report mentions this.
8. **Health `model` row uses `ctx.settings.get().model`** (`S/plugins/health/check.ts:58-60`), not the per-Bot model, so it can say "no model connected" while one Bot works on a local model.
9. **`MEDIUM` in `routing.ts:11` gives local, cursor and grok Bots their own model for medium jobs; `tierModel('low')` for local returns the same model.** So a local-only Bot runs helpers, reviews, and medium jobs on one small model with `response_format: json_schema`. 1-gates mentions the schema risk but not that review, memory, titles and Auto mode all queue on the same single-slot local server as the chat turn. UNVERIFIED whether llama-server serializes them; if so, chat latency suffers during background work.
10. **Tool-call robustness is the actual non-Claude failure mode for a computer-control loop.** The invalid-argument path is cited (`wire.ts:128-136` in 2-providers) but no report checked that the 60-action cap, step feedback (`stepFeedback`, `S/plugins/computer/tool.ts:271`) and approval cards are provider-independent. I confirmed `stepFeedback` and the page map are in the tool, not the wire (`tool.ts:271`), which is good; the cap was not re-checked here.

## 5. Corrections the designer must apply

1. Strike "plan models do not run unattended" from 1-gates (1.6, section 3 fix 15, 2 "Claude-only" line). Correct fact: the plan runs unattended when switched on (`S/plugins/claude-plan/client.ts:769`); only Cursor and Grok are attended-only (`S/providers/router.ts:38-44`).
2. Strike "No spoken replies" and fix 10 (build a speechSynthesis engine) from 1-gates. Spoken replies already use the Mac voice (`S/plugins/voice/index.ts:108-109`, `R/lib/readAloud.ts`). The real gap is the empty voice list, not a missing engine.
3. Correct 3-features claim "the desktop has no custom provider code": the picker already renders custom routes (`R/components/ComposerModel.tsx:55-61`). Only the add/edit UI and the server route are missing.
4. Treat `S/providers/models.ts:11-13` and `S/providers/background.ts:6-8` as wrong comments; update them in whatever package touches those lines.
5. Fix 1 (default model from connected routes) needs a way to tell "unset" from "chose Claude Opus": make the stored model empty-able or write the model on connect. Do not change `lowModel` Automatic behaviour (it must never switch silently, `S/providers/background.ts:17`).
6. Do not add a `caps.tools`-based tool drop in `loop.ts` or `snapshot.ts` directly (repo rules). Add a generic hook first: a capability filter on `ToolDef` or on `buildSnapshot`'s `forProvider` result that receives the model. Feed it at every `buildSnapshot` caller: `S/loop.ts:1096,2173`, `S/plugins/ctxpanel/system.ts:13`, `S/context.ts`.
7. Add `tools` (and `documents`, `parallelTools`) to `ModelOverride` (`packages/protocol/src/index.ts:94`) before any gate reads `caps.tools`; today the owner cannot correct a wrong value. Add `tools: boolean | 'unknown'` handling to the Dev mode Model details.
8. For `local` vision, use the server's own model metadata where it exists, and widen the name guess. Verified miss: `gemma3:12b` (`S/providers/caps.ts:50`). Do not reuse `CUSTOM_VISION` as-is: it lists `gpt-4o`, `claude` etc. and its `vl` token matches any id containing "vl". Make the regex a table the owner can extend.
9. Make the OpenAI wire follow `capsOf(model).vision` (`S/providers/openai.ts:34` always sends images, ignoring an owner "cannot see" override), and use the same source for `fireworks.ts:13`.
10. Replace per-plugin vision gates by a single `requires` on `ToolDef` (vision, tools) so image-producing tools (`boathouse_browser.screenshot`, `box_view_image`, `attachment_read`, htmlpreview, device screenshot) drop or warn the same way. At minimum add one owner notice when a tool result image reaches a blind model (`S/providers/wire.ts:106` is silent).
11. For "like Freefall" control of the owner's Mac, `agent_desktop` needs coordinate click, drag and scroll (`S/plugins/computer/desktop.ts:140-150` has refs only). Gate the coordinate path on `capsOf(model).vision` (a model must see the screen to give coordinates); keep the ref path for any tool-calling model.
12. Give text-only models a no-screenshot mode for the box `computer` tool (page map only). Today every acting step takes a screenshot (`S/plugins/computer/tool.ts:267-273`), so BC-1's vision gate hides the page map from text-only models even though it is text.
13. Add a per-model `keepImages` limit (currently fixed 2, `S/loop.ts:1610`) and lower it when the window is small, or tie it to `contextWindow`.
14. Fix `ComposerModel.tsx:70` (`useEffortSupport` forces effort for any `claude-cli:` or `anthropic:` model) to read caps for every model.
15. Remove or implement the dead provider paths when adding a multi-endpoint provider: reuse `splitModel` registry hook (2-providers section 4) and make the model prefix an explicit check, not a fallthrough to the Claude plan (`S/providers/models.ts:19-21`).
16. Correct line cites before the designer copies them: `S/providers/models.ts` splitModel is lines 14-22 (not 17-21); 3-features cites `models.ts:21-23` for the same function (also off by about 2). Treat the reports' line numbers as approximate and re-read before editing.
17. Add the missed risks to the design: reasoning-state loss on model switch (section 4 item 5), single-slot local server contention between chat and helpers (item 9, UNVERIFIED), Health row using the global model (item 8).
