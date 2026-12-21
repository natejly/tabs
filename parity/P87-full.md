# P87 Browser profiles, Private windows and a second window (full pass)

Branch feat/parity-p87 (no earlier PR existed; the worktree was clean). Rows: browser-preview-16, chrome-behavior-001. Both built.

## Built
- browser-preview-16 (profiles)
  - Built-in Default and Private (in-memory partition `boathouse-web-private`, gone when Tabs quits; a Private tab's address is not stored) plus up to 24 named profiles on `persist:boathouse-web-p-<id>` partitions with their own cookies and storage.
  - shared/webProfiles.ts (pure rules, tests in src/test/webProfiles.test.ts), main/webProfiles.ts (list file `browser-profiles.json` under the data root, IPC, clear data, removed profile folders swept at next launch).
  - main/webGuard.ts accepts Default, Private and named-profile partitions (malformed ones pin to Default); main/web.ts locks profile sessions like the owner's, refuses attaching to a removed profile, and keeps non-Default visits out of address suggestions.
  - Renderer: tab profile per tab ref (lib/webProfiles.ts, a tab keeps it for life; links open in their page's profile), profile badge on tabs not on Default (BrowserStrip), right-click the + for New tab in <profile>, New private tab, New window, New private window; palette commands for the same.
  - Settings > Browser > Profiles (ProfilesBlock.tsx): list, add, rename, set default, clear cookies, remove (confirm). Registry row `general.browser-profiles`.
  - Bots and hand-off stay on Default: the hand-off from another profile is refused with a message (WebTab openHand/moveToBot); botRelay only lists Default-session tabs; no sign-in offers or Pin to sidebar for non-Default tabs; "Clear site data" acts on the tab's own profile.
  - Import from Chrome into a chosen profile (cookies only, sign-ins) via a profile select in the import sheet (`chromeOwner:run` 4th argument).
- chrome-behavior-001 (windows)
  - New window and New private window open a second app window through the P63 popout plumbing (a fresh tab in its own window); a private window keeps every tab opened in it private.
  - Chords in shared/appChords.ts: `newwindow` Mod+Alt+N, `privatewindow` Mod+Alt+Shift+N; File menu items; labels in keybindings.

## Left out
None. Decision made: Cmd+N stays New tab (Cmd+Shift+N is already New note), so New window and Private window use the chords above.

## Settings added
No server settings. Profiles are per-device desktop state (browser-profiles.json). Registry row general.browser-profiles (search entry). Registry test counts updated (they were already stale on origin/build by 6).

## Checks
Typecheck protocol and desktop through the limiter; no new errors (baseline ModelSelect.tsx and PrDetail.tsx syntax error exist on origin/build). Unit tests: webProfiles, webGuard (new profile test); webGuard test "every key without Cmd stays with the page" fails on origin/build already (Cmd+Y is the history chord).

## QA later
Right-click + menu, badge, two simultaneous logins in two profiles, Private tab gone after quit, Private window opens and its new tabs are private, remove profile closes out (tabs fall back to Default after reload), hand-off refusal toast, import into a profile, File menu items, packaged build (partition folders swept).
