# QF-D1 review 3 (commit bbfd9ab55)
Verdict: pass.
- sec-3-01 guest case: route now taints rec.sessionId. appContext only returns rows where a.agentId === reader.id and a.sessionId === reader.currentSessionId, so only the host reads it, and the host turn latch key (mSessionId) is the bare sessionId. The taint key matches the read key. A guest (key sid:guest) never reads it.
- New test sets authorAgentId='guest1' and asserts taintChat is called with the host's currentSessionId; it fails on the old code (sid:guest1).
- mcp-apps.test.ts and elicit.test.ts: 24/24 pass. git status clean; no probe files added.
- Minor: the guest-keyed latch is no longer set; fine, since no guest path reads this text.
