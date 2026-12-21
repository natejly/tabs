# INT-5a: Settings > Integrations (nav, registry rows, card grid, Connect dialog)

Stacked on feat/int-4-oauth-life (INT-1 to INT-4 are not in build yet). Targets build once they merge.

## What changed and why
- **New Settings page "Integrations"** in the Connections group, right after Connections (`lib/nav.ts`, `settingsNames.ts`, palette, `Settings.tsx`). Registry rows `integrations.list` and `integrations.add-server` (Mac only; iOS is INT-8). The old "integrations" search word moved from `apps.list` to the new row.
- **Card grid** (`pages/Integrations.tsx`, `components/apps/IntegrationCard.tsx`, pure helpers in `lib/integrations.ts`): grouped Work, Developer, Data; status pill; Unverified badge; account label. Eight card states: not connected, connecting, connected, sign in again, review changes, cannot reach (with the reason in words and Retry), set up with your own app (Slack), not available yet (shows the blocker).
- **Connect dialog** (`ConnectIntegrationDialog.tsx`): Access select (Linear variants), bring-your-own-app guide (redirect addresses, manifest, vendor page link, client ID and secret), sign in on the entry's pinned ports, review with a class badge on each tool (Read, Change, Always asks) and the scopes, Add. Done step says plainly the connection is Off for Bots until turned on (INT-6 adds the choice).
- **In-place card (stub)** (`IntegrationStub.tsx`): status, sign in again, retry, disconnect with its two wordings, docs link. A changed-tools card opens the existing Apps detail (accept flow reused). INT-5b replaces the stub.
- **Deep link fix**: `settings:integrations/<id>` (emitted by the server's Connect card and lapse notice) opened nothing; now it opens the page and the card, and starts the Connect dialog when the entry is connectable and not connected.
- **INT-5-2**: Context7 and DeepWiki in Recommended now open their Integrations card (`navigate`), not the generic Add dialog. They count as done once a server tagged with the id is stored (old records are still matched by address).
- **Server (plugin only)**: the catalog connect review adds `class` per tool and `scopes`; additive, the generic dialog ignores them. `servers.ts` untouched.
- Small move: `Card` now lives in `components/apps/AppCard.tsx` (re-exported from `pages/Apps.tsx`) so a unit test can import it without the page.

## Findings
INT-5-1, INT-5-2 (INT-5-3 is 5b).

## Tests
- desktop: `integrationsCard.test.ts` (8 states, pills, one action, no nested button, badge, no secret in markup, grouping), `integrationsNav.test.ts` (target forms, bad ids, registry rows, search words), `connectIntegration.test.ts` (variant in every call, no client id or secret unless bring-your-own and then in `start` only, listen ports, approve hash and ticket, failure and busy port, no-sign-in entry, sign in again).
- server: `integrations/connect.test.ts` (review classes and scopes, additive), `recommended/resolve.test.ts` (Context7 and DeepWiki navigate and done).
- Updated on purpose: settingsFreeze, nav (incl. iOS Parity list: integrations is desktop-only until INT-8), seamless, settingsRegistry FILE_PAGES, protocol settings-registry counts, e2e registry snapshot, e2e settingsNav labels.
- Failure proofs and commands: audit-1219/qa/fix-INT-5a.md "Round 1".

## Behaviour the owner will notice
- A new Settings tab "Integrations"; Connect for Notion, Linear, Sentry, Airtable, Context7, DeepWiki, Slack (own app) from one place. New connections are Off for every Bot.
- Clicking Connect on Context7 or DeepWiki under Recommended opens the Integrations page.
- All catalog entries stay "Unverified" until the owner's manual sign-in check (D13).

## Round 2 (review INT-5a-1)
- Slack own-app dialog: steps are a plain numbered list (`.byo-steps`), the Client ID and secret come before the redirect addresses and manifest, and a hint says why Sign in is off. At 760x480 the modal body scrolls (the Client ID label peeks at the fold); at 900x600 and larger the fields are in view.
- Try again after a bring-your-own failure: offered only once the secret is retyped (`canRetrySignIn`), so no empty-secret `start` and no stray loopback listener. Test in `connectIntegration.test.ts`.
- `e2e/pr/feat-int-5a-ui.spec.ts`: drives every state with the integrations routes stubbed in the renderer.

## Screenshots (round 2; small-dark 900x600 and large-light 1600x1000, each in its own folder)
Under `audit-1219/shots/INT-5a-r2/{small-dark,large-light}/`: 1-grid (available, connected, needs sign-in, cannot reach, review changes, not available, vendor app), 2-grid-error-banner, 3-stub-connected, 4-stub-needs-signin, 5-stub-unreachable, 6-detail-review-changes, 7-dialog-linear, 8-dialog-review, 9-dialog-done, 10-dialog-slack, 11-dialog-slack-filled, 12-dialog-slack-error-no-retry, 13-dialog-slack-error-retry, 14-grid-increase-contrast, 15-grid-reduce-transparency (both set by the same root classes the main process sets), 16-grid-760x480, 17-dialog-slack-760x480.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
