# P116 Reset credits and external quota sources (full)

Branch feat/parity-p116, built from origin/build d56300b39. No earlier PR existed for this package.

## Rows built
- providers-56 Redeem reset credits: Usage > Limits shows banked Claude and Codex resets with a confirmed "Use reset"; the four outcomes (reset, nothing to reset, no credit, already redeemed) are reported. Codex reads and redeems through `account/rateLimits/read` and `account/rateLimitResetCredit/consume` on a short-lived app-server. Claude reads the `cedar_ember` block and claims with a request id. Redemptions are serialized per account and keep one idempotency key until an outcome or a settled failure.
- providers-60 HTTP quota source: "Add source" polls a user-hosted GET endpoint (optional bearer, sealed with the data-root key, never listed), strict `{version:1,accounts:[...]}` format, 1 MiB and 15 s caps, no redirects. `providerInstanceId` or the source's engine-account select binds the windows to an engine account; the coding session Details card shows them ("Plan limits").
- settings-misc-38 External quota sources: a CLIProxyAPI-style hub (management key, sealed) pools Codex, Claude and Grok logins under Limits, lists logins it cannot read, reads Codex credits and redeems them through the hub (stable UUIDv5-style request id, then clears the hub cooldown, with a warning if that fails). The same account from two sources counts once.

## Left out
None.

## Settings (registry rows, Models > Usage)
- usageSources.enabled (usage.sources), default false: outside quota sources; nothing is fetched while off.
- usageSources.resetCredits (usage.reset-credits), default false: banked resets and Use reset; the Claude path reads the CLI's `.credentials.json` only when on. On macOS Keychain logins Claude resets are unavailable (T3 states the same limit).
- Both are trust fields: a paired device cannot change them (http.ts guard). All routes are owner-only.

## Labelled unverified
Everything is built and tested against fakes (fake HTTP server, fake hub, fake Codex app-server, fake Claude endpoint). No real hub, Anthropic or ChatGPT endpoint was called. Limits and Settings say "Unverified".

## QA should check later
- Real Codex: Limits with Use reset on a plan that has banked credits (the app-server field names come from T3's generated schema).
- Real CLIProxyAPI hub: auth-files, api-call proxying, reset-quota.
- Claude on Linux with a file login; macOS shows the Keychain note.
- Settings > Models > Usage: both switches, Add source dialog (Test, bind to engine account), Remove confirm; Details card for a session on a bound account.
- Registry count assertions changed on purpose (308 to 310, 240 to 242).

## Notes
Typecheck: protocol clean; server and desktop only show errors already on origin/build (cli-chat/client.test.ts, ModelSelect.tsx). coreimports.test.ts fails on origin/build already.
