# settings-misc verified (2026-12-19)
Checked = I re-read Tabs code for this row. Status changes vs mapper: none. Wording fixes: 07 (approvals for other chats do notify via OS while focused; coding sessions have no in-app toast), 28 verify live.
Owner-decision conflicts: 10, 11, 12, 17 (System mode, 9 themes and chat-width/corner-radius removed on purpose, b6f7b575e), 54 (Dev mode is the Labs gate).

| id | name | status | checked | note |
|---|---|---|---|---|
| 01 | Settings surface and navigation | have | yes | nav.ts SETTINGS_PAGES 7+3 dev, tablist arrows, Esc, ALIASES |
| 02 | Settings search | have | yes | SettingsSearch.tsx over protocol searchSettings |
| 03 | Scope and inheritance | partial | yes | per Bot/per repo only; skip |
| 04 | Reset to default | missing | yes | no reset UI anywhere in desktop/protocol |
| 05 | Settings store, write-only credentials | have | yes | secrets.ts AES-256-GCM, key file mode 0600 |
| 06 | Managed policy | not_applicable | no | single owner |
| 07 | Thread notifications | partial | yes | NotifySettings.tsx coding modes; notify.ts says no in-app toast; other-chat approvals notify via OS |
| 08 | General preferences | partial | yes | no hour12/timeFormat anywhere |
| 09 | Interface language | missing | no | |
| 10 | Theme and mode | partial | yes | themes.ts: 'system' only migrates stored value; REMOVED_THEMES |
| 11 | Custom theme editor | missing | no | |
| 12 | Theme import | missing | no | |
| 13 | Open VSX themes | missing | no | |
| 14 | Custom CSS | missing | no | |
| 15 | Environment themes + CLI | missing | no | |
| 16 | Agent restyles app | missing | no | |
| 17 | Interface tuning | partial | no | |
| 18 | Typography | partial | no | |
| 19 | Math rendering | have | yes | Markdown.tsx lazy remark-math/rehype-katex |
| 20 | Thread details items | not_applicable | no | |
| 21 | Sidebar row layout | not_applicable | no | |
| 22 | Chat page settings | partial | yes | showBotToolCalls/showCodeToolCalls booleans only |
| 23 | Screen reader settings | missing | no | |
| 24 | Diffs and PR page | partial | yes | CodeDiff Layout local state, no setting |
| 25 | Keybindings and SnapShots | partial | no | |
| 26 | Agents group pages | partial | no | |
| 27 | Code group pages | partial | yes | no mergeMethod in forge code |
| 28 | Connections group pages | partial | no | |
| 29 | Text generators | have | yes | Background model, protocol index.ts |
| 30 | Secret providers (1Password) | missing | no | |
| 31 | Secret references in credential fields | partial | no | |
| 32 | Agent secret request cards | have | yes | vault_request tools.ts |
| 33 | Pasted API key protection | missing | yes | no paste detection in desktop |
| 34 | Usage page | partial | yes | cache tokens summed, not split |
| 35 | Usage access consent | not_applicable | no | |
| 36 | Subscription limits | partial | yes | claude-plan, codex only; #1488 plan usage bars |
| 37 | Custom model prices | partial | no | |
| 38 | External quota sources | missing | no | |
| 39 | Usage from the CLI | partial | yes | no usage bin or Bot tool |
| 40 | Background activity and power | partial | yes | powerSaveBlocker only in meetings.ts |
| 41 | Storage cleanup | partial | no | |
| 42 | Database space reclaim | missing | no | |
| 43 | Diagnostics view | partial | yes | no process tree |
| 44 | Resource monitor | missing | no | |
| 45 | OpenTelemetry export | missing | no | |
| 46 | Product telemetry | not_applicable | no | |
| 47 | Agent feedback reports | not_applicable | no | |
| 48-49, 51-53 | Voice rows | cut | no | docs/archive/voice.md |
| 50 | Local speech model management | partial | no | Meetings only |
| 54 | Labs page | partial | no | |
| 55 | About page and licenses | partial | yes | no version/update UI in pages |
| 56 | Archive page | partial | no | |
