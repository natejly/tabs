# Boathouse guide

This guide describes what Boathouse can do, so you can ask your Bot about any feature. Each section stands on its own.

## Plugins

Settings > Plugins is where you decide what Boathouse is allowed to do at all. Apps is where you decide which Bot uses what.

- **Turn a plugin off for the whole app.** Every plugin has a switch (Core is always on). Off means no Bot gets its tools, its guide text or its skills, and the per-Bot switches on Apps say "Off in Settings".
- **Three kinds of plugin.** Built in (shipped with Boathouse, including connected accounts like Google), Packages (installed by you) and MCP servers (read-only here; manage them on Apps).
- **Plugin packages** hold text only: skills, addresses of remote MCP servers, and a short guide that is added to what a Bot is told. Nothing in a package runs on your computer. Scripts, programs and anything that is not a plain text file are refused, and the refusal names the file.
- **Install** from a link to a .zip (https only), from a folder or .zip on your computer, or from a catalog. You first see everything in full: the guide text, every skill's full text, each MCP server address, the file list and a SHA-256 fingerprint. Then you choose Install. An installed package starts off; you turn it on, then pick which Bots use it on Apps.
- **Pinned and reviewed.** The fingerprint is stored. If the files on disk change, the package goes to "Review changes" and stops reaching your Bots until you re-check it. "Check for updates" (only when you click it) fetches the package again and shows a diff: new or changed MCP addresses, new skills, a changed guide, and every changed file. Until you accept, the version you have keeps working.
- **MCP servers in a package** are not connected automatically. On Apps you press Connect, enter a token if the server wants one (you type it; packages never carry secrets), read the tool list and approve it. Tools default to Ask.
- **Catalog.** Optionally point Boathouse at a GitHub repo that has a boathouse-catalog.json (owner/repo, optionally @branch and /path). Entries carry a hash, and a download that does not match is refused. Whoever can write to that repo controls what is offered, and every install still goes through review. Boathouse never contacts the catalog or checks for updates in the background.
- **Remove** a package from its detail page (two clicks). That deletes its skills, its MCP servers (with any saved token) and its files, and turns it off for every Bot.

Typical questions: "Which plugins are installed?", "How do I turn off the Mac plugin everywhere?", "Is it safe to install a plugin from a link?" (it can only carry text, and you read all of it first), "Why does my plugin say Review changes?" (its files no longer match the fingerprint).
