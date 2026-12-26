# Linking computers

[Guide](README.md) · Previous: [Library](library.md) · Next: [cloud sync](cloud-sync.md)

One computer runs the Tabs **server** and holds your chats. Others can lend it their tools, or be used as a window onto it. Reach between them over your own private network (Tailscale works); Tabs checks who answers before it sends a token.

## Add a computer that runs tools for this server

1. **Settings > Serving > Let other computers use this server > Turn on**, then **Add a computer**.
2. On the other computer (Node 22 and a checkout with `pnpm i` done), run `./bin/boathouse-daemon install-cli` once, then the command the dialog shows (`boathouse-daemon join <url> <code>`).

`boathouse-daemon list`, `status` and `remove` manage it there.

## Use this server from another computer

Use the join link from the same dialog, or **Settings > Serving > Pair a new server** on that computer, then choose **Switch**.

**SSH environments** (**Settings > Connections**) add a computer by SSH host; they have not been tried against a real host. On a server with no app, `tabs serve` and `tabs pair` do the same from a terminal ([the `tabs` command](../cli.md)).
