# gate-autonomy verified (build fcaede318)
Read-only verification; nothing executed.
- 01 confirmed (medium): Skip waives browser_permission by owner decision 9e4264914, asserted by permission.test.ts. Real defects: stale comment permission.ts:17-18 and Skip copy not naming camera/mic/location.
- 02 confirmed (high): SKIP_CONFIRM_COPY (composerMode.ts:20, Parity.swift:333, sidepanel.js) says routines still ask; feel.ts skipSource is always true.
- 03 confirmed (medium): task.ts:195, documents.ts:73, snapshot.ts taintFromResult never add to turn.chat; loop.ts:1441 persists only turn.chat.
- 04 confirmed (medium): chatrules.ts scopeFor never unwraps WRAP programs; `time python3 ...` yields pattern 'time'.
- 05 confirmed (medium): vault/resolve.ts:147 ignores turn.chatPrior.
- 06 confirmed (medium): approval_resume 'consumed' is never closed except by recover(); recover rewrites cancelled tool cards and logs false outcome_unknown for entry-less cards (tx.update on missing id is a no-op, no crash).
- 07 confirmed (low): scopeAllows prefix '/api/approvals/' admits deny-all and :id/rule; owner-grant scoped token has kind owner.
- 08 confirmed (low): revive() waiter has no scope/grant/remember so always/always-chat return 400.
- 09 confirmed (low): iOS makeRule vs owner-only route (device kind gets 403).
- 10 uncertain (low): recover() list() is a full scan (line 804); unbounded growth of the approvals collection not proven (no delete found in approvals.ts, retention elsewhere unchecked). Settle with a 100k-row boot timing.
Spot checks of "sound" claims: preApproved single-UPDATE consume (approvals.ts:902) holds; resolve() clock expiry check (approvals.ts:~606) holds.
No new verifier findings.
