# sec-4 verified (c097eee6)
- sec-4-01 confirmed, high: connect() reads server.json for loopback; pair/start accepts grant owner; touchesOwnerData is textual (no `tabs` word); shim installed to ~/.local/bin at first launch. Real HOME per engine unverified (Cursor uses a private HOME).
- sec-4-02 confirmed, medium->low: SETTINGS_SAFETY/AGENT_SAFETY lack keys http.ts treats as owner-only; no live caller.
- sec-4-03 confirmed, medium: global.hit runs before perIp.hit (hooks.ts:62).
- sec-4-04 confirmed, low: not_found/too_large/bad_signature always audited; prune boot-only, DB rows only.
- sec-4-05 plausible, low. sec-4-06 plausible, low. sec-4-07 plausible, low. sec-4-08 plausible, low. sec-4-09 plausible, low (tailscaled XFF behavior unverified).
