# P75 Updates, About and provider CLI maintenance (full pass)

Branch feat/parity-p75 (no earlier PR existed). Built from origin/build; origin/build merged in before the push.

## Rows built
- providers-05 In-app provider install: Settings > Models > Coding CLIs lists Claude Code, Codex, Cursor and Grok with Show command, Set up (the vendor installer, streamed log, Cancel). Server plugin `providerupdates`, routes under owner-only /api/provider-updates.
- providers-07 and remote-devices-56 Provider CLI updates: Update now per CLI, Update all, install owner detected from the binary path (Homebrew, npm, pnpm, bun, Volta, the CLI's own updater); an install Tabs cannot own shows a copyable command. Opt-in "Update coding CLIs automatically": a release at least a day old, only while no Bot or session works, a failure retried a day later. "Check for CLI updates" switch (off sends nothing).
- providers-08 Version advisories and model manifest: bundled manifest (packages/server/src/plugins/providerupdates/manifest.ts, same content as docs/cli-manifest.json, test keeps them equal), refreshed from the repository main branch when checks are on; rows show Limited support, Unsupported, Incompatible, and models that need a newer CLI.
- remote-devices-52 Update everything from the sidebar: Update button in the rail when the app or a CLI has an update; confirmation lists the app update, CLIs, skipped CLIs (copy command) and how many chats pause; progress with retry; restart countdown with Later.
- remote-devices-54 Stable and Nightly tracks: `updateChannel` setting plus Select on About; the desktop updater reads it (BOATHOUSE_UPDATE_CHANNEL=beta still works when the setting is unset); a prerelease copy on Stable reports a track mismatch.
- desktop-shell-48 Check for Updates: app menu (Mac) and Help item with a native dialog per outcome: up to date, available (Download/Later), downloading, ready (Restart/Later), manual update needed (Open downloads), failure (Try again).
- settings-misc-55 About and licenses: version, Check for updates with status, Download/Restart, update track, links to Get started and phone pairing, privacy statement, searchable open source licenses.

## Rows left out
- settings-misc-55 (part): the "managed by an organization" notice: reason 3, Tabs has no organization management service to read from; nothing to show.
- remote-devices-52 (part): updating remote servers ("behind servers") from the Update button: reason 4, P78 (SSH-managed environments and remote server update) owns remote-devices-53 and has not merged.
- providers-05 (part): Antigravity managed runtime download: Tabs has no Antigravity engine, so there is nothing to install.

## Settings added
- updateChannel: 'stable' (About > Update track)
- providerUpdateChecks: true (Models > Check for CLI updates)
- autoUpdateProviders: false (Models > Update coding CLIs automatically)
Registry rows: about.update, about.channel, about.links, models.cli-updates, models.cli-update-checks, models.cli-auto-update.

## Tests
providerupdates.test.ts (9: versions, advisory, manifest validation and repo copy, owner and plan, rows, update all, failure, auto update rules, exec stream/cancel), updaterLogic.test.ts, updates.test.ts, notices.test.ts (filter). Registry counts in settings-registry.test.ts raised by six on purpose.

## QA later
- Real packaged app with a feed token: Check for Updates dialogs for each outcome, Download then Restart, Stable/Nightly switch (electron-updater needs a signed build; unverified here).
- Real CLIs: Set up and Update now for each owner (brew, npm, self); Cancel kills the installer; log in the Models page; sidebar Update flow and restart countdown.
- Compatibility manifest values are seeds (min and tested versions) and need an owner check; the remote refresh URL points at the repository main branch and falls back to the bundled copy if private.
- No notices change: all code is original.
