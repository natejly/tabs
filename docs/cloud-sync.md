# Tabs Cloud

Sync coding sessions between your computers and keep a copy of your backups, on your own free Cloudflare account.

T3 Code does not do this: its Cloudflare relay handles sign-in, finding computers and tunnels, and never stores a session (`infra/relay/README.md` and `docs/user/thread-migration.md` in its repository). This design is ours.

## Shape

| Piece | Where | What it does |
| --- | --- | --- |
| Worker | `packages/cloud` | One owner's store on Cloudflare: signs computers in, holds sealed bytes in D1 |
| Server plugin | `packages/server/src/plugins/cloudsync` | Seals and uploads, downloads and opens, continues a session here |
| Page | `packages/desktop/src/renderer/src/plugins/cloudsync` | Settings > Connections > Tabs Cloud, and other computers' sessions in the coding tab |

## Rules

- **Sealed before it leaves.** AES-256-GCM (`backup/crypto.ts` `seal`/`unseal`) under a key made from the owner's passphrase (`deriveKey`). The passphrase and the key never go to the Worker. The Worker does see names of items (session ids, backup object names), sizes, times and computer names; say so on the page.
- **One passphrase per cloud.** The first computer stores `{ kdf, check }` with `PUT /v1/key`; every later one must match `check` or is refused. The derived key is kept in the server's sealed credential store, the passphrase is not kept. A lost passphrase cannot be recovered; the page says so before connecting.
- **What an item is travels inside the seal.** Every sealed payload carries its own space and key, checked on opening, so a swapped or replayed item is refused.
- **Google proves who you are, nothing more.** The Google account already connected in Tabs gives an ID token (`google/client.ts`); the Worker checks Google's signature, that it was made for Tabs, and that the email is `OWNER_EMAIL`. Each computer then has its own random token, stored sealed, revocable alone.
- **A session has one owner.** Only the computer a session lives on uploads it. Another computer gets a read-only copy and can continue it as a NEW session. Nothing merges.
- **A synced session is untrusted text.** Continuing one marks the new session tainted, and its history is fenced as data (`handoff.ts` `snapshotContext`).
- **A missing local copy never deletes the cloud copy.** Backup objects are removed from the cloud only after the newest local snapshot is up there and the local repo is intact.
- Off until the owner connects it. Nothing is sent before that.

## Worker API

Errors are `{ "error": "plain sentence" }`. Everything except `GET /` and `POST /v1/signin` needs `Authorization: Bearer <computer token>`.

| Call | Body | Answer |
| --- | --- | --- |
| `GET /` | | `{ tabsCloud: 1 }` |
| `POST /v1/signin` | `{ idToken, device: { id, name } }` | `{ token, ...account }` |
| `GET /v1/me` | | account: `{ api, bytes, max, devices: [{ id, name, created, seen }], key? }` |
| `PUT /v1/key` | `{ kdf, check }` | `{ key }` (the first one ever stored) |
| `DELETE /v1/devices/:id` | | account |
| `DELETE /v1/everything` | | `{ ok }` (also signs every computer out) |
| `GET /v1/items?space=&since=` | | `{ items: [{ key, seq, upload, parts, size, at, device, gone, head }], more }`, by `seq` |
| `PUT /v1/parts/:upload/:n` | bytes, at most 1 MiB | `{ ok }` |
| `GET /v1/parts/:upload/:n` | | bytes |
| `POST /v1/items/:space/:key` | `{ upload, parts, head?, ifSeq? }` | `{ seq }`, 409 when `ifSeq` is stale |
| `DELETE /v1/items/:space/:key[?forget=1]` | | `{ ok }` |

- Sign-in answers 503 until `OWNER_EMAIL` and `GOOGLE_CLIENT_IDS` are set, 403 for another Google account, 401 for anything else wrong with the ID token.
- Names (computer id, upload, space, key) match `[\w.:-]{1,200}` and are not only dots. Upload ids are new for every upload.
- A committed upload is final: `PUT` on it, or committing it under another item, answers 409. Sending the same commit again is harmless unless it carries an `ifSeq`, which is then stale.
- `parts` is 1 to 1000; parts numbered past it are dropped at commit. `head` is at most 16 KB. A JSON body is at most 64 KB.
- Over the limit answers 507: at the part, or at the commit when the whole item does not fit (its parts are then dropped).
- A page of `GET /v1/items` holds at most 500 items and ends early near 1 MB of heads; follow `more`.
- `PUT /v1/key` needs both `kdf` and `check`.

Spaces: `sessions` (key = session id, head = sealed summary) and `backup` (key = `<repoId>:repo`, `<repoId>:o:<object>`, `<repoId>:s:<snapshot>`).

## Server API (owner only for every write)

Base `/api/apps/cloudsync`.

```ts
interface CloudState {
  connected: boolean
  url?: string; email?: string
  device: { id: string; name: string }
  accounts: { id: string; email: string; invalid: boolean }[]   // Google accounts connected in Tabs
  setupCommand: string                                          // with the client id filled in, and the email when one account is connected
  sessions: { on: boolean; lastAt?: number; error?: string; count: number }  // count = sessions this computer keeps in the cloud
  backup: { on: boolean; ready: boolean; lastAt?: number; error?: string }   // ready = the Backups plugin is on, with a passphrase
  usage?: { bytes: number; max: number }
  devices?: { id: string; name: string; created: number; seen: number; current: boolean }[]
  running: boolean
}
interface CloudSession {
  id: string; title: string; project: string; engine: string; branch?: string
  device: string; updatedAt: number; turns: number; running: boolean
  here: boolean                                                 // this computer already has a session continued from it
}
```

| Call | Body | Answer |
| --- | --- | --- |
| `GET /` | | `CloudState` |
| `POST /connect` | `{ url, accountId, passphrase }` | `CloudState` |
| `POST /disconnect` | | `CloudState` (forgets the token and key here; the cloud copy stays) |
| `PUT /` | `{ sessions?: boolean, backup?: boolean }` | `CloudState` |
| `POST /sync` | | `CloudState` |
| `DELETE /devices/:id` | | `CloudState` |
| `POST /erase` | `{ confirm: true }` | `CloudState` (deletes the cloud copy, then disconnects) |
| `GET /sessions` | | `CloudSession[]`, other computers' only, newest first |
| `GET /sessions/:id` | | `CloudSession & { prompt: string; lines: { who: 'owner' \| 'assistant' \| 'bot' \| 'note'; text: string }[] }` |
| `POST /sessions/:id/continue` | `{ path?: string }` | `{ sessionId }`, or 409 `{ error, needsFolder: true, project, remote? }` when no project here matches |
| `GET /backups` | | `{ repo: string; mine: boolean; bytes: number; snapshots: { id: string; at: number }[] }[]` |
| `POST /backups/:repo/download` | | `{ files: number }`; it then shows under Settings > Backups, which restores it |

## Free limits (read from Cloudflare's docs on 2026-12-25)

Workers: 100,000 requests a day, 10 ms CPU each. D1: 500 MB a database, 100,000 rows written and 5 million read a day, 2 MB a row. File storage (R2) has a checkout step to turn on, so it is not used. The Worker stops taking uploads at 400 MB (`MAX_BYTES`); the count is committed items only, not heads or uploads under way, which are swept after a day.

Measured against the Worker's own code on this computer, with 100 sessions: the first sync takes 207 requests and about 400 row writes. After that a connected computer makes 2 requests a minute (2,880 a day) and writes nothing while idle; a changed session adds 2 requests and 5 row writes, plus one of each per extra MB after compression. A session that runs all day is sent once a minute.

A part's bytes go to and from D1 as two hex strings (`unhex` in, `hex` out). Bound or read as a BLOB, the binding turns them into a JSON array of numbers: about 25 ms of CPU to read 1 MiB and 50 ms to write it, measured in Node, against the free 10 ms. A string holds at most 2 MB, hence the halves. CPU time on a deployed free Worker has not been measured.
