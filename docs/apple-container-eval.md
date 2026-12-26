# Apple `container` as a Bot computer

Apple's [`container`](https://github.com/apple/container) runs each Linux container as its own lightweight VM on Apple silicon. Boathouse can use it as a second sandbox backend beside Docker. Docker stays the default. The live view still opens the screen by exec'ing `socat` onto the guest's loopback VNC port and the browser's DevTools socket, so Take control does not need a different stream.

> Update, 2026-12-21: `container` 1.8.0 is now installed on this Mac through Homebrew, and the full Bot image, the screen and teardown were run live. Results and commands are in [integrations-handoff.md](integrations-handoff.md#apple-container-live-check--2026-12-21). The text below is the earlier evaluation, written before the CLI was installed. Where it says "not checked against a live CLI", the live run has since covered run, exec, inspect, list, stop, delete, volume list and volume delete. Two things it did not know: Homebrew does ship the CLI now, and `container build` needs Rosetta unless `[build] rosetta = false` is set in `~/.config/container/config.toml`.

This Mac is macOS 26.6.2 (build 25G83), arm64. `container` is not on `PATH`. It was not installed: the signed package needs an administrator password, and this evaluation did not run `sudo`.

## Install

Latest release checked on 2026-10-23: **1.6.1**. The signed installer is [container-1.6.1-installer-signed.pkg](https://github.com/apple/container/releases/download/1.6.1/container-1.6.1-installer-signed.pkg) (sha256 `cd47846819f06478d067060efe21e516b562ac0a9af8eecad6d5fea0b556b200`).

1. Download that package from the GitHub release. There is also an unsigned package; use the signed one.
2. Check the signature before opening it: `pkgutil --check-signature container-1.6.1-installer-signed.pkg`. A good package is signed by Developer ID Installer for Apple and notarized.
3. Double-click the package and enter an administrator password when macOS asks. The installer copies the CLI to `/usr/local/bin/container`.
4. Start the service: `container system start`.
5. Smoke test: `container run --rm alpine echo hello`.

Requirements from Apple: Apple silicon, and macOS 26. Older macOS is unsupported. This machine meets both. Homebrew does not ship the CLI.

Until `container` is on `PATH`, Settings › Computer leaves **Apple containers** disabled and shows "The container CLI isn't installed, so Apple containers stay off." The API refuses `capabilities.sandbox = apple-container` in that state. Choosing it once the CLI is present stores `apple-container` on `settings.capabilities.sandbox`. Docker is the slot default when that key is unset.

## Image

`packages/server/docker/box-display/Dockerfile` is an ordinary OCI image (`FROM node:20-bookworm`, pinned apt packages, no `EXPOSE`). Apple's CLI consumes and produces OCI images, so the same Dockerfile is the right image. The tag is `boathouse-box-display:4`.

The two tools do not share a content store. A image Docker already built is invisible to `container` until it is loaded or built there:

```bash
docker save -o /tmp/boathouse-box-display.tar boathouse-box-display:4
container image load --input /tmp/boathouse-box-display.tar
```

or, with no Docker image to copy:

```bash
container build -t boathouse-box-display:4 packages/server/docker/box-display
```

If that tag is missing, a new box falls back to `node:20-bookworm` (pulled by `container`) and the screen stays unavailable, same as Docker. The node image is multi-arch; on this Mac the arm64 variant is the one that runs. The Dockerfile does not need Rosetta.

## Networking and ports

The screen is not a published port in either backend.

- VNC is `x11vnc` on `127.0.0.1:5900` inside the guest, with no password. The live view is one `exec`: `container exec -i <name> socat - TCP:127.0.0.1:5900`. That `127.0.0.1` is the VM's loopback, which is where x11vnc listens. The bytes are the same RFB stream Docker already pipes.
- DevTools is a unix socket at `/home/chrome/run/cdp.sock`, mode 0700, owned by `chrome`. The pipe is `container exec -i -u chrome <name> socat - UNIX-CONNECT:/home/chrome/run/cdp.sock`. There is no TCP port for the Bot's shell to connect to.
- Boathouse does not pass `-p` / `--publish`. Publishing 5900 onto the Mac would put the screen on a host port the server is supposed to be the only path to.

`container run -p 127.0.0.1:host:container` can forward TCP to the guest if some later tool needs a host port. On macOS 26 each container also gets an address on the vmnet `default` network, so it can reach the internet (image pulls, apt, npm). Containers on different networks cannot see each other. None of that is required for the live view.

## Volumes

A Bot's home and the browser profile are named volumes, mounted the same way as Docker:

- `boathouse-box-<id>:/home/box`
- `boathouse-box-<id>-chrome:/home/chrome`
- the Bot's files folder as a bind mount, when a plugin asks for one

`container` creates a named volume on first use. The backing file is a sparse ext4 image. `container volume inspect` reports a default size of 512 GiB, which is the ceiling, not the space used. Bind mounts are virtiofs and can be limited to that one folder, which is the privacy property of a VM per container: the host directory is mounted into that VM only.

`volume rm -f` is sent as `volume delete`. The container is removed first. There is no `rename`. A leftover `grokbot-box-*` Docker container is not in this store and is not adopted. Switching the setting does not copy volumes from Docker; the other runtime still has the old computer until it is reset there.

## Startup and memory

Not measured here. The CLI is not installed, so nothing was timed and no VM was started.

Figures below are from other people's runs on the same OS, plus Apple's own description. They are not numbers from this Mac.

| | Docker Desktop | Apple `container` |
| --- | --- | --- |
| Start one idle container | about 0.15 s (`alpine true`, median of 7) | about 0.84 s |
| While nothing is running | a shared Linux VM stays up, on the order of 1–2 GB plus helper processes | about 65 MB of helper processes, no VM |
| Each extra small container | about 0 inside the shared VM | about 250–400 MB for its own VM (275 MB measured for an idle `nginx:alpine` on 1.4.1) |

Source for the table: the opossum notes [Benchmarks](https://suruseas.github.io/opossum/benchmarks.html) and [vs Docker Desktop](https://github.com/suruseas/opossum/blob/main/docs/vs-docker-desktop.md), measured on macOS 26.6.2, Apple silicon, `container` 1.4.1 (2026-09-09). 1.6.1 is the release this doc's install steps point at; those timings were not repeated on 1.6.1.

Apple's [technical overview](https://github.com/apple/container/blob/main/docs/technical-overview.md) says boot is in the same range as a container inside a shared VM, and that a `--memory` cap is not the physical footprint: the Virtualization framework only partly balloons, and pages the guest frees are not given back to macOS until the container is restarted.

Boathouse still passes `--memory 2G`, `--cpus 2`, and `--shm-size 512M` (Chromium needs the shm). Apple's own default, if those flags were left off, is 1 GiB and 4 CPUs. The cap on how many boxes run at once uses host RAM (`os.totalmem()`) because there is no shared-VM `MemTotal`, and it still stops at 6. That count is a ceiling. Each VM costs a few hundred megabytes before the Bot does anything, so a few desktops on a 16 GB Mac is the comfortable range; Docker's shared VM is cheaper once many boxes are up.

## Limits

- Apple silicon and macOS 26 only.
- Install is a signed pkg and an administrator password, then `container system start`. A CLI on `PATH` with the service stopped still fails at the first `run`, and the error is the CLI's.
- One VM per container. Stronger isolation than Docker's shared kernel, slower cold start, and memory does not pool.
- The CLI has no `--security-opt` and no `--pids-limit`. Those Docker flags are dropped. `--cap-drop NET_RAW`, `--cap-drop SYS_ADMIN`, and the `boathouse.clone=1` label are kept. The VM is the extra boundary `no-new-privileges` was standing in for.
- No `docker top` and no `rename`. Idle detection runs `ps` inside the guest and ignores the `ps` line, so a box whose only job is `sleep infinity` can still be stopped. Legacy `grokbot-box-*` names are not renamed.
- `inspect` is JSON, not a Go template. The adapter accepts the current shape (`status.state`, `configuration.image.reference`, `configuration.mounts[].destination`, `configuration.labels`) and the older shape where `status` is the string `"running"`. That mapping was read from the 1.6.1 source and the published how-to. It was not checked against a live CLI.
- Names must be a DNS label of at most 63 characters. `boathouse-box-` plus a Bot id (a UUID) is 51 characters; the browser volume name is 58.
- Guest memory freed by processes is not returned to macOS until that container restarts.
- The display image has to be built or loaded into this store. Docker's copy does not count.
- Choosing Apple containers does not move an existing Docker computer. Reset, or keep using Docker, to see the old files.

## What the app does

`ComputerBackend` in `packages/server/src/plugins/computer/backend.ts` has two implementations. `docker` is a pass-through. `apple-container` rewrites the argv the box manager already builds (`run`, `exec`, `inspect`, `ps`, `volume`, `rm`) and translates JSON back into the stdout that manager expects. Both use the same image tag, the same volume mounts, and the same `socat` pipes for RFB and CDP. The sandbox slot id `apple-container` is off until `container` is executable on `PATH`. Settings › Computer is the switch; the value is `settings.capabilities.sandbox`.

## Measured versus mocked

| Claim | How it was checked |
| --- | --- |
| `container` is not installed on this Mac | `command -v container` prints nothing. macOS version from `sw_vers`. |
| Install steps and the 1.6.1 package hash | GitHub release API. The package was not downloaded and not installed. |
| CLI flag and JSON mapping | Unit tests with a fake CLI. No `container` process was spawned. |
| Live view argv (`exec` / `socat` / port 5900 / CDP socket) | Unit test with a fake spawn. The socket and the pixels were not opened. |
| Settings control greys out Apple containers and names the missing CLI | Rendered markup. The Electron window was not clicked. |
| The choice is stored on settings and rejected while the CLI is missing | API test with a stub executable on `PATH`, not a real `container`. |
| Start time and memory | Not measured. The table is from the opossum write-up of `container` 1.4.1 on macOS 26.6.2. |
