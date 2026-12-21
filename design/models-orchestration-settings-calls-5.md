# MOS design: main-session calls after review 4 (2026-12-20, 22:40)

Review 4 failed with 4 blocking items (models-orchestration-settings-review-4.md). The calls below settle them.
- They are decided: revision 5 applies them, and the review-5 reviewers check that the design applies them correctly, without reopening them.
- They join the three owner calls in section 5 as main-session calls, and they replace D5.
- D4 stays, with the fix in call 5.

## The rule behind every call

1. **Auto-connect only looks at what is already there.** By itself, it never:
   - signs in;
   - reads a credential file;
   - refreshes or writes a token;
   - makes a network or model call;
   - changes which route a Bot or the default uses.
2. **"By itself"** means boot, timers and the 20 s route refresh. Opening the Orchestration page, and pressing a Refresh or Use button, are owner actions.
3. **A route the owner has connected or turned on may keep itself working:** its own session upkeep and its model list, at most once every 10 minutes.
4. **A route whose plugin is off** spawns nothing and calls nothing.

## Call 1 (review 4, blocking 1): the Other-agents "Add" is a link

- For an Other-agents preset, "Add" is a link to the existing Other-agents card, as Install and Turn on are.
  - The Orchestration page has no write action for agents.
  - No one-agent add route is built.
- **No snapshot or cached row holds agent records, args or env values.** Env values can hold keys. The ACP source shows only each agent's name and whether its command resolves.
- **Tests:**
  - The ACP source's only action is a link.
  - A snapshot built while a configured agent's env holds a sentinel value never contains that value.

## Call 2 (blocking 2): automatic paths, and the exceptions the main session accepts

a. **Connected ChatGPT upkeep stays.**
   - For any flag state where the owner has signed in inside Tabs, the existing refresh (`getSession`, `listModels`) runs at most once per 10 minutes, while that state lasts.
   - It never runs when the flag is `disconnected` or the ChatGPT plugin is off.
   - Pin this with a test: at most one refresh per 10 minutes, and zero when disconnected or off.
   - Rewrite line 93, and every other sentence that says no automatic path refreshes the token, so the text matches.

b. **Cursor and Grok.**
   - When the plugin is off, the 20 s route refresh skips it entirely: no status spawn and no model-list spawn. Review 4 cites S/providers/keys.ts:34-37 and cursor-cli/status.ts:34-38. This goes in MOS-0.
   - While the plugin is on:
     - its readiness check keeps its existing 60 s cache;
     - its model list (`models`, `--list-models`) is cached for 10 minutes, instead of refreshing about once a minute.
   - **Tests:** zero spawns when the plugin is off; at most one model-list spawn per 10 minutes when it is on.

c. **MOS's own Codex and Claude light probes do not run at boot or on a timer.**
   - They run when the owner opens the Orchestration page: at most once per 10 minutes per source, including while the page stays open. They also run on that source's Refresh.
   - On automatic paths, MOS shows only:
     - PATH presence, from the existing cached login-shell lookup (at most once per boot per CLI, and again on Refresh);
     - the last stored result, with the time it was taken.
   - No automatic path runs a CLI handshake, an `auth status`, a `-p` run or any network call.
   - Add a boundary case: boot plus three interval ticks, with every fake CLI on PATH, spawns nothing but the login-shell lookup.

d. **Section 5 records (a) to (c) as main-session calls, and D5 is withdrawn.**

## Call 3 (blocking 3): the ChatGPT gate

- MOS-0 gates only `disconnected`, the state where the owner never signed in inside Tabs.
  - `needs_connection`, `reauth_required`, and `connected` without sharing keep the 10-minute re-read from call 2(a).
  - That way, a fix the owner makes on the ChatGPT website is noticed.
- The ChatGPT row's Refresh calls the card's `publicStatus`. That is an owner action, so pressing Refresh after a fix works at once.
- Change `planModels.flag.test.ts` to pin:
  - zero `getSession` calls when disconnected;
  - at most one per 10 minutes in the other states;
  - one on Refresh.

## Call 4 (blocking 4): locale catalogs and leases

- **Locale catalogs are soft files**, under the waves model (DECISIONS, "Parity after pass 3"):
  - every MOS package adds only its own keys to them;
  - merges keep both sides;
  - no package waits on another just for a catalog.
- Correct every catalog path from git objects at bf76608f6. Review 4 found es.json at packages/desktop/src/shared/locales/es.json, not packages/desktop/i18n/.
- List the current catalog holders (QF-I, NM-D1, NM-S1, TAB-2) in the lease table as soft rows.
- **Check what the i18n test at bf76608f6 requires for a new or changed key.** QF-I's last review needed a changed string in en.json and in all 10 locales. List every catalog each package must touch.
- Hard files keep the Waits-for rule.

## Call 5: D4 stays, and every surface agrees with it

- The untouched default may move without a click only to a route that the owner connected or turned on inside Tabs and whose payer is plan or local:
  - the ChatGPT plan, after sign-in with sharing;
  - a local server;
  - the Claude plan, once the owner has pressed Turn on, if the design's facts allow it. Say which, and why.
- Cursor, Grok and hosted Other servers are offered with one Use click, with their payer shown.
- **hasModelRoute, Health and onboarding must agree with `globalModel()`.** On a Mac where the untouched default has no automatic target:
  - Telegram, iMessage and routines answer with one clear line: no model is picked yet, and where to pick one;
  - Health and onboarding say "pick a model", not "ready".
- Test that text.

## Call 6: ChatGPT and owner call 1

- **The designer's reading is confirmed.** For ChatGPT, signing in inside Tabs is the owner's act of turning it on. So ChatGPT reads Connected, Needs attention or Sign in, and never "Ready to turn on".
- Call 1's intent, that nothing turns itself on, holds.
- Record this in section 5 as the main session's reading.

## Review 4 non-blocking items that are now required

- **Item 1:** no `execFileSync` on the boot or probe path.
  - Read power through the `power.read` seam, stubbed in the rig, and off the boot path.
  - Add `pmset` and `ioreg` to the argv list and to Table B.
- **Item 2:** list the `initialized` notification in boundary case (a).
- **Item 3:** covered by call 2(a).
- **Item 6:** name packages/desktop/e2e/pr/settings-registry.snapshot.json and packages/protocol/src/settings-registry.test.ts in every package that adds, moves or retargets a settings id, with the `UPDATE_SNAPSHOT=1` step.
- **Item 7:** add QF-F1 and QF-H to the lease table. Do not import `LOW_MEMORY_PCT` from runner.ts. Either export it from memory.ts in its own commit, or copy it with a drift test.
- **Item 8:** the orchestration server plugin is `hidden: true`. State its behaviour when off, and test it.
- **Item 9:** split MOS-1b into the rig with its fakes, then the adapters. Each package must fit one agent and one round.
- **Item 10:** give one gap line each to `responseStreamingMode`, `sidebarAutoSettleAfterDays`, `followUpBehavior`, and the bulk Enable all and Disable all. Each line says one of:
  - built;
  - already there (name the Tabs setting);
  - n/a, with a reason;
  - left to the parity plan (name the row id in parity/verify-1220/merged-rows-3.json).
- **Item 11:** `imports.test.ts` fails on a seeded bad-import fixture, so it is red first.
- **Item 12:** add peek functions for Cursor and Grok, as `peekStatus` is for Codex, so a page open within 10 minutes does not respawn them.

## Writing

The design body must stand on its own. No sentence in sections 0 to 5 may contradict these calls. The Revisions section lists the changes, but a builder reads the body.
