# Cloud sync and backup

[Guide](README.md) · Previous: [linking computers](linked-computers.md) · Next: [phone](phone.md)

**Tabs Cloud** keeps coding sessions in step across your computers and holds a copy of your backups. It is off until you set it up, and it runs on **your own** free Cloudflare account, signed in with **your own** Google account.

1. Connect a Google account (**Settings > Connections > Google Workspace**).
2. **Settings > Connections > Tabs Cloud**: run the command shown in a terminal (it sets up your Cloudflare Worker), paste the address it prints, and choose a passphrase of 8 characters or more.
3. Use the same passphrase on every computer. **A lost passphrase cannot be recovered.**

**Encrypted** before it leaves your computer (AES-256-GCM): session contents and backup contents. **Visible** to Cloudflare: names of items (session ids, backup object names), sizes, times and computer names. The passphrase is never sent.

Another computer gets a read-only copy of a session and can continue it as a new one.

Local backups are separate: **Settings > Safety > Backups**, off by default, encrypted.

Details and the Worker's limits: [Tabs Cloud](../cloud-sync.md). Not tried against a real Cloudflare account here. <!-- check: end-to-end cloud setup on a real account -->
