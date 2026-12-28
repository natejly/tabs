# The phone app

[Guide](README.md) · Previous: [cloud sync](cloud-sync.md) · Next: [shortcuts](shortcuts.md)

There is an **iPhone** app: chat with your Bots, answer permission cards, see a Bot's screen and talk to it. It is not in the App Store and there is no Android app. You build and install it yourself from a Mac with Xcode: see [iPhone setup](../../ios/SETUP.md). With a free Apple ID it stops opening after 7 days until you install it again.

To pair it: **Settings > Serving > Paired devices > Add a phone**, and scan the QR code with the Tabs app on the phone. The dialog says when the phone is paired. Tailscale has to be on, on both. The QR code gives the phone full control of every server it lists. If you cannot scan, **Enter a code instead** shows an address and a code to type; that one gives limited access (chat and reading) to this server only. A server keeps one code at a time, so making a new one ends the last. On a server with no screen, `pnpm pair --owner --phone` prints the QR code in the terminal. If the phone cannot reach this computer yet, press **Turn on access** first (private access over your own network; nothing is opened to the public internet, and no certificate is needed). Your own computers on the same Tailscale account can then pair with this one by themselves too; **Pair my computers automatically** on that page turns that off. A phone never pairs by itself. Revoke a phone from the same list.

Canvases show as a picture on the phone, drawn on your computer. Open them on the computer to use them.

Phone alerts use the free **ntfy** app: set them up in **Settings > Notifications > Phone alerts**.
