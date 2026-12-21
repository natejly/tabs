# P117 Secret providers (1Password) and secret references

Branch feat/parity-p117 (first pass; no earlier PR existed).

## Rows built
- settings-misc-30 Secret providers: Settings > Safety > Secret providers lists named 1Password accounts (plugins/secrets: providers.ts, routes under /api/secrets/providers, owner only). Modes: 1Password app on this Mac (op CLI, optional account shorthand, sign-in address or id), service account (token sealed, passed as OP_SERVICE_ACCOUNT_TOKEN), Connect server (OP_CONNECT_HOST + sealed OP_CONNECT_TOKEN). Reads time out at 45 s. Removing a provider clears the fields that read from it (engine launch variables, usage source keys, MCP bearer tokens); vault entries keep their pointer and fail with "provider does not exist".
- settings-misc-31 Secret references in credential fields: `{{secret:<provider>:op://vault/item/field}}`, read when needed, never stored. Shared SecretSourceInput (Value or provider plus reference, Check button that resolves once and returns only ok and length) on: engine launch variables, usage source key, MCP bearer token, vault 1Password links (account select). Resolved at use in enginelaunch (warmLaunch before the sync launch; status polls skip references), usage sources, MCP servers, web search key.

## Left out
None.

## Settings added
Registry row safety.secret-providers (no server setting; providers are a collection `secret_providers`, empty by default, so nothing is on until the owner adds one).

## Notes for QA
- Unverified against real 1Password: built against a fake op (deps.op seam, unit test providers.test.ts).
- launchOf stays sync; Claude Code spawn re-enters once after warmLaunch when a reference is present. Codex, Grok and Cursor use launchOfAsync.
- Typecheck: protocol, server, desktop add no errors (remaining ones are in audit-1219/baseline).
- Check: add a provider, set a launch variable to a reference, Check button, start a session, remove the provider and see the variable blank.
- T3 fields with no Tabs counterpart typed by the owner (source control tokens, text generator keys, cloud speech keys, device host tokens) are covered by the nearest Tabs credential fields above.
