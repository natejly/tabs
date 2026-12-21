## P76 Webhook hardening (rest of the package)

First pass (#1592) built hook config, HMAC (hex, fixed prefix), basic filters, 1 h dedupe, coalescing joined text, 30-entry log. This pass brings each row up to the T3 evidence.

**Built in this pass:**
- automation-20: `{{query.x}}`, `{{body}}`, `{{request}}` slots; every value is wrapped in a per-render `<webhook-data-NONCE>` tag, cut to 2000 chars, and has `$`, `@` and line-leading `/` neutralized (zero-width space) so a payload cannot invoke skills or commands. Auth/signature headers are never readable by templates or filters.
- automation-21: HMAC encoding hex/base64 with an explicit prefix (GitHub preset in the editor); filter ops eq/ne/contains/startsWith/in/exists, `[]` array wildcard, max 16; dedupe window 7 days (1000 keys); coalescing 10-3600 s with an optional per-key path, run once with the latest payload; per-routine limit 60/min; up to 20 queued deliveries per webhook routine; held-delivery replay (`POST /api/routines/webhook/replay`, owner only, off unless `holdWebhooks`) with per-routine "skip older than" producing `expired`.
- automation-22: log keeps 50 (at most 20 duplicate/filtered), bodies to 64 KB (secrets redacted), signature result, query, rendered prompt; outcomes accepted, duplicate, coalesced, rejected_signature, filtered, rate_limited, expired, disabled, dispatch_failed. Desktop: "Settings" and "Deliveries" dialogs on the webhook row (shared Dialog/Field/Select primitives).
- remote-devices-08 (host side): the replay route, expiry and setting above.

**Left out:**
- remote-devices-08 (the relay service itself that buffers requests while the Mac is off): reason 3, no outside service exists here and Tabs ships none; the host-side replay path is built, off by default and labelled unverified.

**Settings added:** `holdWebhooks` (Advanced, "Replay held webhooks"), default off, owner-only.

**Tests changed on purpose:** hookrules.test.ts render and prompt assertions now expect tagged values; delivery outcome names changed. routeclass.test.ts now classifies the config and replay routes (the first pass missed config).

**QA later:** a real signed GitHub delivery; coalescing timer under a real run; log never shows secrets; the two dialogs in the desktop; replay with a real relay.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
