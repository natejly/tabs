import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DENO, DENO_FLAGS, type RunTarget } from './run.js'

/**
 * "This Mac": the same Deno (no permissions) as the box path, run on the owner's Mac inside a macOS seatbelt profile,
 * in a fresh temp dir under the data root. The ONLY file in the code plugin that spawns a process on the host.
 * Two walls: Deno's own permission model (no --allow-*) and the kernel's (this profile), so an injected flag still gets nowhere.
 */

/** Pinned macOS builds of DENO.version: sha256 of the release zip (from the official .sha256sum files) and of the extracted binary (checked before first use per process). */
export const MAC_DENO = {
  aarch64: { zip: '5cd46d6268f6f78f5d88bdc7159d20bd44cdaa4b3303474839f87ec6fe7ae25c', bin: 'b73737579d5a84c160e3316487594783fa5c15f4e13252a6a07050b755317f1a' },
  x86_64: { zip: '95daaff11c116a52ad54785e7914c8e9c9cdcaba793c5ed929c74ca2d8e6259a', bin: '325cf9c4b7156f4efd96ad22177a276a4bf4384147d4c9d9f40f9caee28e5719' },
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
      const want = MAC_DENO[arch()]
      const have = await sha256(bin).catch(() => '')
      if (have !== want.bin) {
        if (have) fs.rmSync(bin, { force: true }) // there but wrong: never run it
        const dir = path.dirname(bin)
        fs.mkdirSync(dir, { recursive: true })
        const tmp = fs.mkdtempSync(path.join(dir, 'dl-'))
        try {
          const url = `https://github.com/denoland/deno/releases/download/v${DENO.version}/deno-${arch()}-apple-darwin.zip`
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
    })().catch((e) => { ready.delete(bin); throw new Error(`Could not set up Deno on this Mac: ${e instanceof Error ? e.message : String(e)}`) })
    ready.set(bin, p)
  }
  return p
}

/** Run a hard-limit-aware Deno on this Mac. `runs` maps run id -> its process group so `stop` can reach it. */
export function hostTarget(dataRoot: string, o: { platform?: string; denoFlags?: string[] } = {}): RunTarget {
  const dirs = new Map<string, string>()
  const groups = new Map<string, number>()
  return {
    async start(runId, source, hardMs, h) {
      if ((o.platform ?? process.platform) !== 'darwin') throw new Error("Code mode on This Mac needs macOS (it uses the macOS sandbox). On this computer, set this Bot's Code mode to \"Bot's computer\" (and turn on Bot computers), or use Boathouse on a Mac.")
      const deno = fs.realpathSync(await ensureHostDeno(dataRoot)) // seatbelt matches resolved paths (/var -> /private/var)
      const tmpRoot = path.join(dataRoot, 'tmp')
      fs.mkdirSync(tmpRoot, { recursive: true, mode: 0o700 })
      const run = fs.realpathSync(fs.mkdtempSync(path.join(tmpRoot, 'code-'))) // seatbelt matches resolved paths
      dirs.set(runId, run)
      fs.writeFileSync(path.join(run, 'main.ts'), source)
      // No secrets, no HOME: just enough for Deno to find its cache (inside the run dir).
      const env = { PATH: '/usr/bin:/bin', HOME: run, TMPDIR: run, DENO_DIR: path.join(run, '.deno'), NO_COLOR: '1' }
      const child = spawn(SANDBOX_EXEC, seatbeltArgv(deno, run, ['run', ...(o.denoFlags ?? DENO_FLAGS), 'main.ts', runId]), { cwd: run, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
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
export const hostAvailable = (): boolean => process.platform === 'darwin' && fs.existsSync(SANDBOX_EXEC)
