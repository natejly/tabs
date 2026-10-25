# Context audit

What a Boathouse turn sends the model, what it costs, and what changed.

Token counts are `Math.ceil(chars / 4)`, the same estimate as `packages/server/src/promptbudget.test.ts`. `tiktoken` is not a dependency; this estimate is what the budget test enforces. Figures are for one Anthropic snapshot with the coding and boathouse-guide skills enabled. "All plugins" turns every plugin on. "Typical" is the usual set (core, memory, computer, mac, web, routines, agents, docs, canvas, files, cursor, coding) plus 20 shared and 40 own memory lines at the 280-byte cap, with no nap summaries stored yet.

## What goes into the request

Order is the cache order: stable prefix first, volatile tail last.

| Piece | Where | Stable? |
| --- | --- | --- |
| Tool schemas up to the last always-on tool | `tools`, breakpoint on that tool | Yes, until the plugin set changes |
| Loaded, hinted, or opted-in tools | `tools`, after the breakpoint | No |
| Product prompt | system block 1 | Yes, same for every Bot |
| Persona: name, owner instructions, task location, skill index, plugin guides | system block 2, breakpoint | Yes across turns; changes when instructions, skills, or plugins change |
| Not connected / needs connect | system, after the breakpoint | No |
| Plugin context: shared memory, own memory, files, Google accounts, crew brief, web note, Mac shell, context index | system, after the breakpoint | No |
| Prior messages | `messages`, breakpoint on the message before the latest | Yes once written |
| Latest user message: clock, job notes, reply quote, viewing, the owner's text | `messages`, after the breakpoint | No. The clock is `<context>Current time: …</context>` |
| Coding skill body | not in the prompt until `skill` loads it | On demand (~676 tokens) |
| Guide skill body | same | On demand |

Memory is the OptMem wake: recent lines verbatim, older ranges as one-line `#a-b` summaries once `memory_nap` has run. A due compression is appended to the wake. The context index (Dev mode, off by default) replaces inlined files with one line per item, capped near 2,000 tokens. Long tool results spill at `spillChars` (balanced default 25,000 characters) and come back through `output_read`.

History is the session transcript. Anthropic also gets context editing (`clear_tool_uses` past 120k input tokens, keep the last 6 tool results, clear at least 20k) and compaction (`compact_20260112`) when those settings are on. Both are provider betas, not a local rewrite of the transcript. OpenAI and Fireworks do not get those betas or `cache_control`.

A resume summary and open todos are stored per chat (`rollMemo`) and injected only after a restart or a 30 minute gap, inside the user message, not the system prefix.

## Token table

| Part | Before | After |
| --- | ---: | ---: |
| Cached prefix, all plugins | 9,079 | 8,370 |
| Cached prefix, typical bot | 7,245 | 7,005 |
| Product prompt | 1,707 | 1,752 |
| Persona, all plugins | 1,883 | 1,861 |
| Eager tool schemas, all plugins | 5,425 | 4,695 |
| Eager tool schemas, typical bot | 4,035 | 3,773 |
| `execute` (code mode stubs) | 1,221 | 774 |
| `todo_write` | 426 | 307 |
| `task` | 420 | 330 |
| `cursor_run` | 220 | 181 |
| `ask_owner` | 351 | 351 |
| Coding skill body, when loaded | 676 | 676 |
| Clock line | 30 | 30 |
| Shared memory, 20 raw lines | 1,709 | 1,725 |
| Own memory, 40 raw lines | 3,150 | 3,166 |

The cached prefix is system through the persona breakpoint plus tools through the tool breakpoint. Memory sits after that breakpoint, so the nap sentence does not move the prefix. It does add about 16 tokens to each wake that still has a compression due.

A typical turn's uncached tail is the clock, the new user text, and whatever memory and file context the Bot has. With the sample above that volatile system tail is about 4,900 tokens before any chat history. History grows with the transcript until compaction or context editing.

## Findings

**Cache order was already static-then-volatile for system and tools.** The product prompt and persona are the cached system prefix. Connection state and memory are after it. The clock is in the user message. What was missing was a breakpoint on prior messages, so each new turn re-sent the whole history as if it were new. The latest user message, which starts with the clock, now sits after a breakpoint on the previous message.

**Duplication.** `cursor_run` rules were in the product prompt, the Cursor guide, and the tool schema. `todo_write` and `task` repeated the product prompt inside the schema. Code mode copied a TypeScript stub for every hot tool into the `execute` description, up to 6,000 characters. The product prompt still holds the rules (tests pin those sentences). The guide and the schemas now point at that text. Code-mode stubs stop at 1,800 characters; `tools.search` covers the rest.

**Contradictions.** The product prompt said to offer a routine and wait, while a clear reminder, daily job, or watch is created before the turn and the model is told not to ask again. The prompt now says both: create the clear ones, offer only when it is unsure. The context index used an em dash in every line while the prompt forbids em dashes in replies. Index lines use a hyphen. Property `description` fields longer than 200 characters are cut at a sentence boundary. `additionalProperties: false` stays on strict tools and is omitted on the others, because only strict mode requires it.

**Summaries.** The chat resume kept the last eight `user → assistant` lines, including "On it." and "Let me…". It now drops narration and bare acks, keeps an open ask until a result replaces it, and dedupes. Memory naps already say to keep lasting effect and invent nothing; they now also prefer names, preferences, and decisions over one-off status. Index fallbacks skip YAML frontmatter and fenced code before taking the first line. Model summaries for the index are unchanged and still cached by content hash.

**Coding skill versus `/tmp/coding-skill.md`.** `docs/skills/coding/SKILL.md` covers that spec and adds the Boathouse binding: call `cursor_run` instead of driving `cursor-agent` yourself, let the job supervisor register the pid, and check in only on a state change. Nothing from the temp spec was missing. The full skill is not in the always-on prompt; loading it costs about 676 tokens. The product prompt keeps the short `cursor_run` safety lines so they apply even before the skill is loaded.

**Feel spec versus the prompt.** Reply first, sparse updates, verify before done, preferences, drafts, interrupts, fabrication, attachments, and the danger list were already in the product prompt. Three lines were thin: clickable `ask_owner` options (the tool already posts a card), a Confirmed memory as the pair of a Correction, and auto-creating a clear routine instead of always asking. Those are in the prompt now. Thumbs, the danger matcher, and routine creation stay in code (`feel.ts`, the routines plugin), not a second copy of the rules.

**Left alone.** `ask_owner` is still about 351 tokens; the card rules are not repeated elsewhere. Memory and docs guides still differ from the one-line product mentions, because they name parameters the prompt does not. Compaction thresholds did not change. Inlining small files when the context index is off is still the default and can dwarf the prefix; turn the index on when a Bot has a lot of files.
