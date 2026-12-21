# Check of design/integrations.md (2026-12-20)

**Verdict: changes.** The code claims I opened hold. The design misses an upgrade path for owners who already have MCP servers, and two packages are too large for one review.

## What I confirmed (read in CODE, read-only)
- `register()` calls `enableForAll` for any installable plugin the first time it is seen (registry.ts:135-140). `installable` is any non-hidden plugin with a `connection` (registry.ts:66). `manifestFor` sets `connection` and `defaultEnabled: false` (servers.ts:439). So the audit's "a new server is off for every Bot" is wrong and the design's correction is right.
- `defaultPolicy` asks for every `mcp` tool (registry.ts:319).
- `sendLike` is at servers.ts:169. `write: true` is at :408. `outbound` and `untrusted` are at :438.
- The pin hash covers name, description, schema and ui only (servers.ts:90-91).
- Under Skip, `SkipFloor` is closed (feel.ts:511), and the send floor comes from `p.floor === 'send'`, which is set from the outbound list. So putting delete, invite and share tools in `outbound` does hold the floor.
- `freeId` is at mcp/index.ts:16. The connect route is at index.ts:103-130. `notEnabled` is at registry.ts:351. `hasMcp` is in recommended/resolve.ts.
- Slack: docs.slack.dev/ai/mcp-server says only Marketplace and internal apps can use the server, and that dynamic client registration is not supported. D1 is correct.
- No intg-* folder exists under wt.noindex. Only int-1220 and int-base-1220 are there, so the worktree and branch names do not clash.

## Issues

### 1. [major] Existing owners: id collision and no adoption of servers already added (sections 5.3, 6 INT-3, upgrade path)
- **Evidence:** The placeholder takes the id `mcp:<catalogId>`, for example `mcp:linear`. An owner who added Linear by hand already has a stored server whose `freeId` slug is `linear` (index.ts:16-22). `freeId` only checks stored servers, not placeholders. `hasMcp` matches by URL or package today, and the design changes it to match by integration id, which old records lack.
- **Result:** The new `mcp:linear` placeholder collides with the real manifest. The owner sees both "Connected" and "Connect". A second Connect creates `linear-2`, a duplicate connection.
- **Fix:** INT-3 must add a one-time adoption. On boot, a stored server whose normalized URL equals a catalog `server.url` gets `integration: {id, v}` with no re-sign-in, and keeps its existing id. The placeholder id is the real id when one exists. Reserve catalog ids in `freeId`. Test: an existing Linear server upgrades in place, with its Bot toggles, tool policies and tokens kept.

### 2. [major] Hash v2 parks every existing MCP server at once (section 3 "pin covers annotations", INT-2)
- **Evidence:** The design bumps the hash version so every old server shows a "labels added" diff. By the existing rule (servers.ts:287-294, :506-523), calls are refused until the owner accepts.
- **Result:** On upgrade, every MCP server stops working, and so does every routine or heartbeat that uses one, until the owner clicks. That is a regression for owners who changed nothing.
- **Fix:** Keep the old pin hash as is. Store annotations in a separate, separately hashed field, for tightening only. A change that tightens applies at once. A loosening (a flipped `readOnlyHint` on a trusted server) parks. The design's safety goal holds, because a read label only matters when the server is trusted. Test: an old server keeps working after upgrade.

### 3. [major] INT-3 and INT-5 are each more than one review
- **INT-3:**
  - a new plugin with schema and data;
  - the `connectRemote` extraction from index.ts;
  - placeholders;
  - the AppRow field;
  - removal of the Recommended rows;
  - comment fixes;
  - a new `GET` route.
- **INT-5:**
  - a new Settings page with nav, the settings registry and tests that pin pages;
  - cards and detail;
  - the Connect dialog;
  - the Apps filter;
  - AppTool grouping;
  - e2e;
  - screenshots in 5 modes;
  - i18n.
- **Fix:**
  - Split INT-3 into 3a (schema, data, `GET /api/integrations`, Recommended removal) and 3b (`connectRemote`, placeholders, adoption from issue 1).
  - Split INT-5 into 5a (nav, page, card grid, connect dialog) and 5b (card detail, grouped tools, Apps filter, screenshots).

### 4. [major] "Server also refuses Allow for a risky class" has no package that owns it
- **Evidence:** The policy route is S/apps.ts:89-103. INT-5 files do not list S/apps.ts, and INT-3 lists it only for a row field. INT-2 is limited to SP/mcp/.
- **Result:** The only guard against Allow on a delete or invite tool would be the UI. The design itself says the UI must not be the only guard.
- **Fix:** Assign the server-side refusal, with a test that PUT of Allow on a risky tool returns 4xx, to INT-2 or INT-3. It touches S/apps.ts, so list it. Note that an old stored Allow on a tool that becomes risky must also be overridden.

### 5. [minor to major] Name-verb tightening will over-tighten reads (section 3 step 3)
- **Evidence:** The verb list is `send|post|reply|publish|message|email|...|remove|archive|...`. Whole-word matching puts `get_message`, `read_email` and `search_message` (singular) in the write class even for trusted reads.
- **Result:** Slack and email-like reads would still ask, so "reads run without a card" fails for exactly the services the owner named.
- **Fix:** Apply verbs to the leading verb of the tool name only. Drop `message` and `email` as nouns. Table first, and keep the table mandatory for each shipped entry.

### 6. [minor] Dependency and overlap
- INT-2, INT-3 and INT-4 also edit SP/mcp/index.ts and servers.ts, which QF-E2 changes (`sweepSessions`). Only INT-1 waits for QF-E2. Make INT-2 to INT-4 wait too.
- MA-4 (tool results and images) will also touch servers.ts. Note the overlap.
- INT-6 says "depends on INT-3 (and INT-5)", but the order line runs INT-5 and INT-6 in parallel. Fix the wording.
- INT-2 files omit mcphooks.test.ts, which uses `hashTools`.

### 7. [minor] Account tool call after sign-in (section 2.4)
- The plugin calls an MCP tool with no card, using text the third party controls.
- It is read-only with a fixed input, and the text is escaped and never shown to the model. That is acceptable.
- State that it needs the tool to be in the catalog `reads` list, is not tainting any chat, and is audited. Add a test that it never raises a card in a chat.

### 8. [minor] Failure states left out
- No state for "server down or offline". Today a connect failure is indistinguishable from "needs sign-in" on the card.
- Add a "Cannot reach <Name>" state with retry, separate from sign-in.
- A vendor changing the server URL needs a release. Say so, and keep the "Add a custom server" path as the way around it.

### 9. [minor] Line citation
- The design says `destructive` is at tools/types.ts:175 and `irreversible` at :209. The two are swapped: `irreversible` is near :175 and `destructive` near :209. The conclusion is unaffected.

### 10. [minor] Slack release 1 is not usable one-click
- This is honest and matches DECISIONS ("closed to third-party apps is an owner decision").
- The byo card depends on the Slack redirect rule for loopback, which the research marks unconfirmed. Q6 covers it, so list it in D1 as a risk. If Slack refuses `http://127.0.0.1` redirects, byo cannot work at all without a hosted relay.

## Checked and fine
- No feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts. Both generic hooks sit in registry.ts and types.ts, in their own commits.
- Send, post, delete, invite and pay keep per-action cards. Tokens are sealed. Routes are owner-only. Agents never sign in. The catalog server URL is pinned.
- Tests run on fakes with no real account.
- Branch and worktree names are free.
- No conflict with DECISIONS items 2, 3 and 36, or with the 11-28 cut.
