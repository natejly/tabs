# Settings: Computer and Vault (Grok Bot comparison)

Audit of Boathouse Settings against Grok Bot's settings, with emphasis on Computer and Vault. The Grok Bot facts below come only from the reference Nate supplied, so nothing about Grok Bot is inferred beyond it.

## Grok Bot reference (as supplied)

- Tabs: General, Computer, Vault, Usage & Billing, Updates. You open Settings from the sidebar account button, Cmd+, or the command palette.
- General: account, theme and accent, language, spell-check, microphone, hardware acceleration, notification sound, timezone, auto-review and its rules, security keys.
- Computer: registered machines (local execution) and box recovery. **Update Bot's Computer** moves the box to a fresh instance and keeps files and logins (software is reinstalled), behind a two-click confirm. **Reset Bot's Computer** restores the last snapshot and is a destructive last resort.
- Vault: logins, cards and contact details (addresses, phones, emails). Agents look up entries and fill them into the bot's browser, and the values never enter chat. Entries are added through in-chat forms. There is a 1Password link. Secrets never appear in chat.
- Updates: release track (Stable or Nightly).
- Per-agent info pane (Cmd+Shift+I): live computer preview, Routines, Channels and Members, plus a gear.

## Boathouse today (before this branch)

| Area | Where | State |
|---|---|---|
| Open Settings | Cmd+, (`context.tsx`), sidebar, ⌘K | Same as Grok. |
| Computer | `pages/SettingsComputer.tsx` | Only a runtime picker (Docker vs Apple containers). |
| Boxes | Settings › System › "Bot computers" (Dev mode only, `SettingsAdvanced.tsx` `BotBoxes`) | State badge and one **Reset**, which runs `docker rm` plus `volume rm` on home and Chrome volumes. One click, no confirm, and it wipes files and logins. |
| Box resources | `computer/docker.ts` | `--memory 2g --cpus 2` is hard-coded. No CPU, RAM or disk display. No snapshot. No cleanup. |
| Local execution | Settings › System › `LocalExecution` | Ask/always/never for the Mac, with a confirm before "always". Comparable to Grok's "registered machines" for a single Mac. |
| Vault | Apps › Vault (`components/apps/VaultView.tsx`, `plugins/vault`) | Single-value secrets (password, api_key, card, other). Allowed tools and sites, Touch ID for cards, reveal behind Touch ID, in-chat `vault_request` card, `{{vault:name}}` placeholders in `vault_http` and `box_shell`, output scrubbing, `vault_use` audit rows. |
| Vault encryption | `secrets.ts` | AES-256-GCM with a key in `<dataRoot>/secrets.key` (a 0600 file). Not in the Keychain. |
| Vault in the browser | none | The `computer` tool cannot fill a secret. The Bot would have to see the value to type it. |
| 1Password | `store.ts` `source: 'local'` | A seam exists (`SecretSource`), nothing is built. |
| Access log | `audit` table | `vault_use` / `vault_save` / `vault_reveal` are recorded, but no UI shows them. `Audit.list` cannot filter by kind. |
| Devices | Settings › Devices | Paired phones and the iOS pairing flow. Comparable to Grok. |
| Autonomy | Settings › Autonomy | Levels, gate rules and Undo. Covers Grok's "auto-review and its rules". |
| Updates | `main/updater.ts` | No release-track choice. |
| Info pane | ⌘I Details | Routines, workers, crew members. Covers most of Grok's pane, but no live computer preview there. |

## Gaps and recommendations

### Computer (high value)

1. **The one-click destructive Reset.** It is the riskiest control in Settings. Split it the way Grok does:
   - **Update** recreates the container from the current image and keeps the home and Chrome volumes, so files and logins survive. Use a two-click confirm and take a snapshot first.
   - **Reset** restores the last snapshot of the volumes. With no snapshot, it falls back to today's wipe, and the copy says so. Use a two-click confirm with red, explicit copy.
2. **Make boxes first-class in Settings › Computer**, not hidden behind Dev mode in System. Give each Bot a row with state, CPU %, memory used/limit and disk used, a live preview thumbnail (from the existing `/display/screenshot`), and Start/Stop.
3. **Per-box memory limit.** Offer a select (1, 2, 4 or 8 GB), stored per Bot and applied when the box is next created (Update applies it now).
4. **Disk cleanup.** Clear caches inside the box (`~/.cache`, `/tmp`) and remove orphaned box volumes left by deleted Bots, with a two-click confirm that reports what was freed. Never run a global `docker system prune`: Nate's other containers live on the same engine.
5. **Dock.** The dock (tint2) and its launchers are baked into the box image (`docker/box-display/tint2rc`). This branch adds a per-box show/hide toggle that works on the current image. Editing launchers needs an image change and rebuild, so it is deferred.

### Vault (high value)

1. **Structured entries.** Add kinds `login` (username, password, url), `card` (number, name, expiry, cvc) and `contact` (name, email, phone, address), stored as sealed field maps. Single-value kinds stay as they are. Placeholders gain a field: `{{vault:name.field}}`.
2. **Fill into the Bot's browser without exposing values.** Add a `vault_fill` tool that types a field into the focused element (or a page-map ref) of the Bot's Chromium over CDP. The site check uses the page's current host. The tool result says only "Filled password", the transcript and audit log never hold the value, and the usual approval or Touch ID rules apply.
3. **Keychain encryption.** On macOS, keep the vault's data key in the login Keychain (`security add-generic-password`) instead of `secrets.key`, so a copy of the data folder alone cannot decrypt the vault. Existing secrets still open with the old key and are re-sealed when edited. Tests and other platforms fall back to the file key.
4. **1Password link (optional).** An entry can point to `op://vault/item/field`. The value is read with the `op` CLI at use time and is never stored. If `op` is missing, the entry shows a hint.
5. **Access log.** Show recent `vault_*` audit rows in the Vault view: what was used, by which Bot, with which tool, on which site, and how it was authorized. Values are never shown. This needs a generic `kinds` filter on `Audit.list`.
6. **Secure in-chat forms.** These already exist (`vault_request`). Extend the card to collect structured fields for login, card and contact.
7. **Keep secrets out of logs.** `ctx.vault.scrubAll` must cover every field of a structured entry, and so must `rememberSecret` for the redactor. A test asserts that a filled value never shows up in the transcript, the audit log or the server log.

### Other Settings

- **Updates: release track.** Recommended. A Stable/Nightly select backed by electron-updater's `allowPrerelease`. Not built here.
- **General.** Boathouse already has theme, accent, timezone and notification settings. Spell-check, language, microphone choice and hardware acceleration are missing. These are low value and deferred.
- **Security keys.** Boathouse uses Touch ID for vault reveal and card use. WebAuthn keys are deferred.
- **Info pane live preview.** Recommended next: reuse the new box thumbnail in ⌘I Details.

### iOS

The iOS app mirrors desktop Settings (see `docs/ios-parity.md`). Recommended parity: a read-only Vault list with its access log, and box rows with Update/Reset that use the same two-click pattern. Deferred in this branch because Nate's 7:40 PM override forbids simulator builds, and shipping uncompiled Swift would risk the iOS build.

## Implemented in this branch

### Computer

- **Settings › Computer › Bot computers**, not gated behind Dev mode. Each Bot gets:
  - state, CPU, memory and disk, with a live preview every 5 seconds;
  - a memory select (1/2/4/8 GB) and a Dock show/hide switch;
  - Snapshot and Clean up;
  - **Update**, which takes a snapshot, recreates the box and keeps its volumes;
  - **Reset**, which restores the snapshot, or wipes only when there is none.
- Update and Reset both use a two-click confirm. Clean up unused storage removes orphaned box volumes, also behind a two-click confirm.
- The old one-click Reset is gone. It used to be in System, and in ⌘I Details behind a native `confirm()`.
- New routes are in `plugins/computer/boxes.ts`. The optional `Sandbox` methods `update`, `snapshot`, `restore`, `stats`, `cleanup`, `dock` and `removeOrphans` are implemented in `docker.ts`.

### Vault

- **Structured kinds.** `login`, `card` and `contact` are stored as sealed field maps. Placeholders take a field: `{{vault:name.field}}`.
- **`vault_fill`.** Types a field into the Bot's Chromium over CDP, after checking the site and getting approval. The tool result names only the field. A login with a `url` and no sites is limited to that host (and its `www.` form).
- **Keychain.** On macOS the data key lives in the Keychain (`k1:` seals). Old `v1:` file-key seals still open.
- **1Password.** An entry can point to an `op://` ref; the value is read with `op read` when it is used and is never stored.
- **Access log** in the Vault view, backed by a generic `kinds` filter on `Audit.list`.
- **In-chat forms.** Structured fields in the `vault_request` card and in the add/edit dialog.
- **Redaction.** Every decrypted field goes through `rememberSecret`.

### Known limits

- `vault_fill` uses the first http(s) tab.
- A card number typed into a plain text field can show up in later screenshots.
- `security add-generic-password -w` briefly puts the key in argv.
- The 1Password value cache lasts 2 minutes.
- The Apple `container` volume mapping is unverified, and Apple boxes report disk stats only.
- Box and vault routes have unit tests but no HTTP route tests.
- Electron, the Keychain, `op` and live boxes are untested (no QA, by request).
- iOS is deferred.
