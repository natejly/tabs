# Linux home server, Mac client with local fallback

Date: 2026-11-28. Status: draft for the owner's approval. Code references are to `origin/build` at `ebb54e257`.

## Intent

The owner has a Mac laptop (16 GB) and a Linux box (`nates-computer`, Ubuntu 24.04, 8 cores, 32 GB, on the same Tailscale tailnet). Today the server and all data live on the Mac, so nothing runs when the laptop is closed and agent computers compete with the laptop for memory.

The owner wants the Linux box to be the home: it hosts the server and the data, runs the agent computers, and can run agent work itself. The Mac stays the main screen and can still run work locally (shell, files, its own Chrome, iMessage, screen control). When the Linux box cannot be reached, the Mac keeps working on its own.

## Goals

1. The server and one set of data live on the Linux box. Data moves there once.
2. The Mac app connects to it over Tailscale and pairs with a one-time code. No token is pasted.
3. Work can run on either machine, chosen per Bot or globally, as today.
4. Agent computers (Docker boxes) run on the Linux box.
5. Features that only make sense on a Mac keep working through the connected Mac; features that run on Linux stop assuming macOS.
6. When home is unreachable, the Mac app offers a local workspace, clearly labelled, with its own data.

## Non-goals

- Syncing or merging the local workspace back into home (approach B and C below).
- Starting the Linux server at boot. The owner starts it by hand.
- Running a coding session on the Mac while the server is on Linux. Coding sessions are spawned by the server process and there is no machine field on a session (`plugins/claude-code`); a session worker over the bridge is its own project. With home on Linux, coding sessions run on the Linux box against a clone there. In the local workspace they run on the Mac as today.
- Reaching the server from outside the tailnet.
- Linux packaging, installers or CI for the server.

## Anti-goals

- A secret reaching a machine the owner did not allow.
- A one-time code that grants more than the owner chose when minting it.
- The local workspace and home data mixing: cached chats from one showing in the other, or the fallback opening and changing data the owner thinks is on home.
- Losing data in the move.

## Constraints

- Plugin-first: no feature names in core files; add a generic hook when core lacks one (`CLAUDE.md`).
- The server binds `127.0.0.1` plus at most one Tailscale IPv4 address (`bind.ts`). That stays.
- The owner's current instruction is "no QA for now". Exception proposed here: the pairing grant and the secrets gate get unit tests regardless, because a mistake there leaks secrets or control.
- Docker install and `loginctl` on the Linux box need the owner's password once.

## Approaches considered (fallback)

- **A. Separate local workspace.** The Mac keeps its own local data. When home is unreachable the app runs a local server on it, labelled as local. Nothing is merged. Simple, cannot damage home data; offline work stays out of home history. **Chosen by the owner.**
- **B. Local workspace that sends new chats home afterwards.** Needs rules for a Bot, memory or setting changed on both sides. Possible later, on top of A.
- **C. Two-way sync.** Rejected: the data was not designed for it.

## Design

### 1. Machines say what they can do, and features ask the right machine

Today several features test the server's platform, or take "the home machine", when they mean "a machine that can do this".

- Persist each machine's advertised `capabilities` (the daemon already sends them in its hello; `bridge.hello` drops them). Add `imsg` and `desktop` to what the daemon advertises.
- Add one generic lookup in the bridge: the connected machine for a capability or platform, honouring the Bot's or global agent-box preference.
- Use it where the wrong machine is asked today: iMessage (`imessage/host.ts`, `imessage/index.ts`), Chrome import (`chromeimport/logins.ts`), native Mac screen control (`computer/desktop.ts`: three gates on server platform and home), and the agent-slot availability rule (`slots.ts:284`, which counts offline machines and a `darwin`-only shell provider).
- Per-machine truth in what the Bot is told: shell name and path hints come from the target machine, not a hardcoded "zsh on macOS, /Users/..." (`mac/index.ts`, `mac/exec.ts`). The daemon stops accepting `zsh` and silently running `sh` (`daemon/src/executor.ts:85`).
- The Linux daemon's protected-path list gains Linux locations (browser profiles, keyrings, SSH and cloud credentials). Today `daemon/src/deny.ts` only knows macOS paths, which is a safety gap on Linux.

### 2. Trust is per machine, not "home"

`home` today means "the daemon that minted its credential over loopback", and it gates secrets (`mac/tools.ts:38`) and screen control. On the new layout that is the Linux box, so the Mac could never receive a secret.

- Add a per-machine flag: may receive secrets. Off by default. The owner sets it when pairing or in Settings › Devices. The secrets gate tests the flag. Revoking a machine clears it. Changes are audited.
- `home` keeps its other meaning only: the server's own machine, protected from revoke, default agent box.
- Native screen control is allowed on a machine that advertises `desktop` and has the same trust flag.

### 3. Pairing with a one-time code

Most of this exists: `POST /api/devices/pair/start` mints a 6-digit code (5 minutes, one use, 3 wrong tries, rate-limited), `/pair/complete` accepts it only from loopback or a tailnet peer, and the Mac app already has a pairing dialog (`desktop/src/main/pairing.ts`). What is missing:

- **Minting on a headless box.** `pnpm pair [--owner] [--secrets] [--label <name>] [--port <n>] [--bind] [--yes]`, run from the repo on the Linux box (`scripts/pair.ts`): it first prints the port, the data root, what the code grants and whether it will add a Tailscale listener, and asks y/N (a terminal is required, or `--yes`), so a pair run against the wrong server on this box is caught before anything is sent. Then it calls `pair/start` over loopback with the owner token from `server.json` and prints the address to enter, the code, what it grants and that it expires in 5 minutes. It sets the Tailscale bind address only with `--bind`; with none set and no `--bind` it says so and exits non-zero. Owner codes are 8 digits, device codes 6.
- **What the code grants.** Today a paired device gets a limited device token, and about 230 owner-only routes refuse it, so a paired Mac app cannot manage settings, secrets or skills. The mint command chooses the grant: `owner` (the redeemed device acts as the owner) and, separately, may-receive-secrets. The grant is fixed at minting, by whoever mints the code on the box, and is shown on the Mac when pairing succeeds ("Full control of <server>", and "can use saved secrets" if so); the Mac's confirm dialog before pairing says only which server it is about to switch to, because the code's grant is not known until it is redeemed. Settings › Devices on every client shows each device's grant ("Full control" or "Limited").
- **The Mac's daemon** obtains its machine credential through the same paired device, as it does now. No owner token leaves the Linux box.
- **Finding the server.** The Mac app asks for the box's Tailscale name or address and the code. Automatic discovery of tailnet peers is left out of this version.

### 4. The one-time data move

A scripted, repeatable procedure, run with the Mac app quit:

1. Back up the Mac data folder and the Linux box's current data folder (it has its own data from today's test run, which is replaced).
2. On the Mac, re-seal every Keychain-bound vault entry (`k1:`) under the portable file key (`v1:`, `secrets.key`). Without this they cannot be opened on Linux (`plugins/vault/secure.ts`).
3. Copy the data folder to the Linux box.
4. On the copy, remove what identifies the Mac as the server's machine: `machine-id`, the `machines`, `credentials` and `devices` rows, and `bridge_home:*`. Otherwise pairing the Mac answers "already paired" and the Linux daemon fights the Mac over one credential.
5. Fix what is tied to the Mac: coding repo paths (re-added on Linux after cloning), MCP folder grants, a saved `apple-container` sandbox setting, the stored Tailscale address.
6. Start the Linux server, pair the Mac, set the Mac's secrets flag, check both machines appear and can run a command.

Things that do not move and are redone: sign-ins that live outside the data folder (Claude plan, `gh`), agent computer volumes (rebuilt), the Touch ID key. The Mac's data folder is left in place and becomes the local workspace.

### 5. The local fallback

- The Mac's existing data folder is the local workspace. It is the pre-move data, never written by home.
- At launch in remote mode, if home does not answer its health check within a short wait, the app offers "Work locally". Choosing it starts the local server for this run on the local data folder, and the Mac's daemon connects to it.
- A persistent banner says "Local workspace: not saved to your home server", with "Try home again".
- If home drops while the app is running, the app says so and offers the same choice. Switching in either direction relaunches the app; the server connection is fixed for a run today (`desktop/src/main/server.ts:136-142`) and stays that way.
- Renderer caches (chat cache, tree cache, composer drafts, last Bot) are keyed by server origin so the two never show each other's content.
- Remote-mode settings stay in the Mac's local settings file, which the local server does not own.

### 6. Linux server gaps, by priority

Must work for this setup:
- Agent computers: Docker installed on the box; start/install helpers that call `open`, Homebrew or OrbStack degrade to a clear message.
- Backups: the backup key is in the macOS Keychain (`backup/crypto.ts`). On Linux, use passphrase mode with a store that works there. The data now lives on this box, so backups must work before the move is called done.
- Sign-in on a headless box: show the URL to open elsewhere instead of failing when no browser opens.

Degrade cleanly now, improve later:
- Thumbnails and PDF page images, shrinking oversized pasted screenshots, stdio MCP servers (macOS sandbox only; a `bwrap` profile exists to copy), Code mode defaulting to "Mac".

### 7. Secrets that need Touch ID

Card-type secrets are always approved with Touch ID, enrolment is loopback-only, and the Mac app turns Touch ID off in remote mode. With home on Linux they cannot be approved at all. This version does not change that: those secrets work only in the local workspace. Allowing Touch ID approval from the paired Mac for a remote home is a separate security design.

## Calls made after review

These are the author's calls, not the owner's decisions. Each is open to correction.

- **Re-seal runs on the copy, never in place.** The tool runs on the Mac (it needs the Keychain), reads the Mac data folder and writes re-sealed entries into the staged copy. The Mac's own folder is not modified, so the local workspace keeps opening its secrets through the Keychain. Touch ID card secrets are skipped and listed. As of this date the owner's vault holds no secrets, so this step is a safeguard.
- **One machine id per Mac, credentials minted per run.** The Mac keeps its `machine-id`. Machine credentials are short-lived and minted against whichever server the run uses (home through the paired device, local through the local owner token), so nothing stored is shared between the two. In local mode the Mac's daemon connects only to the local server.
- **The `owner` grant is a device token, not the owner token.** The redeemed device row carries the grant, and the auth layer resolves that token to the owner principal with the device id attached. It is revocable per device, expires like any device token, and shows as that device in the audit trail. Routes that are loopback-only today stay loopback-only.
- **Every paired device re-pairs after the move, and agent-box preferences reset to default.** The server address changes anyway. The owner's data has one paired device, a Chrome side panel from a feature that has since been removed, and no phone.
- **"Unreachable" means the health check does not return OK within the wait**, whether the box is off, off the tailnet, or the server is up but failing.
- **Agent computer screens need no new work.** No host ports are published; the view is piped through the server's own routes (`plugins/computer`), so the Mac sees it through the home server. The move's final check confirms it.

## Order of work

1. Machine capabilities and per-machine trust (sections 1 and 2).
2. Pairing grants and the mint command (section 3).
3. Linux gaps marked "must work" (section 6).
4. The data move (section 4), run together with the owner.
5. The local fallback (section 5).
6. The "improve later" list.

Steps 1 to 3 change nothing for today's Mac-only setup and can land before anything moves.

## Left to the builder

- Names of the new flag, hook and command.
- Whether the Linux server runs under tmux or a user service that is not enabled at boot.
- The health-check wait and banner wording.
- Which store backs the backup passphrase on Linux.

## Mesh: every computer on every server

One daemon process serves N servers (`packages/daemon/src/mesh.ts`): per server its own transport, executor, backoff, and the command level that server's owner chose (still capped by the local ceiling). The same machine id everywhere; a computer is "home" only on the server whose owner minted its credential over loopback.

- Desktop-supervised daemon: main mints one credential per backend (`main/mesh.ts`: owner token for local, the stored device token for remotes, via `/api/uc/credential`) and sends `{id, url, credential, also?, was?}[]` over IPC, one per pairing (`also`: the server's other addresses, `was`: those the owner took off it, so a coding session started under one is taken over under another; `id`: the app's entry, which decides which server it is and who may run things here), with `refused`, the ids of servers whose owner removed this computer. Any change to the list sends it again (`boathouse-daemon-servers`), also one to a server that is off; a 401 asks main for a new credential (`boathouse-daemon-need-credential`). Device tokens never reach the daemon.
- Headless daemon: its own server via `server.json`, plus `<data root>/daemon-servers.json` (`[{url, deviceToken, label, id?, also?, was?}]`, 0600; an address in `also` gets the token only after `/device-proof`, one in `was` never; two entries are one server when the app's id is the same, else the token, else the own address `url`: of two pairings with it the one the server accepts is used), re-read when the file changes or on SIGHUP. Each is minted with its device token and re-minted on 401.
- Enroll: `boathouse-daemon join <url> <code>` (or a `boathouse://join` link; formerly `pnpm daemon-join`, still an alias) redeems a pairing code as this machine and writes the file. The code's grant decides owner vs device. Mac side: Settings > Serving > "Let other computers use this server" sets the local server's Tailscale bind and "Add a computer" mints the code and the command.
