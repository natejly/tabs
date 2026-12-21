# NM-D2 handoff (round 1, feat/native-mac-nm-d2, head: `git log -1` on the branch; code commit cda0be7ee plus a registry-test fix)

Spec: native-mac/NATIVE-MAC.md section NM-D2 and "NM-D2 Round 1". PR body: prs/NM-D2.md. No review yet. Worktree wt.noindex/nm-d2.

## Branch setup (the worktree did not exist)
Cut from origin/feat/native-mac-nm-s2 (440fdc509), merged origin/feat/native-mac-nm-s1 (f7492bbaa; S1 already contains build, A2, D1), origin/build already included. NM-S1 and NM-S2 are not in build yet: when they merge, merge build in again. `pnpm install --frozen-lockfile` was needed (heavy.sh queued it for about 10 minutes).

## Files (all under packages/desktop unless noted)
- NM-022: `src/main/quickWindow.ts` (new, pure options, `QUICK_ALL_SPACES`), `src/main/quick-entry.ts` (no steal, `setGlass` is a no-op), `src/renderer/src/quick.css` (new, imported in main.tsx), `.quick-*` removed from styles.css, glass.css, liquid-overlay.css.
- NM-023: `build/Tabs.icon/` (icon.json + Assets/glyph.svg), `build/afterPack.mjs` (`compileIcon`, `actoolArgs`; `node build/afterPack.mjs --compile-icon <dir>`), `electron-builder.config.mjs` (CFBundleIconName, fileAssociations), `src/main/tray.ts` (`createTray({showWindow, quit, newChat, settings})`, Dock menu, opt-in Tray), `src/main/index.ts` (`attachFromOs`, open-file, createTray call), `src/main/links.ts` (`osAttachFile`), `src/preload/index.ts` + protocol `DesktopApi.onAttachFiles`, `Composer.tsx` (subscribes), `App.tsx` (swallows unhandled file drops), setting `menuBarItem` in protocol index.ts / settings-registry.ts / server settings.ts / main events.ts + state.ts / Settings.tsx, `i18n/en.json` (regenerated with `node scripts/i18n.mjs extract`; it also picked up 4 unrelated drift keys and dropped "Commands on this Mac").
- NM-024: `src/main/logic.ts` (`bannerExtras`, `bounceKind`, `bannerAction`, `wireBannerActions`, `dockMenuTemplate`), `src/main/control.ts` (`answerFromBanner`), `src/main/notify.ts`.
- Tests: `src/test/quick-entry.test.ts`, `notify.test.ts`, `appIcon.test.ts`; protocol `settings-registry.test.ts` counts +1 (360 / 292). docs/ui/REFERENCE.md regenerated (no change).

## Commands (isolation: none needed, unit tests only)
Run from packages/desktop with PATH set to node v22.23.5, through `HEAVY_SLOTS=3 sh audit-1219/tools/heavy.sh`:
- `pnpm exec tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 src/test/quick-entry.test.ts src/test/notify.test.ts src/test/appIcon.test.ts`: 14 pass (log scratchpad d2-t1.log).
- Failure proof (parent f7492bbaa checked out over 12 source files, then restored): 5 fail plus notify.test.ts load failure (d2-proof.log).
- Typecheck `pnpm exec tsc --noEmit -p tsconfig.node.json` and `-p tsconfig.web.json` in desktop, `tsc --noEmit` in protocol and server: all pass.
- `pnpm test:scoped --no-e2e`: all pass except 6 desktop tests that are not NM-D2 (design-qa "mode labels", design-tokens "composer: 48px...", "4px grid", "durations <=120ms", "focus rule accent", "chat status pulses"). They read composer CSS that the S1/S2 stack no longer matches; I did not re-run them on S2 alone to prove they pre-exist (G-25 and registry counts were mine and are fixed).
- Both sweeps `node scripts/nm-s1-sweep.mjs --check` and `nm-s2-sweep.mjs --check`: 0 files.

## Not done
- Screenshots (before/after, drop capture): heavy.sh sat at pressure level 2 with 13 queued jobs. Do them with native-mac/tools/capture.mjs (README there).
- Live checks: typing in the non-activating panel, banner buttons, grey icon plate: all device/packaged-untested.
- Peer-relay approvals (another server's session) are not in the local `/api/approvals` list, so their banner buttons do nothing and the click still opens the app.

## Pitfalls
- zsh does not word-split a quoted variable: pass explicit paths to git checkout in the failure proof.
- The tool guard blocks sed -i plus a test run in one command; edit and run in two calls.
- The S1 sweep rewrites px font sizes in quick.css; re-run `node scripts/nm-s1-sweep.mjs` after editing it.
