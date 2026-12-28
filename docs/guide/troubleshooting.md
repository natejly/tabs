# Solving problems

[Guide](README.md) · Previous: [shortcuts](shortcuts.md)

| Problem | Try |
| --- | --- |
| "Your main model is not connected" | **Settings > Models**: connect a plan, a local model or a hosted one by its API key, or pick another model. |
| A Bot says it lacks a tool | Connect the app in **Settings > Connections** and check the Bot's settings. |
| A Bot does nothing and waits | There is a card waiting: Ctrl+Shift+A. |
| Nothing runs at all | Look for Stop all in **Settings > Safety**. |
| Computer says Docker is not available | Start Docker, then refresh. |
| A skill says it changed | Open it in Connections, review and accept. |
| Plan limit reached | **Settings > Usage > Plan limits** shows when your plan resets. Tabs itself never stops a Bot because of money. |
| Another computer cannot be reached | **Settings > Serving** says why; check your private network. |
| Coding agent unsupported or missing | **Settings > Coding agents > Coding CLIs**: update or set up. |
| `tabs-daemon update` says origin/build is not ahead of this checkout | The history on GitHub was rewritten once, in December 2026. In that checkout, with no commits of your own on it, run `git fetch origin && git reset --keep origin/build` once. |
| A Bot says the database may be damaged | Tabs checks each daily copy of its database, and the last one failed. To go back to the newest good copy, quit Tabs, move `server.db` out of the data folder (`~/.boathouse`) and start Tabs again. Anything newer than that copy is lost. Do this on the computer that runs the server, and only once the server has stopped: one that is still running does not notice the move, and what you do after it goes missing at its next start. If **Settings > General > Keep running after quit** is on, the server goes on after you quit: turn it off and restart the computer first. Stop a server started with `tabs serve` or `tabs up` too. |
| A Bot says backups leave some files out | **Settings > Backup & storage > Backups** names them under **Last run**. A backup cannot hold a file over 2 GB: keep your own copy of it. For one that could not be read, check its permissions, then press **Back up now**. |
| Tabs opened your earlier data | The restored backup you chose could not be opened. **Settings > Backup & storage > Backups** says which folder and why. Nothing was lost in either folder: fix what it names (often a drive that was not connected), then press **Use this backup** again. |
| Errors with no detail | Turn on **Dev mode** (**Settings > Labs**), then look at the Dev mode pages. |

From a terminal, `tabs status` and `tabs doctor` check the server and the database. Logs are in `~/.boathouse/logs/`, or in `logs/` of the restored folder when you [use a backup](cloud-sync.md#going-back-to-a-backup).
