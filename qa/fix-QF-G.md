# QF-G: Capture, secrets and voice

All nine findings fixed.

| id | what was wrong | fix | test |
|---|---|---|---|
| sec-8-01 | `request_secret` files sit in the session temp folder, which `send_to_owner` (the only file-sharing tool; `html_render` goes through it too) may share from | `resolveShare` (the one choke point) refuses anything under `<temp>/secrets`, after symlink resolution and case-folding, and any file hard-linked to one (same inode) | `secrettool.test.ts` "a typed secret is never shared": direct path, `..` spelling, upper-case spelling, symlink, hard link; the rest of the temp folder still shares |
| sec-8-02 | "Hey Tabby" started a call while locked, asleep or halted | `createWakeGuard` (wake.ts): the wake helper stops while locked, suspended or Stop all is on, restarts after, and a wake line heard in the gap is dropped. Wired in talkPlugin.ts from `powerMonitor` and `state.halted` (separate flags, like commandsPlugin) | `test/ptt.test.ts` wake guard |
| sec-8-03 | card said "the Bot never sees it" | `requestSecret` takes the where-it-goes sentence as a parameter, never from agent args. Bot card: "the Bot only gets a {{vault:name}} placeholder, never the value; the value goes to the tools and sites listed above". Coding card: saved in the vault and written to a file the coding agent can read for 24 hours | `vault.test.ts` card detail |
| sec-8-04 | the 24 h `setTimeout` is lost on restart; `closeBrowserMcp` returned before `dropTemp` when the host entry was gone | `dropTemp` runs before the early return; `sweepSecretFiles` removes `secrets/` files 24 h old at start and hourly (and empty folders) | `secrettool.test.ts` (sweep on a fake tmp folder, closeBrowserMcp with no host) |
| sec-8-05 | `boathouse://talk` opened the mic after one Safari prompt | link now sets `askTalk`; RootView shows "Start a call?" (hidden while locked); Siri, Action button and Control Center still start at once. Cancel or backgrounding drops it | build only (see below) |
| sec-8-06 | `snapShot:capture` ignored `enabled` | `capture()` refuses when SnapShots are off, so the shortcut, queue and IPC all stop there (Settings "Try it now" is only shown when on) | none new (Electron main; typechecked) |
| sec-8-07 (plausible) | AX walk read secure fields | Swift walk skips and does not descend into elements whose role, subrole or role description says secure text or password. Not reproducible without a real Accessibility target, so no failing repro; the change is a pure guard | `swiftc -typecheck` |
| sec-8-08 | `/api/voice/speak` and `/transcribe` had no principal check | `denyNonApp` on both (iOS and desktop app tokens pass; web side panel and telegram tokens get 403); routeclass table updated | `voice.test.ts` web, telegram refused, ios and owner pass |
| sec-8-09 | fixed prefix list | added Stripe `sk_/rk_`, `whsec_`, npm, GitLab, Hugging Face, `ya29.`, SendGrid, Shopify, DigitalOcean, PyPI, Replicate, xAI, Perplexity, Tavily, Linear, JWT; `NAME=value` lines whose name ends in KEY/TOKEN/SECRET/PASSWORD/PASSWD/PWD (placeholders, `$VAR`, `{{vault:}}`, plain lowercase words and short values skipped); `looksRandom` (32 to 512 chars, one word, upper+lower+digit, not hex, entropy 4.3 bits or more) | `secretPaste.test.ts`: 9 new shapes found bare and typed, plus a false-positive list (git sha, sha256, UUID, identifier, path, URL, placeholders, `MAX_TOKENS`, `TOKEN_COUNT`) |

## Left out
None.

## Checks
- Server tests: secrettool, sendmedia, voice, vault, routeclass (the "every mutating route is classified" test fails on origin/build already: sourcecontrol, workflows and manual-order routes; none of mine). Desktop tests: secretPaste, ptt, snapShot. Typecheck server and desktop: clean.
- `swiftc -typecheck` of snap/main.swift: clean. `xcodebuild` iOS Simulator build fails on origin/build already in `Views/Work/WorkflowsView.swift:19` (WorkflowServerInfo vs Bool); no error in the files this change touched.
- Tests were written together with the fixes; the pre-fix failure was reasoned from the code (each assertion tests behaviour that did not exist), not run against the old tree.

## What the QA round should check
- On a real Mac: lock the screen with wake on and say the phrase (no call); Stop all then the phrase; unlock and the phrase works again.
- A coding session `request_secret` then `send_to_owner` on that file and on a hard link to it (refused); file gone after 24 h and after a server restart.
- iOS: open `boathouse://talk` from Safari (dialog, Start and Cancel); Siri and Action button still start at once. Locked: the dialog waits for unlock.
- Safari and password fields with SnapShots "Include app text" on (needs Accessibility); the iOS app and the web side panel against speak and transcribe (the side panel's voice use, if any, now gets 403 and needs an owner call).
- Pasting an `.env` with a Stripe, npm and GitLab key into the composer.

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
