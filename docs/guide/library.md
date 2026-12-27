# Library

[Guide](README.md) · Previous: [automations](automations.md) · Next: [linking computers](linked-computers.md)

Everything Bots made and everything you uploaded: documents, canvases, files and delivered work. Open it with Ctrl+Shift+E, the sidebar button, or **Show all** beside Library on the New tab.

- **This Bot** or **All Bots**, **New note**, **New folder**, **Upload** (or drop files).
- Each Bot's files are a real folder, `~/.boathouse/bots/<Bot id>/files/`. Edit them in any editor; Tabs notices and keeps versions.
- Deleted items go to the Trash for 30 days.
- Small apps drawn in a chat are listed here too. Deleting one is permanent; it does not go to the Trash.
- **Save** on a reply, code block or table puts it in the Library.
- **[Backup to Google Drive](#backup-to-google-drive)** (**Settings > Connections > Library backup**) is off by default. It needs a connected Google account.

## Backup to Google Drive

- **What lands in Drive**: a folder "Tabs Backup" with one folder per Bot (and "Crew - <name>" for crew files) that mirrors the Library's paths. Files keep their own type (md, csv, json, code, PDF, images...). Canvases are under `_canvases/` as their source (`.tsx`, or `.html` for old ones) plus a small `.canvas.json` beside it with the title, id and the canvas's saved state. Each Bot folder has a `manifest.json` listing every item's path, id, content hash, size, modified time and Drive file id. Tabs can see only the files it created in Drive.
- **Incremental**: only new or changed items are uploaded (compared by content hash); a run with nothing changed uploads nothing. A renamed or moved file is moved in Drive, not uploaded again. Items you delete or that go to the Library Trash are moved into the Bot folder's `_removed` folder in Drive on the next backup, never deleted. Drive rate limits and network hiccups are retried with backoff; if some items still fail, the rest are kept and the next run picks up only what is missing. A sign-in or permission problem stops the run and shows the error.
