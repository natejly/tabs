# MOS design: main-session calls 11 to 14 (2026-12-21, about 00:55)

These calls answer reviews 8a and 8b of revision 8.
- Calls 1 to 10 stand (calls-5.md and calls-7.md).
- These calls replace any sentence of the design that disagrees with them.
- After they are applied, the design is accepted without a ninth review round. One verifier checks that each call landed, and the MOS package reviews check them again by class.

## Call 11: no timer-fired probe after an owner action (8a blocking 1; reading question 4 is answered (b))

1. **The 30 s confirm probe goes.**
   - A page open runs its light probes once (7f).
   - A worse result is shown at once, with its age, a short "checked just now" note, and the Refresh button (an owner action).
   - `CONFIRM_AFTER_MS` and its timer are deleted, not set to 0.
   - P5 and W6b say "exactly one probe per source per page open".
   - MOS-2's blocking rule becomes "a second probe for one page open is blocking".
   - Reading question 4 is closed.
2. **The general rule**, written once in rule 0.1:
   - An owner action (page open, Refresh, Install, a settings change) runs its probes when the action happens.
   - It may run once more when the action's own work ends, for example when the install process exits. That second run is triggered by an event, never by a timer.
   - Nothing the owner did not trigger runs in between, except the once-per-interval status work of call 7d.
3. **The install hook.**
   - The 60 s re-look timer goes.
   - The re-look runs when the install command exits, successfully or not.
   - After that, a binary or PATH change (7d) is noticed by the once-per-interval check. No watcher of its own.

## Call 12: the rig sees long timers (8a blocking 2)

1. **A long-horizon phase in the all-on and all-off boots.**
   - After the interval ticks, the fake clock jumps 25 hours. Each hop is at most one hour, and each hop is followed by `settle()`.
   - Every spawn, connect or worker in that window must match an allow-list entry whose basis allows its cadence.
   - This covers the health plugin's daily job, the 6-hour CLI-update manifest fetch, and the hourly sweeps.
2. **The inventory pattern table adds re-arming `setTimeout(` chains,** with or without `.unref`. A function that calls `setTimeout` with itself or a caller as the callback counts as a re-arming chain.
3. **`mustFire: false` needs more.**
   - A timer marked `mustFire: false` must carry its period, and a unit test that fires it once with fake time and checks what it starts.
   - "Not reached in the horizon" is no longer a reason on its own.

## Call 13: the tests and routes the packages must name (8b blocking 1 to 3)

1. **MOS-4: the Orchestration settings page is desktop-only.**
   - Add `orchestration` to the `desktopOnly` list in packages/desktop/src/test/nav.test.ts (lines 96 to 107). Parity.swift stays as it is.
   - Update the exact page lists in nav.test.ts:44 and personas.test.ts:10.
   - Name all three in MOS-4's Files and Tests.
2. **MOS-0a.**
   - Edit claude-plan/status.test.ts case 13 ("an unreadable auth check keeps the last answer", skew 61_000 at about line 84) so it steps the clock past the interval instead of 60 s.
   - Delete the sentence that says the file is held by BG-SV1. origin/fix/bg-server-engines-cli (af6abe90e) is an ancestor of the pin.
   - Check MOS-0e (auth.test.ts, the planModels TTL cases) and MOS-0f (the startengines and ownerstart tests: the 10 s retry and the new gate) for the same hazard. Name every existing test each package must edit.
3. **MOS-1c: routeclass.test.ts gets the new routes.**
   - `PUT /api/sources/prefs` is `owner`, because it turns a route on (7c).
   - `POST /api/sources/refresh` is `owner`, because it is an owner action that spends a probe.
   - The read route with `view` and `quiet` takes the class of the existing settings read routes. The spec names which one, and a paired device never reaches prefs or refresh.
   - Name routeclass.test.ts in MOS-1c's Files and Tests.
4. **The class rule from the parity plan holds for MOS too.**
   - Each package spec re-derives its files and tests at its start commit.
   - An existing test that the package must edit, and that the design did not name, is a spec-round finding, not a design blocker.
   - The spec lists it on a "Files added" line, and the main session re-checks the waits.

## Call 14: the non-blocking items of 8a and 8b are applied

- **8a-1.**
  - When `isOff('local')`, `providerInfo('local')` returns an empty off row and makes no request.
  - MOS-0d says so.
  - W3 says "zero network of any kind" for plugins that are off.
- **8a-2.** The W3 boots and enginePlugin.test.ts run with the binary seams unset and the fake `$SHELL` recorder, or with a spy on the resolvers, so a wrong engine-to-plugin entry fails.
- **8a-3.** The wires also patch `ChildProcess.prototype.spawn`. The self-test mutation check covers it.
- **8a-4.** Gap rows 3 and 4 match 2.1 and 2.2: Cursor and Grok also re-check on a page open, and the Claude CLI presence lookup is a page-open lookup.
- **8a-5.** Reading question 1 is confirmed:
  - A stale TTL may start at most one refresh per interval from the Usage view's 30 s poll.
  - Opening a page or card that shows a source, including the Claude plan card, counts as a page open under 7d and 7f. It runs the light probe once and ends the kept answer.
  - The card's own poll stays cache-only.
- **8a-6.** The spec agent records every control subtype the SDK sends during the idle probe, and the rig fails on any user turn, not only on subtypes outside the list.
- **8a-7. Reading question 3 is decided.**
  - (a) The CLI-update manifest fetch stays, because it is an existing owner-visible feature that carries no key and starts no model turn. It skips CLIs whose plugin is off (7c), it is in the allow-list with its 6-hour basis, and the final report names it.
  - (b) The idle SDK discovery probe may start the owner's own MCP servers only while the claude-code plugin is on, and at most once per interval. The final report names it as owner-visible.
- **8b-1 and 8b-2.** Re-derive the waits by two-dot diff against the pin:
  - drop the stale TAB-2b and TAB-3 waits on MOS-0d, MOS-0c and MOS-1c;
  - add "BG-DL merged" to MOS-10;
  - name the real holders, ma-3-caps and TAB-2.

  Waits are re-checked again at schedule time.
- **8b-3.** The MOS-9 sentences that place the server side of `quiet=1` in MOS-2 move to MOS-1c.
- **8b-4.**
  - Add cut lines for MOS-0a, 0d, 0g, 3, 5, 9 and 10.
  - MOS-0g lists its known.ts entries by id, so it is not open-ended.
- **8b-5.** `NO_MODEL_PICKED` and the Health or banner text name the settings place through a `SETTINGS_PATHS` key, so MOS-4 retargets it in one place.
- **8b-6.** The `cliChatInfo` wording says "add an `isOff` check before `status()`", and the red-first test is written for that.
- **8b-7.**
  - The new import in D/plugins/registry.ts goes in its alphabetical place.
  - MOS-4 checks pluginModules.test.ts:39, and whether the hidden orchestration desktop module needs a `desktopOrder` entry.

## Not reopened

Calls 1 to 10, the package order of call 9, and the T3 parity table, which review 8b checked as complete.
