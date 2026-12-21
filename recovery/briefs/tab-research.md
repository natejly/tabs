# TAB research: how good next-line Tab completion works elsewhere (2026-12-20)

You are a workflow agent: do this task yourself with your own tools. Any Delegation section in a CLAUDE.md is for the main session only. Follow P/audit-1219/recovery/briefs/RULES.md exactly. Rule 11 matters here: keep the owner's name, email and project out of every web request. P = /Users/natejly/Desktop/personal-agent.

**The owner's request (verbatim):** "can we also add the tab auto complete function for like the next line please". The app is Tabs, an Electron desktop app with Bots, chats, coding tabs, terminals and a Chrome-like browser. It is model agnostic: any provider, including local models.

## Research, with sources. Prefer primary docs, and give the URL and the date read.
1. **The interaction model in leading tools:**
   - GitHub Copilot inline suggestions in VS Code and JetBrains;
   - Cursor Tab (multi-line edits and next-edit jumps);
   - Zed edit prediction;
   - JetBrains full line completion (a local model);
   - Warp terminal autosuggestions and "next command";
   - fish and zsh-autosuggestions;
   - Gmail Smart Compose;
   - macOS inline predictive text (Sonoma and later).

   For each, give:
   - the keys: accept all, accept a word, dismiss, cycle alternatives;
   - how the ghost text looks;
   - when it triggers (debounce and context);
   - how it avoids fighting with Tab's normal job.

   Say whether macOS inline predictions can appear inside Chromium text fields or Electron, because Tabs must not show two kinds of ghost text at once.
2. **Implementation in our stack:**
   - CodeMirror 6 ghost text or inline suggestions: existing extensions such as codemirror-copilot, @valtown/codemirror-*, the inline-suggestion examples and the decoration widget approach. Give their licences and how they handle accept and dismiss.
   - Ghost text in a plain textarea or contenteditable composer: overlay techniques and their caret and IME pitfalls.
   - xterm.js suggestions (a decoration or overlay), and how Warp or Wave do it.
3. **Models and prompt formats:**
   - fill-in-the-middle formats: Codestral, Qwen2.5-Coder, DeepSeek-Coder, StarCoder2 and CodeLlama tokens;
   - which hosted APIs expose FIM: the Mistral FIM endpoint, the DeepSeek FIM beta and others;
   - local options: Ollama /api/generate with `suffix`, the llama.cpp server /infill, LM Studio;
   - how chat-only models are prompted for completions: Anthropic prefill, the OpenAI system prompt pattern, and stop sequences;
   - typical latency (p50 and p95) and the cost per thousand completions for a few realistic choices.

   Make no claim about a specific model's quality without a source.
4. **The engineering that makes it feel instant:**
   - debounce values;
   - cancelling requests in flight on each keystroke;
   - reusing a suggestion when the typed text matches its start;
   - caching;
   - how much context to send (prefix and suffix sizes, open files, recent edits);
   - stopping at the end of a line or a block;
   - the latency budgets the tools publish.
5. **Privacy and safety practice:** Copilot content exclusion, ignoring .env and secret files, password fields, telemetry choices, and what each tool sends to its servers.

## Output
Write P/audit-1219/design/tab-1220/2-research.md (create the folder if needed) with one section per topic. End it with a "What Tabs should copy" list and a "What Tabs should avoid" list. Return the structured result: reportPath, summary, keyFindings, unconfirmed.
