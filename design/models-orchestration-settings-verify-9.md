# MOS design verify 9 (revision 9)
Verdict: pass.

Scope: calls 11 to 14 of models-orchestration-settings-calls-11.md against the body (sections 0 to 5) of models-orchestration-settings.md. Sections 6 to 12 are history and were not judged. Code facts were read from git objects at 4f97144ae only. Nothing was run.

## Call 11 (no timer-fired probe after an owner action): landed

- 11.1 Confirm probe deleted. 2.2 rule 2 (line 150) says a page open runs its probes once, a worse result is shown at once with its age, "checked just now" and Refresh, "no second probe and no timer". Lines 153, 154, 137 and 166 are consistent. Table A (226) and W6b (294) say exactly one probe per source per page open. P5 (298) says the same. MOS-1c (482, 486, 487) and MOS-2 (492, 493, 496) match. MOS-2's blocking rule (497) reads "a second probe for one page open is blocking", and adds "any probe fired by a timer after an owner action". MOS-9 banner (565) and reading question 4 (685, "Answered (b), call 11", closed) match. No `CONFIRM_AFTER_MS` in the body. The only "confirm probe" hits are 4 and 685, which describe its deletion.
- 11.2 General rule, once, in rule 0.1 item 6 (line 44). It has the three parts of the call: probes run when the action happens; one more run only when the action's own work ends, event-triggered and never a timer; nothing in between except the once-per-interval status work of 7d.
- 11.3 Install hook. Line 155 (2.2): the re-look runs when the install command exits, successfully or not, with no re-look timer, and a later binary or PATH change is left to the once-per-interval check, with no watcher. Same in fact 11 (24), Table A (225), W4 (294), P6 (298), MOS-0a (422, 436), MOS-2 (493, 496). No "60 s install re-look", "second look", "re-look timer" or "two probes" survives in the body (line 4 is the revision summary that records the deletion).

## Call 12 (the rig sees long timers): landed

- 12.1 Line 267: "three provider-check ticks plus a minute" is followed at once by the long-horizon phase. It runs in the all-on and all-off boot, jumps 25 hours in hops of at most one hour, each hop followed by `settle()`, and checks every spawn, connect and worker against an entry's `rate` basis. `rate.per` gained `hour`, `6h`, `day` (267, 269). W4 (294) holds the 25-hour window to the entries. The health daily job and the 6-hour manifest fetch are named.
- 12.2 Re-arming `setTimeout(` chains, with or without `.unref`, are in the inventory pattern table (279).
- 12.3 `mustFire: false` needs `period` and `unitTest`, a test that fires the timer once with fake time (entry field 269; W11 rule 284, "not reached in the horizon is no longer a reason on its own"). The `local-poll-loopback` example entry (269) is `mustFire: false` and carries `per: '30s'`.

## Call 13 (tests and routes the packages must name): landed

- 13.1 MOS-4 (514, 515, 517): desktop-only; `orchestration` goes into `desktopOnly` (nav.test.ts :96-107, list at :101); Parity.swift unchanged; exact page lists at nav.test.ts:44 and personas.test.ts:10; all three in Files and Tests; pluginModules.test.ts:39 and `desktopOrder` checked; lease row 623.
- 13.2 MOS-0a (429): claude-plan/status.test.ts case 13 steps the clock past `checkEveryMs()` (starts :71, `skew = 61_000` at :84). The BG-SV1 hold sentence is gone: 429 and lease row 617 now say af6abe90e is an ancestor of the pin. MOS-0e names chatgpt/auth.test.ts (700_000 step). MOS-0f names startengines.test.ts (:105, :59) and ownerstart.test.ts (:95-103, :133-138). Lease row 625.
- 13.3 MOS-1c (482, 484, 486): `PUT /api/sources/prefs` and `POST /api/sources/refresh` are `owner` rows in routeclass.test.ts, which is named in Files and Tests (484, 486). The read route takes the class of the settings read routes, and the spec names which one. Lease row 622.
- 13.4 Class rule written once in "Rules for all" (line 400), inherited by every package.

## Call 14: landed

- 8a-1: MOS-0d item (5) and its test (443, 445); W3 "zero network of any kind" (294).
- 8a-2: seams unset plus the fake `$SHELL` recorder, or a resolver spy (294, 435).
- 8a-3: `ChildProcess.prototype.spawn` (268).
- 8a-4: gap rows 3 and 4 (59, 60).
- 8a-5: reading question 1 (42, 682).
- 8a-6: every SDK control subtype recorded, fail on any user turn (270).
- 8a-7: manifest fetch kept, allow-listed with its 6-hour basis (134, 684); idle SDK discovery may start the owner's MCP servers only while claude-code is on, once per interval (684).
- 8b-1: no TAB-2b or TAB-3 wait is left (442, 462, 488, 596, 601, 647); the real holders ma-3-caps and TAB-2 are named. MOS-0d waits for MA-3 only; MOS-0c for TAB-2 only.
- 8b-2: BG-DL added to MOS-10 (575, 621).
- 8b-3: `quiet=1` server side moved to MOS-1c (482, 492, 565).
- 8b-4: cut lines at 429 (MOS-0a, 0f), 443 (0d), 472 (0g, with its `known.ts` entries listed by id), 507, 528, 569, 580.
- 8b-5: `SETTINGS_PATHS.mainModel` (209, 210, 455, 515).
- 8b-6: `cliChatInfo` "add an `isOff` check before `status()`" (255, 428).
- 8b-7: registry.ts import alphabetical, pluginModules.test.ts:39 and `desktopOrder` (515).

## Code facts confirmed at 4f97144ae (git objects)

- nav.test.ts:44 is the exact `visibleSettingsPages(false)` list. The Parity test is :96-107 with `desktopOnly` at :101.
- personas.test.ts:10 holds the same list.
- claude-plan/status.test.ts case 13 starts at :71 and `skew = 61_000` is at :84. The design states these correctly.
- routeclass.test.ts: first test "every mutating route is classified owner/device/mixed/public" (:638) over the `CLASS` table. Second test (:650) requires 403 for a paired device on owner routes. The table covers POST, PUT, PATCH and DELETE only.
- pluginModules.test.ts:39 is the "desktop descriptors keep their registration order" assertion.
- Parity.swift line 16 is `desktopPages`.
- SETTINGS_PATHS is at settingsNames.ts:55, built from `SETTINGS_WHERE`. The key `mainModel` does not exist (a `models` key does).
- chatgpt/auth.test.ts:143 uses 700_000. startengines.test.ts:59 and :105 and ownerstart.test.ts:95 and :133 exist as named.
- health/index.ts:55 is `setInterval(run, DAY)`. providerupdates/index.ts:74 is `setInterval(tick, 6 * HOUR)`.
- af6abe90e is an ancestor of the pin.

## Missing

Nothing from calls 11 to 14.

## Contradictions

None that fail. These are observations only, none contradicting a call:

1. Line 487, MOS-1c blocking list: "a route added without a `routeclass.test.ts` row". Line 482 says the read route is proved by a case in `route.test.ts`, not a `CLASS` row, because the table covers mutating routes only. Read literally, 487 would block the GET route. Suggest "a mutating route". Spec-round wording.
2. Line 294 (W11 sentence): "marked `mustFire: false` with a reason" is shorter than the rule at lines 269 and 284 (period plus unit test). Not opposite, since 284 and 269 govern.
3. Line 1025, correction (3), says the class rule sits in the MOS-0 text at line 429. It is in "Rules for all" at line 400, as line 1007 says. The correction is stale. It is in section 13, not the body, and no call is affected.
4. Line 209 cites `SETTINGS_WHERE` at settingsNames.ts:14-39. At the pin it is :15-45. This is an older citation, not one of the call 13 or 14 facts, and `SETTINGS_PATHS` at :55 is right.
5. Line 119 (Checking turns into Needs attention after 60 s) is a display transition on age, not a probe. It does not break the "no timer after an owner action" rule of 44 and 685.
