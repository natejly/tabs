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
| `boathouse-daemon update` says origin/build is not ahead of this checkout | The history on GitHub was rewritten once, in December 2026. In that checkout, with no commits of your own on it, run `git fetch origin && git reset --keep origin/build` once. |
| Errors with no detail | Turn on **Dev mode** (**Settings > Labs**), then look at the Dev mode pages. |

From a terminal, `tabs status` and `tabs doctor` check the server and the database. Logs are in `~/.boathouse/logs/`.
