# Cloud sync and backup

[Guide](README.md) · Previous: [linking computers](linked-computers.md) · Next: [phone](phone.md)

**Tabs Cloud** keeps coding sessions in step across your computers and holds a copy of your backups. It is off until you set it up, and it runs on **your own** free Cloudflare account, signed in with **your own** Google account.

1. Connect a Google account (**Settings > Connections > Google Workspace**).
2. **Settings > Backup & storage > Tabs Cloud**: run the command shown in a terminal (it sets up your Cloudflare Worker), paste the address it prints, and choose a passphrase of 8 characters or more.
3. Use the same passphrase on every computer. **A lost passphrase cannot be recovered.**

**Encrypted** before it leaves your computer (AES-256-GCM): session contents and backup contents. **Visible** to Cloudflare: names of items (session ids, backup object names), sizes, times and computer names. The passphrase is never sent.

Another computer gets a read-only copy of a session and can continue it as a new one.

Local backups are separate: **Settings > Backup & storage > Backups**, off by default, encrypted.

## Going back to a backup

1. **Settings > Backup & storage > Backups**: press **Restore** beside a snapshot. It goes into a new, empty folder, and your current data is not touched.
2. Under **Data folder**, press **Use this backup**. Tabs says what will happen and asks first, then restarts on the restored data. If the app did not start the server (it runs as a service, or from `tabs serve`), restart the server yourself.

- You get your data as it was when the backup was made. Your current data is not changed or deleted: it stays in its own folder, which the page names.
- **Go back to this data** on the same page takes you back to it. What you added on the backup stays in the backup's folder.
- If the restored folder cannot be opened, Tabs starts on the data you had, and says why on that page and in your main Bot's chat.
- Tabs keeps its data in the restored folder from then on, so do not move or delete it. If it is on an external drive, connect the drive before you start Tabs.
- Phones and computers paired after the backup was made have to be paired again. Ones you have removed since then stay removed. Routines carry on from that time, so one may repeat something it has already done.
- The sign-ins of extra Claude Code and Codex accounts are never in a backup. The accounts are listed after the switch, but coding sessions that use them do not work until you sign in to them again.
- What is not in the data folder is the same on both: your project folders, your sign-ins in the app's browser, and what a Bot's Linux computer keeps outside its files folder. A browser profile added after the backup is not listed while you use the backup, and is there again, still signed in, when you go back. Start that computer again after you switch, and it has the files of the data you use now. If you delete a Bot, a browser profile, or a coding session in a scratch folder, its computer, sign-ins or folder are gone from both. **Clean up unused storage** removes nothing once you have used a backup: what looks unused may belong to a Bot in the other data.
- This works only on the computer Tabs runs on, not from a phone or a linked computer. If you set `TABS_DATA_ROOT` yourself, set it to the restored folder instead.

## Moving to a new Mac

Use backups with a **passphrase**. On the new Mac, restore the backup into a new folder, give the passphrase, then press **Use this backup**. The vault comes with it: its key is inside the encrypted backup and goes into the new Mac's Keychain, so saved passwords, cards and keys open there, and Touch ID is set up again the first time you use it. Anyone with both the backup and its passphrase can open the vault too, so choose a strong one.

If you rename or move the data folder on a Mac, the vault's key stays in the Keychain under the old path, so what you saved before no longer opens. The next backup says so under **Last run**. Move the folder back, then back up again. If you have saved passwords, cards or keys since the rename, enter the old ones again instead: moving the folder back closes the newer ones. A folder made by a restore can be renamed or moved freely until you use it.

The restore tells you when the vault will not open: the backup was made before backups held the key, the Keychain was locked, or the computer has no Keychain (Linux).

Details and the Worker's limits: [Tabs Cloud](../cloud-sync.md). Not tried against a real Cloudflare account here.
