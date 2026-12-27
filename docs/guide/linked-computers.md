# Linking computers

[Guide](README.md) · Previous: [Library](library.md) · Next: [cloud sync](cloud-sync.md)

One computer runs the Tabs **server** and holds your chats. Others can lend it their tools, or be used as a window onto it. Reach between them over your own private network (Tailscale works); Tabs checks who answers before it sends a token.

## Add a computer that runs tools for this server

1. **Settings > Serving > Let other computers use this server > Turn on**, then **Add a computer**.
2. On the other computer (Node 22 and a checkout with `pnpm i` done), run `./bin/boathouse-daemon install-cli` once, then the command the dialog shows (`boathouse-daemon join <url> <code>`).

`boathouse-daemon list`, `status` and `remove` manage it there.

## Use this server from another computer

Open the join link from the same dialog there, or paste it in **Settings > Serving > Pair another computer** on that computer (the box also takes the address, or the whole terminal command), then choose **Switch**. A join link works one way: press **Pair both ways** in the result to let that computer be used from here too. **Your other computers** on that page lists your computers on Tailscale: choose **Enter a code** next to one and type the code from its **Add a computer** screen.

**Pairing without a code** is off by default. On the computer that runs the server, turn on **Settings > Serving > Pair my Tailscale computers without a code**. Your other computers signed in to the same Tailscale account then show a **Pair both ways** button next to this one under **Settings > Serving > Your other computers**. Press it there and confirm; nothing pairs by itself. If it says that computer could not ask Tailscale who is calling, open Tailscale on the computer that runs the server and try again. Any program on those computers can then get full control of the server, so leave it off if you do not trust all of them. Phones, shared machines and tagged machines still need a code, and so does a computer you removed.

**One pairing works in both directions.** The computer you pair from also offers itself to the one you paired with, so Bots and coding sessions on either one can use the other. With pairing without a code on, your own computer's offer is taken by itself; otherwise Tabs asks on the other computer first. For that, both need this version of Tabs, the app open, and **Let other computers use this server** turned on. If you paired an older version, update both and press **Pair both ways** under **Your other computers**. Removing a computer on one side does not remove it on the other: do that on each.

**Links to a session** (**Copy link** on a session) open on any computer whose server has the session or is linked with the one that does. If a linked computer is off, the tab says which one could not be asked and opens the session once it is back; if no linked computer has it, the tab says so.

**SSH environments** (**Settings > Connections**) add a computer by SSH host; they have not been tried against a real host. On a server with no app, `tabs serve` and `tabs pair` do the same from a terminal ([the `tabs` command](../cli.md)).
