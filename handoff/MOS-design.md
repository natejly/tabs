# Handoff: MOS design (models and orchestration settings)

Design file: /Users/natejly/Desktop/personal-agent/audit-1219/design/models-orchestration-settings.md (1025 lines, very long lines).
Applies to: **revision 9, pin 4f97144ae** (INT-1223 merged tree, includes MA-2 862729add; MA-3 open). Nothing was run.
Inputs: design/models-orchestration-settings-calls-11.md (calls 11 to 14), calls-7.md (7 to 10), calls-5.md (1 to 6), review-8a.md, review-8b.md. Per call 11 the design is accepted without a ninth review round: one verifier checks that each call landed; the MOS package reviews check again by class.
Sections 6 to 12 are history; section 6 now opens with "Section 13 supersedes any sentence of sections 6 to 12 that disagrees". **Section 13 lists every call item and the line where it landed.**

## What revision 9 changed
- **No timer after an owner action (call 11).** The 30 s confirm probe, `CONFIRM_AFTER_MS`, the 60 s install re-look and "at most two probes" are gone. A page open runs one probe per source; a worse result is shown at once with its age, "checked just now" and Refresh. The general rule is written once in rule 0.1 item 6 (line 44). The install re-look runs when the install command exits (event, no timer); later binary or PATH changes are seen by the once-per-interval check. Reading question 4 closed. MOS-2's blocking rule: "a second probe for one page open".
- **Rig sees long timers (call 12).** Long-horizon phase (25 h, hops of at most 1 h, `settle()` each) in both boots (line 267); `rate.per` gained `hour`, `6h`, `day`; re-arming `setTimeout` chains join the inventory pattern table (279); `mustFire: false` needs a period and a unit test that fires it once (284, 269).
- **Tests and routes named (call 13).** MOS-4 desktop-only: `orchestration` into `desktopOnly` (nav.test.ts:96-107, list at :101), page lists nav.test.ts:44 and personas.test.ts:10, Parity.swift unchanged. MOS-0a edits claude-plan/status.test.ts case 13 (starts :71, skew at :84); BG-SV1 hold sentence deleted (af6abe90e is an ancestor of the pin); MOS-0e names chatgpt/auth.test.ts; MOS-0f names startengines.test.ts and ownerstart.test.ts. MOS-1c: PUT /api/sources/prefs and POST /api/sources/refresh are `owner` rows in routeclass.test.ts. Class rule written once in "Rules for all" (line 400).
- **Call 14 items** all landed (see section 13): `isOff('local')` empty row, W3 "zero network of any kind", seams unset in W3 boots, `ChildProcess.prototype.spawn` wire, gap rows 3 and 4, reading questions 1 and 3 decided, every SDK control subtype recorded, waits re-derived (MOS-0d waits for MA-3 only; MOS-0c for TAB-2 only), BG-DL added to MOS-10, `quiet=1` server side is MOS-1c's, cut lines for MOS-0a, 0d, 0g, 3, 5, 9, 10, `SETTINGS_PATHS.mainModel` (key MOS-0b adds, MOS-4 retargets), `cliChatInfo` "add an `isOff` check", registry.ts import alphabetical plus pluginModules.test.ts:39.

## Left to the package specs
- Each spec re-derives files, tests and waits at its start commit (class rule). Existing tests found then go on a "Files added" line; the main session re-checks the waits.
- MOS-1c spec: name the existing settings read route whose class the `GET /api/sources` read copies (routeclass.test.ts only tables POST, PUT, PATCH, DELETE).
- MOS-0 spec: write `allow.ts` entries with `per: 'hour' | '6h' | 'day'` where needed (health daily job health/index.ts:55; manifest fetch providerupdates/index.ts:74), record the SDK argv and every control subtype of the idle probe.
- MOS-4 spec: decide whether `orchestration` needs a `desktopOrder`; check settingsNames.test.ts against the `mainModel` retarget.
- Waits (TAB-2b and TAB-3 dropped) rest on review 8b's two-dot diff. A plain `git diff --name-only 4f97144ae <branch>` is noisy for branches behind the pin, so re-check at schedule time.

## Facts verified at 4f97144ae (git objects only)
- Calls 13 and 14 facts: nav.test.ts:44 (exact list), :96-107 test with `desktopOnly` at :101; personas.test.ts:10; Parity.swift `desktopPages` (line 16, per review 8b); routeclass.test.ts first test is "every mutating route is classified" over a `CLASS` table; pluginModules.test.ts:39 (descriptor order); `SETTINGS_PATHS` at protocol/src/settingsNames.ts:55 built from `SETTINGS_WHERE` (a `models` key exists, `mainModel` does not); health/index.ts:55 `setInterval(run, DAY)`; providerupdates/index.ts:74 `setInterval(tick, 6 * HOUR)`; chatgpt/session.ts planModels TTL (30 s error, 10 min); startengines.ts `DEGRADED_TTL_MS` 10 s.
- Earlier facts (engine ids and plugin ids, `-p` rule, usage argv status.ts:74, `fetchRaw` :114-127, `localBaseFor` falls to `activeBase`, desktop polls ClaudePlan.tsx:27, CodexSettings.tsx:22, Usage.tsx:100, Health.tsx:45) are in the design header and facts 13 to 20; unchanged since revision 8.
- Leases: BG-SV3 (`origin/fix/bg-server-plugins`, tip 9ed828b47) holds keys.ts, startengines.ts, cursor-cli/status.ts, grok-cli/status.ts; GP-2 holds the four engine `index.ts` files; ma-3-caps holds local files; TAB-2 holds router.ts; BG-DL holds settings-registry.ts, ModelSelect.tsx and settings-registry.test.ts; QF-F1 holds health.

## Unverified
- The SDK's own argv for the idle discovery session (caps.ts:62-90); `node:timers/promises` not mocked by `mock.timers`; `http2.connect` through `tls.connect`: all left to the wires self-test.
- Whether ownerstart.test.ts:95-103 and :133-138 and chatgpt/auth.test.ts:137-146 really need edits: named as "check and edit" (they use a 700_000 step and an `admit: () => {}` fake; the spec confirms).
- When INT-1223 merges, re-pin and re-check facts 13 to 20 and the lease rows first.

## Pitfalls
- No heredocs or shell redirection (tool guard); use Edit or Write only. The design is too big to Write whole: use Edit with exact fragments, read with offset and limit.
- Read code only via `git -C /Users/natejly/Desktop/personal-agent/app show 4f97144ae:<path>` or `git grep ... 4f97144ae`. Never touch app or worktrees; refs/ is untrusted.
- Section 13 cites line numbers of this revision; any later edit above it shifts them.
