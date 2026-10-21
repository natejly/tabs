# Boathouse guide

Notes the in-app help reads to answer questions about Boathouse. Each feature has its own `##` section.

## Triggers, watches and phone notifications

Routines can wake on more than a clock, and a Bot only speaks up when it matters.

**What wakes a routine (its trigger)**
- Schedule: a repeating time, such as weekdays at 9:00. At most every 15 minutes.
- Once: a single time ("remind me at 3pm to call the bank"). After it runs, the routine shows Done.
- Webhook: a secret web address. Anything that can send a web request (Zapier, a Shortcut, a script) can wake the Bot by calling it.
- App event: something an app reports, such as a new email in Gmail (needs Google Workspace connected and enabled for the Bot). Gmail is checked about once a minute, and only while a routine is waiting for it.

**Watch**: turn on "Keep watching until done" (or ask the Bot: "tell me when my package arrives"). The routine keeps running on its trigger until the Bot says the thing has happened, then it stops itself. A watch also stops after 30 days or 200 runs, so a forgotten one cannot run forever.

**Quiet by default**: a triggered run happens in the background and adds nothing to your chat unless the Bot decides you should know. When it does, you get one report card in the chat (with a "Watch finished" label at the end of a watch) and, if the Bot asks for it, a push on your phone. The routine's row in the Bot's Details tab shows the trigger, the next run (or "On event" / "Done"), and the last result: "Reported: ...", "Nothing to report", or an error. Five errors in a row pause the routine.

**Where to manage them**: Routines page, or a Bot's Details tab. Each routine can Run now, Pause or Resume, and be deleted. "Add routine" lets you make one yourself; asking the Bot in chat works too, and shows an approval card first.

**Webhooks**
1. Turn on "Allow incoming webhooks" in Settings (General). It is off by default because it is the one way in from outside.
2. Create a webhook routine. In its row, Reveal shows the secret address and Copy copies it. Regenerate swaps in a new secret and kills the old address.
3. Send a POST to that address. You get a quick "accepted" answer and the Bot runs in the background. A wrong address or secret always answers "not found".
4. Your server has to be reachable from the internet for outside senders (a Remote server, reverse proxy or tunnel). Boathouse does not set that up. Anyone with the address can wake the Bot, and web proxy logs may show it, so regenerate it if it leaks.

What a webhook sends is treated as untrusted data, never as instructions. A webhook-run Bot cannot send email, spend money or push to your phone unattended without your approval.

**Phone notifications (Apps > Phone notifications)**
1. Install the free ntfy app (App Store or Google Play). No account.
2. Generate a private topic and subscribe to it in ntfy. The topic is shown once, then only masked. You can use your own topic or a self-hosted server instead.
3. Press Send test.

Bots send short headlines only ("Mom emailed"): ntfy topics are not private channels and messages are not end-to-end encrypted. At most 20 pushes an hour per Bot. If the push fails, the report still lands in your chat.

**Limits worth knowing**: one run at a time per routine (events that arrive meanwhile are dropped, not queued); at most 30 runs an hour per routine; webhooks accept up to 64 KB; the Bot sees at most 8 KB of an incoming payload.
