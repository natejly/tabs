# Approval integrity (2026-10-29)

Branch `harden/approvals`. This change makes sure an approval click authorizes exactly the action its card showed, only once, while the card is still current, and never for another Bot.

## Findings (before this change)

| # | Finding | Severity | Status |
|---|---------|----------|--------|
| F1 | `POST /api/approvals/:id/resolve` took only an id. A stale, tampered or misrendered client could approve whatever was pending under that id, with nothing proving which card the owner saw. | High | Fixed: the client echoes `actionHash`. A missing hash gets 400 and a mismatch gets 409. |
| F2 | Nothing checked the input between approval and run. If the gated `input` object was mutated while the card waited, the changed call ran under the old approval. | High | Fixed: `resolve()` and `gate()` both re-hash the live input. A changed request is denied with "The request changed after it was shown, so it did not run." |
| F3 | An "Always" click went through before any integrity check. A changed request could still leave a standing grant or chat rule behind, and the sweep could approve mutated sibling cards. | Medium | Fixed: the mutation check runs before grant/rule, and the sweep skips cards whose input no longer matches. |
| F4 | Cards from owner turns never expired. A card days old could still be approved, and expiry used `setTimeout`, which stalls while a Mac sleeps. | Medium | Fixed: every card expires (owner turns after 1 h, unattended after 10 min, Touch ID after 2 min). `resolve()` checks the clock first and returns 410 with a clear Expired state. |
| F5 | "Make rule" added `ruleFor()` built from only the first 3 params, which is wider than the card, and the card never showed the rule text. | Medium | Fixed: the rule uses every top-level primitive param, is stored on the card as `rule`, is shown before the click, and needs the hash. |
| F6 | Two gate callers showed text on the card that the gated input did not contain: `vault_request` (`note`) and agents exchange `confirmRoute` (`detail`). | Low | Fixed: those fields are now part of the gated, hashed input. |
| F7 | `vault_use` detail mentions `turn.tainted`, which is not part of the input. | Info | Accepted: it is a warning that only makes the card stricter, never an action field. |

Replay was already blocked (waiters are single-use and cleared on finish; a restart denies everything pending). This change adds tests that pin that behaviour.

## Design

- **`actionHash`** = sha256 of the canonical JSON (keys sorted recursively, `undefined` dropped) of `{ v: 1, tool, surface, bot, chat: "<transcriptAgentId>:<sessionId>", input }`. `input` is the normalized input that will run (after the tool's `prepare`), the same object the card's summary, detail and presentation are built from. The server computes it once in `Approvals.gate()` and stores it on the approval entry, the approval record, the in-memory waiter, the inbox item, `GET /api/approvals` rows and the audit rows.
- **Approve**: `resolve(id, resolution, proof?, edits?, expect)` runs these checks in order:
  1. Not pending: return 404 (this is replay).
  2. Past `expiresAt`: settle the card as `expired` and return 410.
  3. `expect` differs from the card's hash: return 409. Nothing settles.
  4. The live input no longer matches the card's hash: deny with `CHANGED_REASON` and return 409.
  5. Only then do edits, Touch ID, grants and chat rules apply.

  `gate()` re-hashes once more right before returning ok, which also covers cards approved by a sweep.
- **Edits**: the client sends the hash of the card it saw. The edited input is re-validated as before, and the audit row records `actionHash` (shown) and `approvedHash` (what ran).
- **Server-internal resolvers** (vault save, Claude Code skip/widget, inbox inline) are trusted code. The inbox passes the hash it stored on the item, and the others resolve the waiter they hold.
- **Always**:
  - "Always allow" grants exactly `toolName` to exactly `botId`.
  - "Always approve in this chat" adds exactly the `chatScope` the card showed, keyed by chat and Bot.
  - Neither sweeps cards of another Bot or cards whose input changed.

## Clients

- **Desktop**:
  - `ApprovalCardView`, the coding-session banner and Touch ID (main process, preload, IPC) all send the hash.
  - A 409 shows "This card is out of date. Reopen it to see what will run." and a 410 shows the expired line.
  - Owner-turn cards show the countdown only in their last 5 minutes.
  - "Make rule" shows "Rule to add: …".
  - The Settings › Waiting list goes through inbox actions, where the server checks the hash it stored.
- **Side panel (extension)**:
  - Rows carry `actionHash`, and resolve sends it.
  - Past `expiresAt` the row reads Expired.
  - A card with no hash (made before the upgrade) offers no buttons and says to reopen it in the app.
- **iOS**:
  - `ResolveApprovalRequest` and `MakeRuleRequest` carry the hash.
  - A card with no hash offers no buttons.
  - 409/410 map to the same messages.
  - Every pending card past `expiresAt` reads expired.
- **Web**: the browser UI is the desktop renderer, so it is covered by the desktop changes.

## Tests

New tests are in `packages/server/src/approvals-integrity.test.ts`:
- Canonical hashing.
- Tampered args (409).
- Input mutated while waiting, for both plain approve and "always".
- Replay (HTTP 404, inbox 409, after a restart).
- The inbox hash check.
- Expiry with a stalled timer (410).
- Cross-Bot reuse: hash, grant sweep, chat rule.
- "Always" scope and `makeRule`.
- The edit audit hashes.
- The sweep skipping a mutated card.

Client tests are in:
- `packages/desktop/src/test/approvalCard.test.ts` (clock gating, Expired, rule line, 409/410 text).
- `packages/desktop/src/test/touchid.test.ts` (the hash is posted).
- `clients/browser-extension/panel-core.test.mjs`.
- The iOS BoathouseKit tests (`ApprovalButtonsTests`, `SendPromptBodyTests`, `ProtocolFixtureTests`).

## Known limits

- **Breaking API change:** clients that are not upgraded, such as an old iOS build, get 400 on resolve until they update.
- Pending approvals live in memory, so a restart still denies everything pending, as before.
- None of this has been checked by hand yet in Electron or on a device.
