# Backup sync — design (2026-10-21)

Encrypted, versioned snapshots of the home Mac's Boathouse data, with restore and verify. Off by default.

## Scope

- **What is backed up**: the whole data root (`BOATHOUSE_DATA_ROOT`, default `~/.boathouse`): chats, memory, vault and settings live in `server.db` (copied with SQLite's online `db.backup()`, never by copying the live file); Bot files, blobs, outputs, skills, `settings.json`; and `secrets.key`, which vault values need to open after a restore. It skips `server.db-wal/-shm`, `logs/`, `backups/`, and any target folder that sits inside the data root.
- **Targets** (any mix; each one is a folder):
  - `local`: always on when backups are on. Defaults to `~/Library/Application Support/Boathouse Backups`.
  - `external`: a mounted volume picked from `/Volumes/*` (a select, never free text). If the drive is not mounted, the run skips it and records why.
  - `cloud`: a synced folder the owner picks from what is detected: iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs`) or `~/Library/CloudStorage/*` (Dropbox, Google Drive, OneDrive). The sync client uploads it, so Boathouse stores **no cloud credentials**.
- **A plugin**: `backup`, in `packages/server/src/plugins/backup/`. It is not Bot-facing (no tools) and is reached only through manifest hooks (`collections`, `routes`, `start`). Its desktop view is registered in `components/apps/views.ts` and lives in Settings › Apps › Backup. No feature code goes in core files.

## Format (per target)

```
<target>/Boathouse Backups/<repo-id>/   (repo-id is minted once and kept in backup_config, so a restored install keeps its repo)
  repo.json                      plaintext, no secrets: { v:1, mode:'keychain'|'passphrase', kdf?:{ n,r,p,salt }, check }
  objects/<hh>/<hmac>.bin        one encrypted file per unique content (deduplicated across snapshots)
  snapshots/<iso-time>.bin       encrypted manifest: [{ path, size, mode, mtime, sha256, object }]
```

- **Encryption**: AES-256-GCM (`node:crypto`) per object and per manifest: `iv(12) | tag(16) | ciphertext`. Each object's name is HMAC-SHA256(key, sha256(plain)), so object names do not leak content hashes. `check` = HMAC(key, "boathouse-backup") tells a wrong key or passphrase apart from damaged data.
- **Keys**:
  - `keychain` mode: a random 32-byte key in the macOS login keychain (service `Boathouse Backup`, account `<repo-id>`; passphrase mode caches under `<repo-id>.passphrase`, so switching modes never overwrites a key an old repo needs). It is written via `security -i` on stdin, so the key never appears in argv, and read with `security find-generic-password -w`.
  - `passphrase` mode: scrypt(passphrase, salt; N=2^17, r=8, p=1). The derived key (never the passphrase) is cached in the keychain so scheduled runs work, and a restore on a new Mac needs only the passphrase.
  - Nothing key-like is ever written to disk in plaintext. The keychain access is injectable so tests use an in-memory store.
- **What plugins keep outside the data folder** (manifest hooks `backupSecrets` / `restoreSecrets`; the vault's Keychain key): one manifest entry, `backup-secrets.sealed`, whose object is JSON sealed twice: under HMAC(key, "boathouse-backup-secrets") and then like any object. A restore hands the values to their plugins and never writes the entry out. A version from before the hooks treats it as an ordinary file and restores unreadable bytes.
- **Retention**: keep the newest N snapshots per target (default 14). After pruning, objects that no snapshot references are removed.

## Behaviour

- **Schedule**: every `intervalHours` (default 24; select 6/12/24/168) while the server runs, plus "Back up now". Only one run at a time. Each target gets its own result (`ok` / `skipped: not mounted` / `error`). A failing target never blocks the others. A last run dated in the future (the clock was wrong) counts as due.
- **Database check**: the copy of `server.db` goes through the check of the daily copies (`damageIn` in `db.ts`) before it is stored. If it is damaged, or cannot be made or checked, every target records `error`, no snapshot is written and nothing is pruned. When the copy could not be made or checked and no damage was found, the next run is due in an hour, as with the daily copies, not after the interval. A run that is not `ok` keeps the time of the last good one, so the health check says that backups stopped only after twice the interval without one.
- **Files left out**: a file over 2 GB (`readFileSync`'s limit), one without read permission, or a folder that cannot be listed (for any reason, such as a dead mount) does not fail the run. The run keeps their number and up to 20 names, each with the reason (large files first, and some for each reason when there are more); the page lists them under Last run and the health check says it once per reason. A file deleted while the run was going does not count.
- **Verify**: decrypt the newest (or a chosen) snapshot and every object it references, and check each GCM tag and sha256. "Verify" also runs after each backup, limited to new objects.
- **Restore**: into a new, empty folder only, never over the live data root. Default: `~/Boathouse Restore <date>`. The Settings view then offers **Use this backup**, which opens it as the data folder at the next start (`datafolder.ts`; see Data root in `ARCHITECTURE.md`), and **Go back to this data** for the one used before. With an explicit `BOATHOUSE_DATA_ROOT` it says to point that at the folder instead. Restoring into a non-empty folder is refused, and path traversal in manifest paths is refused.
- **Settings** (collection `backup_config`, key `main`): `{ enabled:false, mode, intervalHours, keep, targets:{ local:{path}, external?:{volume}, cloud?:{path} } }`. Routes (owner auth, under `/api/apps/backup`): `GET` (config + detected volumes and cloud folders + last runs), `PUT`, `POST /run`, `POST /verify`, `GET /snapshots?target=` (every repo under the target, so a new Mac can restore an old one; `/verify` and `/restore` take `repo`), `POST /restore {target, snapshot, dest}`, `POST /use {root}` (a folder a backup was restored to, or one used before) and `DELETE /use` (drops a switch that waits, or the note about a failed one). `/use` and the `folder` part of `GET` are only for the owner directly on the server's computer: a phone, a linked computer and a proxied request get 403 and no `folder`. The passphrase only arrives in a request body; it is never stored or logged, and it is registered with `rememberSecret` so redaction catches it.
- **Audit**: `backup_run`, `backup_verify`, `backup_restore` are logged through `ctx.audit.log`, with counts only and no paths of user files. `backup_use` names the data folder.

## Tests

`plugins/backup/backup.test.ts` (Node 20):
- round-trip: back up a temp data root (DB + files), then restore and compare bytes; the DB opens.
- dedupe: two runs with one changed file add one object.
- retention + GC.
- no plaintext: no repo file contains a known marker string or the key.
- wrong passphrase → clear error.
- a tampered object → verify fails naming the path.
- restore refuses a non-empty destination and `../` paths.
- a missing external target is skipped.
- a damaged database copy → `error`, and every older snapshot stays.
- files left out are named in the run; a clean run has nothing extra.
- a last run dated a year ahead runs again.

## Gaps (v1)

- No S3/WebDAV/B2 target. Synced folders cover iCloud, Dropbox, Drive and OneDrive without stored credentials. A credentialed target would keep its secret sealed with `seal()`.
- No in-place restore or automatic swap of the live data root.
- No backups while the server is down. The schedule only runs inside the server process.
