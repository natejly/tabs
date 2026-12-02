import { execFile, spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DENO, DENO_FLAGS, type RunTarget } from './run.js'

/**
 * "The server's sandbox": the same Deno (no permissions) as the box path, run on the computer that runs the server, in a fresh temp dir under the data root.
 * macOS: inside a seatbelt profile. Linux: inside bubblewrap (no network, no pid or ipc sharing, nothing readable but the system libraries, the pinned Deno and the run dir).
 * The ONLY file in the code plugin that spawns a process on the host.
 * Two walls: Deno's own permission model (no --allow-*) and the kernel's (the profile or the namespaces), so an injected flag still gets nowhere.
 */

/** Pinned macOS builds of DENO.version: sha256 of the release zip (from the official .sha256sum files) and of the extracted binary (checked before first use per process). */
export const MAC_DENO = {
  aarch64: { zip: '5cd46d6268f6f78f5d88bdc7159d20bd44cdaa4b3303474839f87ec6fe7ae25c', bin: 'b73737579d5a84c160e3316487594783fa5c15f4e13252a6a07050b755317f1a' },
  x86_64: { zip: '95daaff11c116a52ad54785e7914c8e9c9cdcaba793c5ed929c74ca2d8e6259a', bin: '325cf9c4b7156f4efd96ad22177a276a4bf4384147d4c9d9f40f9caee28e5719' },
}
/** Pinned Linux (glibc) builds of DENO.version: the zip hash is DENO.sha256 (the same file the box path checks), the binary hash is of the extracted `deno`. */
export const LINUX_DENO = {
  aarch64: { zip: DENO.sha256.aarch64, bin: '5ecc9a6b862d61d4cf8cae3ac5f29488ffc839d675cfd60c11d908121dfe5bf1' },
  x86_64: { zip: DENO.sha256.x86_64, bin: 'ce6a052beb97c2b92de67077e3f3924ba7c9661ede0d8dc2f66a116a3c841f21' },
}
const arch = (): 'aarch64' | 'x86_64' => (process.arch === 'arm64' ? 'aarch64' : 'x86_64')

/**
 * Deny by default. Found by running Deno under `(deny default)` and reading the denials: it needs to exec itself, list "/" once at start,
 * read kernel facts (sysctl) and use its own run dir. No network, no process-fork (no subprocess), no reads or writes anywhere else
 * (the dyld cache is mapped by the kernel, so system libraries need no read rule). Paths arrive as -D params, never spliced into the text.
 */
export const SEATBELT_PROFILE = `(version 1)
(deny default)
(allow process-exec (literal (param "DENO")))
(allow file-read* (literal (param "DENO")) (literal "/"))
(allow file-read* file-write* (subpath (param "RUN")))
(allow sysctl-read)
(deny network*)
(deny process-fork)`

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

/** Argv (after the program) of a sandboxed Deno run; `denoArgs` are whatever Deno gets (tests pass an over-permissioned set on purpose). */
export const seatbeltArgv = (deno: string, run: string, denoArgs: string[]): string[] => ['-D', `DENO=${deno}`, '-D', `RUN=${run}`, '-p', SEATBELT_PROFILE, deno, ...denoArgs]

const exists = (p: string): boolean => fs.existsSync(p)
const isLink = (p: string): boolean => { try { return fs.lstatSync(p).isSymbolicLink() } catch { return false } }

/** What a Deno run may read on Linux: the system libraries and the loader cache, nothing of the owner's (no /home, /root, /var, /etc beyond these). */
export const BWRAP_READ = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/etc/ld.so.cache', '/etc/ld.so.conf', '/etc/ld.so.conf.d', '/etc/localtime']

/**
 * Argv (after the program) of a bubblewrap Deno run. `--unshare-all` = new user, pid, ipc, uts, cgroup and NET namespaces (no network, not even loopback); the filesystem is
 * a tmpfs with only the read-only binds below and the run dir writable; the env is cleared. Merged-/usr systems link /bin and /lib to /usr: those are recreated as links.
 */
export function bwrapArgv(deno: string, run: string, denoArgs: string[], fsx: { exists(p: string): boolean; link(p: string): string | undefined } = { exists, link: (p) => (isLink(p) ? fs.readlinkSync(p) : undefined) }): string[] {
  const a = ['--unshare-all', '--die-with-parent', '--new-session', '--proc', '/proc', '--dev', '/dev']
  for (const p of BWRAP_READ) {
    if (!fsx.exists(p)) continue
    const to = fsx.link(p)
    a.push(...(to ? ['--symlink', to, p] : ['--ro-bind', p, p]))
  }
  a.push('--ro-bind', deno, deno, '--bind', run, run, '--chdir', run, '--clearenv')
  for (const [k, v] of Object.entries({ PATH: '/usr/bin:/bin', HOME: run, TMPDIR: run, DENO_DIR: path.join(run, '.deno'), NO_COLOR: '1' })) a.push('--setenv', k, v)
  return [...a, '--', deno, ...denoArgs]
}

const which = (name: string): string | undefined => (process.env.PATH ?? '').split(path.delimiter).map((d) => path.join(d, name)).find(exists)
const bwrapState = new Map<string, boolean>()
/** bubblewrap is installed and can make its namespaces here (Ubuntu 24.04 blocks unprivileged ones until an AppArmor profile allows bwrap). Probed once per binary. */
export function bwrapUsable(bin = which('bwrap')): boolean {
  if (!bin) return false
  let ok = bwrapState.get(bin)
  if (ok === undefined) {
    ok = spawnSync(bin, ['--unshare-all', '--ro-bind', '/', '/', '--', 'true'], { timeout: 5000, stdio: 'ignore' }).status === 0
    bwrapState.set(bin, ok)
  }
  return ok
}

/** Why this server cannot sandbox a Code mode run itself, or undefined when it can. */
export function hostProblem(platform: string = process.platform, o: { bwrap?: string | null; sandboxExec?: boolean } = {}): string | undefined {
  if (platform === 'darwin') return (o.sandboxExec ?? exists(SANDBOX_EXEC)) ? undefined : 'the macOS sandbox (sandbox-exec) is missing'
  if (platform === 'linux') {
    const bin = o.bwrap === undefined ? which('bwrap') : (o.bwrap ?? undefined)
    if (!bin) return 'bubblewrap is not installed (install the bubblewrap package)'
    return bwrapUsable(bin) ? undefined : 'bubblewrap cannot start here (this system blocks unprivileged user namespaces)'
  }
  return `${platform} has no sandbox for it`
}

/** Where the pinned Deno lives: <dataRoot>/runtimes/deno/<version>/deno. */
export const hostDenoPath = (dataRoot: string): string => path.join(dataRoot, 'runtimes', 'deno', DENO.version, 'deno')

const sha256 = (f: string): Promise<string> => new Promise((res, rej) => {
  const h = crypto.createHash('sha256')
  fs.createReadStream(f).on('data', (d) => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')))
})
const unzip = (zip: string, dir: string): Promise<void> => new Promise((res, rej) => execFile('/usr/bin/unzip', ['-oq', zip, '-d', dir], (e) => (e ? rej(e) : res())))

const ready = new Map<string, Promise<string>>()
/** Download (once, HTTPS, zip sha256-checked), install at 755 and verify the binary's sha256; then reuse. Verified again on the first use of every process. */
export function ensureHostDeno(dataRoot: string): Promise<string> {
  const bin = hostDenoPath(dataRoot)
  let p = ready.get(bin)
  if (!p) {
    p = (async () => {
      const want = (process.platform === 'darwin' ? MAC_DENO : LINUX_DENO)[arch()]
      const have = await sha256(bin).catch(() => '')
      if (have !== want.bin) {
        if (have) fs.rmSync(bin, { force: true }) // there but wrong: never run it
        const dir = path.dirname(bin)
        fs.mkdirSync(dir, { recursive: true })
        const tmp = fs.mkdtempSync(path.join(dir, 'dl-'))
        try {
          const url = `https://github.com/denoland/deno/releases/download/v${DENO.version}/deno-${arch()}-${process.platform === 'darwin' ? 'apple-darwin' : 'unknown-linux-gnu'}.zip`
          const res = await fetch(url, { signal: AbortSignal.timeout(240_000) })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const zip = path.join(tmp, 'deno.zip')
          fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
          if ((await sha256(zip)) !== want.zip) throw new Error('the download did not match its pinned sha256; refusing to install it')
          await unzip(zip, path.join(tmp, 'x'))
          const got = path.join(tmp, 'x', 'deno')
          if ((await sha256(got)) !== want.bin) throw new Error('the unpacked binary did not match its pinned sha256; refusing to install it')
          fs.chmodSync(got, 0o755)
          fs.renameSync(got, bin)
        } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
      }
      return bin
    })().catch((e) => { ready.delete(bin); throw new Error(`Could not set up Deno: ${e instanceof Error ? e.message : String(e)}`) })
    ready.set(bin, p)
  }
  return p
}

/** Run a hard-limit-aware Deno on the server's own computer. `groups` maps run id -> its process group so `stop` can reach it. `serverName` is only for error text. */
export function hostTarget(dataRoot: string, o: { platform?: string; denoFlags?: string[]; serverName?: string; bwrap?: string | null } = {}): RunTarget {
  const dirs = new Map<string, string>()
  const groups = new Map<string, number>()
  return {
    async start(runId, source, hardMs, h) {
      const platform = o.platform ?? process.platform, on = o.serverName ?? 'the server'
      const problem = hostProblem(platform, { bwrap: o.bwrap })
      if (problem) throw new Error(`Code mode cannot run in the sandbox on ${on}: ${problem}. Give this Bot a computer (Bot computers) and Code mode will run there.`)
      const deno = fs.realpathSync(await ensureHostDeno(dataRoot).catch((e) => { throw new Error(`On ${on}: ${e instanceof Error ? e.message : String(e)}`) })) // seatbelt matches resolved paths (/var -> /private/var)
      const tmpRoot = path.join(dataRoot, 'tmp')
      fs.mkdirSync(tmpRoot, { recursive: true, mode: 0o700 })
      const run = fs.realpathSync(fs.mkdtempSync(path.join(tmpRoot, 'code-'))) // seatbelt matches resolved paths
      dirs.set(runId, run)
      fs.writeFileSync(path.join(run, 'main.ts'), source)
      // No secrets, no HOME: just enough for Deno to find its cache (inside the run dir).
      const env = { PATH: '/usr/bin:/bin', HOME: run, TMPDIR: run, DENO_DIR: path.join(run, '.deno'), NO_COLOR: '1' }
      const denoArgs = ['run', ...(o.denoFlags ?? DENO_FLAGS), 'main.ts', runId]
      const child = platform === 'darwin'
        ? spawn(SANDBOX_EXEC, seatbeltArgv(deno, run, denoArgs), { cwd: run, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
        : spawn(o.bwrap ?? which('bwrap')!, bwrapArgv(deno, run, denoArgs), { cwd: run, env: { PATH: env.PATH }, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
      if (child.pid) groups.set(runId, child.pid)
      child.stdout.setEncoding('utf8').on('data', h.onStdout)
      child.stderr.setEncoding('utf8').on('data', h.onStderr)
      child.stdin.on('error', () => {}) // the process may be gone
      const killGroup = () => { const g = groups.get(runId); if (g) try { process.kill(-g, 'SIGKILL') } catch { /* already gone */ } }
      const hard = setTimeout(killGroup, hardMs + 5_000) // the box path's `timeout`: the runner kills at hardMs, this is the backstop
      const exited = new Promise<number | null>((res) => {
        child.on('error', (e) => { h.onStderr(String(e.message)); res(null) })
        child.on('close', (code) => { clearTimeout(hard); res(code) })
      })
      return { write: (s) => void child.stdin.write(s), end: () => child.stdin.end(), kill: killGroup, exited }
    },
    stop(runId) { const g = groups.get(runId); if (g) try { process.kill(-g, 'SIGKILL') } catch { /* already gone */ } },
    cleanup(runId) {
      groups.delete(runId)
      const d = dirs.get(runId)
      dirs.delete(runId)
      if (d) fs.rmSync(d, { recursive: true, force: true })
    },
  }
}
/** This server can run Code mode in its own sandbox (macOS sandbox-exec, or bubblewrap that works). */
export const hostAvailable = (platform: string = process.platform): boolean => hostProblem(platform) === undefined
