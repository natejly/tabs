# NM-D2 review 1 (feat/native-mac-nm-d2, 6106b1eff)
Verdict: changes.

## Base
- origin/build is an ancestor of HEAD, and `git merge-tree` against origin/build shows no conflicts. The branch is stacked on NM-S1 and NM-S2, which are not in build yet. Merge build again when they land.

## Closed items (held under my checks)
- Typecheck passes: desktop tsconfig.node.json, desktop tsconfig.web.json, protocol and server (logs `d2r1-tc1..4.log` in the scratchpad).
- The 14 added tests (quick-entry, notify, appIcon) pass inside `pnpm test:scoped --no-e2e` (log `r1-scoped.log`).
- Quick-entry window options: panel type on darwin, no `steal`, `QUICK_ALL_SPACES`.
- Dock menu template and the opt-in menu-bar item, `Quit Tabs`, no `setTitle`.
- en.json has the new keys: Approve, Deny, Quit Tabs, New Chat, Settings…, Show Tabs in the menu bar.
- The `.quick-*` rules moved cleanly out of styles.css, glass.css and liquid-overlay.css.

## Blocking
1. **A banner Approve button approves approvals the card does not allow inline** (security regression).
   - `bannerAction` (main/logic.ts) ignores the server's `inline` flag from `GET /api/approvals`.
   - server `inlineOk()` (approvals.ts ~272) says "the one place that decides whether an Inbox row gets Approve/Deny. Anything unsure opens the card". It is false for forced, taint, policy and strict cards and for the non-plain-shell, subagent and automation surfaces. Waiting-list buttons (waiting/surfaces.tsx) honor it.
   - `/resolve` only refuses Touch ID without proof, so `allow-once` on a forced card succeeds from a banner that shows only a title and a one-line body.
   - Probe (a test file passing the classifier a pending row with `inline: false`): `bannerAction(0,'f',[{approvalId:'f',actionHash:'hf',inline:false}])` returns `kind: 'resolve'`. Expected `open`. The probe failed.
   - Fix: carry `inline` through, and make Approve open the app unless `inline === true` (Deny stays). Add the test.
2. **The quick-entry panel fails its acceptance in light mode** (placeholder contrast at least 4.5:1, no wrong-theme chips).
   - After shot: `shots/NM-D2/after/quick-entry__glass-light.png`.
   - The placeholder is near-white on a light grey panel (about 1.3:1). The Bot chip and the kbd chips are dark slabs on a light panel. It looks like dark-theme tokens on a light vibrancy window.
   - Before shot for comparison: `shots/before/quick-entry__glass-light.png` (light theme, readable). Glass-dark is fine.
   - Fix: make the quick window follow the light or dark appearance (panel `nativeTheme` and token scope), and sample the contrast.
3. **Not verified:**
   - Solid-light and solid-dark `quick-entry` shots do not exist. capture.mjs shoots the quick entry only in the glass variants, so the spec's four-variant acceptance is unmet.
   - The `chat-main` shot after a file drop, with the attachment chip in the composer, is missing. I captured only the plain chat-main, which shows no drop.
   - No shots at the smallest window.
   - Add a capture step for these, or report that the tool cannot take them.
4. **`pnpm test:scoped --no-e2e` is red: 6 desktop failures.**
   - The failing tests are design-qa "mode labels" and "focus rule", and design-tokens "4px grid", "durations", "composer 48px" and "chat pulses".
   - They read S1/S2-stack CSS, not D2 lines: D2's CSS diff only removes `.quick-*` rules.
   - The fixer never proved they predate D2. Prove it on the S2/S1 tip, or get the stack to fix them, before this passes.

## Minor
- `osAttachFile('/x/pdf')` (a file named `pdf` with no dot) returns type `application/pdf`, because `lastIndexOf('.')` is -1 and the slice returns the whole name. Same for `png`. Probe failed. Require a dot.
- Tray is now off by default on every platform, and the setting is `scope: 'mac'`. Closing the window hides it ("stay alive in the tray"). On the Linux dir target nothing brings it back. Create the tray on non-darwin always.
- Banner Approve for a peer-relay approval does nothing and the click opens the app (the fixer noted this).
- notify.test.ts mostly regex-matches source. The `flush` and `notifyCode` wiring of `resolveApproval` is untested.
- I did not re-run the fixer's fail-without-fix proof. Probes 1 and 2 above prove the logic gaps are real.

## Commands
- `pnpm test:scoped --no-e2e` through heavy.sh: 6 failures (above), everything else passes.
- Probe file `src/test/zz-probe-d2.test.ts` (2 tests, both failed). Deleted; git status is clean.
- tsc ×4: all exit 0.
- `native-mac/tools/build.sh` plus `capture.mjs --only quick-entry,chat-main` (port 46112): shots in `audit-1219/native-mac/shots/NM-D2/after/`.
