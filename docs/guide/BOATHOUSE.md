# Boathouse guide

Sections are written by feature; each one stands on its own.

## Context and tool search

Every prompt a Bot sends is made of the persona, the tool list, the Bot's memory and its files. Tweaker mode > Settings > Context controls how much of each goes in.

- **Presets.** Lean (small, cheap prompts), Balanced (the default) and Generous (remembers more, costs more per turn). Changing any field makes the preset Custom.
- **Fields.** Own memory at wake and shared memory at wake (lines shown at the start of each turn), Files shown inline (token budget), Long tool output (results over this size are shortened; the Bot can read the rest), Clear old tool results at / Keep latest / Clear at least (Anthropic models only), Compaction (Anthropic only), Heartbeat memory (past exchanges a heartbeat check remembers) and Tool search.
- **Tool search.** With many tools, a Bot is sent only the common ones plus a `tool_search` tool. It searches the rest by keyword; matches are loaded for the rest of that conversation. Automatic picks Anthropic's built-in search for Claude models and the local search for OpenAI and Fireworks models. Native only applies to Anthropic, Local only to the other providers, Off sends every tool.
- **Per Bot.** Open a Bot in Tweaker mode, Context tab, and turn on custom context. Only the fields that differ from Settings are saved; turn it off to follow Settings again.
- **Preview.** The page shows the estimated size of the prompt (system, tools, memory, files) as you change values. It does not include the conversation itself.
- **Limits.** The server rejects values outside each field's range, so the dropdowns only offer safe values.
