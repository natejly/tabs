# Automations and workflows

[Guide](README.md) · Previous: [the Bot's computer](computer.md) · Next: [Library](library.md)

## Routines

Work a Bot does on its own. Ask in chat ("every weekday at 9, summarise my inbox") or use **Bot settings > Routines > Add routine**. It can run on a schedule, once, on a web link (webhook; allow it under **Settings > Advanced > Let other apps start routines**) or on an app event: new mail, a calendar event that is about to start, or a GitHub pull request, issue or CI run. Calendar and GitHub events need no web link. A **reminder** just sends your text at the time.

A routine only speaks up when there is something to say. A read-only run that fails is retried after 1, 5 and 15 minutes; a run skipped because your plan ran out runs when it resets. If a run fails or cannot start, a card in the Bot's chat says why; no internet or an expired sign-in never switches a routine off. Each routine shows what it used.

## Watches, check-ins and heartbeat

A **watch** wakes a Bot only when something really changes. **Check-ins** (off by default) read your mail, calendar and tasks every few hours and tell you what needs you. **Heartbeat** lets one Bot look in on its own, within active hours. All are in Bot settings.

A **follow-up** is a Bot keeping its word: "I'll check back tomorrow" or "I'll remind you at 3pm". In Act on its own it is scheduled at once, one per time. In Ask first and Auto you get a card, and nothing is scheduled until you add it. A card runs out at its time, and at most two wait per Bot. A Bot that repeats a reminder in other words gives you another card; it says what is already set for that time, so you can dismiss it.

Set your own quiet hours for phone alerts in **Settings > General > Quiet hours**: a start, an end and the days. Alerts wait until they end; approvals and reminders still arrive. With quiet hours off, each Bot's active hours decide.

## Workflows

For longer jobs with saved steps. Turn on **Settings > Labs > Workflows**, then run a definition with JSON input. Triggers for a schedule, webhook, issues and pull requests are each off until you turn them on. Runs pause while workflows are off. A workflow file runs on your computer with the same reach as the app, so only use ones you wrote or read.

`tabs workflow` lists, shows and signals runs; starting one is done in the app.
