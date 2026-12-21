# QF-C1 review 2 (PR #1770, d3d4490e3): verdict changes

Earlier items: gesture gate -> now followed by confirmFileLink (full URL, Open/Cancel, one prompt at a time, >2000 chars refused): DONE. Escape-case tests: pure functions (pageRequestVerdict, mayServe, stillNet) extracted and unit-tested, htmlCsp.test.ts 20/20 pass: DONE (minor: tests pin the functions, not the call sites in htmlPages.ts).

## Blocking
content-01 / sec-1-02: WebRTC bypasses CSP and the session filter. A page with no internet can open RTCPeerConnection({iceServers:[{urls:'stun:host:port', username: secret}]}) and STUN/TURN packets (UDP, hostname DNS lookup, username/credential) go straight out. Neither connect-src nor webRequest sees ICE traffic. Probe (scratchpad rtc/main.js, real Electron, CSP = pageCsp(false) text, setWebRTCIPHandlingPolicy('default_public_interface_only') as web.ts sets): UDP listener got 5 datagrams. With 'disable_non_proxied_udp': 0 datagrams. The PR's own probe used a TCP listener for STUN, so its "0 connections" for WebRTC proves nothing.
Fix: for file pages (wc in the html session) set wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp') (also for net-allowed pages unless the owner flag is on), and add a probe or e2e step with a UDP listener. Name the DNS case in the test notes (stun:<data>.evil.test cannot be observed by UDP listener; the policy covers it because no ICE gathering to a non-proxied host happens).

## Minor
- Test coverage pins pure helpers only; removing the call to pageRequestVerdict/mayServe/stillNet in htmlPages.ts would not fail a test. Add a grep-style wiring test or the Electron probe as an e2e/pr spec.
- confirmFileLink drops a legit prompt silently while another is open; and a hostile page can re-prompt after Cancel on every click (spam). Consider a per-page cancel cooldown.
- A 2000-char URL is still ~2 KB of exfil if the owner clicks Open; the dialog detail may be cut off on small displays.

## Files
No probe files were added to the worktree; git status clean.
