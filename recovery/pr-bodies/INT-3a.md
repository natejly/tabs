INT-3a: the integrations catalog plugin

## Summary

- New hidden plugin `plugins/integrations`: a strict schema, `catalog.json` with the release 1 services, and `GET /api/integrations`, which returns the catalog merged with what is connected. It is data only: no connect step, no placeholder card and no UI yet. Those are INT-3b and INT-5a.
- Release 1 catalog:
  - sign-in with OAuth (dynamic client registration): Notion, Linear (full and read-only), Sentry, Airtable;
  - no sign-in needed: Context7, DeepWiki;
  - bring your own app: Slack;
  - listed with a blocker and no endpoint: Atlassian, Figma, Microsoft 365, Asana, HubSpot.
  All are labelled unverified; tool tables are empty and `trustReadOnlyHints` is false.
- Schema: each entry is validated alone, and a bad one is dropped with a logged reason. URLs must be public https; variants stay on the entry's own host; unknown keys and credential-shaped strings are rejected; duplicate ids and ids of built-in plugins are dropped. Review 2 added trailing-dot hosts, `.lan` and `.home.arpa`, and `__proto__` tool keys.
- Recommended: the Linear, Atlassian, Notion and Sentry pasted-token rows are removed (decision D4), and `hasMcp` also matches by integration id. Stored servers and tokens are untouched.
- Two stale comments are fixed (the Recommended header; the connect route is owner-only).
- Protocol: `IntegrationItem` and `IntegrationsResponse` (additive).
- Findings: INT-3-1, 3-2, 3-4, 3-6 and 3-7 fixed; 3-3 and 3-5 belong to INT-3b; 3-8 was refuted as a removal.

## What the owner will notice

- Nothing new to click yet: Settings > Integrations (INT-5a) does not exist until later. What changes is Recommended: an owner who has not connected Notion, Linear or Sentry no longer sees a pasted-token suggestion for them. Add a custom server still works.
- The owner's own app gets the full catalog entry (host, path, sign-in kind, tool counts). A paired device or other principal sees service names and state, but not endpoints or scopes.

## Tests

- `schema.test.ts`, `index.test.ts` and `resolve.test.ts`: 37 pass, 0 fail (review 2).
- Failure proof: with `schema.ts` and `index.ts` at the round 1 commit 3 tests fail (25 pass); with `recommended/catalog.ts` and `resolve.ts` at the parent, the two new Recommended tests fail.
- `tsc --noEmit` (server) exits 0; `pnpm test:scoped --no-e2e`: 102 pass, 0 fail.

## Review

- `audit-1219/qa/reviews/INT-3a-1.md` (round 1, changes: a trailing-dot host skipped the public-host rule) and `INT-3a-2.md` (round 2, pass, no blocking items).
- The passing verdict covers 89e9a77c9. The branch head `origin/feat/int-3a-catalog` is 89e9a77c9, so it equals the reviewed head.

## Notes

- INT-1 and INT-2 are already in build, so this branch carries only its own two commits.
- Order: INT-3a lands first. INT-3b contains INT-3a, and TAB-3 is stacked on INT-3b.
- Minor items left: Slack `needs` beats `connected`; the secret scan is a heuristic and misses `password=...` text; the connect-time public-host check is INT-3b's job.
- The main session tests this head merged on build and lands it as a merge commit pinned to the reviewed head.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
