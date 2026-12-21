# T3 parity: Settings and cross-cutting (checked against wt-graph, 2026-12-19)

| id | name | status | effort | value | note |
|---|---|---|---|---|---|
| settings-misc-01 | Settings surface and navigation | have | S | low | pages/Settings.tsx + lib/nav.ts: 7 pages + 3 Dev pages, arrow-key nav, Esc closes, select on narrow, ALIASES redirect retired ids |
| settings-misc-02 | Settings search | have | S | low | pages/SettingsSearch.tsx over protocol settings-registry.ts; jumps to page, flashes row |
| settings-misc-03 | Scope and inheritance | partial | M | low | per-Bot editor tabs and per-repo CodeConfig only; no chain display |
| settings-misc-04 | Reset to default | missing | S | low | no per-row reset or restore-defaults |
| settings-misc-05 | Server settings store, write-only credentials | have | S | low | server/src/settings.ts, secrets.ts AES-256-GCM, provider keys shown masked |
| settings-misc-06 | Managed policy | not_applicable | S | low | single-owner app |
| settings-misc-07 | Thread notifications | partial | S | medium | plugins/claude-code/NotifySettings.tsx (coding only) + ntfy phone alerts |
| settings-misc-08 | General preferences | partial | S | low | Bot names toggle, timezone only |
| settings-misc-09 | Interface language | missing | L | low | no i18n layer |
| settings-misc-10 | Theme and mode | partial | S | low | 3 themes + 7 accents; System mode and 9 themes removed (b6f7b575e) |
| settings-misc-11 | Custom theme editor | missing | M | low | |
| settings-misc-12 | Theme import | missing | M | low | |
| settings-misc-13 | Open VSX themes | missing | M | low | fake_only |
| settings-misc-14 | Custom CSS | missing | S | low | |
| settings-misc-15 | Environment themes + CLI | missing | S | low | |
| settings-misc-16 | Agent restyles app | missing | M | low | dashboardStyle only styles Bot-built pages |
| settings-misc-17 | Interface tuning | partial | S | low | text size only; chat-width/corner-radius controls deleted (settingsRegistry.test) |
| settings-misc-18 | Typography | partial | S | low | one family select + text size |
| settings-misc-19 | Math rendering | have | S | low | components/Markdown.tsx lazy remark-math + rehype-katex, always on |
| settings-misc-20 | Thread details items | not_applicable | S | low | no such card |
| settings-misc-21 | Sidebar row layout editor | not_applicable | S | low | sidebar is a Bot rail |
| settings-misc-22 | Chat page settings | partial | S | low | tool-call visibility on/off for Bots and coding (Settings.tsx Appearance) |
| settings-misc-23 | Screen reader settings | missing | S | low | |
| settings-misc-24 | Diffs and PR page | partial | S | low | plugins/claude-code/CodeDiff.tsx stacked/split exists; no settings page |
| settings-misc-25 | Keybindings and SnapShots | partial | M | low | pages/SettingsShortcuts.tsx: quick entry rebind + read-only list |
| settings-misc-26 | Agents group pages | partial | M | medium | Models, CodingAgents.tsx, Connections, ScheduleSettings, SettingsDevices, BrowserSettings; no MCP/snooze/auto-settle |
| settings-misc-27 | Code group pages | partial | M | medium | ReposSettings, WorktreeSettings (location, prefix, autoCleanup), forge per repo |
| settings-misc-28 | Connections group | partial | M | low | Backends page, ServeComputers, SettingsDevices; no tunnel/Tailscale/balancing |
| settings-misc-29 | Text generators | have | S | low | Background model + openai-compat custom providers (SettingsAdvanced.tsx), LocalModels |
| settings-misc-30 | 1Password | missing | M | low | needs_account |
| settings-misc-31 | Secret references in fields | partial | M | low | {{vault:name}} works in tools only |
| settings-misc-32 | Agent secret request cards | have | S | low | plugins/vault/tools.ts vault_request + gate card |
| settings-misc-33 | Pasted key protection | missing | M | medium | |
| settings-misc-34 | Usage page | partial | M | medium | pages/Usage.tsx + plugins/usage; own ledger only |
| settings-misc-35 | Usage access consent | not_applicable | S | low | no history scanning |
| settings-misc-36 | Subscription limits | partial | M | medium | claude-plan/codex-cli PlanMeter windows |
| settings-misc-37 | Model prices etc | partial | S | low | modelOverrides priceIn/priceOut |
| settings-misc-38 | External quota sources | missing | M | low | fake_only |
| settings-misc-39 | Usage CLI | partial | S | low | /api/usage routes, no CLI |
| settings-misc-40 | Background activity and power | partial | S | medium | retrieval/power.ts only |
| settings-misc-41 | Storage cleanup | partial | M | low | worktree autoCleanup after merge only |
| settings-misc-42 | DB reclaim | missing | S | low | |
| settings-misc-43 | Diagnostics view | partial | M | medium | pages/Health.tsx, RecentErrors, loop log, digest |
| settings-misc-44 | Resource monitor | missing | M | low | |
| settings-misc-45 | OTLP export | missing | M | low | fake_only |
| settings-misc-46 | Product telemetry | not_applicable | S | low | Tabs sends none |
| settings-misc-47 | Agent feedback | not_applicable | S | low | |
| settings-misc-48..53 | Voice rows (dictation, destinations, models, tuning, raw audio, read aloud) | cut | S | low | docs/archive/voice.md, tag archive/voice-2026-11-26, composerUi.test.ts; 50 partial (Meetings whisper) |
| settings-misc-54 | Labs | partial | S | low | Dev mode toggle |
| settings-misc-55 | About and licenses | partial | S | low | main/updater.ts, no About page |
| settings-misc-56 | Archive page | partial | S | low | Bots archived via Bench/ArchiveDialog |
