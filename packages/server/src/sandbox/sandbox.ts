import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { filesDir } from '../plugins/files/paths.js'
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
  /** Cap on the whole output folder. */
  maxOutputBytes?: number
  /** Cap on one file (ulimit -f); defaults to maxOutputBytes. */
  maxFileBytes?: number
  maxStdioBytes?: number
}
export interface SandboxResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
  timedOut: boolean
  killedFor?: 'timeout' | 'memory' | 'size'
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
const macProfile = (nr: number, nw: number) => `(version 1)
(allow default)
(deny network*)
(allow network-bind network-outbound network-inbound (local unix-socket (subpath (param "TMP"))))
(allow network-outbound (remote unix-socket (subpath (param "TMP"))))
(allow network-bind (local unix-socket (regex #"^/private/tmp/OSL_PIPE_")))
(deny mach-lookup)
(allow mach-lookup (global-name "com.apple.coreservices.launchservicesd"))
(deny file-read-data)
(allow file-read-data (literal "/") (literal "/private/tmp"))
${Array.from({ length: nr }, (_, i) => `(allow file-read-data (subpath (param "R${i}")))`).join('\n')}
(deny file-write*)
${Array.from({ length: nw }, (_, i) => `(allow file-write* (subpath (param "W${i}")))`).join('\n')}
(allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper") (regex #"^/dev/tty") (literal "/private/tmp") (regex #"^/private/tmp/OSL_PIPE_"))
`

function sandboxCmd(o: SandboxOpts, rt: string, files: string, outDir: string, tmp: string, inner: string[]): { cmd: string; args: string[] } {
  const l = o.runtime
  const reads = [rt, l.python.base_prefix, files, outDir, tmp, path.dirname(path.dirname(l.node.bin))]
  if (l.soffice) reads.push(l.soffice.root)
  const cwd = o.cwd ?? outDir
  if (process.platform === 'darwin') {
    const rs = [...MAC_SYSTEM_READ.filter(exists), ...reads], ws = [outDir, tmp]
    const d = [...rs.map((p, i) => `-DR${i}=${p}`), ...ws.map((p, i) => `-DW${i}=${p}`), `-DTMP=${tmp}`]
    return { cmd: '/usr/bin/sandbox-exec', args: ['-p', macProfile(rs.length, ws.length), ...d, '--', ...inner] }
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

/** Delete anything in `dir` that could act as an escape for a later reader. Returns the removed paths. */
export function sanitizeOut(dir: string): string[] {
  const gone: string[] = []
  const walk = (d: string) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n), st = fs.lstatSync(p)
      if (st.isDirectory()) walk(p)
      else if (!st.isFile() || st.nlink > 1) { fs.rmSync(p, { force: true }); gone.push(path.relative(dir, p)) }
    }
  }
  walk(dir)
  return gone
}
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
    const env = { PATH: `${venv}/bin:${nodeBin}:/usr/bin:/bin`, HOME: tmp, TMPDIR: tmp, PYTHONDONTWRITEBYTECODE: '1', NODE_PATH: path.join(rt, 'node', 'node_modules'), LANG: 'C.UTF-8', FILES: files, MPLBACKEND: 'Agg', MPLCONFIGDIR: tmp } // FILES: where the readable files folder is; matplotlib wants a headless backend and a writable config dir (HOME is already tmp)
    // ulimit -f counts 512-byte blocks; -v (KB) is Linux only because macOS does not enforce RLIMIT_AS (the poll below covers it).
    const ul = `ulimit -f ${Math.ceil(maxFile / 512)}; ${process.platform === 'linux' ? `ulimit -v ${Math.ceil(memBytes / 1024)}; ` : ''}exec "$@"`
    const { cmd, args } = sandboxCmd(o, rt, files, outDir, tmp, ['/bin/sh', '-c', ul, 'sh', o.cmd, ...o.args])
    const child = spawn(cmd, args, { cwd: o.cwd ?? outDir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const pgid = child.pid!
    if (pgid) liveGroups.add(pgid)
    let killedFor: SandboxResult['killedFor']
    const kill = (why: NonNullable<SandboxResult['killedFor']>) => { killedFor ??= why; try { process.kill(-pgid, 'SIGKILL') } catch { /* gone */ } }
    const cap = (s: NodeJS.ReadableStream) => { let b = Buffer.alloc(0); s.on('data', (c: Buffer) => { if (b.length < maxStdio) b = Buffer.concat([b, c.subarray(0, maxStdio - b.length)]) }); return () => b.toString('utf8') }
    const out = cap(child.stdout), err = cap(child.stderr)
    const timer = setTimeout(() => kill('timeout'), timeoutMs)
    // ponytail: RSS/size are sampled every 500 ms, so a fast allocator or writer can overshoot the cap before it is killed; ulimit -f bounds single files exactly.
    const poll = setInterval(() => {
      try { if (groupRss(pgid) > memBytes) kill('memory'); else if (dirBytes(outDir) > maxOut) kill('size') } catch { /* dir mid-change */ }
    }, 500)
    const { code, signal } = await new Promise<{ code: number | null; signal: string | null }>((res) => {
      child.on('error', (e) => { res({ code: -1, signal: String(e) }) })
      child.on('close', (code, signal) => res({ code, signal }))
    })
    clearTimeout(timer); clearInterval(poll)
    try { process.kill(-pgid, 'SIGKILL') } catch { /* nothing left, the usual case */ } // stragglers that outlived the leader
    liveGroups.delete(pgid)
    if (signal === 'SIGXFSZ') killedFor ??= 'size'
    const removed = sanitizeOut(outDir)
    if (!killedFor && dirBytes(outDir) > maxOut) killedFor = 'size'
    return { code, signal, stdout: out(), stderr: err(), timedOut: killedFor === 'timeout', killedFor, outDir, removed }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
