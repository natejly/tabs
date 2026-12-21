# browser-owner audit (wt-graph, origin/build fcaede318)

Findings (ids browser-owner-01..13) are returned in the structured output; summary here.

01 high security  main/web.ts:52  owner session only blocks the exact app origin (isAppRequest); 127.0.0.1/[::1]/localhost. spellings of the server port are not cancelled (Preview/HTML guards use isAppLoopbackPort). LOCAL_URL is http://localhost:4000.
02 high bug       renderer/components/WebTab.tsx:280  `fail` overlay is only cleared by go(); back/forward/reload/link navigation leaves it covering a working page.
03 high reliability WebTab.tsx:275-283 / main/web.ts  no render-process-gone / unresponsive handling for owner guests: crashed tab is a blank pane with no message.
04 medium bug     main/webMenu.ts:33  'copy-link' entry is inside a // comment on the open-link line; "Copy link address" does nothing.
05 medium reliability main/popups.ts:137  user gesture never consumed; one click may open unlimited popup windows.
06 medium ux      shared/appChords.ts + main/web.ts:114  page-side Cmd+I/U/K/O/N/L/F/T/W swallowed (only Cmd+B is a recorded owner decision).
07 medium missing main/ (no app 'login' handler)  HTTP basic/digest auth and client-cert pages cannot be used.
08 medium missing main/sitePermsMain.ts/web.ts  no setDisplayMediaRequestHandler: getDisplayMedia (Meet/Zoom/Loom screen share) fails.
09 medium ux      main/webMenuLogic.ts:36 + appChords  Print only on bare-page right-click; Cmd+P dead, no toolbar entry.
10 medium bug     main/sitePermsMain.ts:51-66  prompt for a hidden keep-alive tab is invisible, times out after 60 s and counts as a dismissal; 3 = deny until restart.
11 low  ux        main/web.ts:81, popups.ts:135  mailto:/tel:/app-scheme links silently dead.
12 low  ux        main/web.ts:101  popups (OAuth windows) get no context menu and no zoom keys.
13 low  perf      main/htmlPages.ts:84,151  registrations and 700 ms stat poll never released.
14 low  reliability (unverified) no will-prevent-unload handler on guests; beforeunload pages may block navigation silently.
