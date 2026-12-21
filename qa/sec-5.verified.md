# sec-5 verified (c097eee6)

- sec-5-01 confirmed, medium. pairPeer demands grant=owner; relay() sets the link's bearer, so the peer sees an owner principal (http.ts:435 by='owner'): Always creates grants/chat rules, deviceGuard skipped; PHONE_APPROVAL_PATH lets a phone relay the resolve body unmodified.
- sec-5-02 confirmed, low. tailnetUrl accepts any *.ts.net (Funnel hosts included); needs the owner to click Join (Cancel is default, detail warns).
- sec-5-03 confirmed, low. cleanRoutes skips isPairableUrl; raceRoutes probes unauthenticated /health with no identity check; winner becomes remote.url and gets the token. Needs a rogue host at a saved LAN address.
- sec-5-04 confirmed, medium (feature broken, fails closed). Relay adds x-forwarded-for so isLoopback false; socket is 127.0.0.1 so not tailnet; daemon sends no tailscale-user-login -> 403 at /pair/complete.
- sec-5-05 confirmed, low. Relay forwards client headers; tailscaleLogin trusts the header from a loopback socket; code is in the remote argv. Needs a hostile local user on the SSH host.
- sec-5-06 confirmed, low. file/range and file/raw use ownerOrPhone; the comment says "same phone read access as GET file".
- sec-5-07 confirmed, low. replayHeld calls handleDelivery with no k check, no perMin/perHour windows, no allowWebhooks check; query (incl. k) stays in req. Owner token + holdWebhooks only.
- sec-5-08 confirmed, low. Neither key is in the http.ts:467 list; both are core settings (no device flag path).
- sec-5-09 confirmed, low. completeBody takes platform from the redeemer; ownerOrPhone reads the stored platform.
- sec-5-10 confirmed, low. jsonLimit only when content-type includes json; c.req.json() ignores type. Needs a token.
- sec-5-11 confirmed, low. health pressure/lease and Live Activity token/config routes have no owner gate (token comment says any paired device is intended).
- sec-5-12 confirmed, low. Limiter keyed on x-machine-id from the unauthenticated request; map clears at 1000.
- sec-5-13 confirmed, low. shell.ts has no redaction on saved text; KEEP_RESTORED_MS is 24 h; restoreAll spreads d.
- sec-5-14 confirmed, nit. content-state carries name/phase/headline; plugin off by default.
- sec-5-15 plausible, nit. Feed repo natejly/boathouse vs RELEASES/MANIFEST natejly/tabs; origin is natejly/tabs, so redirects likely; not proven wrong.
