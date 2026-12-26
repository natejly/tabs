# Importing from Chrome

[Guide](README.md) · Previous: [browser](browser.md) · Next: [coding](coding.md)

**Settings > General > Browser > Import from Chrome…** (also on the setup page) brings your browsing into Tabs: logins (cookies), passwords, bookmarks and the last 90 days of history. Pick the browser, the profile and what to bring. It stays on this computer, and Bots never get it.

- Chrome, Chromium, Edge, Brave and other Chromium browsers bring all four. Firefox, Zen and Safari (Mac only) bring cookies only. Which ones you can pick depends on your system.
- **Mac**: macOS asks for Keychain access. Safari needs Full Disk Access.
- **Linux**: your keyring may ask to be unlocked. Reading its key needs `secret-tool` (Ubuntu: `sudo apt install libsecret-tools`). With no keyring at all, imports are only lightly protected and passwords start unticked.
- **Windows**: not tried. <!-- check: import on Windows -->
- Quit the other browser first if nothing is found.

**Logins for Bots** (same settings page) is separate: it copies the sites you pick to a Bot, only when you click, and the Bot never sees a password.
