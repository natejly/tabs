# Machine capabilities and per-machine trust Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Features ask for a machine that can do the job instead of "the home machine" or the server's own platform, and the right to receive secrets becomes a per-machine switch the owner controls.

**Architecture:** The bridge persists what each daemon advertises and a per-machine `secrets` flag, and offers one lookup (`machineFor`) that every Mac-only feature uses. The secrets gate and native screen control test the flag and the target machine, not `home` or `process.platform`. The daemon tells the truth about its shell and protects Linux credential paths.

**Tech Stack:** TypeScript ESM, `node:test` via `tsx --test`, Hono routes, better-sqlite3, React (desktop Settings).

**Spec:** `docs/superpowers/specs/2026-11-28-linux-home-server-design.md`, sections 1 and 2. This plan and the spec are committed with the first task.

## Global Constraints

- Branch `feat/machine-capabilities` from `origin/build`; PR into `build`, never `main`.
- Plugin-first: no feature names in core files (`bridge.ts`, `slots.ts`, `loop.ts`). `machineFor` is generic: it takes a platform or a capability name, never "imessage".
- Never use port 4000 or `~/.boathouse`; own PORT, BOATHOUSE_DATA_ROOT for any throwaway server.
- Tests sit beside the code as `*.test.ts`; run only touched files. Node 22.
- QA level is light: `pnpm typecheck` plus the unit tests named here. No e2e spec. The secrets gate and its route are tested regardless.
- A machine that says nothing about capabilities (an old daemon) is treated as a Mac that can do what Macs could do before this change.
- `home` keeps one meaning: the server's own machine (revoke protection, default agent box). It still implies secrets.

## Review Focus

1. An old daemon whose hello has no `capabilities`: iMessage and Chrome import must still find it (platform `darwin` stands in).
2. A machine that is paired but offline: `machineFor` never returns it; the caller's "need a Mac" message shows.
3. Two Macs connected: the Bot's agent box wins, then home, then most recently seen. Deterministic.
4. A machine revoked and paired again: its `secrets` flag is off until the owner turns it on again.
5. A model-supplied `deviceId` naming a secrets-trusted machine: the server overwrites `deviceId` in `prepare`; the model cannot choose where a secret goes.

---

### Task 1: The bridge remembers capabilities and trust, and can find a capable machine

**Files:**
- Modify: `packages/protocol/src/index.ts` (the `Machine` interface near line 914; `UcHelloRequest.capabilities`)
- Modify: `packages/server/src/bridge.ts` (`hello`, `revokeCredential`, new `setSecrets`, new `machineFor`)
- Test: `packages/server/src/bridge.test.ts` (extend; create beside `bridge.ts` if absent)
- Create: commit `docs/superpowers/specs/2026-11-28-linux-home-server-design.md` and this plan (copy both from `/Users/natejly/Desktop/personal-agent/app/docs/superpowers/`)

**Interfaces:**
- Produces, protocol: `Machine.capabilities?: Record<string, boolean>` and `Machine.secrets?: boolean`. The hello's capability object may also carry `imsg` and `desktop`.
- Produces, bridge:
  - `setSecrets(machineId: string, on: boolean): void` stores KV `bridge_secrets:<machineId>` beside `bridge_home:`, updates the stored machine row, audits `machine_secrets` with `{ machineId, on }`.
  - `machineFor(need: { platform?: Platform; capability?: string }, preferred?: string): Machine | undefined` returns a connected machine that matches, in the order preferred, home, most recently seen. A machine with no stored `capabilities` matches a capability only when its platform is `darwin`.
  - `canReceiveSecrets(m: Machine): boolean` is `m.home === true || m.secrets === true`.

- [ ] **Step 1: Write the failing tests** in `bridge.test.ts`:
  - `hello stores capabilities`: hello with `{ shell: true, chrome: true }`, then `listMachines()[0].capabilities.chrome === true`.
  - `machineFor picks by platform`: a connected linux home machine and a connected darwin machine; `machineFor({ platform: 'darwin' })?.machineId` is the Mac's id (not home).
  - `machineFor honours preferred, then home, then recency` with two darwin machines.
  - `machineFor skips offline machines` (use the `onlineMs` option and an old `lastSeen`).
  - `an old daemon with no capabilities matches a capability on darwin only`.
  - `setSecrets survives a hello and is cleared by revokeCredential`.
- [ ] **Step 2: Run** `pnpm --filter @boathouse/server exec tsx --test src/bridge.test.ts`. Expected: the new tests fail (properties and methods missing).
- [ ] **Step 3: Implement** the protocol fields and the three bridge members. `hello` copies `h.capabilities` onto the machine and reads the `bridge_secrets:` flag the same way it reads `bridge_home:`.
- [ ] **Step 4: Run** the same command. Expected: all pass. Run `pnpm typecheck`.
- [ ] **Step 5: Commit** `bridge: persist machine capabilities and a per-machine secrets flag; machineFor lookup`.

### Task 2: The secrets gate tests the flag, and the owner can set it

**Files:**
- Modify: `packages/server/src/plugins/mac/tools.ts:38` (the `prepare` gate)
- Modify: `packages/server/src/plugins/devices/index.ts` (new route; `GET /api/devices` rows carry `secrets`)
- Modify: `packages/protocol/src/index.ts` (`Device.secrets?: boolean`)
- Modify: `packages/server/src/routeclass.test.ts` (classify the new route as owner)
- Modify: `packages/desktop/src/renderer/src/pages/SettingsDevices.tsx` and the desktop `api.ts` client
- Test: `packages/server/src/plugins/mac/tools.test.ts`, `packages/server/src/plugins/devices/devices.test.ts` (extend the existing files for these plugins)

**Interfaces:**
- Consumes: `bridge.canReceiveSecrets`, `bridge.setSecrets` (Task 1).
- Produces: `PUT /api/devices/:id/secrets` body `{ on: boolean }`, owner principal only, 404 for an unknown machine, answers the updated device row.

- [ ] **Step 1: Write the failing tests:**
  - tools: a call whose input holds `{{vault:x}}` routed to a non-home machine with `secrets` off throws an error naming the machine and "Settings › Devices"; with `setSecrets(id, true)` it passes and `deviceId` is that machine.
  - tools: input that arrives with a model-supplied `deviceId` of a trusted machine while the Bot's box is an untrusted one still throws (Review Focus 5).
  - devices: `PUT /api/devices/:id/secrets` as owner flips the flag and writes an audit entry; as a device principal it answers 403; revoking the device then pairing again leaves the flag off (Review Focus 4).
- [ ] **Step 2: Run** the two test files. Expected: fail.
- [ ] **Step 3: Implement.** Gate: `!c.ctx.bridge.canReceiveSecrets(machine)`. Error copy: `Secrets are not allowed on ${machine.label}. Turn on "Can use saved secrets" for it in Settings › Devices.` Settings row: a switch per computer row labelled "Can use saved secrets", described "Lets tasks that run on this computer use secrets you saved", hidden for phones, shown on and disabled for the home row.
- [ ] **Step 4: Run** the two test files and `src/routeclass.test.ts`. Expected: pass. `pnpm typecheck`.
- [ ] **Step 5: Commit** `devices: per-machine "can use saved secrets" switch; the secrets gate tests it`.

### Task 3: Mac-only features ask for a Mac

**Files:**
- Modify: `packages/server/src/plugins/imessage/host.ts:40,46`, `packages/server/src/plugins/imessage/index.ts:40`
- Modify: `packages/server/src/plugins/chromeimport/logins.ts:18,32,37`
- Modify: `packages/server/src/plugins/computer/desktop.ts` (`binaries` ~line 122, `when` ~line 165, `prepare` ~line 174)
- Modify: `packages/daemon/src/main.ts:77-84` (advertise `imsg` and `desktop` on darwin)
- Test: the existing test files beside each (`imessage/*.test.ts`, `chromeimport/*.test.ts`, `computer/desktop.test.ts`)

**Interfaces:**
- Consumes: `bridge.machineFor`, `bridge.canReceiveSecrets` (Task 1).

- [ ] **Step 1: Write the failing tests**, each with a linux home machine and a darwin non-home machine both connected:
  - iMessage `available` is ok and the send goes to the darwin machine's id.
  - Chrome import lists logins from the darwin machine.
  - `agent_desktop.when` is true with a server platform that is not darwin (inject the platform or stub `process.platform` the way neighbouring tests do); `prepare` accepts the darwin machine when it is the Bot's box and trusted, refuses it when untrusted, and refuses when the box fell back to another machine.
  - With only the linux machine connected, each feature reports its existing "need a Mac" message (Review Focus 2).
  - An old-daemon darwin machine with no capabilities still serves iMessage and Chrome import (Review Focus 1).
- [ ] **Step 2: Run** the touched test files. Expected: fail.
- [ ] **Step 3: Implement.** iMessage uses `machineFor({ capability: 'imsg' }, preferred)`; Chrome import `machineFor({ capability: 'chrome' }, preferred)`; `preferred` is the Bot's or global agent box where the call site has an agent. `agent_desktop`: `when` tests for any paired darwin machine instead of `process.platform`; `prepare` requires `box.machine.platform === 'darwin'`, `canReceiveSecrets(box.machine)` and no `fallbackFrom`; `binaries()` returns `undefined` off macOS instead of throwing (the Mac's own daemon carries its helper). Read how `binaries()` is consumed before changing it and keep the dev direct mode working on a Mac server.
- [ ] **Step 4: Run** the touched test files. Expected: pass. `pnpm typecheck`.
- [ ] **Step 5: Commit** `Mac-only features route to a connected Mac, not the home machine or the server's platform`.

### Task 4: Host tools are available and truthful per machine

**Files:**
- Modify: `packages/server/src/plugins/mac/index.ts:22-27` (provisions and `context`), `packages/server/src/plugins/mac/exec.ts` (labels, path hint)
- Modify: `packages/server/src/slots.ts:284` (agent-side availability)
- Modify: `packages/daemon/src/executor.ts:85`, `packages/daemon/src/shell.ts`
- Test: `packages/server/src/slots.test.ts`, `packages/server/src/plugins/mac/*.test.ts`, `packages/daemon/src/executor.test.ts`

**Interfaces:**
- Produces: a second `local-exec` provision `{ id: 'sh', label: 'sh on Linux', platforms: ['linux'] }` with path hint `/home/...`. The provision used for a call is the one whose `platforms` includes the target machine's platform.

- [ ] **Step 1: Write the failing tests:**
  - slots: with only a linux machine paired, `local-exec` is available and resolves to `sh`; with a Mac and a linux box paired and the Bot's box set to the linux one, it resolves to `sh`; set to the Mac, `zsh`.
  - mac plugin `context`: the sentence names the target machine's shell and path style.
  - daemon: an `exec` frame with `shell: 'sh'` runs on a machine without zsh; `shell: 'zsh'` there is refused with `This computer has no zsh`; a frame with no `shell` runs the machine's own shell as today.
- [ ] **Step 2: Run** the touched test files. Expected: fail.
- [ ] **Step 3: Implement.** Keep `slots.ts` generic: availability and choice by the target machine's platform, with the existing "paired, online or not" rule unchanged. The daemon accepts the shell it will actually run and refuses any other by name.
- [ ] **Step 4: Run** the touched test files. Expected: pass. `pnpm typecheck`.
- [ ] **Step 5: Commit** `host tools: a Linux shell provision, chosen by the target machine; the daemon names the shell it runs`.

### Task 5: The daemon protects Linux credential paths

**Files:**
- Modify: `packages/daemon/src/deny.ts:12-23`
- Test: `packages/daemon/src/deny.test.ts`

- [ ] **Step 1: Write the failing test** `linux credential stores are denied`: each of these under the home folder is denied for read, ls and shell access: `.config/google-chrome`, `.config/chromium`, `.config/BraveSoftware`, `.config/microsoft-edge`, `.mozilla`, `snap/chromium`, `snap/firefox`, `.local/share/keyrings`, `.password-store`, `.config/Slack`, `.config/1Password`, `.thunderbird`.
- [ ] **Step 2: Run** `pnpm --filter @boathouse/daemon exec tsx --test src/deny.test.ts`. Expected: fail.
- [ ] **Step 3: Implement:** add those entries to `HOME_REL`.
- [ ] **Step 4: Run** the same command. Expected: pass.
- [ ] **Step 5: Commit** `daemon: deny Linux browser profiles and keyrings`. Then push and open the PR into `build`.
