# QF-C2 review 2 (PR #1782, 7c4597384)

Verdict: changes (one blocking item: missing behaviour test).

## Earlier requests
- sec-1-06: Host guards added to sshenv relay (HTTP + upgrade), files/pdf.ts, canvas/pdf.ts. mcphost and loopback.ts already had them. Relay test proves 421 for rebound Host over HTTP. Bot-tab check-then-resolve gap marked "Document" in PR with netGuard comment as evidence: accepted. Minor: upgrade path has no test; devices/ports.ts raw TCP forwarder has no Host notion (not HTTP, note only).
- sec-2-02: popups.ts and pageDialogs.ts now use in-memory private lists, never read/write Default files. Verified by behaviour probe (electron mocked with node:test mock.module): Private confirmExternal with checkbox -> second call opened silently from memory, external-allow.json not created. Code is correct. BUT the requested behaviour test was not added: new tests are source regexes only. PR claims the modules "import Electron so are not loadable in unit tests"; my probe loaded pageDialogs.ts under `node --experimental-test-module-mocks --import tsx` with mock.module('electron'), so that reason does not hold.

## Bypasses tried
- Private "Always allow" for app link: stays in memory (probe), no file. Held.
- Default-allowed origin launching from Private: list() picks privateAllow, so Default list not read. Held.
- Popup path: allowListFor/allowSiteFor keyed on wc.session. Held by reading.
- Private visits/favicons: visited() excluded for profile sessions; favicon cache writes favicons.json for Private tabs (pre-existing, origin->icon only; minor, outside the finding list).
- Relay Host: evil.test, 127.0.0.1.evil.test, localhost.evil.test refused; localhost/127.0.0.1/[::1] pass. Held.
- Touched module tests: server localHost+files/pdf 11 pass; desktop privateProfile, links, downloads, certProceed, previewGuard 40 pass.
- Probe file deleted; git status clean.
