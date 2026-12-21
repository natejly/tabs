# INT-3a: the integrations catalog plugin

Stacked on feat/int-2-tool-risk (INT-1 and INT-2 are not in build yet).

## What changed and why
- New hidden plugin `plugins/integrations`: a strict schema, `catalog.json` with the release 1 services, and `GET /api/integrations` (the catalog merged with what is connected). Data only: no connect step, placeholder or UI (INT-3b, INT-5a).
- Release 1: Notion, Linear (full and read-only), Sentry, Airtable (OAuth, DCR); Context7, DeepWiki (no sign-in); Slack (bring your own app); stubs with a blocker and no endpoint for Atlassian, Figma, Microsoft 365, Asana, HubSpot. All labelled unverified; tool tables empty; `trustReadOnlyHints` false.
- Schema: each entry is validated alone and a bad one is dropped with a logged reason. Public https URL rule, variants stay on the entry's own host, unknown keys rejected, credential-shaped strings rejected, duplicate ids and built-in plugin ids dropped.
- Recommended: Linear, Atlassian, Notion and Sentry rows removed (D4); `hasMcp` also matches by integration id. Stored servers and tokens are untouched.
- Two stale comments fixed (Recommended header; the connect route is owner-only).
- Protocol: `IntegrationItem`, `IntegrationsResponse` (additive).

Findings: INT-3-1, 3-2, 3-4, 3-6, 3-7 fixed; 3-3 and 3-5 are 3b; 3-8 refuted as a removal.

## Tests
schema.test.ts, index.test.ts, resolve.test.ts: 36 pass. `git checkout 44c47b35b -- recommended/catalog.ts recommended/resolve.ts` fails the two new Recommended tests. Typecheck clean. `pnpm test:scoped --no-e2e`: only the 7 known baseline server failures.

## What the owner will notice
An owner who has not connected Notion, Linear or Sentry no longer sees a pasted-token suggestion for them until Settings > Integrations (INT-5a) has a card; Add a custom server still works. A paired device sees service names and state but not endpoints or scopes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
