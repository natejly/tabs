# QF-C1 review 3 (PR #1770, a9980edfa)

Verdict: changes.

WebRTC item: done. web.ts sets disable_non_proxied_udp for file pages at creation; htmlPages.ts loosens it only when the registration has net=true (re-evaluated each did-navigate). New e2e with a UDP listener passes (4 passed, all projects). Unit tests 15/15.

Blocking:
- e2e/pr/feat-html-files-as-pages.spec.ts:73 still asserts `doc.csp` is null ("a file page has the internet like a web tab"). That contradicts the fix; the spec's main test fails on all 4 projects (served CSP is the page policy). The spec was not updated with the policy change. Update it to assert the CSP (connect-src 'self' data: blob:, form-action 'none', base-uri 'none') and that net-off pages cannot fetch outside.

Minor:
- Downgrade window: policy tightens only on did-navigate (after commit). A net-on page replaced by a net-off page in the same guest runs briefly under default_public_interface_only. Set the policy on did-start-navigation/will-navigate too.
- `cancelled` map in pageDialogs.ts keyed by guest id never pruned.
- Wiring test is regex-on-source; fine as a tripwire, not behavior.
- CSP allows script 'unsafe-eval'/'unsafe-inline' (own origin only, network blocked): acceptable.

Bypasses tried: UDP STUN via RTCPeerConnection (0 datagrams, e2e); net toggle re-navigate (policy reset per did-navigate); unit/e2e rerun. git status clean (no probe files added).
