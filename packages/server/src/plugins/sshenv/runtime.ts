import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Target } from './hosts.js'
import { exec, sshError, type RunOpts, type Runner } from './ssh.js'

const pexec = promisify(execFile)

// The Boathouse runtime that runs on an SSH host: the daemon bundled into two files (cli.mjs, main.mjs) plus a launcher, so the host needs only Node 22. It lives in ~/.boathouse/runtime/current; the version before it stays in prev for rollback.

export interface Built { dir: string; version: string }
const REMOTE = '$HOME/.boathouse/runtime'
export const LAUNCHER = `#!/bin/sh\nexec node "$(dirname "$0")/cli.mjs" "$@"\n`

/** Bundles packages/daemon with esbuild into <out>/<version>/. BOATHOUSE_SSH_RUNTIME points at a prebuilt directory (cli.mjs, main.mjs) for installs without esbuild. */
export async function buildRuntime(out: string, env: NodeJS.ProcessEnv = process.env): Promise<Built> {
  const pre = env.BOATHOUSE_SSH_RUNTIME
  if (pre) {
    if (!existsSync(join(pre, 'cli.mjs')) || !existsSync(join(pre, 'main.mjs'))) throw new Error('BOATHOUSE_SSH_RUNTIME must hold cli.mjs and main.mjs.')
    return { dir: resolve(pre), version: versionOf(resolve(pre)) }
  }
  const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../daemon/src')
  const bin = findEsbuild(src)
  if (!bin || !existsSync(join(src, 'cli.ts'))) throw new Error('This install cannot build the remote runtime (no esbuild or daemon source). Set BOATHOUSE_SSH_RUNTIME to a prebuilt folder.')
  const tmp = join(out, `build-${process.pid}`)
  mkdirSync(tmp, { recursive: true, mode: 0o700 })
  await pexec(bin, [join(src, 'cli.ts'), join(src, 'main.ts'), '--bundle', '--platform=node', '--format=esm', '--target=node22', '--external:node-pty', `--outdir=${tmp}`, '--out-extension:.js=.mjs', '--log-level=error',
    `--banner:js=import{createRequire as __bhRequire}from'node:module';const require=__bhRequire(import.meta.url);`], { maxBuffer: 8e6 })
  writeFileSync(join(tmp, 'boathouse-daemon'), LAUNCHER); chmodSync(join(tmp, 'boathouse-daemon'), 0o755)
  const version = versionOf(tmp)
  const dir = join(out, version)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const f of ['cli.mjs', 'main.mjs', 'boathouse-daemon']) { writeFileSync(join(dir, f), readFileSync(join(tmp, f))); if (f === 'boathouse-daemon') chmodSync(join(dir, f), 0o755) }
  writeFileSync(join(dir, 'VERSION'), version + '\n')
  return { dir, version }
}

function findEsbuild(from: string): string | undefined {
  for (let d = from; ; d = dirname(d)) {
    const b = join(d, 'node_modules/.bin/esbuild')
    if (existsSync(b)) return b
    if (dirname(d) === d) return undefined
  }
}

/** A short hash of the bundle files: the same bits on both ends means up to date. */
export function versionOf(dir: string): string {
  const h = createHash('sha256')
  for (const f of ['cli.mjs', 'main.mjs']) h.update(readFileSync(join(dir, f)))
  return h.digest('hex').slice(0, 12)
}

/** `tar czf -` of the runtime files, as a buffer. */
export function pack(dir: string): Promise<Buffer> {
  return new Promise((res, rej) => {
    const files = readdirSync(dir).filter((f) => ['cli.mjs', 'main.mjs', 'boathouse-daemon', 'VERSION'].includes(f))
    const p = spawn('tar', ['czf', '-', '-C', dir, ...files])
    const chunks: Buffer[] = []
    p.stdout.on('data', (d) => chunks.push(d))
    p.on('error', rej)
    p.on('close', (c) => (c === 0 ? res(Buffer.concat(chunks)) : rej(new Error(`tar exited ${c}`))))
  })
}

export interface Probe { os: string; arch: string; node: string }
/** What the host is: Linux or macOS with Node 22+ and tar. Each failure says what to install. */
export async function probe(run: Runner, dir: string, t: Target, ro?: RunOpts): Promise<Probe> {
  const r = await exec(run, dir, t, `uname -sm; command -v tar >/dev/null || echo NOTAR; command -v node >/dev/null && node -p 'process.versions.node' || echo NONODE`, ro)
  if (r.code !== 0) throw new Error(`Could not connect: ${sshError(r)}`)
  const [uname = '', ...rest] = r.stdout.trim().split('\n')
  const [os = '', arch = ''] = uname.split(' ')
  if (os !== 'Linux' && os !== 'Darwin') throw new Error(`${os || 'This system'} is not supported: the host needs Linux or macOS.`)
  if (rest.includes('NOTAR')) throw new Error('tar is not installed on the host.')
  const node = rest.find((l) => /^\d+\./.test(l))
  if (!node) throw new Error('Node is not installed on the host: it needs Node 22 or newer (https://nodejs.org).')
  if (Number(node.split('.')[0]) < 22) throw new Error(`The host has Node ${node}; it needs Node 22 or newer.`)
  return { os, arch, node }
}

/** Unpacks into `new`, then swaps: current becomes prev, new becomes current. */
export async function upload(run: Runner, dir: string, t: Target, tarball: Buffer, ro?: RunOpts): Promise<void> {
  const r = await exec(run, dir, t, `set -e; d="${REMOTE}"; rm -rf "$d/new"; mkdir -p "$d/new"; tar xzf - -C "$d/new"; chmod 755 "$d/new/boathouse-daemon"; rm -rf "$d/prev"; if [ -d "$d/current" ]; then mv "$d/current" "$d/prev"; fi; mv "$d/new" "$d/current"`, { ...ro, input: tarball })
  if (r.code !== 0) throw new Error(`Upload failed: ${sshError(r)}`)
}

export const remoteDaemon = (args: string): string => `"${REMOTE}/current/boathouse-daemon" ${args}`

export async function remoteVersion(run: Runner, dir: string, t: Target): Promise<string | undefined> {
  const r = await exec(run, dir, t, `cat "${REMOTE}/current/VERSION" 2>/dev/null`, { batch: true })
  return r.code === 0 ? r.stdout.trim() || undefined : undefined
}

export type UpdateStage = 'downloading' | 'installing' | 'resuming' | 'verifying' | 'done' | 'rolled-back' | 'failed'
export interface UpdateDeps {
  run: Runner; dir: string; target: Target
  build(): Promise<Built>
  tar(dir: string): Promise<Buffer>
  /** True once the host's daemon is connected to this server again. */
  online(): Promise<boolean>
  stage(s: UpdateStage): void
  ro?: RunOpts
}

/**
 * T3's in-place update: build the new runtime, swap it in (the old one stays as `prev`), restart the daemon as a trial, and put the old one back if the host does not come online again.
 * Returns the version now running.
 */
export async function updateRemote(d: UpdateDeps): Promise<{ version: string; rolledBack: boolean; error?: string }> {
  d.stage('downloading')
  const built = await d.build()
  const tarball = await d.tar(built.dir)
  const have = await remoteVersion(d.run, d.dir, d.target)
  if (have === built.version) { d.stage('done'); return { version: have, rolledBack: false } }
  d.stage('installing')
  await upload(d.run, d.dir, d.target, tarball, d.ro)
  d.stage('resuming')
  const restart = async () => exec(d.run, d.dir, d.target, `${remoteDaemon('restart')}`, { ...d.ro, timeoutMs: 60_000 })
  const r = await restart()
  d.stage('verifying')
  if (r.code === 0 && (await d.online())) { d.stage('done'); return { version: built.version, rolledBack: false } }
  // Trial failed: the previous runtime goes back and is restarted.
  const back = await exec(d.run, d.dir, d.target, `set -e; d="${REMOTE}"; if [ -d "$d/prev" ]; then rm -rf "$d/failed"; mv "$d/current" "$d/failed"; mv "$d/prev" "$d/current"; fi; ${remoteDaemon('restart')}`, { ...d.ro, timeoutMs: 60_000 })
  d.stage(back.code === 0 ? 'rolled-back' : 'failed')
  return { version: have ?? 'unknown', rolledBack: back.code === 0, error: r.code !== 0 ? sshError(r) : 'The host did not reconnect after the update.' }
}
