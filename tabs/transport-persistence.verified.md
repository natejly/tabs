# transport-persistence verified (read-only, code at wt-graph fcaede318)

Confirmed: 01 (narrowed to expiry/rotate-out and callback errors; revoke is fine), 02 (low), 03, 04 (low), 05 (low), 06 (latent to schema v10), 07, 08 (worse: code scope can APPROVE, not just deny-all), 10 (low, magnitude unmeasured).
Uncertain: 09 (lean refuted; entries has indexes, SQLite VACUUM keeps rowids when the table has an index and for VACUUM INTO; run sqlite3 to settle).
New: V1 no request-body cap on authenticated API (sendPrompt text/images unbounded), feeds 04.
Sound spot-checks: retried sendPrompt dedupe (loop.ts:533 check and tx.add at ~589 are synchronous, no race) holds; heartbeat recheck + trackSession revoke path holds (closeSessions -> stream.abort -> onAbort).
Open PRs #1512/13/17/18/19 not diffed (no checkout of them); none obviously touch these files.
See structured output for details.
