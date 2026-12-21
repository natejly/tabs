# Why only Claude gets the `computer` tool, and what widening it would take

Read-only research, 2026-12-20. Code: `/Users/natejly/Desktop/personal-agent/wt.noindex/int-base-1220` (origin/build, f1961cda9). Paths are relative to `packages/server/src/` unless stated. History: read-only git log/show/-S against `/Users/natejly/Desktop/personal-agent/app`. Background: `audit-1219/design/bot-computers-today.md`.

## 1. Deliberate or oversight

**Verdict: deliberate when written, but the stated reason was weak on day one and is stale now. It is a conservative default, not a safety decision.** Nothing in the history, docs or tests says "other models were tried and failed" or "unsafe".

History (all in `packages/server/src/plugins/computer/index.ts`):

1. `a80cf2f06` (2026-10-21, "computer plugin: computer tool, display routes, authenticated websocket RFB proxy with server-side view-only, owner control") introduced the check. The commit message has no rationale. The code comment it added: `// Computer use is Claude-shaped (its schema mirrors Anthropic's); other models keep the shell tools only.` with `forProvider: (provider) => (provider === 'anthropic' ? {} : { tools: boxTools })`.
2. `73c4ddc33` (2026-11-28, "Keep request_handoff on the Claude plan; ...") body: "The computer plugin only offered request_handoff to the anthropic provider, which the API-key cut removed as a default". Fixed the swapped list to keep `request_handoff`; this is a bug fix about the handoff tool, not about screens.
3. `644e2458b` (2026-11-28, "Offer the computer tool to Claude-plan Bots (it is a plain function tool, not an Anthropic-only type)") added `|| provider === 'claude-cli'` and the comment now at `plugins/computer/index.ts:75`: "`computer` is an ordinary function tool (its own schema, screenshots as image tool results), not Anthropic's native tool type: any Claude route can drive it." It also changed the test (`computer-tool.test.ts:145-155`). This was needed because the API-key route was cut, so every Bot ended up on `claude-cli` and lost the screen. It was a regression fix.
4. `0b5fa893c` (same day) only adjusted a handoff test to the claude-cli full tool list.

Current text: `plugins/computer/index.ts:74-77`. Comment line 75 still says "Claude-shaped (its schema mirrors Anthropic's)" while line 76 says it is an ordinary function tool. These two sentences contradict each other. The schema is a plain `input_schema` with `action` enum (`computer/tool.ts:28`, properties at ~`tool.ts:140-150`); the loop converts it for each wire (`providers/openai.ts:46` `fnTools`, `providers/fireworks.ts` likewise). It is not `computer_20xx`.

Other places: no mention in `ARCHITECTURE.md`, `docs/` (`docs/settings-computer-vault.md` does not discuss providers) or PR text found. `git log -S"vision"` on `providers/caps.ts` shows the per-model vision flag only arrived on 2026-11-09 (`cc9ee0fdf`, "Replaces the provider-string checks in loop, snapshot, ctxtree, fireworks and openai"). The computer check is one provider-string check that commit did not convert, because it lives in a plugin manifest and the `forProvider` hook only receives a provider id (`plugins/types.ts:52`).

## 2. Per provider

Providers come from `providers/router.ts:19-30` (`openai`, `local`, `cursor`, `grok`, else `claude-cli`) plus `fireworks` from `createFireworks` (used for `local`, `router.ts:17`; `fireworks:` ids are remapped to the Claude plan by `splitModel`, `providers/models.ts:17-21`, so `fireworks` is not a live prefix any more). `anthropic:` ids also resolve to `claude-cli` (`models.ts:19-21`). There is no `codex` chat provider (`codex-cli` is a coding engine only).

Vision flags: `providers/caps.ts:56-70` (`base()`), resolved with owner override and the provider's model list at `caps.ts:80-100` (`capsOf(model).vision`; `from.vision` says override, provider or built-in).

| Provider | Image in a tool result on the wire | Per-model vision flag | Default model vision per its own code | Gets `computer` today |
|---|---|---|---|---|
| `claude-cli` (Claude plan) | Yes: `claude-plan/mcphost.ts:26-28` turns image blocks into MCP image parts | `caps.ts:62` vision true for all | `claude-cli:claude-opus-5-5` (`models.ts:86`, `protocol/src/index.ts:48`): yes | Yes (`index.ts:77`) |
| `anthropic` (legacy) | Yes (native) | `caps.ts:61` true | maps to claude-cli | Yes |
| `openai` (ChatGPT login) | Yes: `openaiCaps().images: true` (`providers/openai.ts:16`); a result's images are sent as `input_image` items after the `function_call_output` (`openai.ts:24-38`, `rimg`) | `caps.ts:65` vision true for every id; catalog `OPENAI_MODELS` has no vision field and a comment at `models.ts:62` says vision/computer use are "same openaiCaps as every row" | `openai:gpt-6.1-terra` (`models.ts:67 OPENAI_DEFAULT`): yes | No |
| `local` (llama.cpp, LM Studio, Ollama via OpenAI-compatible server) | Yes if vision: `fireworks.ts` `images: VISION.test(model)` (line 13), request builds `image_url` parts (`fireworks.ts:33-40`); otherwise the wire swaps in `IMAGE_NOTE` text (`providers/wire.ts:82,95,106`) | `caps.ts:67`: regex `vl\|vision\|llava\|maverick\|scout\|gemma-3` (`caps.ts:50`), refined by the server's own model list (`l?.vision`, `caps.ts:95`) and owner override | `local:default` (`models.ts:89`): no id to test, so false unless the server reports vision | No |
| `fireworks` (remote, mostly dormant) | Same wire as local | `caps.ts:66`: same regex; default `glm-5p3` (`models.ts:88`) does not match, so false | Not vision per regex | No |
| `cursor` (cursor-agent CLI chat) | Partly: the Tabs tool server is the same loopback MCP host (`plugins/cli-chat/client.ts:324`), and results go back through `toMcp` (`client.ts:403`, `mcphost.ts:26-31`), so an image part is sent to the CLI. Whether the CLI hands MCP image content to its model is not visible in this repo and is unverified. The history prompt replaces user images with "[... sent an image you cannot see]" (`cli-chat/prompt.ts:38`) | `caps.ts:63-64`: vision false, comment "no image or PDF goes in" | Models come from `cursor-agent models` (`cursor-cli/models.ts`); fallback id `auto`. Unknown per model | No |
| `grok` (grok CLI chat) | Same as cursor (same `cli-chat` client) | vision false (`caps.ts:63-64`) | From `grok models`, fallback `default` (`grok-cli/models.ts:3`). Unknown | No |

Existing per-model flag: yes. `capsOf(model).vision` (`providers/caps.ts:77-79`) is exactly the replacement for the provider-name check, with owner override and provider-reported values. It is already used by `loop.ts:1316` (the "can't read images" notice) and `fireworks.ts:81`.

Blocker in the hook: `forProvider(provider, ctx, agent, readOnly)` gets a provider id, not the model (`plugins/types.ts:52`; called at `snapshot.ts:162` with `o.provider`, which `loop.ts:1096` computes as `providerOf(modelFor(...))`). The model is available at the call site (`loop.ts:1096`) but not passed down. `SnapshotOpts` (`snapshot.ts:70-82`) has `provider` only.

## 3. What a change would touch

- **Approval surface.** Provider-independent. `computer` tool declares `surface: (i) => SILENT.has(action) ? undefined : 'computer'` (`computer/tool.ts:165`), `gateWhenTainted: true` (`tool.ts:184`), `destructive` for login/payment/send detected from the page DOM (`tool.ts:167-183`). No code change; a weaker model goes through the same card. The `computer` surface setting is also shared (`docs/autonomy-audit.md:16` notes `computer` is `needs-approval` while "Let the Bot decide" is on and the surface modes are inert; that is an existing issue, and it matters more with weaker models).
- **`untrusted` taint.** `untrusted: ['computer', 'agent_desktop']` is manifest-level (`index.ts:81`), applied in `snapshot.ts` over the plugin's tools. It does not depend on provider, so a screenshot read by any model taints the turn (`loop.ts:1897`). No change.
- **60-actions cap.** `MAX_ACTIONS_PER_TURN = 60` (`tool.ts:14`, enforced `tool.ts:211-216`) counts per turn via `counts` WeakMap, provider-independent. No change. A weaker model that misclicks burns the cap faster; that is the intended brake.
- **`request_handoff`.** Already in both branches (`index.ts:77`: `handoffTool` in the swapped list; `handoff.test.ts:187-191` pins it for claude-cli, codex-cli, local). No change.
- **`controlFor`.** `controlFor(ctx)` (`control.ts:17`) and `blocksBot` (`tool.ts:201,218`) are per Bot, not per provider. No change.
- **Per-Bot off-by-default.** `defaultEnabled: false` (`index.ts:86-87`) covers the whole plugin including `computer`; unaffected. A Bot that already has computers on and runs on OpenAI would gain the screen after the change. That is a behavioural widening for existing Bots: they were opted into "Bot computers", not necessarily into a weaker model clicking. Mitigation is the approval card, which defaults to asking.
- **Other provider-keyed text.** `box_shell` description changes by provider via `shellWithoutComputer` (`computer/tools.ts:29`); it must switch with the tool or the model is told to use a tool it does not have (`computer-tool.test.ts:439-441` pins both ways). `tools/task.ts:23` appends `computer` to any worker allowlist containing `box_shell` regardless of provider; workers then fail with "Unknown tool" if the provider lacks it (see `CONFIG_REJECT`, `task.ts:27`); after the change it works for vision models.
- **Tests that assert the exclusion.** `computer/computer-tool.test.ts:145-155` ("computer is offered to Claude (API and plan) only", asserts `!names('openai').includes('computer')` at line 153); `computer-tool.test.ts:439-441` (box_shell description) only if its provider list changes; `computer/handoff.test.ts:187-191` is unaffected; `toolrefs.test.ts:40` iterates providers and tolerates both.
- **Prompt guide text** for the computer plugin (`guide`, checked by `toolrefs.test.ts`) mentions the `computer` tool; with the change it must still pass "every tool the prompt names exists" for each provider list (commit `78a0a25c5`).

## 4. Recommendation

**Worth doing, modestly: yes for OpenAI (ChatGPT login) and for local/fireworks models the caps flag says can see; no for cursor and grok.** Reason: the original justification no longer holds (function tool, image tool results already work on the OpenAI wire), the capability flag exists and is the repo's declared single source (`caps.ts:6-9`), and OpenAI is a first-class chat route with vision on every row. Cursor and grok stay out because `caps.ts` says vision false and whether their CLIs pass MCP images to the model is unverified; adding them would need a live check first.

**Size: 3 points** (small hook change plus tests; add 2 if you also want the Settings/Models page to say why a model lacks the screen).

Exact change:

1. `plugins/types.ts:52`: add a 5th optional parameter `model?: string` to `forProvider` (or pass an options object). Core is plumbing only, so this is a generic hook change.
2. `snapshot.ts:70-82`: add `model?: string` to `SnapshotOpts`; at `snapshot.ts:162` pass it through. `loop.ts:1096` and `loop.ts:2173` pass `modelFor(...)` alongside `provider`.
3. `plugins/computer/index.ts:77`: replace the provider test with a capability test, for example `const sees = provider === 'anthropic' || provider === 'claude-cli' || (model ? capsOf(model).vision && provider !== 'cursor' && provider !== 'grok' : false)`. The `cursor`/`grok` exclusion can instead come from `capsOf(model).vision` being false, so the single `capsOf(model).vision` check is enough if the cursor/grok base stays false. Keep the Claude ids unconditional so the default path cannot regress. Unknown model (hook called without one, as `toolrefs.test.ts:40` does) falls back to today's behaviour.
4. `plugins/computer/index.ts:75-76`: rewrite the contradictory comment.
5. Optional: tell a non-vision model's owner why there is no screen (the shell-only description already omits it, `tools.ts:29`).

Tests (fail before, pass after):
- Edit `computer-tool.test.ts:145-155`: `openai` with `openai:gpt-6.1-terra` includes `computer`; `local` with a model whose caps say vision (via `capsOf` override or a `llava` id) includes it; `local:default` and `grok`/`cursor` ids do not; claude-cli unchanged. Before the change the openai assertion fails.
- New in `computer-tool.test.ts`: `box_shell` description for `openai` now contains the `computer` tool sentence (extends line 439-441).
- New: a loop-level test with `FakeClaude` returning a screenshot result, checking `openai.toResponsesRequest` carries the image as `input_image` (reuse `providers/openai.test.ts`); this proves the wire half and fails if the tool result image is dropped.
- Run `toolrefs.test.ts` and `computer/handoff.test.ts` unchanged as regression.
- Per `CLAUDE.md:28-30`, a scoped spec `packages/desktop/e2e/pr/<slug>.spec.ts` plus `pnpm typecheck && pnpm test:scoped`.

Risks:
- **Weaker or different models misclick.** The page-map path (`click_element` by `[n]`, `pagemap.ts`) lowers pixel-accuracy risk, and the 60-action cap and per-action approval card bound the damage. Local small VLMs (llava, gemma-3) are poor at 1280x800 screenshot grounding; consider gating local/fireworks behind an explicit owner switch, or ship OpenAI first and leave local for a follow-up.
- **Prompt injection through screenshots.** Already handled for Claude by `untrusted` taint plus `gateWhenTainted` (`index.ts:81`, `tool.ts:184`); both are provider-independent, so they apply equally. A weaker model is easier to talk into an action, so the approval default must stay "ask" (`docs/autonomy-audit.md:16`: with "Let the Bot decide" on, the surface mode is not consulted, which is the real weak spot to fix or warn about before widening).
- **Token and cost.** Screenshots at 1280 px per action on a metered or rate-limited route; `OPENAI_MODELS` prices exist (`models.ts:63-79`), so cost shows in usage.
- **Image history growth.** The OpenAI wire sends result images as extra user items (`openai.ts:36-38`); the loop's stale-screenshot trimming (`observation`, `keepImages`, `tools/types.ts:141-144`) is provider-independent, but verify context growth on a long run.
- **Existing Bots change behaviour** on OpenAI the moment they ship (see per-Bot setting above).
- **No evidence either way** that GPT models run this tool well; the first-day claim was never tested in this repo (no test or doc compares providers). A short manual run on `openai:gpt-6.1-terra` before merging is advised.
