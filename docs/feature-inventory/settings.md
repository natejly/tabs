# Feature inventory: settings / permissions / connectors / plugins / platform (QA 2026-10-25)

Server unit run (362 tests over settings, auth, approvals, google perms/accounts/hardening, secrets, config, bind, redact, destructive, onboarding, providers, health, backup, devices, retrieval, local runtime, chatgpt, hooks, packages, upgrade, vault, botintro): all pass after the two test fixes below. Desktop `src/test/*.test.ts`: 721/721 pass after fixes.

| Status | PR | Feature | How verified |
|---|---|---|---|
| ✅ | #19 #92 #151 | Settings declutter, shared SettingRow, everyday pages (General, Appearance, Apps, Devices) | desktop settingRow.test, e2e declutter.spec |
| ✅ | #26 | Apps tab, provider-first voice/embeddings, per-Bot model | server providers.test, settings.test; desktop plugins.test |
| ✅ | #138 #124 #127 | Dev mode rename, devMode key + legacy fallbacks, .desc hidden off Dev mode, Devices/Usage/Models/System in plain mode | desktop palette.test (fixed), appearance.test, devices.test |
| ⚠️ | #124 | Cmd+Shift+T Dev mode toggle | handler not unit-testable; needs live Electron |
| ✅ | #126 | Cmd+K minimal palette, typed settings entries gated by Dev mode | desktop palette.test (stale assertion fixed: Models is no longer Dev-only, Approvals is) |
| ✅ | #143 | Appearance themes (Cream, font/size/accent) | desktop appearance.test |
| ✅ | #8 | Google per-account perms, default Read | server google-perms.test, google-accounts.test, google-hardening.test |
| ✅ | #141 | Google (and other apps) default-on for the main Bot | onboarding.test and health/check.test were stale (assumed Google off); fixed |
| ✅ | #13 | Onboarding flow + Gmail check turns Google on | server onboarding.test, plugins/onboarding/flow.test |
| ✅ | #13 | Bot intro plugin | server plugins/botintro tests |
| ✅ | #24 | Approval gate, Approve/Deny cards, audit | server approvals.test, approvals-edit.test; desktop approvalCard.test (fixed) |
| ✅ | #12 | Backup plugin: encrypted versioned snapshots, restore, verify | server plugins/backup/backup.test |
| ✅ | #16 | RAG embedding providers, noLlamaHint, one index per provider | server plugins/retrieval/*.test, plugins/local/runtime.test |
| ✅ | -- | Health checks (gmail/calendar/cursor/claude/codex findings, inbox publish) | server plugins/health/check.test (fixed) |
| ✅ | -- | Plugin registry, manifest hooks, installed-default | server plugins/installed-default.test, hooks.test; desktop pluginHost.test |
| ✅ | -- | Auth/pairing tokens, bind, secrets, redaction, destructive-command guard | server auth.test, bind.test, secrets.test, redact.test, destructive.test, hardening.test |
| ✅ | #117 | iOS pairing, server side (saved servers, self-revoke) | server auth.test / plugins/devices/devices.test |
| ⚠️ | #115-#117 | iOS pairing UI | needs device |
| ⚠️ | -- | Real keychain backup, real Gmail/Google OAuth, real llama-server runtimes | needs real creds / machine state |
| ⚠️ | -- | Packaging config sanity | not run by instruction (no pnpm package) |
