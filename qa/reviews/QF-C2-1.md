# QF-C2 review 1 (PR #1782, cd7a4dac4): verdict CHANGES

Existing tests of every touched module pass (desktop 116/116, server 28/28). Probe file written, run, deleted; git status clean.

## Blocking
1. sec-1-06 (not closed, notFixed reason does not hold). The PR says the OAuth loopback is "the one local listener Tabs starts". It is not: server/plugins/sshenv/tunnel.ts startRelay is an HTTP+WebSocket listener on 127.0.0.1 with no Host check that rewrites Host to 127.0.0.1:<port> before forwarding, so a rebound page reaches the remote service past that service's own Host guard. canvas/pdf.ts and files/pdf.ts also listen with no Host check (serve only the page being printed, short lived). The Bot-tab check-then-resolve gap is only described: "needs Electron" is not an allowed reason, and netGuard.ts's own comment documents the double resolution. A forward proxy that resolves, checks and connects once already exists (net.ts startGuardProxy) and previews use setProxy. Fix: Host allowlist (127.0.0.1:<port> only) on the sshenv relay and the two pdf servers, with tests; and either point Bot and file sessions at the guard proxy or mark the Bot-tab part "document" with the evidence.
2. sec-2-02 (hole open). A Private tab still writes to disk: popups.ts allowSite writes popup-allow.json (Always allow popups), and pageDialogs.ts confirmExternal writes external-allow.json (Always allow, now an origin) and reads the Default lists, so an allowed Default origin launches an app silently from Private. Decision: nothing from a Private profile is written. Fix: pass the private flag into both paths and use in-memory lists there; add a test (privateProfile.test.ts only regex-checks web.ts today, it would not catch these).

## Minor
- sec-2-01: Proceed accepts any recorded error, including non-click-through ones (ERR_CERT_REVOKED, pinning); restrict to isCertCode in the verify proc. An exception lives until app quit with no expiry; the same certificate on another port passes while a request to the chosen port is within 30 s.
- sec-1-05: the test is a source regex, not behaviour. Gesture and handed-tab ask look right in code.
- sec-1-10: capBotDownload is unit tested but the call in botDownloads.ts has no wiring guard.
- sec-1-11: the isolated-world visibilityState read for a hidden webview tab was not run in Electron.
- Private downloads carry `private: true` to the renderer rows (harmless).
- sec-1-09: voice/index.ts:172 and packages/index.ts:74 also buffer arrayBuffer unbounded (outside the finding).

## Checked and fine
sec-1-03 (host, port-less, case, trailing dot, missing site, tab moved, A-B-A; siteOf and hostname agree; only caller covered), sec-1-07 (bypassKey; https keys already explicit), sec-1-08 (probe: dotted, fullwidth, ideographic dots, octal, hex, decimal, mapped, compat, NAT64 hit; look-alikes miss), sec-1-09/10 (stream counted, cancelled), sec-2-03 (bad escapes), sec-2-04 (vscode, cursor, obsidian are all editor schemes in APP_SCHEMES; case folded), sec-2-05 (whitelist; probes docb, xlw, dot, trailing dot, uppercase all false; saved list filtered).
