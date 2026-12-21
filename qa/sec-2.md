# sec-2: Browser trust after the skip (read-only, snapshot c097eee6)

Verdict on P98 (#1733): the merged code is safe against electron#55799. It registers no 'certificate-error' listener (web.ts:119, guarded by certErrorGuard.test.ts) and uses the session verify proc, which is the documented path. It is owner sessions only (web.ts:67), IPC checked against hostWebContents (certProceed.ts:21), https only, in memory until quit. It is weaker than Chrome in three ways (sec-2-01).
Not found: Bot reach of owner sessions (takeTab filters on the Default session, botRelayShim.ts:245; Private/profile tabs cannot be handed over); owner-only gates on /api/chromeimport/* and /api/boathouse-browser/* (index.ts:372, boathouse-browser/index.ts); Bot download path traversal (agentId validated, downloadName strips separators); import profile traversal (PROFILE_RE, Firefox ini refuses abs/..).

| id | sev | where | title |
|---|---|---|---|
| sec-2-01 | medium | main/certProceed.ts:14 | Proceed is host-wide, any port/error, no HSTS guard, no revoke |
| sec-2-02 | medium | main/web.ts:79-84, downloads.ts:68-90, sitePermsMain.ts:61, webZoom.ts:12 | Private profile still persists downloads, permissions, zoom host |
| sec-2-03 | low | main/webMenuLogic.ts:23, webMenu.ts:109,74 | decodeURIComponent on page text throws in main on right-click |
| sec-2-04 | low | main/external.ts:17-20, pageDialogs.ts:40-55 | vscode:/cursor: deep links with per-site Always allow, URL cut to 200 chars |
| sec-2-05 | low | shared/downloads.ts:80-85, downloads.ts:84 | Always-open allowlist includes macro-capable legacy Office files |
| sec-2-06 | low | main/botDownloads.ts:36,49 | 1 GiB Bot download cap not enforced when size unknown |
| sec-2-07 | low | boathouse-browser/view.ts:208-225 | Open phone watch socket survives turning phoneWatch off |
| sec-2-08 | low | boathouse-browser/phonepeek.ts:46-53 | Chooser upload reads whole body with no cap if no content-length |

Details are in the structured output (scenario and fix per id).
