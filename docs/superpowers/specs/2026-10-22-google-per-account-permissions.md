# Google Workspace: per-account permissions

Nate connects several Google accounts. Today every account gets one fixed scope set (`SCOPES` in
`plugins/google/client.ts`: gmail.modify, calendar, tasks, drive.readonly, drive.file, documents, spreadsheets)
and every allowed Bot can do everything with it. This adds a per-account, per-service access level and a
per-account Bot list, enforced on the server.

## Services and levels

Contacts is not integrated, so there are three services. Docs and Sheets ride with Drive, Tasks with Calendar.

| Service | Tools | Levels offered |
|---|---|---|
| Gmail | gmail_search, gmail_read, gmail_attachment / gmail_draft, gmail_modify / gmail_send | Off, Read, Read+draft, Full |
| Calendar (+Tasks) | calendar_events, calendar_freebusy, tasks_list / calendar_create, calendar_update, calendar_rsvp, calendar_delete, tasks_create, tasks_update, tasks_complete | Off, Read, Full |
| Drive (+Docs, Sheets) | drive_search, drive_read, docs_read, sheets_read / docs_create, docs_append, sheets_create, sheets_write | Off, Read, Full |

`Level = 'off' | 'read' | 'draft' | 'full'`, ordered. Each tool declares `{ service, level }` (the minimum it
needs) in one table in `tools.ts`. Gmail `draft` covers drafts and label changes (archive, mark read, star),
and `full` adds sending. Calendar and Drive have no draft step: a calendar write sends invites, and Drive has no
delete tool.

## Scopes per level

Always: `openid`, `userinfo.email`.

| Service | read | draft | full |
|---|---|---|---|
| Gmail | gmail.readonly | gmail.modify | gmail.modify |
| Calendar | calendar.readonly, tasks.readonly | n/a | calendar, tasks |
| Drive | drive.readonly | n/a | drive.readonly, drive.file, documents, spreadsheets |

Google has no scope that allows drafts but not sending (gmail.compose and gmail.modify both allow send), so
Read+draft vs Full for Gmail is enforced only by the tool gate. The UI says this.

- **Incremental auth:** `startAuth` requests `scopesFor(perms)` with `include_granted_scopes=true`. A new
  account's sign-in requests the Read scopes. The token response's `scope` field is stored on the account as
  `granted: string[]`.
- **Upgrade:** when you raise a level past what has been granted, the new level is saved and the account shows
  "Grant access in Google". That button reruns sign-in for this account (login_hint) with the larger scope set.
  Until you finish it, tool calls at that level fail with a message telling you to grant access.
- **Downgrade:** takes effect at once in the tool gate, which means Boathouse stops using the broader scopes.
  Google cannot revoke single scopes from a grant, so the token keeps them until the account is removed or
  signed in again. The row shows a hint for this; we don't revoke automatically.

## Data and migration

`Account` gains `perms?: { gmail: Level; calendar: Level; drive: Level }` and `granted?: string[]`.

- **New account:** `perms` is Read for all three. `granted` comes from the token response.
- **Signing in again with an existing account:** keeps `perms` and refreshes `granted`.
- **Migration** (`migrate` in `index.ts`, idempotent): a row with no `perms` gets its current effective access,
  which is Gmail Full, Calendar Full, Drive Full. A row with no `granted` gets the legacy `SCOPES`. Nothing
  existing breaks.

Bots per account reuse `google_bot_prefs` (per Bot `allowed: string[] | null`). The new route
`PUT /api/apps/google/accounts/:id/bots { bots: string[] }` rewrites each Bot's `allowed` list so that only
the listed Bots include this account:
- A Bot that is listed and has `allowed: null` stays null.
- A Bot that is not listed and has `allowed: null` becomes "all accounts except this one".
- If a Bot loses its default account, its default is cleared.

There's no new collection.

## Enforcement (server)

- **Tool gate:** in `withAccount` (`tools.ts`), after resolving the account (normal pick, trusted card click,
  or owner From-override), `assertAllowed(account, tool)` throws a tool error when `perms[service] < level`.
  The error looks like `Google account a@x.com allows Read for Gmail; the owner can change it in Apps → Google
  Workspace.` It also throws when the scopes that level needs are missing from `granted`, with the message
  "grant access" in Apps. `summary` and `review` hit the same error, so the owner is never asked to approve a
  call that would be refused.
- **`account: "all"`:** accounts that don't allow at least Read for the service are skipped and listed in
  `errors`.
- **The `g()` chokepoint** in `client.ts` is the backstop for non-tool callers: widgets, the outbox, and the
  Gmail trigger.
  - A request to a service whose level is `off` for that account is refused.
  - A Gmail `messages/send` request needs `full`.
  - The outbox re-checks this when a held send fires. If you downgraded during the hold, the send fails into
    the existing outbox error path.
  - The Gmail trigger skips accounts with Gmail Off.
- **Bot context block:** lists each account's levels, for example
  `- a@x.com [default] (Gmail: read+draft, Calendar: full, Drive: off)`, so the Bot doesn't try calls that
  will be refused.
- **Confirmation:** gmail_send, calendar_create and calendar_rsvp are already OUTBOUND (they always ask).
  calendar_delete gets `destructive: () => true`. gmail_modify is destructive when `add` contains TRASH or
  SPAM. Both therefore always go through the existing approval card.

## UI (Settings → Apps → Google Workspace)

Each account row gets:
- An Access section with one `<select>` per service, offering only that service's levels.
- A note under Gmail: "Read+draft cannot send; Google's grant still allows sending, Boathouse blocks it."
- A "Grant access in Google" button when the levels need scopes that aren't granted.
- A multi-select of Bots that may use this account.

Saving uses `PATCH /api/apps/google/accounts/:id { perms }` and the new bots route. The DTO adds `perms` and
`needsGrant: boolean`.

## Tests (server, Node 20)

- **Gate:** each level allows and refuses the right tools; `all` skips Off accounts; a trusted click and the
  From-override are gated too; missing `granted` gives the grant-access error.
- **calendar_delete and gmail_modify(TRASH)** report `destructive`.
- **`g()` backstop:** refuses Off services and refuses send below Full.
- **Migration:** legacy rows get Full/Full/Full and the legacy granted list; it's idempotent; a new
  sign-in gets Read; signing in again keeps `perms`.
- **`scopesFor`:** returns the right sets, and `startAuth` sends them plus `include_granted_scopes`.
- **Bots route:** null-allowed Bots are rewritten correctly and the default is cleared.

## Out of scope

- Contacts.
- Shrinking the Google grant automatically on downgrade (revoke and sign in again).
- Per-Bot levels. Levels are per account, and Bots are only allowed or not allowed.
