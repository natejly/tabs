# Cloud sync and backup

[Guide](README.md) · Previous: [linking computers](linked-computers.md) · Next: [phone](phone.md)

**Tabs Cloud** keeps coding sessions in step across your computers and holds a copy of your backups. It is off until you set it up, and it runs on **your own** free Cloudflare account, signed in with **your own** Google account.

1. Connect a Google account (**Settings > Connections > Google Workspace**).
2. **Settings > Backup & storage > Tabs Cloud**: run the command shown in a terminal (it sets up your Cloudflare Worker), paste the address it prints, and choose a passphrase of 8 characters or more.
3. Use the same passphrase on every computer. **A lost passphrase cannot be recovered.**

**Encrypted** before it leaves your computer (AES-256-GCM): session contents and backup contents. **Visible** to Cloudflare: names of items (session ids, backup object names), sizes, times and computer names. The passphrase is never sent.

Another computer gets a read-only copy of a session and can continue it as a new one.

Local backups are separate: **Settings > Backup & storage > Backups**, off by default, encrypted.

## Moving to a new Mac

Use backups with a **passphrase**. On the new Mac, restore the backup into a new folder and give the passphrase. The vault comes with it: its key is inside the encrypted backup and goes into the new Mac's Keychain, so saved passwords, cards and keys open there, and Touch ID is set up again the first time you use it. Anyone with both the backup and its passphrase can open the vault too, so choose a strong one.

If you rename or move the data folder on a Mac, the vault's key stays in the Keychain under the old path, so what you saved before no longer opens. The next backup says so under **Last run**. Move the folder back, then back up again. If you have saved passwords, cards or keys since the rename, enter the old ones again instead: moving the folder back closes the newer ones. A folder made by a restore can be renamed or moved freely.

The restore tells you when the vault will not open: the backup was made before backups held the key, the Keychain was locked, or the computer has no Keychain (Linux).

Details and the Worker's limits: [Tabs Cloud](../cloud-sync.md). Not tried against a real Cloudflare account here.
