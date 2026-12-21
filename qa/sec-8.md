# sec-8: capture, microphones and secrets

Snapshot: c097eee6255e813d75991559adf86019947834d7 (read-only). Scope: #1671 SnapShots, #1550/#1619/#1635 secret handling, #1731 dictation and instant commands, #1734 Talk, #1744 iOS Talk, plus key-storing merges sampled (#1721 APNs key, #1613 sealed Brave key).

| id | sev | where | finding |
|---|---|---|---|
| sec-8-01 | medium | claude-code/secrettool.ts:47-52, sendmedia.ts:59,147 | `request_secret` file sits inside the `send_media` allowed root and is not refused, so the agent can post the plaintext secret into the transcript/phone |
| sec-8-02 | medium | desktop TalkHost.tsx:120-125, main/talkInput.ts | "Hey Tabby" wake starts a call with no lock-screen or Stop-all gate (dictation and commands have both) |
| sec-8-03 | low | vault/tools.ts:95 | request_secret card says "the Bot never sees it", but the coding agent is handed the plaintext in a file |
| sec-8-04 | low | secrettool.ts:52, browsermcp.ts:187-189 | secret file purge relies on a 24 h in-process timer and on a host entry that does not survive restart; file can linger |
| sec-8-05 | low | iOS AppState.swift (beginTalk, .talk deep link) | `boathouse://talk[/<id>]` from any page/app opens the mic and starts a call with no confirmation |
| sec-8-06 | low | desktop main/snapShot.ts:43,89 | `snapShot:capture` IPC ignores the `enabled` setting |
| sec-8-07 | low | desktop/native/snap/main.swift:51 | AX text walk does not skip secure text fields |
| sec-8-08 | low | server voice/index.ts:87,109 | `/api/voice/speak` and `/transcribe` have no principal check; any paired device spends the owner's OpenAI key |
| sec-8-09 | low | desktop lib/secretPaste.ts:2-3 | key detector covers a fixed prefix list only; other keys (Stripe, npm, GitLab, JWT, `*_SECRET=`) paste straight to the model |

## Details

### sec-8-01 (medium) request_secret file can be sent to the owner's chat by send_media
- secrettool.ts:47-52 writes the typed value to `<tmp>/boathouse-share-<sid>/secrets/<name>` (mode 0600, no extension).
- sendmedia.ts:147 makes `tempOf(rec.id)` an allowed share root. `resolveShare` (sendmedia.ts:59-67) refuses by the SECRET regex (`.env`, `.pem`, `.key`, `credentials`...) and `secretReason`; neither matches `secrets/openai_key` (the name is a vault slug, `secrets` is not in DIR_SECRET, `secrets.json/yaml` only matches those exact names). `send_media` needs no owner card (callMedia comment: "Not an approval").
- Scenario: a Claude Code session (possibly steered by prompt injection from a repo file) calls request_secret, owner types the key, then the agent calls `send_media` with that path. `classify` reads it as `txt`, stores it under dataRoot/claude-code/media/<sid>/ (kept until session delete), and shows it in the owner's chat, on paired phones and in any mirrored transcript. This defeats the stated "never enters the transcript" guarantee. Uncertain only in that the agent can already read the file by shell; the harm is persistence and fan-out to other surfaces.
- Fix: refuse any path with a `secrets` segment under the temp root in `resolveShare` (or write secrets to a sibling dir that is not a share root, e.g. `tempOf(sid) + '-secrets'`).

### sec-8-02 (medium) wake phrase starts a hands-free call on a locked or halted Mac
- TalkHost.tsx:120-125: `onWake` calls `start(bot.id)` with no check of screen lock, `state.halted`, or Stop all. `commandsPlugin.ts` and `dictationPlugin.ts` both stop on lock/suspend/halt; talkInput.ts keeps the wake helper (mic open) running through them.
- Scenario: wake is on (default off), Mac is locked on a desk. Anyone nearby, or audio from a video, says "Hey Tabby, read my latest email / what is on my calendar". A call opens, the Bot answers through the speaker. Approvals still gate writes (machine.ts:58 never approves by voice), so this is read/disclosure, not action. Stop all is expected to silence listening; a wake after it starts a new call (the server may still refuse the send; I did not trace that).
- Fix: in main, track lock/suspend/halt like commandsPlugin and drop `talk:wake` (and stop the wake child) while locked or halted; in `start`, refuse when halted.

### sec-8-03 (low) card wording is wrong for the coding path
- tools.ts:95 detail ends "the Bot never sees it". For `request_secret` the value is written to a file and its path returned (secrettool.ts:49-53), and no tools/sites restriction applies (callSecret passes none, so sites "any"). The owner approves believing the agent cannot read it.
- Fix: pass a `detail` override from callSecret ("the coding agent can read it from a file for 24 hours").

### sec-8-04 (low) leftover secret files
- secrettool.ts:52 `setTimeout(...).unref()` is lost on server restart. closeBrowserMcp (browsermcp.ts:185-189) returns at `if (!h) return` before `dropTemp(id)`, and `hosts` is empty after a restart, so a session ended or restored after restart never drops the temp folder. No boot sweep of `boathouse-share-*` was found. Deleting the vault entry does not delete the file.
- Fix: call `dropTemp(id)` before the early return; sweep `boathouse-share-*/secrets` older than 24 h at boot.

### sec-8-05 (low) boathouse://talk opens the microphone from any link
- iOS DeepLink.swift:36 and AppState `.talk(let id): beginTalk(agentId: id)` (line ~761, 786-793). Unlocked app, deep link from Safari/another app: call opens on the named or main Bot immediately and streams speech to it. iOS shows an "Open in Tabs?" prompt for custom schemes in Safari, so the user must tap once; the call then starts with no in-app confirmation. Locked is handled (pendingTalk, dropped on background).
- Fix: for URL-sourced requests show a "Start call?" sheet, or accept only Siri/Action-button/Control intents without a URL.

### sec-8-06 (low) capture IPC ignores the off switch
- snapShot.ts:43 `capture()` checks Screen Recording only; `handle('snapShot:capture')` (line 89) runs it even with `enabled:false`. Only the shortcut registration is gated. Main-window renderer only (sender check in ipc.ts), so it needs renderer script execution, but then any renderer XSS can screenshot any app window and read its AX text when permissions are granted.
- Fix: `if (!getSnapShot().enabled) return {ok:false, ...}` at the top of `capture`, except for the Settings test button if there is one.

### sec-8-07 (low, unsure) AX text walk includes secure fields
- snap/main.swift:51 reads title, value and description of every element. macOS normally hides AXValue of secure fields, but a custom or web password field may expose it. Skip elements whose subrole is `AXSecureTextField` and do not descend into them. The owner also reviews the file chip before sending (renderer snapShot.ts), which limits harm.

### sec-8-08 (low) voice routes have no principal check
- voice/index.ts:87 (speak) and :109 (transcribe). Only the 120/min and 30/min limiters apply. Any paired device token (web side panel, telegram bridge) can call them and spend the owner's OpenAI key and ledger. command-audit correctly uses denyNonOwner. Fix: `denyNonApp(c)` on both.

### sec-8-09 (low) key detector is a fixed list
- secretPaste.ts:2-3. `STRIPE_SECRET_KEY=sk_live_...`, `npm_...`, `glpat-...`, `hf_...`, JWTs and `ya29.` tokens do not match KEY, so detectSecrets returns [], the paste goes in as text, and `typedKeys` at send does not catch it either. The guard (default on) gives a false sense of cover. Fix: also treat ASSIGN lines whose name matches `/(KEY|TOKEN|SECRET|PASSWORD|PASSWD)$/i` as secrets, and add `sk_(live|test)_`, `rk_live_`, `glpat-`, `npm_`, `hf_`, `eyJ...\..*\..*`.

## Checked, no finding
- #1619/#1635 `uniqueName`, `{{vault:name}}` insertion, saved with `useWithoutAsking:false`, no tools; paste into an open request card only fills that card.
- vault `/api/vault/requests/:id` is denyNonOwner, requires a pending gate id, and ties the secret to the requesting Bot.
- Dictation: text stripped of controls and newlines in main and in the Swift helper; only Cmd+V is ever posted; secure field check twice; focus-change falls back to clipboard (flagged Transient); transcript never logged; command-audit holds only fixed kinds/targets.
- Instant commands: deny words first, bundle id regex in Swift, search URL must start with the engine prefix, hold-fn only, locked/halted/in-call block.
- Apple speech: locale regex, WAV size/format check, 0700 temp dir, helper path fixed. `say` voice name must be an installed voice.
- permHelper window: sandboxed, no script beyond a static one, navigation cancelled and mapped to two fixed actions. flashOver window sandboxed and click-through.
- screencapture: numeric window id, mkdtemp 0700, deleted in finally.
- APNs: the .p8 is sealed; `PUT /api/live-activity/config` is owner-only. Token registration is open to any paired device (can overwrite another device's activity token for a Bot; no secret exposure).
