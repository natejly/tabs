# Tab next-line completion: research (2026-12-20)

All pages read on 2026-12-20 with WebFetch/WebSearch. Where a page did not state something, it is listed as UNCONFIRMED rather than filled from memory. No owner details were sent in any request.

## 1. Interaction model in leading tools

| Tool | Accept all | Accept word / line | Dismiss | Cycle | Ghost text and trigger |
|---|---|---|---|---|---|
| VS Code Copilot inline (https://code.visualstudio.com/docs/copilot/ai-powered-suggestions) | Tab | Word: Cmd/Ctrl+Right. Line: command "Accept Next Line", no default key | Esc | Hover toolbar next/prev | Dimmed text at cursor. Appears as you type. Manual trigger command. `editor.inlineSuggest.minShowDelay` default 0. Next edit suggestions: Tab jumps to the edit, Tab again accepts |
| Zed edit prediction (https://zed.dev/docs/ai/edit-prediction) | alt-tab (alt-l on Linux/Win). In "eager" mode Tab also accepts unless the completion menu is open | word alt-k, line alt-j | Esc twice | alt-] / alt-[ (Copilot only) | Eager (default) shows inline. "Subtle" mode shows only while alt is held. Debounce defaults: Zeta 0 ms, Copilot 75 ms, Codestral 150 ms. Tab conflict: binding context is `edit_prediction && (showing_completions \|\| in_leading_whitespace)`; to insert whitespace, press Esc twice first. `disabled_globs` per file |
| JetBrains inline/full line (https://www.jetbrains.com/help/ai-assistant/code-completion.html) | Tab | word Ctrl+Right, line End | Esc, or typing/caret move/click | not stated | Local model possible (local-only, cloud+local, cloud). Option to disable multi-line. Manual trigger Alt+Shift+\. Ghost style UNCONFIRMED |
| Cursor Tab | Tab (known product behaviour) | UNCONFIRMED from a primary page: the docs URL redirected away and was not readable | UNCONFIRMED | n/a | Primary source read: https://cursor.com/blog/tab-rl. Reward shaping shows a suggestion only when estimated accept chance is above about 25%; accepted +0.75, rejected -0.25, nothing 0. After the change: 21% fewer suggestions, 28% higher accept rate. Over 400M requests/day |
| zsh-autosuggestions (https://github.com/zsh-users/zsh-autosuggestions) | Right arrow or End at end of buffer | forward-word partial accept | typing clears it | strategies fall through in order (history, completion, match_prev_cmd) | Default style `fg=8` (grey). Async by default on zsh 5.0.8+. `BUFFER_MAX_SIZE` unset by default, README recommends 20 |
| fish (https://fishshell.com/docs/current/interactive.html) | Right arrow or Ctrl-F | alt-right / alt-f (word) | keep typing | n/a | Muted grey after cursor, from history, completions, paths. Tab is a separate on-demand completion with a pager, so the two jobs are cleanly split |
| Warp autosuggestions (https://docs.warp.dev/terminal/command-completions/autosuggestions) | Right arrow or Ctrl-F | Ctrl+Right (mac) word | UNCONFIRMED | n/a | Setting "Tab key behavior" lets Tab accept suggestions, and moves the completions menu to Ctrl+Space. That is the clearest published example of a user-chosen Tab split. Appearance, AI data sent: the page only lists these as topics, UNCONFIRMED |
| Gmail Smart Compose | Tab (common knowledge) UNCONFIRMED from a primary page | n/a | n/a | n/a | Paper https://arxiv.org/abs/1906.00080 and https://research.google/blog/smart-compose-using-neural-networks-to-help-write-emails/ : predicts per keystroke and wants a response within about 100 ms. First CPU version took hundreds of ms, moving to TPU gave tens of ms |
| macOS inline predictive text (Sonoma+) | UNCONFIRMED. The Apple support page fetched was only a table of contents | | | | See below |

### Can macOS inline predictions appear in Chromium or Electron fields?
- Not confirmed either way by a primary source. Only secondary evidence: Obsidian forum threads (https://forum.obsidian.md/t/inline-predictive-text-on-macos-sonoma/68908) report that inline predictive text does not show in Electron apps, attributed informally to Electron not using native text fields. No Chromium or Electron bug found confirming the mechanism.
- Chromium shipped a `writingsuggestions` attribute in Chrome 124 on desktop, Android and WebView, on all six Blink platforms (https://groups.google.com/a/chromium.org/g/blink-dev/c/NhWn64yxB5Q). Values true/false, inherited from ancestors. It turns browser-provided writing suggestions on or off per field. Default not stated on the page.
- Practical rule for Tabs: set `writingsuggestions="false"` and `spellcheck="false"`/`autocomplete="off"`/`autocorrect="off"` on any field where Tabs draws its own ghost text, and test on macOS Sonoma or later with the feature on to confirm no double ghost text. Result of that test is open.

### How tools avoid fighting Tab's normal job
- Zed: Tab accepts only when no completion menu is open; leading whitespace is its own context; Esc twice to get a literal tab.
- Warp: explicit setting to swap, with the menu moved to Ctrl+Space.
- fish, zsh: ghost text uses Right arrow/End, never Tab.
- JetBrains and VS Code: Tab accepts, Esc dismisses, and typing or caret moves dismiss.

## 2. Implementation in our stack

### CodeMirror 6
- codemirror-copilot by Asad Memon (https://github.com/asadm/codemirror-copilot): MIT. You supply an async function receiving prefix and suffix and returning text. Tab accepts. `delay` default 1000 ms. Predictions cached locally. No dismiss key named on the page.
- @valtown/codemirror-codeium (https://github.com/val-town/codemirror-codeium): licence not named on the page (links to a LICENSE file, check before use). Repository archived 2025-09-19, read-only. Built from facets, decorations and state fields. Tab accepts. Pending requests cancelled by edits, focus change, mousedown. Ghost text is a decoration with class `.ghostText`. Talks to Codeium's hosted service, so not model agnostic as is. Self-described "very experimental and unofficial".
- Conclusion: both are small. Because Tabs needs any provider, write our own CM6 extension: a StateField holding {pos, text}, a widget decoration at the caret, a keymap with `Prec.highest` for Tab (only when a suggestion is showing and no autocomplete panel is open) and Esc, and an update listener that clears it on any selection or doc change not caused by accept. Licence of an own implementation: none needed.
- CM6 built-in autocompletion also uses Tab/Enter, so check `completionStatus(state)` and defer to it, as Zed does.

### Plain textarea or contenteditable composer
- Overlay pattern: real input stays the source of truth for caret, selection and IME. A mirrored element behind or above renders the same text plus ghost span. Search results (secondary, indirect, no dedicated guide found): do not update DOM near the caret during composition because it can cancel it (Word Online waits for composition end); caret colour and stacking must be checked (a Firefox bug where IME selection colour hid the caret, https://bugzilla.mozilla.org/show_bug.cgi?id=553975); browsers style composition text themselves. EditContext API (https://developer.mozilla.org/en-US/docs/Web/API/EditContext_API/Guide) is the designed alternative but needs its own rendering.
- Rules to adopt: suppress suggestions between `compositionstart` and `compositionend`; mirror must copy font, padding, wrap and scroll exactly; only show ghost when caret is at end of line (or collapse selection); clear on blur, scroll resize, or selection change.

### xterm.js
- API read (https://xtermjs.org/docs/api/terminal/classes/terminal/): `registerDecoration` is experimental, `registerMarker`, `onData`, `parser` hooks, async `write`. The page does not say how decorations render, UNCONFIRMED whether they can draw ghost text inline at the cursor.
- How Warp or Wave do it: UNCONFIRMED, not researched from primary sources. Warp's input editor is its own input box, not a shell line, per general knowledge; not verified here.
- Implication: ghost text in a shell is hard without shell integration to know the current command line. Out of scope for "next line"; do editors and composers first. If terminals later get it, an absolutely positioned DOM overlay at the cursor cell, fed by shell integration marks, is the likely route; needs a spike.

## 3. Models and prompt formats

### FIM formats (from primary READMEs)
- Qwen coder (https://github.com/QwenLM/Qwen2.5-Coder, now showing Qwen3-Coder): `<|fim_prefix|>` + prefix + `<|fim_suffix|>` + suffix + `<|fim_middle|>`. Their example wraps it in a chat template with a system message, stop token ids include 151659 to 151664, 151643, 151645. Repo-level format not covered on the page.
- DeepSeek-Coder (https://github.com/deepseek-ai/DeepSeek-Coder): `<｜fim▁begin｜>` prefix `<｜fim▁hole｜>` suffix `<｜fim▁end｜>`.
- StarCoder2: README did not state tokens (licence listed as Apache-2.0 on repo sidebar; model weights have their own licence, UNCONFIRMED). The FIM paper https://arxiv.org/abs/2207.14255 is pointed to for format. CodeLlama and Codestral tokens: not verified in this pass, so do not hard-code them from memory; read each model's tokenizer config or let the server apply the format via a `suffix` field.
- Safest design: use the server's `suffix` parameter, not raw tokens, wherever it exists, so the server applies the right template.

### Hosted and local FIM APIs
- Mistral: `POST https://api.mistral.ai/v1/fim/completions` with `prompt`, `suffix`, `stop`, `max_tokens`, `min_tokens`, `temperature` (0.0 to 0.7 suggested), `stream`, `model` (`codestral-latest`). (https://docs.mistral.ai/capabilities/code_generation/) Pricing for Codestral not found on the pages read, UNCONFIRMED.
- DeepSeek: beta base URL `https://api.deepseek.com/beta`, OpenAI-style completions with `prompt`, `suffix`, `max_tokens`; FIM capped at 4K output; non-thinking mode only. (https://api-docs.deepseek.com/guides/fim_completion, https://api-docs.deepseek.com/quick_start/pricing). Listed prices per 1M tokens, deepseek-flash: input cache miss $0.15 off-peak / $0.30 peak, cache hit $0.003 / $0.006, output $0.60 / $1.20. Peak is 01:00-04:00 and 06:00-10:00 UTC weekdays.
- Ollama: `/api/generate` has `suffix` ("text after the model response"). Docs example uses `codellama:code` and notes the output can run past the gap, so always set stop options and max tokens. Which models support suffix is not stated on the page. (https://github.com/ollama/ollama/blob/main/docs/api.md)
- llama.cpp server: has an `/infill` endpoint (confirmed listed in the endpoint list); parameter details were beyond the part of the README read, UNCONFIRMED here. Also supports an OpenAI-compatible `/v1/completions` and assistant message prefill. (https://github.com/ggml-org/llama.cpp, tools/server/README.md)
- LM Studio: not researched, UNCONFIRMED.
- Zed lists Codestral, Ollama and "OpenAI-compatible servers (vLLM, llama.cpp)" as edit-prediction providers, so a provider-agnostic FIM abstraction has precedent.
- Continue (https://docs.continue.dev/customize/deep-dives/autocomplete) recommends Qwen2.5-Coder 1.5B/7B and Codestral for open models and says closed models are slightly better. Example options: debounceDelay 250, maxPromptTokens 1024, prefixPercentage 0.3, maxSuffixPercentage 0.2, modelTimeout 150.

### Chat-only models
- Anthropic prefill: Anthropic's docs (found through search, migration guide) say prefill returns a 400 on newer models, so do not depend on it. Use a strict system prompt ("Return only the text to insert, no commentary, no code fences"), put prefix and suffix in tagged blocks, set `max_tokens` low, set stop sequences, and strip fences defensively. Which exact models still allow prefill: UNCONFIRMED.
- OpenAI-style chat: same system prompt pattern plus `stop`; cap tokens.
- Latency (p50/p95) and cost per thousand completions: no reliable published p50/p95 found for any option. Only published numbers: Smart Compose target about 100 ms; Zed debounce defaults above; Continue example `modelTimeout` 150 ms. Cost can be computed: with DeepSeek flash at peak, a request of 1,500 input tokens (cache miss) and 30 output tokens costs about 1,500 x $0.30/1M + 30 x $1.20/1M = $0.00045 + $0.000036, so roughly $0.49 per 1,000 completions; with a cache-hit prefix much less. This is arithmetic from listed prices, not a measured number. Tabs should measure its own p50/p95 per provider and show it in settings.

## 4. Engineering for instant feel
- Debounce: published defaults range 0 ms (Zeta) to 75 (Copilot in Zed) to 150 (Codestral in Zed), 250 (Continue example), 1000 (codemirror-copilot default, which feels slow). Suggest 100-200 ms for local/FIM, adjustable.
- Cancel in flight on every keystroke (AbortController); codemirror-codeium does this on edit, focus change, mousedown.
- Reuse: if the user types characters that match the start of the shown suggestion, trim the suggestion and keep it without a request. Not documented in the pages read; it is a standard technique, mark as our design.
- Cache: codemirror-copilot caches predictions locally. Key on hash of (prefix tail, suffix head, model). Server-side prompt caching exists (DeepSeek cache-hit pricing, llama.cpp prompt cache), so keep the prompt prefix stable: put stable context first, volatile text last.
- Context size: Continue example caps prompt at 1024 tokens with 30% prefix and 20% suffix. zsh-autosuggestions skips long buffers (README recommends 20 characters max, a shell-specific limit).
- Stop at end of line: JetBrains lets multi-line be turned off; zsh/fish are single-line. For "next line" use a stop at the first newline by default (single line), with an option for multi-line blocks.
- Show only when worth it: Cursor's reward design suppresses low-confidence suggestions. Equivalent: drop empty, whitespace-only or repeating-the-suffix outputs.
- Latency budget: Smart Compose about 100 ms; otherwise no published budgets found from the other tools.

## 5. Privacy and safety
- Copilot content exclusion (https://docs.github.com/en/copilot/concepts/context/content-exclusion): excluded files get no inline suggestions and do not inform suggestions elsewhere. Documented as a guardrail, not a security boundary; not guaranteed for third-party MCP; does not apply to symlinks or remote filesystems. Client sends the repo URL to fetch policy; docs say these URLs are not logged.
- Zed: `edit_predictions.disabled_globs`, per-language off switch, global off.
- Smart Compose paper and Cursor blog describe server-side models; what each tool sends to its servers beyond that: UNCONFIRMED for Warp and JetBrains cloud mode.
- For Tabs (our design): never send content from .env*, key/pem files, ~/.ssh, credential files; skip password and `type=password`/secret-looking fields; skip the terminal unless shell integration says a command is being typed with no secrets; per-provider consent (cloud vs local), a visible indicator of which model is used, an off switch and a glob exclude list, no telemetry by default.

## What Tabs should copy
1. Tab accepts, Esc dismisses; word-accept on Cmd/Ctrl+Right; typing, caret moves, blur dismiss (VS Code, JetBrains).
2. Tab only when a ghost is showing and no completion menu is open; otherwise Tab keeps its normal job; Esc twice or an indent-first context for a literal tab (Zed).
3. A setting to choose the accept key (Warp) and an optional "subtle" mode.
4. Single line by default, multi-line as an option (JetBrains).
5. Provider-agnostic FIM layer: use `suffix` where the API supports it (Mistral, DeepSeek beta, Ollama), `/infill` or `/v1/completions` for llama.cpp, and a chat fallback with a strict prompt and stop sequences.
6. Debounce about 100-200 ms, abort on every keystroke, reuse a suggestion when typed text matches its start, cache by (prefix, suffix, model).
7. Small context: roughly 1K tokens, 30% before cursor, 20% after (Continue example), stable prefix for provider caching.
8. Suppress low-value suggestions (empty, repeats suffix).
9. Own CM6 extension (StateField plus widget decoration plus Prec.highest keymap).
10. Composer ghost via overlay with IME guards (pause during composition).
11. Content exclusion globs, secret-file and password-field skips, local-model option, off by default for cloud until the user opts in.
12. Set `writingsuggestions=false` on fields with Tabs ghost text, and test on Sonoma+.

## What Tabs should avoid
1. Using Tab for ghost accept in the terminal, where Tab means shell completion (fish and zsh use Right arrow; Warp makes it a setting).
2. Depending on Anthropic assistant prefill or on any one provider's FIM tokens hard-coded from memory.
3. Depending on archived or hosted-only libraries (@valtown/codemirror-codeium is archived and calls a hosted service).
4. A 1000 ms debounce (codemirror-copilot default) or no cancellation.
5. Touching the DOM during IME composition.
6. Two ghost texts at once (OS predictive text plus ours).
7. Sending secret files, password fields, or unexcluded paths to a cloud model.
8. Letting the model run past the line or gap (Ollama example continues past the hole) without stop and max token limits.
9. Making performance claims about specific models without measuring them in Tabs.
10. Counting on content exclusion as a security boundary.

## Unconfirmed items (need follow-up)
- Cursor Tab keys and next-edit jump behaviour from a primary docs page.
- Gmail Smart Compose key and look.
- macOS inline prediction in Chromium/Electron fields (only forum evidence), and the Apple help page details.
- Warp AI data sent; Warp/Wave xterm-style implementation.
- LM Studio FIM; llama.cpp `/infill` parameters; Ollama models supporting `suffix`.
- CodeLlama, Codestral, StarCoder2 FIM tokens.
- Codestral price; p50/p95 latency for any model; which Claude models still allow prefill.
- codemirror-codeium licence file.
