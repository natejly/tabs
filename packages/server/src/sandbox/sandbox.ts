import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { filesDir } from '../plugins/files/paths.js'
import { inFolder, inHeld } from '../regularfile.js'
import { runtimeDir, type SandboxLock } from './runtime.js'

export interface SandboxOpts {
  dataRoot: string
  botId: string
  /** Folder under the Bot's files folder that holds the job folders (e.g. `decks`, `runs`): one plain name, created if missing. */
  outParent: string
  jobId: string
  /** Result of verifyRuntime / ensureRuntime. */
  runtime: SandboxLock
  cmd: string
  args: string[]
  /** Working directory inside the sandbox; defaults to outDir. */
  cwd?: string
  timeoutMs?: number
  memBytes?: number
  /** Cap on the output folder plus the job's tmp together. */
  maxOutputBytes?: number
  /** Cap on one file (ulimit -f); defaults to maxOutputBytes. */
  maxFileBytes?: number
  maxStdioBytes?: number
  /**
   * A job whose code the host wrote (deck render: LibreOffice and pdftoppm), not the model. It may fork, may exec the listed extra paths
   * (files or subtrees) and gets LibreOffice's pipe socket; survivors are swept after it. Script jobs get none of that: they cannot fork,
   * so nothing they start can outlive them, and can exec only the runtime's python (or node).
   */
  host?: { exec: string[] }
  /** The turn's Stop: kills the job's process group. */
  signal?: AbortSignal
}
export interface SandboxResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
  timedOut: boolean
  killedFor?: 'timeout' | 'memory' | 'size' | 'abort'
  outDir: string
  /** Output entries deleted after the run: links, special files, hard-linked files. */
  removed: string[]
}

export const tail = (s: string, n = 2000) => (s.length > n ? '…' + s.slice(-n) : s).trim()
/** The error a tool throws for a run that exited non-zero or was killed. */
export function failure(what: string, r: SandboxResult): Error {
  const why = r.killedFor ? ` (stopped: ${r.killedFor})` : r.signal ? ` (${r.signal})` : ''
  return new Error(`${what} failed with exit ${r.code}${why}\n${tail(r.stderr) || tail(r.stdout)}`)
}

const ID = /^[A-Za-z0-9_-]{1,80}$/
const real = (p: string) => fs.realpathSync.native(p)
const exists = (p: string) => fs.existsSync(p)

/** `<files>/<outParent>/<job>`, created one component at a time; any link on the way refuses. */
export function prepareOutDir(dataRoot: string, botId: string, outParent: string, jobId: string): { files: string; outDir: string } {
  if (!ID.test(botId)) throw new Error('Bad Bot id')
  if (!ID.test(outParent)) throw new Error('Bad output folder')
  if (!ID.test(jobId)) throw new Error('Bad job id')
  fs.mkdirSync(dataRoot, { recursive: true, mode: 0o700 })
  const root = real(dataRoot)
  const files = filesDir(root, { id: botId, shared: false })
  let cur = root
  for (const seg of path.relative(root, files).split(path.sep).concat(outParent, jobId)) {
    cur = path.join(cur, seg)
    const st = fs.lstatSync(cur, { throwIfNoEntry: false })
    if (!st) fs.mkdirSync(cur, { mode: 0o755 })
    else if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('Refusing to run: the files folder contains a link or a non-folder on the way to the output folder')
  }
  return { files, outDir: cur }
}

// macOS: LibreOffice lists /tmp and makes its OSL_PIPE_* socket dir there (the only /tmp write allowed) or it aborts. Unix sockets are allowed only under the job tmp (-DTMP) plus bind-only at /private/tmp/OSL_PIPE_* (soffice binds its single-instance pipe there; no connect, so a job can't drive the user's own running LibreOffice through its pipe): a blanket allow reaches mDNSResponder (DNS exfil), ssh-agent, docker.sock. mach-lookup is denied so XPC daemons (dnssd, nsurlsessiond, networkd) can't proxy network; python and node need no mach names. soffice needs exactly one, launchservicesd: its Mac spell checker calls NSApplicationLoad, which aborts in _RegisterApplication without it (found from `log show` denials, verified by leave-one-out). It can't launch apps or open URLs alone (lsd.mapdb and coreservicesd stay denied; the DNS test checks `open`).
// macOS: deny file-read-data then allow-list; metadata stays readable so realpath/stat work. Paths arrive as -D params, never in the profile text.
const MAC_SYSTEM_READ = ['/usr', '/bin', '/sbin', '/System', '/Library/Fonts', '/Library/Frameworks', '/Library/Apple', '/private/etc', '/private/var/db', '/dev', '/private/var/run', '/opt/homebrew/opt', '/opt/homebrew/Cellar', '/opt/homebrew/lib']
// Exec is an allow-list (the runtime's python and node, plus a host job's own tools): /usr/bin, /bin and /usr/sbin hold `leaks`, `arp`, `ioreg`, `sysctl` and a shell, which read the server's heap or the host and LAN. Script jobs cannot fork either, so a script cannot start a helper or a daemon that outlives it. Other processes are invisible: no process-info, task ports or signals to others, and the sysctls that list processes and their arguments are denied (python, numpy and matplotlib start without them: found by leave-one-out). POSIX shm/semaphores and SysV IPC are denied: a named segment is a channel between Bots that bypasses the taint model, and none of the runtime's libraries needs one. `ipc-sysv*` covers opening and using a SysV object; the syscall rule covers making one (the kernel has no other check there), with the older combined calls (shmsys, semsys, msgsys). Each name is asked for with `defined?`, as WebKit's profiles do: one that this macOS does not know would otherwise refuse the whole profile, and with it every job. The F5 test is what notices a rule that is missing.
const SYSV_MAKE = ['SYS_shmget', 'SYS_semget', 'SYS_msgget', 'SYS_shmsys', 'SYS_semsys', 'SYS_msgsys']
const macProfile = (nr: number, nw: number, nx: number, host: boolean) => `(version 1)
(allow default)
(deny network*)
(allow network-bind network-outbound network-inbound (local unix-socket (subpath (param "TMP"))))
(allow network-outbound (remote unix-socket (subpath (param "TMP"))))
${host ? '(allow network-bind (local unix-socket (regex #"^/private/tmp/OSL_PIPE_")))' : ''}
(deny mach-lookup)
(allow mach-lookup (global-name "com.apple.coreservices.launchservicesd"))
(deny process-exec*)
${Array.from({ length: nx }, (_, i) => `(allow process-exec* (subpath (param "X${i}")))`).join('\n')}
${host ? '' : '(deny process-fork)'}
(deny process-info*)
(allow process-info* (target self))
(deny mach-priv-task-port)
(deny ipc-posix-shm* ipc-posix-sem* ipc-sysv*)
${SYSV_MAKE.map((n) => `(when (defined? '${n}) (deny syscall-unix (syscall-number ${n})))`).join('\n')}
(deny sysctl-read (sysctl-name-prefix "kern.proc") (sysctl-name-prefix "kern.procargs"))
(deny signal)
(allow signal (target self) (target same-sandbox))
(deny file-read-data)
(allow file-read-data (literal "/") (literal "/private/tmp"))
${Array.from({ length: nr }, (_, i) => `(allow file-read-data (subpath (param "R${i}")))`).join('\n')}
(deny file-write*)
${Array.from({ length: nw }, (_, i) => `(allow file-write* (subpath (param "W${i}")))`).join('\n')}
(allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper") (regex #"^/dev/tty") ${host ? '(literal "/private/tmp") (regex #"^/private/tmp/OSL_PIPE_")' : ''})
`

function sandboxCmd(o: SandboxOpts, rt: string, files: string, outDir: string, tmp: string, inner: string[]): { cmd: string; args: string[] } {
  const l = o.runtime
  const reads = [rt, l.python.base_prefix, files, outDir, tmp, path.dirname(path.dirname(l.node.bin))]
  if (l.soffice) reads.push(l.soffice.root)
  const cwd = o.cwd ?? outDir
  const exec = [path.join(rt, 'venv', 'bin'), l.python.base_prefix, l.node.bin, ...(o.host?.exec ?? [])].map((p) => (exists(p) ? real(p) : p))
  if (process.platform === 'darwin') {
    const rs = [...MAC_SYSTEM_READ.filter(exists), ...reads], ws = [outDir, tmp]
    const d = [...rs.map((p, i) => `-DR${i}=${p}`), ...ws.map((p, i) => `-DW${i}=${p}`), ...exec.map((p, i) => `-DX${i}=${p}`), `-DTMP=${tmp}`]
    return { cmd: '/usr/bin/sandbox-exec', args: ['-p', macProfile(rs.length, ws.length, exec.length, !!o.host), ...d, '--', ...inner] }
  }
  if (process.platform === 'linux') {
    const bwrap = which('bwrap')
    if (!bwrap) throw new Error('sandbox unavailable: install bubblewrap (bwrap); scripts are never run unsandboxed')
    const ro = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc/fonts', '/etc/ld.so.cache', '/etc/localtime', ...reads].filter(exists)
    const a = ['--unshare-all', '--die-with-parent', '--new-session', '--proc', '/proc', '--dev', '/dev']
    for (const p of ro) a.push('--ro-bind', p, p)
    a.push('--bind', outDir, outDir, '--bind', tmp, tmp, '--chdir', cwd, '--', ...inner)
    return { cmd: bwrap, args: a }
  }
  throw new Error(`sandbox unavailable on ${process.platform}`)
}
function which(name: string): string | null {
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) { const p = path.join(d, name); if (exists(p)) return p }
  return null
}

/** Delete anything in `dir` that could act as an escape for a later reader. Returns the removed paths. Each folder is held while it is cleaned: one that was exchanged with a link is refused, not followed. */
export function sanitizeOut(dir: string): string[] {
  const gone: string[] = []
  const walk = (at: string, rel: string) => {
    for (const n of fs.readdirSync(at)) {
      const p = path.join(at, n), r = path.join(rel, n), st = fs.lstatSync(p)
      if (st.isDirectory()) inHeld(p, (d) => walk(d, r))
      else if (!st.isFile() || st.nlink > 1) { fs.rmSync(p, { force: true }); gone.push(r) }
    }
  }
  inFolder(dir, (at) => walk(at, ''))
  return gone
}
/** Every regular file under `dir` as `rel -> mtime:size`, skipping dot names (a job's hidden script and inputs). Used to tell what a run wrote. */
export function snapshotDir(dir: string): Map<string, string> {
  const m = new Map<string, string>()
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.name.startsWith('.')) continue
      if (e.isDirectory()) walk(r)
      else if (e.isFile()) { const st = fs.statSync(path.join(dir, r)); m.set(r, `${st.mtimeMs}:${st.size}`) }
    }
  }
  walk('')
  return m
}
/** Paths in `after` that are new or changed since `before`. */
export const changedSince = (before: Map<string, string>, after: Map<string, string>): string[] => [...after].filter(([r, k]) => before.get(r) !== k).map(([r]) => r).sort()
const dirBytes = (d: string): number => {
  let n = 0
  for (const e of fs.readdirSync(d)) { const p = path.join(d, e), st = fs.lstatSync(p); n += st.isDirectory() ? dirBytes(p) : st.size }
  return n
}
const groupRss = (pgid: number): number => {
  try {
    let kb = 0
    for (const ln of execFileSync('ps', ['-axo', 'pgid=,rss='], { encoding: 'utf8' }).split('\n')) { const [g, r] = ln.trim().split(/\s+/); if (Number(g) === pgid) kb += Number(r) || 0 }
    return kb * 1024
  } catch { return 0 }
}

// The launcher sets the file-size (and, on Linux, address-space) limits and then replaces itself with the job, so no shell has to be executable inside the sandbox. python -I -S: stdlib only, nothing from the job folder.
const LAUNCH = 'import os,resource,sys\nf,v=int(sys.argv[1]),int(sys.argv[2])\nresource.setrlimit(resource.RLIMIT_FSIZE,(f,f))\nv and resource.setrlimit(resource.RLIMIT_AS,(v,v))\nos.execvp(sys.argv[3],sys.argv[3:])'
const MARK = 'BOATHOUSE_JOB'
/** Kill whatever still carries this job's marker in its environment (a host job may fork; a child that daemonised leaves the process group but not the environment). Ponytail: a child that execs with a cleared environment sheds it; script jobs cannot fork at all. */
function sweepJob(marker: string): void {
  try {
    for (const ln of execFileSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n')) {
      if (!ln.includes(`${MARK}=${marker}`)) continue
      const pid = Number(ln.trim().split(/\s+/)[0])
      if (pid > 1 && pid !== process.pid) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
    }
  } catch { /* ps unavailable: the group kill is all we have */ }
}
const OSL = '/private/tmp'
const oslPipes = (): Set<string> => { try { return new Set(fs.readdirSync(OSL).filter((n) => n.startsWith('OSL_PIPE_'))) } catch { return new Set() } }

// Jobs are detached so a timeout can kill the whole tree, which means they'd outlive us; main.ts's SIGTERM/SIGINT handlers call process.exit, so 'exit' covers the server.
const liveGroups = new Set<number>()
process.on('exit', () => { for (const g of liveGroups) try { process.kill(-g, 'SIGKILL') } catch { /* gone */ } })

export async function runSandboxed(o: SandboxOpts): Promise<SandboxResult> {
  const timeoutMs = o.timeoutMs ?? 120_000, memBytes = o.memBytes ?? 2 * 1024 ** 3, maxOut = o.maxOutputBytes ?? 200 << 20, maxStdio = o.maxStdioBytes ?? 1 << 20
  const maxFile = o.maxFileBytes ?? maxOut
  const dataRoot = real(o.dataRoot.replace(/\/+$/, '') || '/')
  const { files, outDir } = prepareOutDir(dataRoot, o.botId, o.outParent, o.jobId)
  const rt = real(runtimeDir(dataRoot))
  const tmp = fs.mkdtempSync(path.join(real(os.tmpdir()), 'sandbox-run-'))
  try {
    const venv = path.join(rt, 'venv'), nodeBin = path.dirname(o.runtime.node.bin)
    const marker = path.basename(tmp), oslBefore = o.host && process.platform === 'darwin' ? oslPipes() : undefined
    const env = { [MARK]: marker, PATH: `${venv}/bin:${nodeBin}:/usr/bin:/bin`, HOME: tmp, TMPDIR: tmp, PYTHONDONTWRITEBYTECODE: '1', NODE_PATH: path.join(rt, 'node', 'node_modules'), LANG: 'C.UTF-8', FILES: files, MPLBACKEND: 'Agg', MPLCONFIGDIR: tmp } // FILES: where the readable files folder is; matplotlib wants a headless backend and a writable config dir (HOME is already tmp)
    // RLIMIT_AS is Linux only because macOS does not enforce it (the poll below covers memory).
    const basePy = path.join(o.runtime.python.base_prefix, 'bin', 'python3')
    const launcher = [exists(basePy) ? basePy : path.join(venv, 'bin', 'python'), '-I', '-S', '-c', LAUNCH, String(maxFile), String(process.platform === 'linux' ? memBytes : 0), o.cmd, ...o.args]
    const { cmd, args } = sandboxCmd(o, rt, files, outDir, tmp, launcher)
    const child = spawn(cmd, args, { cwd: o.cwd ?? outDir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const pgid = child.pid!
    if (pgid) liveGroups.add(pgid)
    let killedFor: SandboxResult['killedFor']
    const kill = (why: NonNullable<SandboxResult['killedFor']>) => { killedFor ??= why; try { process.kill(-pgid, 'SIGKILL') } catch { /* gone */ } }
    const cap = (s: NodeJS.ReadableStream) => { let b = Buffer.alloc(0); s.on('data', (c: Buffer) => { if (b.length < maxStdio) b = Buffer.concat([b, c.subarray(0, maxStdio - b.length)]) }); return () => b.toString('utf8') }
    const out = cap(child.stdout), err = cap(child.stderr)
    const timer = setTimeout(() => kill('timeout'), timeoutMs)
    const onAbort = () => kill('abort')
    if (o.signal?.aborted) onAbort(); else o.signal?.addEventListener('abort', onAbort, { once: true })
    // ponytail: RSS/size are sampled every 500 ms, so a fast allocator or writer can overshoot the cap before it is killed; ulimit -f bounds single files exactly.
    const poll = setInterval(() => {
      try { if (groupRss(pgid) > memBytes) kill('memory'); else if (dirBytes(outDir) + dirBytes(tmp) > maxOut) kill('size') } catch { /* dir mid-change */ }
    }, 500)
    const { code, signal } = await new Promise<{ code: number | null; signal: string | null }>((res) => {
      child.on('error', (e) => { res({ code: -1, signal: String(e) }) })
      child.on('close', (code, signal) => res({ code, signal }))
    })
    clearTimeout(timer); clearInterval(poll); o.signal?.removeEventListener('abort', onAbort)
    try { process.kill(-pgid, 'SIGKILL') } catch { /* nothing left, the usual case */ } // stragglers that outlived the leader
    sweepJob(marker)
    liveGroups.delete(pgid)
    if (oslBefore) for (const n of oslPipes()) if (!oslBefore.has(n)) fs.rmSync(path.join(OSL, n), { recursive: true, force: true }) // LibreOffice's pipe: only what this job made
    if (signal === 'SIGXFSZ') killedFor ??= 'size'
    const removed = sanitizeOut(outDir)
    if (!killedFor && dirBytes(outDir) + dirBytes(tmp) > maxOut) killedFor = 'size'
    return { code, signal, stdout: out(), stderr: err(), timedOut: killedFor === 'timeout', killedFor, outDir, removed }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
