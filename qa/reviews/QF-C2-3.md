# QF-C2 review 3 (PR #1782, 48818e2b7)

Verdict: pass.

- Round-2 blocker (sec-2-02 behaviour test): done. privateAllow.test.ts and privatePopupAllow.test.ts use mock.module('electron') and drive confirmExternal and the popup handler/IPC: Private "Always allow" opens silently the second time, no external-allow.json / popup-allow.json written, Default still prompts/blocks from the same origin, and a Default-allowed origin still prompts/blocks from Private. package.json test script gained --experimental-test-module-mocks. 4/4 pass.
- Mutation: replacing the Private list selection with the Default list in pageDialogs.ts and popups.ts makes all 4 tests fail; restored with git checkout.
- Bypass probe sec-1-08: isAppLoopbackPort true for 127.1, 0x7f.1, 0177.0.0.1, 2130706433, 0, fullwidth digits, ideographic dots, trailing dot, LOCALHOST., [::1], %2e forms, [::ffff:7f00:1]; false for 10.0.0.1. Held.
- Touched-module tests: desktop 92 pass; server localHost/phonepeek/tabs pass; files/pdf.test.ts real-browser case failed once under load, passes alone (flake).
- Probe files deleted, git status clean.
