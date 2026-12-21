# browser-owner verified (build fcaede318)
Confirmed: 01 (sev medium: hooks gated by secret, pairing needs a code; top-level navigation/form POST to 127.0.0.1:<port> passes will-navigate + onBeforeRequest), 02, 03, 04 (web/webMenu.ts:33, copy-link sits inside the // comment), 05, 06 (accepted only for Cmd+B), 07, 08, 09, 10, 11, 12, 13 (low, bounded by distinct sources).
Uncertain: 14 (needs a real Electron run with a beforeunload page).
Refuted: none. New verifier findings: none.
Sound claims spot-checked: guardWebAttach (holds), Bot downloads cancelled (holds, web.ts will-download).
