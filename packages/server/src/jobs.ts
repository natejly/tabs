import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { readEnv, repoExecPairs, repoExecPairsSync } from './gitenv.js'
import type { Task, TaskKind } from '@boathouse/protocol'
import type { ExecOpts, Sandbox } from './slots.js'

export const DEFAULT_STALL_MIN = 10
const BOX_LOG = /^\/tmp\/bh-[0-9a-f-]{16,}\.log$/i

/** A claim that work is moving needs a supervisor event, a log line, or a commit. Empty evidence is not progress. */
export function progressGrounded(e: { event?: string; log?: string; commit?: string }): boolean {
  return [e.event, e.log, e.commit].some((s) => !!s?.trim())
}

export function pidAlive(pid: number, kill: (pid: number, sig: number) => boolean = process.kill): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false
  try {
    kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export const shQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/**
 * Makes the job's shell a "child subreaper" (prctl 36), then runs its arguments: a process the command detaches (a daemon with a session of its own) becomes
 * that shell's child instead of pid 1's, so a stop can still find it. Perl, because every Debian image has it; where it does not run, such a process outlives a stop.
 */
const ADOPT = `adopt=(); perl -e 1 2>/dev/null && adopt=(env PERL_BADLANG=0 perl -e 'delete $ENV{PERL_BADLANG}; my $n = {x86_64 => 157, aarch64 => 167}->{+shift}; syscall $n, 36, 1 if $n; exec @ARGV' "$(uname -m)")`

const logPath = (id: string): string => {
  if (!/^[0-9a-f-]{16,}$/i.test(id)) throw new Error('bad job id')
  return `/tmp/bh-${id}.log`
}

/** Detach a box command, log it, and print the wrapper pid. The pid is what we reattach to. */
export function backgroundLaunch(id: string, command: string, timeoutSec = 3600): { cmd: string; log: string } {
  const sec = Math.max(1, Math.min(86_400, Math.floor(timeoutSec)))
  const log = logPath(id)
  const script = `timeout -k 5 ${sec} bash -lc ${shQuote(command)}\necho $? > ${shQuote(`${log}.exit`)}\n`
  return { log, cmd: `${ADOPT}; "\${adopt[@]}" setsid bash -lc ${shQuote(script)} > ${shQuote(log)} 2>&1 < /dev/null & echo $!` }
}

/**
 * A box command the caller waits for, launched so that `boxStopScript` can end it like a background one: under a shell that adopts what the command detaches and has
 * the job's log path in its arguments. There is no log file; output, stdin, exit code and time limit are the command's own. The shell writes its pid as the
 * first line of stderr, before the command starts: `pid` reads that line. Its own stderr is closed after that, or bash would report a killed `timeout` in the output.
 */
export function foregroundLaunch(id: string, command: string, timeoutSec: number): { argv: string[]; log: string; pid: (line: string) => number | undefined } {
  const log = logPath(id)
  const script = `echo "$0 $$" >&2; ${ADOPT}; exec "\${adopt[@]}" bash -c 'exec 3>&2 2>/dev/null; timeout -k 5 "$1" bash -lc "$2" 2>&3 3>&-; exit $?' "$0" "$@"`
  return { log, argv: ['bash', '-c', script, log, String(timeoutSec), command], pid: (line) => (line.startsWith(`${log} `) ? parsePid(line.slice(log.length)) : undefined) }
}

/** What a script printed. A computer waiting to be rebuilt adds a notice of its own after every command's output. */
const answer = (output: string): string => output.replace(/\n\[notice: this computer [^\n]*\]\s*$/, '')

export function parsePid(output: string): number | undefined {
  const line = answer(output).trim().split('\n').map((s) => s.trim()).filter(Boolean).at(-1) ?? ''
  if (!/^[1-9]\d*$/.test(line)) return undefined
  const n = Number(line)
  return n > 1 && n < 2 ** 31 ? n : undefined
}

export function shellJobKind(command: string): Extract<TaskKind, 'shell' | 'build' | 'cli'> {
  const c = command.trim()
  if (/\b(claude|cursor|codex|aider)\b/i.test(c)) return 'cli'
  if (/^(npm|pnpm|yarn|bun|cargo|go|make|tsc|gradle|mvn)\b/.test(c) && /\b(build|compile)\b/.test(c)) return 'build'
  if (/\b(npm|pnpm|yarn|bun)\s+run\s+build\b/.test(c)) return 'build'
  return 'shell'
}

/** `kill -0` on the pid we stored. Never a name search. */
export function boxProbeScript(pid: number, log: string): string {
  if (!Number.isInteger(pid) || pid <= 1) throw new Error('bad pid')
  if (!BOX_LOG.test(log)) throw new Error('bad log')
  return `if kill -0 ${pid} 2>/dev/null; then echo ALIVE; else echo DEAD; fi; echo BYTES:$(wc -c < ${log} 2>/dev/null || echo 0); echo CODE:$(cat ${log}.exit 2>/dev/null); echo TAIL; tail -c 2000 ${log} 2>/dev/null || true`
}

export function parseBoxProbe(output: string): { alive: boolean; bytes: number; exitCode: number | null; tail: string } | null {
  const state = output.split('\n', 1)[0].trim()
  if (state !== 'ALIVE' && state !== 'DEAD') return null
  const bytes = Number(output.match(/^BYTES:(\d+)/m)?.[1] ?? 0)
  const codeRaw = output.match(/^CODE:(.*)$/m)?.[1]?.trim() ?? ''
  const i = output.indexOf('\nTAIL\n')
  return { alive: state === 'ALIVE', bytes: Number.isFinite(bytes) ? bytes : 0, exitCode: /^\d+$/.test(codeRaw) ? Number(codeRaw) : null, tail: i >= 0 ? answer(output.slice(i + 6)) : '' }
}

/**
 * End everything a background job started, from the pid `backgroundLaunch` printed. `timeout` moves into its own process group, so a signal to that pid alone
 * leaves the command running: this takes the pid's session plus its descendants (a dev server may open a session of its own; ADOPT keeps a daemon a descendant), and
 * never searches by name. Work the command handed to a server that was already running (tmux, for example) is not the job's, and stays.
 * TERM, up to 5 s, then KILL. The job's own shell is frozen first and killed last: it adopts what the others leave behind, so a process detached during the
 * shutdown is still found, and so is everything else when a try is cut short and the next one starts over.
 * Reads /proc instead of calling pkill, so the image needs no procps. The last line is GONE, or LEFT when something is still alive.
 */
export function boxStopScript(pid: number, log: string): string {
  if (!Number.isInteger(pid) || pid <= 1) throw new Error('bad pid')
  if (!BOX_LOG.test(log)) throw new Error('bad log')
  return `S=${pid}
# A restarted computer hands out the same pids again: the job's own shell has its log path in its arguments.
case "$(tr '\\0' ' ' 2>/dev/null </proc/$S/cmdline)" in ''|*${log}*) ;; *) echo GONE; exit 0;; esac
kill -STOP $S 2>/dev/null
declare -A OURS=([$S]=1); NONE=0
look() {
  local d p s more=1; local -A up=(); LIVE=()
  for d in /proc/[0-9]*; do
    s=; { read -rd '' s <"$d/stat"; } 2>/dev/null
    set -- \${s##*) } # state, parent, group, session: the name before them may hold spaces and brackets
    case "$1" in ''|Z|X) continue;; esac
    p=\${d#/proc/}; up[$p]=$2; [ "$4" = "$S" ] && OURS[$p]=1
  done
  while [ $more = 1 ]; do more=0; for p in "\${!up[@]}"; do [ -z "\${OURS[$p]}" ] && [ -n "\${OURS[\${up[$p]}]}" ] && OURS[$p]=1 && more=1; done; done
  for p in "\${!up[@]}"; do [ "$p" != "$S" ] && [ -n "\${OURS[$p]}" ] && LIVE+=("$p"); done
  [ \${#LIVE[@]} -gt 0 ] && { NONE=0; return; }
  [ -n "\${up[$S]}" ] || { echo GONE; exit 0; }
  [ $((++NONE)) -lt 2 ] || kill -KILL $S 2>/dev/null # looked twice: one look can miss a process whose parent forked it and ended meanwhile
}
look; kill -TERM "\${LIVE[@]}" 2>/dev/null
SECONDS=0; while [ $SECONDS -lt 5 ]; do sleep 0.1; look; done
SECONDS=0; while [ $SECONDS -lt 3 ]; do kill -KILL "\${LIVE[@]}" 2>/dev/null; sleep 0.1; look; done
echo LEFT`
}

export const boxStopped = (output: string): boolean => answer(output).trim().split('\n').at(-1)?.trim() === 'GONE'

/** Ends a command in a Bot's computer. Resolves once nothing of it is left there; throws when that is not known. */
export async function stopInBox(box: Pick<Sandbox, 'state' | 'exec'>, agentId: string, pid: number, log: string, as?: ExecOpts['as']): Promise<void> {
  const state = await box.state(agentId)
  if (state === 'stopped' || state === 'absent') return // a computer that is off runs nothing
  if (state !== 'running') throw new Error('the computer did not answer')
  const r = await box.exec(agentId, boxStopScript(pid, log), { timeoutSec: 20, ...(as ? { as } : {}) })
  if (!boxStopped(r.output)) throw new Error(`exit ${r.exitCode}: ${r.output.trim().slice(-200) || 'no output'}`)
}

export function readTail(file: string | undefined, max = 4000): string {
  if (!file) return ''
  let fd: number | undefined
  try {
    const size = fs.statSync(file).size
    const n = Math.min(size, max)
    const buf = Buffer.alloc(n)
    fd = fs.openSync(file, 'r')
    fs.readSync(fd, buf, 0, n, Math.max(0, size - n))
    return buf.toString('utf8')
  } catch {
    return ''
  } finally { if (fd !== undefined) fs.closeSync(fd) }
}

export function logBytes(file: string | undefined): number {
  if (!file) return 0
  try { return fs.statSync(file).size } catch { return 0 }
}

export function readExit(logPath: string | undefined): number | null {
  if (!logPath) return null
  try {
    const s = fs.readFileSync(`${logPath}.exit`, 'utf8').trim()
    return /^\d+$/.test(s) ? Number(s) : null
  } catch {
    return null
  }
}

/** Commits in `cwd` since the job started. Empty when it is not a repo. */
export function commitsSince(cwd: string, sinceMs: number): string[] {
  if (!cwd || !fs.existsSync(cwd)) return []
  try {
    const out = execFileSync('git', ['log', `--since=${new Date(sinceMs).toISOString()}`, '--pretty=format:%h %s'], { cwd, env: readEnv(repoExecPairsSync(cwd)), timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return out.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20)
  } catch {
    return []
  }
}

/** `commitsSince` without holding the event loop: a hung git costs this caller its 5 s, nothing else. */
export const commitsSinceAsync = (cwd: string, sinceMs: number): Promise<string[]> => new Promise((resolve) => {
  if (!cwd || !fs.existsSync(cwd)) return resolve([])
  repoExecPairs(cwd).then((pairs) => execFile('git', ['log', `--since=${new Date(sinceMs).toISOString()}`, '--pretty=format:%h %s'], { cwd, env: readEnv(pairs), timeout: 5000, encoding: 'utf8' }, (err, out) => resolve(err ? [] : out.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20))), () => resolve([]))
})

/** Runs of identical lines (a per-step 'working' heartbeat) become `line (×N)`. */
const collapseRuns = (s: string): string => s.split('\n').reduce<{ l: string; n: number }[]>((a, l) => (a.at(-1)?.l === l ? a.at(-1)!.n++ : a.push({ l, n: 1 }), a), []).map(({ l, n }) => (n > 1 ? `${l} (×${n})` : l)).join('\n')

export function jobWake(o: {
  kind: string
  title: string
  status: 'done' | 'failed' | 'cancelled' | 'stalled'
  worker?: string
  exitCode?: number | null
  logTail?: string
  commits?: string[]
  result?: string
  retryable?: boolean
}): string {
  const verb = o.status === 'done' ? 'finished' : o.status === 'stalled' ? 'stalled' : o.status === 'failed' ? 'failed' : 'cancelled'
  const head = o.kind === 'subagent'
    ? `[Background subagent task "${o.title}" ${verb} (worker ${o.worker})]`
    : `[Background ${o.kind} task "${o.title}" ${verb}]`
  const body = [
    head,
    `status: ${o.status}`,
    `exitCode: ${o.exitCode ?? 'unknown'}`,
    `logTail:\n${collapseRuns((o.logTail ?? '').trim()) || '(empty)'}`,
    `commits:\n${o.commits?.length ? o.commits.join('\n') : '(none)'}`,
    o.result?.trim() ?? '',
  ].filter((s) => s !== '').join('\n')
  if (o.status === 'stalled') return `${body}\n\nThe log has not grown. Check the job and tell the owner. Do not claim it is still making progress.`
  if (o.retryable) return `${body}\n\nNothing ran, so nothing changed. The owner has a Retry button for this job. Tell the owner it failed and can be retried. Do NOT start it again yourself and do not retry it.`
  if (o.kind === 'subagent' && o.status === 'failed') return `${body}\n\nTry one other approach first: follow up with task {worker: "${o.worker}"}, use a different worker or tool, or do it yourself. If that also fails, tell the owner what was tried and the blocker.`
  if (o.kind === 'subagent') return `${body}\n\nReply to the owner with this. Your message ends the turn. To follow up on this work: task {worker: "${o.worker}"}`
  return body
}

type JobRow = Pick<Task, 'id' | 'kind' | 'title' | 'status'> & { stoppingAt?: number; stalledAt?: number; idleAt?: number; pid?: number; logBytes?: number }

/** Facts the model may repeat. No progress sentence is added here. */
export function jobContext(tasks: JobRow[]): string {
  const live = tasks.filter((t) => t.status === 'running')
  if (!live.length) return ''
  const lines = live.map((t) => `- ${t.title} (${t.kind}) status=${t.stoppingAt ? 'stopping' : t.stalledAt ? 'stalled' : t.idleAt ? 'idle' : 'running'} pid=${t.pid ?? '-'} ${t.logBytes ? `log=${t.logBytes}b` : 'no log growth yet'}`)
  return `<jobs>\n${lines.join('\n')}\nA progress claim needs a job event, log growth, or a git commit from this list. Do not add any.\n</jobs>`
}

export function jobBlocks(tasks: JobRow[]): { type: 'text'; text: string }[] {
  const text = jobContext(tasks)
  return text ? [{ type: 'text', text }] : []
}

export function killPid(pid: number): void {
  try { process.kill(-pid, 'SIGTERM') } catch {
    try { process.kill(pid, 'SIGTERM') } catch { /* already gone */ }
  }
}
