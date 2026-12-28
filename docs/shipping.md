# Shipping: signed, notarized builds and update channels

Status: plan plus scaffolding. Nothing here has been run end to end. There is no Developer ID certificate or Apple credentials in the repo or in CI yet, and the Release workflow has never run. Its practice run needs none of them: start there. `pnpm package` is owner-only.

## What exists

- `scripts/package.mjs` (`pnpm package`): bundles server and daemon with esbuild into `.stage/` (`scripts/stage-server.mjs`, shared with the server release below), installs the Electron-ABI `better-sqlite3`, `node-pty` and the Claude SDK binary into `.stage/server/node_modules`, builds the desktop app and native helpers (with `TABS_RELEASE_BUILD=1`, which only the Release workflow sets, a helper that cannot be built stops it; otherwise it goes on without that helper), then runs `electron-builder --mac --arm64 --publish never`. With neither `CSC_LINK` nor `CSC_NAME` set it signs with the local "Grain Local Signing" identity when present, else ad-hoc (`CSC_IDENTITY_AUTO_DISCOVERY=false`) with a warning. After the build it checks that the bundled `claude` binary is executable, reads the Electron fuses, and, when signing, runs `codesign --verify --strict` on every Mach-O under `Resources` and `codesign --verify --deep --strict` on the app.
- `packages/desktop/electron-builder.config.mjs`: `hardenedRuntime`, `build/entitlements.mac.plist` for the app and helpers, an explicit `binaries` list (native modules, the Claude binary, everything in `.stage/bin` including the `boathouse-wake` and `boathouse-stt` helper apps), targets `dmg`, `zip` and `dir` for arm64, and `notarize` on when either credential set below is present.
- `packages/desktop/build/afterPack.mjs`: flips Electron fuses before signing (RunAsNode, NODE_OPTIONS and `--inspect` off; asar integrity and only-load-from-asar on). So the app's own program runs no script: `Tabs -e …` opens a second Tabs. What must run outside the app uses the computer's Node (`packages/daemon/src/node.ts`) or a shell script, and does without when there is no Node. `pnpm install-local` fails when a second Tabs is left after its smoke test.
- `packages/desktop/build/entitlements.mac.plist`: `allow-jit`, `audio-input`, `device.camera`, `automation.apple-events`, and `personal-information.location` (paired with the `NSLocation*` usage strings in the Info.plist). No library-validation exception, so every bundled binary must be signed with the app's identity. `packages/desktop/build/entitlements.computeruse.plist` (apple-events only) is applied to the Computer Use helper and its binaries via `build/sign.mjs`.
- `packages/desktop/src/main/updater.ts`: electron-updater against the private GitHub repo `natejly/tabs`. Runs only in a packaged app that has `TABS_GH_TOKEN` in its environment. `TABS_UPDATE_CHANNEL=beta` follows prereleases; anything else is stable.

## Linux (local install only)

`pnpm package` on Linux builds an unpacked, unsigned app for the machine's own arch in `packages/desktop/release/linux-unpacked` (`linux-arm64-unpacked` on arm64): the same bundles, with the `linux-<arch>` Claude native package, the `better-sqlite3` prebuild, and the `node-pty` binary `pnpm install` compiled. The fuses match macOS except asar integrity, which Electron does not check on Linux. Not included: the Swift helpers, the local speech and model binaries (`scripts/local-bins.mjs`), auto-update, and any distributable (`deb`, AppImage).

`pnpm install-local` (Node 22) packages `origin/build` (or `--ref <rev>`) in a sibling worktree, smoke-tests it on temp data, copies it to `~/.local/opt/Tabs` (the previous copy stays as `Tabs.prev`), and writes `~/.local/share/applications/tabs.desktop` with icons and the `boathouse://` handler.

Ubuntu 23.10 and later block Chromium's sandbox for programs outside the system folders. The installer never starts the app with `--no-sandbox`; it writes an AppArmor profile to `~/.local/opt/Tabs/tabs.apparmor` and prints the two `sudo` commands that load it as `/etc/apparmor.d/tabs-local`. That is a one-time step: the profile names the path, so reinstalls keep working. The smoke test alone may run with the sandbox off, on temp data.

## Server release (Linux x64)

`pnpm server-release` builds the server without the app, for an Ubuntu 24.04 server that has nothing of ours installed. It is not `pnpm package`: no Electron, no desktop build.

**The key, once (owner).** Make it on a hardware key: `ssh-keygen -t ed25519-sk -C tabs-release -f tabs-release-key`. Without one, use `-t ed25519` with a passphrase, on a computer that runs no Bots or coding sessions. Keep it off GitHub and off the server. Write down the fingerprint (`ssh-keygen -lf tabs-release-key.pub`): the server's setup shows it for comparison. The server gets only `tabs-release-key.pub`.

**Each release,** on Ubuntu 24.04 x64, from a clean checkout of the commit to ship (it refuses uncommitted changes, because the signed manifest names the commit):

```sh
pnpm install --frozen-lockfile
pnpm server-release --key <path>/tabs-release-key
```

It writes `release/tabs-server-<version>/`, the folder to copy to the server:

- `tabs-server-<version>-linux-x64.tar.gz`: `server/`, `daemon/`, `tabs/`, `host/<command>.mjs` (`pair`, and one for each file in `packages/server/src/plugins/hosted/commands/`), the files they read, `packaging/hosted/` as `hosted/` when the repo has it, and `node/`.
- `manifest.json`: version, `buildTime`, commit, Node version, the archive's SHA-256, and `data`: the newest database schema this build can read, and the `dataVersion` of each plugin that declares one (a plugin not listed counts as 1). The archive holds the same file without the hash.
- `manifest.json.sig`: made with `ssh-keygen -Y sign`, namespace `tabs-release`.

Every build has its own version, the app's version plus the UTC build time (`0.1.0+20260102030405`), because a server keeps each release in a folder named after it. `buildTime` says which of two is newer.

Before it signs, it checks Node's hash, checks the npm packages against `pnpm-lock.yaml`, refuses a module that needs a newer system than Ubuntu 24.04, and starts the unpacked archive once on an empty data folder, in a temporary folder outside the checkout, so that your `.env` and installed packages play no part. If signing fails (a hardware key not touched in time), the build is kept: `pnpm server-release sign <folder> --key <key>`. It signs only a folder whose archive is the one in its manifest.

To check one: `pnpm server-release check <folder> --key tabs-release-key.pub`. On a computer without the repo, in that folder:

```sh
echo "tabs-release namespaces=\"tabs-release\" $(cut -d' ' -f1,2 tabs-release-key.pub)" > signers
ssh-keygen -Y verify -f signers -I tabs-release -n tabs-release -s manifest.json.sig < manifest.json
sha256sum tabs-server-*.tar.gz # the hash in manifest.json
```

A new Node: change the version and hash in `scripts/server-release.mjs` together with `.nvmrc`. `scripts/server-release.test.mjs` builds a real release on Linux x64 and starts its server, daemon and pairing command, which takes about a minute. CI runs on macOS, where that test is skipped. Minting a code needs a network namespace, which Ubuntu 24.04 does not give an ordinary terminal by default; that part is then reported as skipped.

## Apple setup (one time, owner)

1. Enroll in the Apple Developer Program. Note the Team ID.
2. Create a **Developer ID Application** certificate (Xcode > Settings > Accounts > Manage Certificates, or developer.apple.com). Not "Apple Development", not "Developer ID Installer".
3. Export it from Keychain Access with its private key as a `.p12` and set a password.
4. Encode for CI: `base64 -i DeveloperID.p12 | pbcopy`. That string is `CSC_LINK`; the password is `CSC_KEY_PASSWORD`. electron-builder also accepts a file path or https URL in `CSC_LINK`.
5. Notarization credentials. electron-builder 25 (`macPackager.getNotarizeOptions`, `notarytool`) accepts, in this order:
   - `APPLE_ID` + `APPLE_APP_SPECIFIC_PASSWORD` + `APPLE_TEAM_ID` (app-specific password from appleid.apple.com);
   - `APPLE_API_KEY` (path to the `.p8` file, not its contents) + `APPLE_API_KEY_ID` + `APPLE_API_ISSUER` (App Store Connect > Users and Access > Integrations > Keys);
   - `APPLE_KEYCHAIN_PROFILE` (local only).

   Prefer the API key in CI: it is not tied to a person's Apple ID. The config enables notarization when either of the first two sets is complete. electron-builder notarizes the `.app` and staples it before building the dmg and zip.

## GitHub tokens

Two different tokens, never the same one:

- Publishing (CI): the workflow's `GITHUB_TOKEN` with `contents: write` is enough to create a release and upload assets in the same repo. A personal token is only needed if releases are published from another repo or machine (fine-grained, Contents: read and write on `natejly/tabs` only).
- In-app updates: `TABS_GH_TOKEN`, fine-grained, Contents: read-only on `natejly/tabs`, no other permissions. The updater hands it to `setFeedURL` in memory, never writes it to `app-update.yml`, and the server child process does not inherit it.

## GitHub Actions secrets

| Secret | Meaning |
|---|---|
| `CSC_LINK` | base64 of the Developer ID Application `.p12` |
| `CSC_KEY_PASSWORD` | password of that `.p12` |
| `APPLE_API_KEY_B64` | base64 of the App Store Connect `.p8`; the workflow decodes it to a file and exports `APPLE_API_KEY` |
| `APPLE_API_KEY_ID` | key id |
| `APPLE_API_ISSUER` | issuer id |

The Apple ID trio (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) works too, but only for a local `pnpm package`: `release.yml` passes just the API key set (`APPLE_API_KEY_B64`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`) and checks that those and the two signing secrets exist before it installs anything. No secret values belong in the repo, in logs, or in `docs/`.

## Channels

The updater derives the feed from the GitHub release, not from a server. It runs with `private: true`, so electron-updater uses `PrivateGitHubProvider`, which differs from its public GitHub provider:

- Both channels read `latest-mac.yml` from the release they pick. The provider asks for no other name, whatever `channel` is, and it has no fallback: a release without that file is an update error.
- Stable: the latest release that is neither a prerelease nor a draft (`releases/latest`).
- Beta (Nightly in the app): `allowPrerelease = true` and `channel = 'beta'`. The app takes the newest published prerelease, or the newest release when there is no prerelease. It does not look at the tag, and it does not prefer a newer stable release: Nightly copies stay on the last beta until the next one is published. Setting `channel` also sets `allowDowngrade`, so a copy can move to a lower version.
- **The prerelease flag of the release is all that keeps a beta from Stable copies.** The workflow sets it; do not clear "Set as a pre-release" when you publish a beta.
- electron-builder writes `latest-mac.yml` for `0.2.0` and for `0.2.0-beta.1`: with the GitHub provider it does not take the name from the version. `generateUpdatesFilesForAllChannels` has no effect with that provider either, so it is not set. `scripts/release-check.test.mjs` checks both facts against the installed electron-builder and electron-updater.
- MacUpdater needs the `zip` target; it throws `ERR_UPDATER_ZIP_FILE_NOT_FOUND` otherwise. The dmg is for first installs.

Each release must therefore carry: `Tabs-<v>-arm64.dmg`, `Tabs-<v>-arm64-mac.zip`, their `.blockmap` files and `latest-mac.yml`; also `tabs-cli.mjs` and `tabs-cli.mjs.sha256`, which `packaging/install.sh` downloads. `node scripts/release-check.mjs build` checks all of them, and that every helper is in the app.

## Release flow

0. Top up the translations: `node scripts/i18n.mjs release-check` must pass (every shipped locale in `packages/desktop/src/shared/locales/` has every key of `packages/desktop/i18n/en.json`, with every plural form the language needs). Between releases a missing key shows English, so PRs need not translate; this step fills the gaps (see docs/i18n.md).
1. Branch `release/<version>` off `build`. Bump `version` in `packages/desktop/package.json` (`0.2.0`, or `0.2.0-beta.1` for a beta). Merge into `build`, then `build` into `main` as usual.
2. Run the full suite once: `pnpm test:full`, plus `pnpm smoke` and the crash tests, `pnpm chaos`.
3. Do a practice run: the **Release** workflow (`.github/workflows/release.yml`, workflow_dispatch) with "Practice run" ticked, as it is by default. It builds the app unsigned on a Mac runner and runs `scripts/release-check.mjs build`: every helper is in the app, `latest-mac.yml` names the zip that was built and has its hash, and `tabs-cli.mjs` is there. It is a job of its own with no secrets, a read-only token and no step that uploads, so it cannot make a release. It runs from any branch.
4. Run the **Release** workflow again from `main` (or `build`) with "Practice run" cleared. In this order it checks that every secret exists (names only are printed); that the branch is `main` or `build` and the CI workflow passed for that very commit; that no dependency has a known security hole (`pnpm audit:deps`, which the practice run leaves out); and that the version matches the channel. Then it runs `pnpm package` with the signing secrets, the same check as the practice run, and the signature checks. Last, it creates a draft release (marked as a prerelease for a beta) only when none exists for the tag, and uploads the files listed under Channels with `gh release upload`. A re-run against a release that is already published fails instead of replacing its assets; `--clobber` is used only for a draft. `scripts/package.mjs` stays on `--publish never`.
   A push cancels the CI run of the push before it, and a cancelled run does not count as passed: re-run CI for the commit on GitHub first.
5. Download the dmg from the draft and run the verification commands below on a clean Mac. Install over the previous build and confirm the app launches, the server comes up, and an update from the previous release is offered.
6. Publish the draft. A published stable release is what existing stable installs see; a published prerelease is only seen by beta installs.
7. A build for anyone other than the owner ships without the Claude plan backend (`plugins/claude-plan`) unless Anthropic has approved it in writing.

Without CI, the same thing locally: `CSC_LINK=... CSC_KEY_PASSWORD=... APPLE_API_KEY=/path/AuthKey.p8 APPLE_API_KEY_ID=... APPLE_API_ISSUER=... pnpm package`, then `gh release create` and `gh release upload` as in the workflow.

## Verification

```sh
app=packages/desktop/release/mac-arm64/Tabs.app
codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv --verbose=4 "$app" 2>&1 | grep -E 'Authority|TeamIdentifier|flags'   # flags include runtime
spctl -a -vvv -t exec "$app"          # accepted, source=Notarized Developer ID
xcrun stapler validate "$app"
# the dmg is not signed on its own (the config sets no dmg.sign): only the app inside it is checked
```

`pnpm package` already runs the two `codesign` checks on the app and each helper. `spctl` and `stapler` are not run by it.

## Rollback

- Drafts: delete the draft; nothing reached users.
- Published stable release with a bad build: mark it as a draft or delete it. `releases/latest` then points at the previous release, so no new installs update to it. Installs that already updated do not downgrade on their own: ship a new, higher version (for example `0.2.1`) built from the last good commit. Do not reuse a version number; electron-updater compares versions and the zip checksums in the yml.
- Bad beta: delete the prerelease; beta installs move to the newest remaining prerelease, even an older one, or to the newest stable release when there is none.
- Database: putting an older app back does not take back what the newer one did to the data. An app refuses a database with a newer schema than its own; without a schema change it opens the data as the newer build left it.
  - The first start of a new build copies `server.db` into `<dataRoot>/backups` before anything changes it: `server-pre-v<N>-<time>.db` when the schema changes, else `server-pre-build-<old>-to-<new>-<time>.db` (`unknown` when the last build saved no name). The newest three of each are kept, beside the seven daily ones. Exception: with less than 2 GB left over after the copy there is no `server-pre-build-` one, and the log says so (`not enough free disk space to copy the database` in `<dataRoot>/logs/server.log`).
  - To go back to that copy, stop Tabs and its server. In the data folder in use, move `server.db`, `server.db-wal`, `server.db-shm` and every copy in `backups` that is newer than the one you want to a place outside it, make an empty file in place of the first (`touch server.db`), and start the older app. It restores the newest copy left. Anything after that copy is lost. Leave a newer copy there and that one is restored instead: a daily copy is often made right after an update.
  - The empty file matters when the data is in `~/.grokbot-clone` and `~/.boathouse` holds a database too: without any `server.db` in the first folder, the app opens the second and your data looks gone.
  - An app from before December 27, 2026 does not restore; it starts empty. For one of those, put the copy itself in place as `server.db`.

## Computer Use helper

`Boathouse Computer Use.app` (bundle id `com.natejly.boathouse.computeruse`, LSUIElement) owns Accessibility and Screen Recording for the `agent_desktop` tool, so TCC attributes them to a small helper of its own instead of Tabs.app or a terminal. It bundles the `agent-desktop` CLI and its macOS helper (`Contents/Resources/agent-desktop/`), which also means the packaged app has them at all.

- Built by the desktop build (`packages/desktop/native/computeruse`, output `packages/desktop/resources/native/`, ad-hoc signed in dev). `scripts/package.mjs` stages it to `.stage/bin`; `electron-builder.config.mjs` lists its main executable and the two agent-desktop Mach-Os in `binaries` (signed with the app's identity and the apple-events-only entitlements) and keeps the bundle out of the generic readdir list. Bump `CFBundleVersion` whenever it changes.
- Install and update: on the first request of each daemon run (and whenever the helper is not answering) the daemon (`packages/daemon/src/cua.ts`) compares the bundled copy with `~/Library/Application Support/Boathouse/ComputerUse/` by CFBundleVersion and the executable's cdhash (sha256 when unsigned). If they differ it verifies the source, asks a running helper to quit (killing it by pid after 3 s), `ditto`s into a staging sibling, verifies the copy, swaps with renames, removes the old copy, and relaunches. A half-copied bundle never sits at the final path.
- Launch: only through LaunchServices (`open -g -j -a <installed app> --args --socket <path>`), never as a child of the daemon. Socket: `$DARWIN_USER_TEMP_DIR/boathouse-cua/cua.sock`, one JSON line per connection. Launch failures back off from 2 s to 60 s; a helper that dies mid-request fails that request and the next one respawns it.
- Identity checks, all fail closed with a clear error and no run sent: `codesign --verify --strict --deep` of the bundled source, the staged copy and the installed bundle; when Tabs.app is signed (not ad-hoc), also `-R` a requirement derived from the app's own designated requirement (`codesign -d -r-`) with the identifier swapped for `com.natejly.boathouse.computeruse`: for a self-signed identity that is `identifier "..." and certificate leaf = H"..."`, for Developer ID the `anchor apple generic ... leaf[subject.OU]` form. The running helper is checked by code signature, not by process name (`ps comm` is spoofable): `codesign --verify -R=<that requirement> <pid>` (a `cdhash` pin of the installed executable when the host is ad-hoc), before the updater quits or kills anything and after every launch; the socket folder must also be mode 0700 and ours. The helper checks its peer too (same uid, and the same signing identity as itself when it has one). A packaged daemon ignores `TABS_CUA_APP` and `TABS_CUA_HOME`. The copy into Application Support uses `ditto --noqtn` so a quarantine flag from a DMG/zip install cannot trigger a hidden Gatekeeper prompt under `open -g -j`.
- Unsigned and ad-hoc builds: the helper refuses to act when it has no signing certificate (`why: unsigned`), unless its Info.plist has `BHDevAllowSameUser` = true, which only dev builds carry. `scripts/package.mjs` removes that key from the staged helper and fails the build if it remains. Local packages now default to "Grain Local Signing" (a self-signed identity in the login keychain), so `pnpm install-local` produces a signed app whose helper can act; with no identity it falls back to ad-hoc with a warning and the helper gets no native Mac control. "Apple Development: …" identities on this Mac work too via `CSC_NAME="Apple Development: <name> (<team>)"`, but several share a name, so pass the SHA-1 from `security find-identity -v -p codesigning` if it is ambiguous. The first signed install changes the app's and helper's identity, so TCC prompts (Accessibility, Screen Recording, Automation, Microphone) appear once. TCC grants then persist across rebuilds because the designated requirement is the leaf certificate plus the bundle id, not a cdhash. Ad-hoc dev builds get a new cdhash every rebuild and lose the grant each time.
- The helper and its bundled Mach-Os get `entitlements.computeruse.plist` (apple-events only, for agent-desktop's osascript) instead of `entitlementsInherit`. Known, pre-existing class: a copied-and-edited Tabs.app still passes the peer check, because the asar integrity fuse does not cover `Resources/daemon`.
- Dev without a built helper (no `swiftc`): the daemon falls back to running the agent-desktop CLI directly and `status` says "direct mode, no helper" (TCC then falls on the parent process). A packaged app with the helper missing refuses instead.
- Not verified until a signed package exists: the signature and DR checks against a real Developer ID bundle, a real LaunchServices launch from the installed path, and the TCC grant surviving an update.

## Open gaps and risks

- Nothing here has run. Expect the first signed build to need fixes (nested helper signing, notarization rejections for unsigned Mach-O, file names in the release).
- Private-repo updater: the app needs `TABS_GH_TOKEN` in its environment, and a Finder-launched app has none. Today it has to come from launchd (`launchctl setenv`) or similar on each machine. A read-only token in a distributed app is extractable by any user, so this only suits a small trusted group. For wider distribution, make the releases public, or serve updates from a bucket or a small proxy (`generic` provider) and drop the token.
- Swift helpers: `boathouse-sck`, `boathouse-ptt`, and the `boathouse-wake`, `boathouse-stt`, `boathouse-act` and `Boathouse Computer Use` app bundles are copied to `Resources/bin` and listed in `binaries`, so electron-builder signs them with the same identity and entitlements. `whisper-*`, `llama-server` and their dylibs come from `scripts/local-bins.mjs`; confirm they are also signed and that Library Validation does not reject them (no `disable-library-validation` entitlement is granted). The helper `.app` bundles have `Info.plist` files; confirm their bundle ids and usage strings survive signing.
- Entitlements review: the same file is used for the app and all helpers (`allow-jit` is only needed by the Electron binaries; `audio-input` by the helpers that record; `device.camera` and `personal-information.location` are only for a site in a Browser tab). Re-check that each helper works under the hardened runtime with exactly these entitlements, and that Automation (Messages) and Screen Recording prompts still appear.
- TCC: permissions are tied to the code signature. The first signed build has a different identity from existing unsigned or ad-hoc installs, so users re-grant Screen Recording, Input Monitoring and Automation once.
- arm64 only. No x64 or universal build, and `package.mjs` hardcodes the arm64 prebuilds.
- Auto-update install is Squirrel.Mac: it only applies to a properly signed app, so unsigned builds can check but not install.
- The Release workflow has not run, and neither has its practice run. The first one may stop on the runner itself: the Apple speech helper needs Xcode 26 or later, and `macos-latest` decides which Xcode that is. It covers macOS only, writes no changelog beyond GitHub's own notes, and has no stage between draft and published beyond the manual step.
