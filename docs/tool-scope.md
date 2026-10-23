# Tool scope and prompt cache

A turn sends a small, stable tool list. The cached prefix (everything up to the `cache_control` breakpoint) does not change when the clock, memory, or a loaded namespace changes.

## What is always sent

Hot tools (the ones a plugin lists in `hot`) and server tools such as web search. On Anthropic, when the Bot has more than 15 tools and tool search is `auto`, the request also includes one small `load_tools` tool. Its description lists namespace ids and does not change as tools are loaded.

Cold tool schemas are not in that request. Tool search set to `native` keeps Anthropic's deferred tool search. `off` sends every tool. Other providers keep the local `tool_search` tool.

## Loading a namespace

`load_tools { namespace }` marks that plugin's tools loaded for the rest of the session. They are appended after the cache breakpoint, in load order, so the prefix bytes stay the same.

If the owner's message names a namespace (plugin id, plugin name, or tool name, as a whole word of at least 3 letters), that namespace is appended the same way for that turn. It is not written into the saved loaded list.

A tool that is enabled but not in the request can still run if the model names it. The schema is what `load_tools` and intent add.

## What stays out of the prefix

The system breakpoint is on the persona block. Connection state and plugin context (memory, files, the context index) come after it. The current time is in the user message (`<context>`), not the system prompt. `cachePrefix` in `snapshot.ts` is the bytes up to those breakpoints; a test checks it is identical across two turns.

Anthropic gets `cache_control: { type: 'ephemeral' }` on that prefix. OpenAI gets `prompt_cache_key: "boathouse"` so repeats of the same prefix can hit its prompt cache. The tool breakpoint stays on the last always-on tool.

## Code mode

Code mode is on for new Bots (`loop.codeMode`, default true, and the code plugin is default-enabled). A program's `Promise.all` of tool calls runs together, at most 8 at a time (`maxParallel`). Each call uses the same approval path as a direct call. A subagent's `tools` grant is the only set the program can call; with no grant it gets no terminal tools.
