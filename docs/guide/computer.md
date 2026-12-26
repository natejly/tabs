# The Bot's computer

[Guide](README.md) · Previous: [coding](coding.md) · Next: [automations](automations.md)

A Bot can have its own Linux computer (a container on Docker, or Apple containers on a Mac) with a shell, files and a screen. Your own computer is reached only through tools that ask you.

<!-- check: a computer starts only when the owner says so (changed by another worker) -->
A computer starts only when you say so.

1. Install Docker (or Apple containers).
2. Turn computers on for the Bot (**Settings > Connections**, or the Bot's **Computer** tab in Bot settings) and start it. The image is built once, in the app or with `pnpm box:build`.
3. Open **Computer** on the New tab, or type `/screen`, to watch. **Take over** gives you the mouse and keyboard and pauses the Bot.

Clicking and typing on the Bot's screen is an action that can ask first. Files the Bot makes there are yours to see only once it delivers them, or when it saves them in its own files folder. A Bot can also keep a home folder on the server that outlives the app; its settings set budgets and how much it may do alone.
