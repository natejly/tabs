# Linking computers

[Guide](README.md) · Previous: [Library](library.md) · Next: [cloud sync](cloud-sync.md)

One computer runs the Tabs **server** and holds your chats. Others can lend it their tools, or be used as a window onto it. Reach between them over your own private network (Tailscale works); Tabs checks who answers before it sends a token.

## Add a computer that runs tools for this server

1. **Settings > Serving > Let other computers use this server > Turn on**, then **Add a computer**.
2. On the other computer (Node 22 and a checkout with `pnpm i` done), run `./bin/boathouse-daemon install-cli` once, then the command the dialog shows (`boathouse-daemon join <url> <code>`).

`boathouse-daemon list`, `status` and `remove` manage it there.

## Use this server from another computer

Open the join link from the same dialog there, or paste it in **Settings > Serving > Pair another computer** on that computer (the box also takes the address, or the whole terminal command), then choose **Switch**. The question it asks has a box, **Let these servers run commands and access files on this computer**: leave it empty and that server can do neither. To change your answer, join again with a new link: the box is ticked then if that server may do this now, and clearing it ends what it is running here. A join link does not open this computer's own server to the other one: for that, press **Pair both ways** next to it under **Your other computers**. **Your other computers** on that page lists your computers on Tailscale: choose **Enter a code** next to one and type the code from its **Add a computer** screen.

**Your own computers pair by themselves.** On each one, turn on **Settings > Serving > Let other computers use this server** once. From then on every one of them that is signed in to the same Tailscale account, has it on and has Tabs open pairs with the others within about a minute, both ways: no code, no button and no question, only a notification on each. A computer that got in this way without being in the list here is named in a notification too, once it is used. Paired computers can run Bots, commands and coding sessions on each other. **Your other computers** on that page shows what is about to happen, with a **Pair** button for right now. If it says that computer could not ask Tailscale who is calling, open Tailscale there.

To stop it, turn off **Settings > Serving > Pair my computers automatically** on this computer (you can do that before **Turn on**): nothing more pairs with it by itself, and pairs already made stay. On a server with no app, `tabs pair auto off` does it. Phones, machines shared with you and tagged machines always need a code. If an older version of Tabs had already opened this server, nothing pairs by itself until the app has told you so in a notification, or you said yes with `tabs pair auto on`.

**Removing a computer.** **Remove** next to it under **Servers** takes it off the list here, and it does not come back by itself; pair it with a code to have it back. If it can use this computer as well, the question has a ticked box, **Also end its access to this computer**. Clear the box and it keeps full control here; its row under **Your other computers** then says so, with **End its access**. **Revoke** under **Paired devices** ends the access too. If the other computer was off or runs an older version when you removed it, it still has this one as paired, and refuses a new code: press **Revoke** next to this computer there first.

Tailscale tells Tabs which computer asks, not which program on it. So before a server lets a computer in, it asks the Tabs on that computer whether it was the one asking, and a Bot's shell or any other program there gets nothing. That needs Tabs open to others on the asking computer too, on its usual port (4000). **What this does not stop:** on a computer of yours where nothing holds that port (Tabs is closed, not open to others, or not installed), any program there can take the port, pass for Tabs and get full control of the computers that are open. This computer then shows a notification that names the computer that got in; if you did not expect it, revoke it. Turn the switch off if you do not trust everything that runs on all your computers. If another program holds the port on this computer, Tabs says so instead of opening.

**Pairing with a code works in both directions.** The computer you pair from also offers itself to the one you paired with, so Bots and coding sessions on either one can use the other. While **Pair my computers automatically** is on there, your own computer's offer is taken by itself, unless you removed it there; otherwise Tabs asks on the other computer first. For that, both need this version of Tabs, the app open, and **Let other computers use this server** turned on. If you paired an older version, update both and press **Pair both ways** under **Your other computers**. A paired computer whose Tailscale address changes is found again by itself, and a sign-in that ran out after 30 days without use is renewed. What the removed computer was still running for the one that removed it stops, once it hears of it (both need this version of Tabs).

**Links to a session** (**Copy link** on a session) open on any computer whose server has the session, or that has the one that does under **Settings > Coding > More > Linked servers** (pairing under Serving does not list its sessions). If a linked computer is off, the tab says which one could not be asked and opens the session once it is back; if no linked computer has it, the tab says so.

**SSH environments** (**Settings > Connections**) add a computer by SSH host; they have not been tried against a real host. On a server with no app, `tabs serve` and `tabs pair` do the same from a terminal ([the `tabs` command](../cli.md)).
