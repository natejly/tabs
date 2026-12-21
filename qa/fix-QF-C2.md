# QF-C2: Browser trust (owner tabs, schemes, certificates, private profiles, caps)

Branch fix/qa-qf-c2, from origin/build 1f4e48f20.

## Fixed (finding: what was wrong, the fix, the test)

- **sec-1-03** `take_owner_tab` was not bound to the carded site. `Boathouse.takeTab` carried only the tab id, so a tab that moved to another host while the card waited was handed over. Fix: the server sends the carded host; `BotShim.takeTab` refuses (and refuses a missing site) unless the tab is still on that exact host. Test: `botRelayOwner.test.ts` "sec-1-03", `tabs.test.ts` (params carry the site).
- **sec-1-05** App-scheme prompt skipped Chrome's gesture rule and "Always allow" launched silently. Fix: will-navigate and will-redirect reach `confirmExternal` only through `takeGesture` (a spent trusted click or key, shared with window.open); the remembered answer is per origin and scheme; a tab a Bot is driving always asks. Test: `links.test.ts` (origin keys, source guard on the gesture call).
- **sec-1-06** DNS rebinding. Every local listener Tabs/the server starts now checks Host: the OAuth loopback (`127.0.0.1:<port>` only), the pdf page servers in `files/pdf.ts` and `canvas/pdf.ts` (`127.0.0.1:<port>` only, 421 otherwise), and the sshenv relay (`tunnel.ts`; loopback literal or `localhost` with any numeric port, because the remote client names the remote port, not the relay's; HTTP and WebSocket upgrade). Helper `server/src/localHost.ts`. Tests: `localHost.test.ts` (relay answers 421 for a rebound Host, canvas wiring), `files/pdf.test.ts` (curl against the live page server with a foreign Host).
- **sec-1-07** A port-less key widened the proxy bypass. Fix: `proxyConfig` writes `host:80` for a default-port key (`bypassKey`). Test: `previewGuard.test.ts`.
- **sec-1-08** `isAppLoopbackPort` missed loopback spellings. Fix: `isLoopbackHost` (URL parser plus an IPv6 word parse: 127.0.0.0/8, 0.0.0.0/8, `localhost` and `localhost.`, `*.localhost`, `::1`, `::`, v4-mapped, v4-compatible, NAT64; decimal, octal and hex forms come from the URL parser). Test: `previewGuard.test.ts` (22 spellings in, look-alikes and other ports out).
- **sec-1-09 = sec-2-08** Chooser upload had no real size cap. Fix: `readCapped` counts streamed bytes and cancels the stream past 100 MB whatever Content-Length says. Test: `phonepeek.test.ts` (at cap, one over, endless stream).
- **sec-1-10 = sec-2-06** Bot download cap only checked the advertised size. Fix: `capBotDownload` cancels on `updated` once received bytes pass 1 GiB. Test: `botDownloads.test.ts`.
- **sec-1-11** Screen-share dialog named no site and ignored visibility. Fix: `screenShareMessage` names the top origin, refuses a hidden tab (read in an isolated world, so the page cannot fake it), an insecure page and a foreign frame. Test: `sitePerms.test.ts`.
- **sec-2-01** Certificate Proceed trusted the hostname on all ports and errors. Fix: `CertTrust` keys the exception on host, port, certificate fingerprint and error; Proceed works only for a click-through certificate error (not revoked or pinned-key failures) seen in the last 5 minutes, and an exception ends after 24 hours; the port is matched against requests just made (the verify proc is not told the port); clearing a site's data forgets it; in memory, so it ends when the app quits. Test: `certProceed.test.ts`.
- **sec-2-02** Private profiles persisted downloads, permissions and zoom. Fix: Private downloads are listed in memory only (never in downloads.json, no retry through Default); Private site answers use an in-memory store and never read the saved site settings; Private zoom is not saved or shared. Test: `downloads.test.ts`, `sitePerms.test.ts`, `privateProfile.test.ts` (wiring guard). Round 2: the Popup and app-link "Always allow" answers of a Private tab are kept in memory only (`privateSession.ts`; `popups.ts` and `pageDialogs.ts` neither read nor write popup-allow.json / external-allow.json for a Private session). Test: `privateAllow.test.ts` and `privatePopupAllow.test.ts` (behaviour, via `mock.module('electron')`; `npm test` now passes `--experimental-test-module-mocks`): a Private Always allow opens silently the second time, writes no external-allow.json / popup-allow.json, and a Default-allowed origin still prompts from Private (and the reverse); `privateProfile.test.ts` keeps the wiring guards. Round 3: Private tabs no longer cache or write favicons (`favicons.json`).
- **sec-2-03** `mailto:` with a bad percent escape threw in the context menu. Fix: `safeDecode`/`mailOf` used by the menu build, copy-email and save-image. Test: `webMenuLogic.test.ts`.
- **sec-2-04** vscode/cursor links were promptable, remembered and cut at 200 characters. Fix: vscode, cursor and obsidian are never remembered (also ignored in an old or hand-edited list), shown whole, and refused when over 2000 characters. Test: `links.test.ts`.
- **sec-2-05** Always-open list held legacy Office types. Fix: `.doc`, `.xls`, `.ppt` removed from the open allowlist (macro types were already absent); saved lists drop them on load. Test: `downloads.test.ts`.

## Left out

- Known gap: `devices/ports.ts listenForward` is a raw TCP loopback forwarder with no Host check; a DNS-rebound page can reach a forwarded remote dev server (commented in the source).
- **sec-1-06 (remaining)**: the check-then-resolve gap in `botRequestBlocked` (a Bot session resolving a name that then rebinds) needs the Bot session routed through the guard proxy (`net.ts startGuardProxy`, as previews do); not built. Documented (evidence: the comment in `netGuard.ts`). The Host guards above stop a rebound page from reaching Tabs's own listeners, not a Bot reaching third-party local services.
- Known gap: the same certificate on another port of the same host can pass while a request to the chosen port is within 30 s (the verify proc is not told the port).
- Outside the finding, not done: `voice/index.ts` is already capped by `bodyLimit`; `packages/index.ts:74` zip stage checks only Content-Length.
- sec-1-05 test stays a source regex; sec-1-10 now has a wiring guard (`botDownloads.test.ts`); sec-1-11 isolated-world read not run in Electron.
- Not built: HSTS refusal of Proceed (Electron does not expose it on the verify proc).

## What QA should check

- Hand a tab to a Bot, navigate that tab to another site before approving: refused.
- `location = 'zoommtg://...'` on page load: no prompt; a click: prompt; Always allow on one origin does not cover a sibling subdomain; vscode: shows no Always-allow box.
- Private window: download, camera prompt and zoom leave nothing in downloads.json, site settings or web-zoom.json.
- Self-signed host: Proceed works, the same host on another port or with a different certificate warns again.
- Screen share from a background tab: nothing; from the shown tab: dialog names the site.
- Real Electron was not run (typecheck and unit tests only).

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
