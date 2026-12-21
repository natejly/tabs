## P52 (rest) Page dialogs, auth, beforeunload and error pages

**Built in this pass** (first pass #1525 built chrome-behavior-100/101/102/104, browser-preview-26 sign-in, quit-with-downloads)
- chrome-behavior-099 / browser-preview-25 JS dialogs: owner tabs answer alert/confirm/prompt through the Page domain as "<origin> says", with "Prevent this page from creating additional dialogs" from the second dialog within 10 s (until the page navigates). prompt() uses a text sheet. beforeunload is answered through the same path (Leave/Stay). If the debugger cannot attach, Electron's own dialogs run as before. (main/pageDialogs.ts installJsDialogs, shared/pageDialogs.ts)
- chrome-behavior-100 sign-in sheet: now a shared sheet with native vibrancy (glass) behind a transparent page where the main window has it; also used by prompt().
- Agent-visible auth state: a Bot tab's HTTP sign-in ask (default stays cancel) is recorded and shown as a `sign-in:` line in the browser tool's status.
- browser-preview-26 passkey status: Settings > Browser "Passkeys" row with a Check button asks an open owner https tab for `isUserVerifyingPlatformAuthenticatorAvailable` (nothing is created). Unverified on a signed build.
- Tests: pageDialogs.test.ts (heading, guard, auth status); settings registry counts updated (281 / 226) for the new row.

**Left out**
- browser-preview-25 certificate interstitial: reason 4/DECISIONS (P98 owns it, not merged; electron#55799), no certificate-error listener.
- Real passkey sign-in with Touch ID: reason 3, needs a signed build with entitlements; only the status probe is built.

**Settings added:** registry row general.passkeys (button, no stored value).

**QA later:** alert/confirm/prompt wording and prevent-more on a page that loops alert(); beforeunload prompt appears once (not twice) on tab close and navigation; sign-in sheet glass look and Cancel/Esc; Bot tab on a 401 page shows `sign-in:` in status; Passkeys Check on a signed vs unsigned build; DevTools open on a tab still shows native dialogs. Nothing was run in Electron.
