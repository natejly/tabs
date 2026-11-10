import { redactSecrets } from '../../redact.js'
import type { CodeSandbox, SandboxProc } from './sandbox.js'

export const LIMITS = { timeoutMs: 60_000, hardMs: 600_000, maxCalls: 50, maxOutput: 100_000, maxParallel: 8 }
export type Limits = typeof LIMITS

/** Pinned Deno: version and the sha256 of each release zip (from the official .sha256sum files). */
export const DENO = {
  version: '2.9.7',
  sha256: { x86_64: 'c6527f24f4b16031d3ae4fa9f658d5f11534c8d84ce7dc8502420280919c3490', aarch64: 'c832298b1ad4422481334855f6003e0f54145762c5a134f20a489511d2f65bbf' },
}
export const DENO_BIN = '/home/box/.deno/bin/deno'
/** Everything Deno gets to do: nothing. No --allow-*, no prompts, no config file, and no remote imports and no npm: specifiers (--no-remote does NOT stop `import("npm:x")`, which downloads from registry.npmjs.org: a GET exfil channel). Deno fetches from deno.land, esm.sh, github raw... by default: a GET-only exfil channel). */
export const DENO_FLAGS = ['--no-prompt', '--no-config', '--no-remote', '--no-npm', '--v8-flags=--max-old-space-size=256']

const installScript = (): string => `set -e
V=${DENO.version}
case "$(uname -m)" in
  x86_64) A=x86_64; S=${DENO.sha256.x86_64};;
  aarch64|arm64) A=aarch64; S=${DENO.sha256.aarch64};;
  *) echo "Deno has no build for $(uname -m)"; exit 1;;
esac
if [ -x ${DENO_BIN} ] && [ "$(cat /home/box/.deno/pinned 2>/dev/null)" = "$V-$S" ]; then exit 0; fi
mkdir -p /home/box/.deno/bin
T=$(mktemp -d); cd "$T"
curl -fsSL --proto '=https' --max-time 240 -o deno.zip "https://github.com/denoland/deno/releases/download/v$V/deno-$A-unknown-linux-gnu.zip"
echo "$S  deno.zip" | sha256sum -c - >/dev/null || { echo "The Deno download did not match its pinned sha256; refusing to install it"; exit 1; }
unzip -oq deno.zip -d "$T/x" && install -m 755 "$T/x/deno" ${DENO_BIN}.new && mv -f ${DENO_BIN}.new ${DENO_BIN}
echo "$V-$S" > /home/box/.deno/pinned
rm -rf "$T"`

const installing = new Map<string, Promise<void>>()
/** Fetch Deno into the Bot's box volume once (pinned, sha256-checked); a no-op when it is already there. */
export function ensureDeno(sb: CodeSandbox, agentId: string): Promise<void> {
  let p = installing.get(agentId)
  if (!p) {
    p = sb.exec(agentId, installScript(), { timeoutSec: 300 }).then((r) => {
      if (r.exitCode !== 0) throw new Error(`Could not set up Deno in the box: ${r.output.trim().slice(-500)}`)
    }).finally(() => installing.delete(agentId))
    installing.set(agentId, p)
  }
  return p
}

export interface RunHandlers { onStdout(s: string): void; onStderr(s: string): void }
/** Where one run executes: the Bot's box or this Mac. The runner below only knows these four steps. */
export interface RunTarget {
  /** Get the runtime ready (verified), put the program in place and start it. */
  start(runId: string, source: string, hardMs: number, h: RunHandlers): Promise<SandboxProc>
  /** Kill anything the run left behind after `proc.kill()` (a `docker exec` client dying does not stop its process). */
  stop(runId: string): void
  /** Remove the program and everything it wrote. */
  cleanup(runId: string): void
}

/** The Bot's computer (Docker / Apple container), through the sandbox slot. */
export function boxTarget(sb: CodeSandbox, agentId: string): RunTarget {
  const file = (runId: string) => `/tmp/codemode-${runId}.ts`
  return {
    async start(runId, source, hardMs, h) {
      await ensureDeno(sb, agentId)
      await sb.writeFile(agentId, file(runId), source)
      return sb.spawn(agentId, ['timeout', '-k', '2', String(Math.ceil(hardMs / 1000) + 5), DENO_BIN, 'run', ...DENO_FLAGS, file(runId), runId], h)
    },
    stop: (runId) => void sb.exec(agentId, `pkill -9 -f '[/]tmp/codemode-${runId}'`, { timeoutSec: 10 }).catch(() => {}),
    cleanup: (runId) => void sb.exec(agentId, `rm -f ${file(runId)}`, { timeoutSec: 10 }).catch(() => {}),
  }
}

/**
 * Runs inside Deno ahead of the user's code. Protocol (JSON lines):
 *   child -> server (stdout): {t:'log',s} | {t:'call',id,name,input} | {t:'done',v?} | {t:'fail',e}
 *   server -> child (stdin):  {id,ok:true,v} | {id,ok:false,e}
 */
export const WRAPPER = `const __enc = new TextEncoder();
const __out = (o: unknown) => { const b = __enc.encode(JSON.stringify(o) + "\\n"); let n = 0; while (n < b.length) n += Deno.stdout.writeSync(b.subarray(n)); };
const __pending = new Map<number, { res: (v: string) => void; rej: (e: Error) => void }>();
let __id = 0;
const __call = (name: string, input: unknown): Promise<string> => new Promise((res, rej) => { const id = ++__id; __pending.set(id, { res, rej }); __out({ t: "call", id, name, input }); });
(async () => {
  const dec = new TextDecoder(); let buf = "";
  for await (const ch of Deno.stdin.readable) {
    buf += dec.decode(ch, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line) continue;
      try { const m = JSON.parse(line); const p = __pending.get(m.id); if (p) { __pending.delete(m.id); m.ok ? p.res(m.v) : p.rej(new Error(m.e)); } } catch { /* not ours */ }
    }
  }
})();
const tools: any = new Proxy({}, { get: (_t, name) => typeof name !== "string" || name === "then" ? undefined
  : name === "list" || name === "search" ? async (q?: string) => JSON.parse(await __call("$" + name, { q }))
  : (input: unknown = {}) => __call(name, input) });
const __fmt = (a: unknown[]) => a.map((x) => typeof x === "string" ? x : Deno.inspect(x, { depth: 6, colors: false })).join(" ");
for (const k of ["log", "info", "debug", "warn", "error"] as const) (console as any)[k] = (...a: unknown[]) => __out({ t: "log", s: __fmt(a) });
try {
  const __v = await (async () => {
`

export const WRAPPER_END = `
  })();
  __out({ t: "done", v: __v === undefined ? undefined : typeof __v === "string" ? __v : (JSON.stringify(__v, null, 2) ?? String(__v)) });
} catch (e) {
  __out({ t: "fail", e: String((e as Error)?.stack ?? e) });
}
Deno.exit(0);
`

/** Splits a byte stream into lines; a line is only released once its newline arrives. */
export class Lines {
  private buf = ''
  push(chunk: string): string[] {
    this.buf += chunk
    const parts = this.buf.split('\n')
    this.buf = parts.pop()!
    return parts
  }
  rest(): string { const r = this.buf; this.buf = ''; return r }
  get pending(): number { return this.buf.length }
}

export interface Bridge {
  /** A real tool call: throws a clear error when refused or failed (the script sees it as an `ERROR: ...` string). */
  call(name: string, input: Record<string, unknown>): Promise<string>
  /** `tools.list()` / `tools.search(q)`: not counted against the call limit. */
  meta(name: 'list' | 'search', q: string | undefined): string
}
export interface RunOpts {
  /** Where it runs. `sandbox` (with `agentId`) is shorthand for the Bot's box. */
  target?: RunTarget
  sandbox?: CodeSandbox
  agentId: string
  code: string
  bridge: Bridge
  signal?: AbortSignal
  limits?: Partial<Limits>
  /** Live output (the log so far). */
  tail?(s: string): void
  runId: string
}

const MAX_FRAME = 4_000_000
const RUN_ID = /^[a-z0-9]{1,32}$/

/** Runs `code` in Deno (no permissions) in the Bot's box and serves its `tools.*` calls. Returns console output + returned value; throws on failure. */
export async function runCode(o: RunOpts): Promise<string> {
  const limits: Limits = { ...LIMITS, ...o.limits }
  let slots = limits.maxParallel
  const waiters: (() => void)[] = []
  const acquire = () => (slots > 0 ? (slots--, Promise.resolve()) : new Promise<void>((r) => waiters.push(r)))
  const release = () => { const w = waiters.shift(); if (w) w(); else slots++ }
  if (!RUN_ID.test(o.runId)) throw new Error('Bad run id') // it ends up in a shell pattern (pkill) and a file name
  const target = o.target ?? (o.sandbox ? boxTarget(o.sandbox, o.agentId) : undefined)
  if (!target) throw new Error('No place to run code')
  const logs: string[] = []
  let logBytes = 0, calls = 0, pending = 0
  let truncated = false, timedOut = false, hardTimedOut = false, aborted = false, killed = false
  let value: string | undefined, failure: string | undefined, callLimitHit = false
  let stderr = ''
  const failed: string[] = []
  const lines = new Lines()
  let proc: Awaited<ReturnType<CodeSandbox['spawn']>> | undefined
  let timer: NodeJS.Timeout | undefined
  // Waiting on tools (approvals) pauses the run clock, never this one: code cannot hang a turn forever.
  const hardTimer = setTimeout(() => { hardTimedOut = true; kill() }, limits.hardMs)
  let spent = 0, since = 0, started = false, armed = false
  const kill = () => {
    if (killed) return
    killed = true
    proc?.kill()
    target.stop(o.runId)
  }
  const arm = () => { armed = true; since = Date.now(); timer = setTimeout(() => { timedOut = true; kill() }, Math.max(0, limits.timeoutMs - spent)) }
  const pause = () => { if (!armed) return; armed = false; clearTimeout(timer); spent += Date.now() - since }
  const resume = () => { if (started && !armed && pending === 0 && !killed) arm() }
  const reply = (m: { id: number; ok: boolean; v?: string; e?: string }) => { try { proc?.write(JSON.stringify(m) + '\n') } catch { /* process gone */ } }
  const addLog = (s: string) => {
    if (truncated) return
    logBytes += s.length + 1
    logs.push(s)
    if (logBytes > limits.maxOutput) { truncated = true; kill(); return }
    o.tail?.(logs.join('\n'))
  }
  const onLine = (line: string) => {
    if (killed) return // nothing a killed program already wrote may start more work
    let m: { t?: string; id?: number; name?: string; input?: unknown; s?: string; v?: string; e?: string } | undefined
    try { const j: unknown = JSON.parse(line); if (j && typeof j === 'object' && !Array.isArray(j) && typeof (j as { t?: unknown }).t === 'string') m = j as typeof m } catch { /* plain text */ }
    if (!m) return addLog(line)
    if (m.t === 'log') return addLog(String(m.s ?? ''))
    if (m.t === 'done') { value = typeof m.v === 'string' ? m.v : undefined; return }
    if (m.t === 'fail') { failure = String(m.e ?? 'error'); return }
    if (m.t !== 'call' || typeof m.id !== 'number' || typeof m.name !== 'string') return addLog(line)
    const id = m.id, name = m.name
    if (name === '$list' || name === '$search') {
      try { reply({ id, ok: true, v: o.bridge.meta(name === '$list' ? 'list' : 'search', typeof (m.input as { q?: unknown })?.q === 'string' ? (m.input as { q: string }).q : undefined) }) } catch (e) { reply({ id, ok: false, e: String((e as Error).message) }) }
      return
    }
    if (++calls > limits.maxCalls) { callLimitHit = true; return reply({ id, ok: true, v: `ERROR: Call limit reached (${limits.maxCalls} tool calls per run)` }) }
    if (pending++ === 0) pause() // time waiting on tools (approvals included) is not the code's time
    const input = m.input && typeof m.input === 'object' && !Array.isArray(m.input) ? (m.input as Record<string, unknown>) : {}
    void (async () => {
      await acquire()
      if (killed) { release(); pending--; resume(); return }
      try {
        reply({ id, ok: true, v: await o.bridge.call(name, input) })
      } catch (e) {
        // A failed tool must not reject inside the script: it would lose the other results.
        const msg = e instanceof Error ? e.message : String(e)
        failed.push(`${name}: ${msg.replace(/\s+/g, ' ').slice(0, 200)}`)
        reply({ id, ok: true, v: `ERROR: ${name}: ${msg}` })
      } finally { release(); pending--; resume() }
    })()
  }
  const onAbort = () => { aborted = true; kill() }
  o.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    if (o.signal?.aborted) throw new Error('Cancelled')
    proc = await target.start(o.runId, WRAPPER + o.code + WRAPPER_END, limits.hardMs, {
      onStdout(chunk) {
        for (const l of lines.push(chunk)) onLine(l)
        if (lines.pending > MAX_FRAME) { truncated = true; kill() }
      },
      onStderr(s) { stderr = (stderr + s).slice(-4000) },
    })
    started = true
    resume()
    if (o.signal?.aborted) kill()
    const code = await proc.exited
    const tailLine = lines.rest()
    if (tailLine && !killed) onLine(tailLine)
    const body = logs.join('\n')
    const notes = [
      truncated ? `[output stopped at ${Math.round(limits.maxOutput / 1000)} KB]` : '',
      callLimitHit ? `[tool call limit of ${limits.maxCalls} reached; later calls were refused]` : '',
      failed.length ? `[${failed.length} tool call(s) failed: ${failed.join('; ')}. Other results above are valid. A tool error is not a permission denial unless its message says denied or blocked.]` : '',
    ].filter(Boolean)
    const ret = value !== undefined && !truncated ? (value.length > limits.maxOutput ? `${value.slice(0, limits.maxOutput)}\n[returned value cut at ${Math.round(limits.maxOutput / 1000)} KB]` : value) : undefined
    const text = [body.slice(0, limits.maxOutput), ...(ret !== undefined ? [`Returned:\n${ret}`] : []), ...notes].filter(Boolean).join('\n\n')
    if (aborted) throw new Error('Cancelled')
    if (hardTimedOut) throw new Error(`${text ? `${text}\n\n` : ''}[stopped: ${Math.round(limits.hardMs / 60_000)} min overall limit, including time spent waiting on approvals]`)
    if (timedOut) throw new Error(`${text ? `${text}\n\n` : ''}[timed out after ${Math.round(limits.timeoutMs / 1000)} s of run time]`)
    if (failure !== undefined) throw new Error(`${text ? `${text}\n\n` : ''}Error: ${failure}`)
    if (truncated) return text
    if (value === undefined && code !== 0) throw new Error(`${text ? `${text}\n\n` : ''}The program exited with code ${code ?? 'unknown'}.${stderr.trim() ? `\n${redactSecrets(stderr.trim())}` : ''}`)
    return text || '(no output)'
  } finally {
    clearTimeout(timer)
    clearTimeout(hardTimer)
    o.signal?.removeEventListener('abort', onAbort)
    target.cleanup(o.runId)
  }
}
