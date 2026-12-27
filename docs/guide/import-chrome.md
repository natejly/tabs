# Importing from Chrome

[Guide](README.md) · Previous: [browser](browser.md) · Next: [coding](coding.md)

**Settings > Browser > Import from Chrome…** (also on the setup page) brings your browsing into Tabs: sign-ins (cookies), passwords, bookmarks with their folders, and the last 90 days of history. Pick the browser, the profile and what to bring; **Count what is there** shows how much there is first. It stays on this computer, out of sync and backups, and Bots never get it. Open tabs and extensions do not come over.

Import again whenever you like: nothing doubles. If a part cannot be read, Tabs names it and keeps what you had. **Remove imported data** takes it all out again and leaves the other browser alone.

- Chrome, Chromium, Edge, Brave, Vivaldi, Opera and other Chromium browsers bring all four on Mac and Linux. Firefox, Zen and Safari (Mac only) bring cookies only. Which ones you can pick depends on your system.
- **Mac**: macOS asks for Keychain access. Safari needs Full Disk Access.
- **Linux**: your keyring may ask to be unlocked. Reading its key needs `secret-tool` (Ubuntu: `sudo apt install libsecret-tools`). With no keyring at all, imports are only lightly protected and passwords start unticked.
- **Windows**: Chromium browsers lock sign-ins and passwords to themselves, so only bookmarks and history come over. Not tried on a real Windows computer yet.
- Quit the other browser first if nothing is found.

**Logins for Bots** (same settings page) is separate: it copies the sites you pick to a Bot, only when you click, and the Bot never sees a password.

To give Bots logins from 1Password, Bitwarden, LastPass, iCloud Keychain or a Chrome password file, use **Settings > Safety > Secrets > Import logins…**; see [connections](connections.md).
