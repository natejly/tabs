# sec-2 verified (c097eee6)
- sec-2-01 confirmed, medium->low: certProceed.ts keys Set by hostname only, returns 0 for any error, never cleared (no clear/delete anywhere). HSTS bypass plausible (verify proc replaces verification) but needs owner Proceed on a MITM'd host.
- sec-2-02 confirmed, medium: lock()'s will-download (web.ts) has no profile check; trackDownload persists url to downloads.json; downloads:retry uses Default session; sitePermissions global; zoom skips only bots.
- sec-2-03 confirmed, low: mailOf (webMenuLogic.ts:23) runs in menu build, unguarded decodeURIComponent; uncaughtException dialog.
- sec-2-04 confirmed, low: vscode/cursor in APP_SCHEMES, detail sliced to 200, Always allow offered.
- sec-2-05 confirmed, low: OPENABLE has doc/xls/ppt/rtf; comment claims macro files excluded.
- sec-2-06 confirmed, low: refusal only on advertised total; no received-bytes cap after resume.
- sec-2-07 plausible, low: watchPrincipal only at upgrade; no re-check seen on feed.
- sec-2-08 confirmed, low: Number(content-length ?? 0); jsonLimit JSON-only (http.ts:149); needs owner or paired phone with both switches.
