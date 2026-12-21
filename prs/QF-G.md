## QF-G: capture, secrets and voice

Fixes nine QA findings (sec-8-01 to sec-8-09) around typed secrets, the wake phrase, SnapShots, the iOS talk link, voice routes and secret detection. One commit on top of `build`; no conflicts.

### What changed and why

| id | change |
|---|---|
| sec-8-01 | `resolveShare` (the one choke point for `send_to_owner` and `html_render`) refuses anything under `<temp>/secrets`, after symlink resolution and case-folding, and any file hard-linked to one. |
| sec-8-02 | `createWakeGuard` (wake.ts): "Hey Tabby" no longer starts a call while the screen is locked, the Mac is asleep or Stop all is on. The wake helper stops and restarts afterwards; a wake line heard in the gap is dropped. Wired in talkPlugin.ts. |
| sec-8-03 | The `request_secret` card says where the value goes. The text is a parameter, never from agent args. Bot: only a `{{vault:name}}` placeholder, never the value. Coding agent: saved in the vault and written to a file the agent can read for 24 hours. |
| sec-8-04 | `dropTemp` runs before the early return in `closeBrowserMcp`. `sweepSecretFiles` removes `secrets/` files older than 24 h at start and hourly, so a restart no longer leaves them. |
| sec-8-05 | `boathouse://talk` sets `askTalk`; RootView shows "Start a call?" (hidden while locked). Siri, Action button and Control Center still start at once. Cancel or backgrounding drops it. |
| sec-8-06 | `snapShot:capture` refuses when SnapShots are off (shortcut, queue and IPC). |
| sec-8-07 (plausible) | The Swift accessibility walk skips and does not descend into secure text and password elements. |
| sec-8-08 | `denyNonApp` on `/api/voice/speak` and `/transcribe`. iOS and desktop app tokens pass; web and Telegram tokens get 403. The review confirmed no web client calls these routes. |
| sec-8-09 | Secret detection covers Stripe, npm, GitLab, Hugging Face, `ya29.`, SendGrid, Shopify, DigitalOcean, PyPI, Replicate, xAI, Perplexity, Tavily, Linear and JWT shapes, `NAME=value` lines ending in KEY/TOKEN/SECRET/PASSWORD/PASSWD/PWD, and a `looksRandom` entropy check. |

Packages touched: `packages/server`, `packages/desktop` (main, renderer, Swift snap helper), `ios/Boathouse`.

### Tests and proof

- New tests: `secrettool.test.ts` (direct, `..`, upper-case, symlink and hard-link refusal; sweep; closeBrowserMcp with no host), `ptt.test.ts` wake guard, `vault.test.ts` card detail, `voice.test.ts` (web and telegram refused, ios and owner pass), `secretPaste.test.ts` (9 new shapes plus a false-positive list). `routeclass.test.ts` table updated.
- Fail-without-fix, shown in review 1: with the five source files reverted to origin/build, `secrettool` plus `voice` gave 0 pass, 2 fail, and `secretPaste` plus `ptt` gave 8 pass, 2 fail.
- Review 1 ran desktop `secretPaste`, `ptt`, `snapShot`: 21 pass. Server `secrettool`, `sendmedia`, `voice`, `vault`, `routeclass`: 75 pass, 1 fail.
- The one failure, "every mutating route is classified" in `routeclass.test.ts`, is already failing on origin/build (sourcecontrol, workflows, manual-order routes). It is not from this change.
- `swiftc -typecheck` of `snap/main.swift`: clean.
- iOS Simulator build fails on origin/build already at `Views/Work/WorkflowsView.swift:19`; no error in the files touched here. sec-8-05 has no automated test (SwiftUI dialog, no UI test target); sec-8-06 is a one-line guard checked by typecheck only.
- Typecheck of `packages/server` and `packages/desktop` at 5b5f0f81c: clean (both exit 0, no errors).

### Behaviour the owner will notice

- Opening `boathouse://talk` from Safari now asks "Start a call?" first.
- The wake phrase does nothing while locked, asleep or after Stop all.
- Secret cards state where the value goes.
- Bare API keys and `.env` lines from more services trigger the "looks like a key" prompt in the composer. Some long mixed-case identifiers may too; sending anyway still works.
- The web side panel and Telegram tokens get 403 on speak and transcribe (no current caller).
- SnapShots shortcut does nothing when SnapShots is off.

### Known minor items (review 1, non-blocking)

- `looksRandom` and `KEYBOARD_KEY=ArrowLeft` can false-positive; the owner can send anyway.
- The wake guard tracks `running` itself, so a helper that exits on its own is restarted only by a toggle or lock cycle.
- A file the agent itself moves out of `secrets/` is not covered (the agent could already read it).

### Manual checks for the QA round

- Mac: lock with wake on and say the phrase (no call); Stop all then the phrase; unlock and the phrase works.
- Coding session `request_secret`, then `send_to_owner` on the file and a hard link (refused); file gone after 24 h and after a server restart.
- iOS: `boathouse://talk` from Safari (dialog, Start, Cancel); Siri and Action button start at once; locked, the dialog waits for unlock.
- Safari and password fields with SnapShots "Include app text" on.
- Paste an `.env` with Stripe, npm and GitLab keys into the composer.

Spec: `audit-1219/qa/fix-QF-G.md`. Review: `audit-1219/qa/reviews/QF-G-1.md` (pass).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
