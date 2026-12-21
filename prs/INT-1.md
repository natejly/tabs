# INT-1: two generic registry hooks

Two generic hooks in the plugin registry, one commit each. No integration or MCP service name is added to registry.ts. No behaviour change for any plugin that sets neither field (none does today).

## What changed

1. **readOnly MCP tools default to Allow** (INT-1-1). `defaultPolicy` gives Ask for outbound tools, and for an `mcp` plugin's tool unless the tool is marked `readOnly`. Other providers are unchanged. Owner overrides still win, and the Apps PUT still stores only differences from the default.
2. **`autoEnable?: false` manifest flag** (INT-1-2). `register()` and `syncInstalled()` do not turn such an app on for every Bot (the id still enters the seen set). `defaultOn()` and `defaultIds()` change together, so new Bots do not get it either, unless `defaultEnabled: true` (then it is a default for new Bots only).

INT-1-3 (the audit's claim that a new server is off for every Bot) is refuted: the registry already enables it for all Bots; the new flag is what changes that.

## Tests

packages/server/src/plugins/registry-hooks.test.ts (6 tests, all pass). Each fails without its fix: hook 1 tests 1 and 3 fail on the parent's registry.ts; hook 2 tests 4 to 6 fail on the parent's registry.ts and types.ts. Server typecheck passes. Plugin tests keep the 3 failures that exist on build.

## Owner-visible behaviour

None on merge. INT-2 is the first producer of `readOnly` MCP tools.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
