# The Bot's computer

[Guide](README.md) · Previous: [coding](coding.md) · Next: [automations](automations.md)

A Bot can have its own Linux computer (a container on Docker, or Apple containers on a Mac) with a shell, files and a screen. Your own computer is reached only through tools that ask you.

A computer starts only when you say so: write something like "start the VM" or "start your computer", or press **Start** where the app offers it. A Bot that needs one asks with a card instead of starting it. Asking for a task that would need one is not a yes. A computer stops after 30 idle minutes and when Tabs quits; starting it again needs a new yes.

1. Install Docker (or Apple containers).
2. Turn computers on for the Bot: with [Dev mode](TABS.md#dev-mode) on, **Settings > Engines & plugins > Built-in features**, then **Core** and its **Computers** list. Then start it; the **Computer** tab in Bot settings shows its state. The image is built once, in the app or with `pnpm box:build`.
3. Open **Computer** on the New tab, or type `/screen`, to watch. While the computer is on, that button also shows a small picture of its screen; looking at it does not keep an idle computer on. **Take over** gives you the mouse and keyboard and pauses the Bot.

The browser on that screen opens no file windows, also while you have control. You cannot attach a file there, and **Save page as** and **Save as PDF** do nothing. A page's own download button still works and saves to `/tmp/downloads` on the Bot's computer. The exception is a PDF you filled in or drew on in the browser: the download menu's **With your changes** does nothing, and **Without your changes** saves the original. To put a file into a page, ask the Bot in its chat: it uploads one of its own files through its browser tab and asks you first.

To hand a Bot a whole task on its screen, turn on **Settings > Labs > Screen agent** and type `/screenagent` and the task in its chat. Every click and key still goes through the Bot's approvals.

Clicking and typing on the Bot's screen is an action that can ask first. Files the Bot makes there are yours to see only once it delivers them, or when it saves them in its own files folder. A Bot can also keep a home folder on the server that outlives the app; its settings set its daily minutes and disk space, and how much it may do alone.
