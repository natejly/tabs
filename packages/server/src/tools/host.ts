import type { ResponseFrame } from '@grokbot/protocol'
import { Capture, cap, uid } from '../util.js'
import { optNum, S, str, type ToolCtx, type ToolDef } from './types.js'

/** Terminal frames that mean the daemon refused or failed. */
function failure(f: ResponseFrame): string | undefined {
  if (f.type === 'refused') return `The computer refused: ${f.reason}`
  if (f.type === 'file_error') return f.message
  return undefined
}

/** H5: approval cards show the raw parameters exactly as the model sent them, never a model-written summary. */
const raw = (i: Record<string, unknown>): string =>
  Object.entries(i)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v.slice(0, 4000) : JSON.stringify(v)}`)
    .join('\n')

/** Run a shell command on the owner's Mac through the daemon; returns combined output and exit code. */
async function sh(c: ToolCtx, command: string, timeoutSec = 30, cwd?: string): Promise<{ text: string; code: number | string }> {
  const out = new Capture()
  const terminal = await c.ctx.bridge.request(
    { type: 'exec', requestId: uid(), kind: 'shell', command, cwd, timeoutSec, authorizedBy: c.authorizedBy },
    {
      signal: c.signal,
      timeoutMs: (timeoutSec + 30) * 1000,
      onFrame(f) {
        if (f.type === 'client') {
          out.push(f.chunk)
          c.tail(out.recent())
        }
      },
    },
  )
  const bad = failure(terminal)
  if (bad) throw new Error(bad)
  const code = terminal.type === 'control' ? (terminal.exitCode ?? (terminal.signal ? `signal ${terminal.signal}` : 'unknown')) : 'unknown'
  return { text: out.toString(), code }
}

// ---- Persistent terminal sessions (tmux on the owner's Mac). Every interpolated value is single-quoted. ----
/** Single-quote a value for a POSIX shell. */
export const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
const TMUX_CHECK = "command -v tmux >/dev/null || { echo 'tmux is not installed on the owner Mac (brew install tmux)'; exit 127; }; "
/** Validated bare tmux session name (safe chars only); the bh- prefix keeps the Bot away from the owner's own sessions. */
export function sessionTarget(name: unknown): string {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error('"name" must be 1-64 characters of letters, digits, _ or -')
  return `bh-${name}`
}
export const startCmd = (name: unknown, command: string, cwd?: string): string =>
  `${TMUX_CHECK}tmux new-session -d -s ${q(sessionTarget(name))} -x 200 -y 50${cwd ? ` -c ${q(cwd)}` : ''} ${q(command)}`
export function sendCmd(name: unknown, input: string, key: string | undefined, enter: boolean): string {
  const n = sessionTarget(name)
  const t = q(`=${n}`), p = q(`=${n}:`) // '=' = exact match (no prefix/fnmatch); trailing ':' makes it a pane-level target
  if (key !== undefined && !/^[A-Za-z0-9-]{1,32}$/.test(key)) throw new Error('"key" must be a tmux key name such as Enter, Escape, C-c, Up, Down, Tab')
  if (!input && !key) throw new Error('Give "input" or "key"')
  const parts = [`tmux has-session -t ${t}`]
  if (input) parts.push(`tmux send-keys -t ${p} -l -- ${q(input)}`)
  if (key) parts.push(`tmux send-keys -t ${p} ${q(key)}`)
  if (input && enter) parts.push(`tmux send-keys -t ${p} Enter`)
  return TMUX_CHECK + parts.join(' && ')
}
export function readCmd(name: unknown, lines: number): string {
  const n = sessionTarget(name)
  return `${TMUX_CHECK}tmux has-session -t ${q(`=${n}`)} 2>/dev/null || { echo 'No such session (it may have exited)'; exit 1; }; tmux capture-pane -p -J -t ${q(`=${n}:`)} -S -${lines}`
}
export const stopCmd = (name: unknown): string => `${TMUX_CHECK}tmux kill-session -t ${q(`=${sessionTarget(name)}`)}`

/** Run a tmux command line; nonzero exit becomes an Error carrying the output. */
async function tmux(c: ToolCtx, cmd: string): Promise<string> {
  const { text, code } = await sh(c, cmd)
  if (code !== 0) throw new Error(`${text.trim() || 'tmux failed'} [exit code: ${code}]`)
  return text
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')

export const hostTools: ToolDef[] = [
  {
    name: 'host_shell',
    description:
      "Run a shell command on the OWNER's computer (their Mac), not yours. Needs their approval. Use only when the task requires their machine, files or apps. Returns combined stdout/stderr and the exit code.",
    properties: {
      command: S('Shell command (run with zsh -lc)'),
      cwd: S('Working directory on the owner computer'),
      timeoutSec: { type: 'number', description: 'Timeout in seconds (default 120)' },
    },
    required: ['command'],
    surface: 'host_shell',
    summary: (i) => `$ ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: raw,
    async run(i, c) {
      const { text, code } = await sh(c, str(i.command, 'command'), optNum(i.timeoutSec) ?? 120, typeof i.cwd === 'string' ? i.cwd : undefined)
      return `${text.trim() ? text : '(no output)'}\n[exit code: ${code}]`
    },
  },
  {
    name: 'host_read_file',
    description: "Read a text file on the OWNER's computer. Needs their approval.",
    properties: { path: S('Path on the owner computer') },
    required: ['path'],
    surface: 'host_read',
    summary: (i) => `Read ${i.path}`,
    detail: raw,
    async run(i, c) {
      const f = await one(c, { type: 'read', requestId: uid(), path: str(i.path, 'path'), authorizedBy: c.authorizedBy })
      if (f.type !== 'file' || f.contentBase64 === undefined) throw new Error('Unexpected response from the computer')
      return cap(Buffer.from(f.contentBase64, 'base64').toString('utf8'))
    },
  },
  {
    name: 'host_list_directory',
    description: "List a directory on the OWNER's computer. Needs their approval.",
    properties: { path: S('Directory path on the owner computer') },
    required: ['path'],
    surface: 'host_read',
    summary: (i) => `List ${i.path}`,
    detail: raw,
    async run(i, c) {
      const f = await one(c, { type: 'ls', requestId: uid(), path: str(i.path, 'path'), authorizedBy: c.authorizedBy })
      if (f.type !== 'file' || !f.entries) throw new Error('Unexpected response from the computer')
      return cap(f.entries.map((e) => `${e.type}\t${e.size}\t${e.name}`).join('\n') || '(empty)')
    },
  },
  {
    name: 'host_write_file',
    description: "Write (create or overwrite) a whole text file on the OWNER's computer. Needs their approval.",
    properties: { path: S('Path on the owner computer'), content: S('Full file contents') },
    required: ['path', 'content'],
    surface: 'host_write',
    summary: (i) => `Write ${i.path}`,
    detail: raw,
    async run(i, c) {
      const content = str(i.content, 'content')
      await one(c, { type: 'upload', requestId: uid(), path: str(i.path, 'path'), contentBase64: b64(content), authorizedBy: c.authorizedBy })
      return `Wrote ${content.length} characters to ${i.path}`
    },
  },
  {
    name: 'host_session_start',
    description:
      "Start a persistent interactive terminal session (tmux) on the OWNER's Mac, e.g. to drive an interactive program like Claude Code. Needs their approval. Then use host_session_send and host_session_read; stop it with host_session_stop when done.",
    properties: { name: S('Session name: letters, digits, _ or -, up to 64'), command: S('Program to run in the session'), cwd: S('Working directory on the owner computer') },
    required: ['name', 'command'],
    surface: 'host_shell',
    summary: (i) => `Start terminal session ${i.name}: ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: raw,
    async run(i, c) {
      await tmux(c, startCmd(i.name, str(i.command, 'command'), typeof i.cwd === 'string' && i.cwd ? i.cwd : undefined))
      return `Started session ${i.name}. Use host_session_read to see its screen.`
    },
  },
  {
    name: 'host_session_send',
    description:
      "Type into a terminal session on the OWNER's Mac. Needs their approval. 'input' is typed literally, then Enter is pressed unless enter=false. 'key' sends a tmux key name (Enter, Escape, C-c, Up, Down, Tab) without typing it; input may be empty if key is given. Interactive apps take time to respond: poll host_session_read afterwards.",
    properties: {
      name: S('Session name'),
      input: S('Text to type (may be empty if key is given)'),
      key: S('tmux key name such as Enter, Escape, C-c, Up, Down, Tab'),
      enter: { type: 'boolean', description: 'Press Enter after the input (default true)' },
    },
    required: ['name'],
    surface: 'host_shell',
    summary: (i) => `Send to terminal session ${i.name}: ${[i.input, i.key].filter((x) => typeof x === 'string' && x).join(' ').split('\n')[0].slice(0, 200)}`,
    detail: raw,
    async run(i, c) {
      await tmux(c, sendCmd(i.name, typeof i.input === 'string' ? i.input : '', typeof i.key === 'string' && i.key ? i.key : undefined, i.enter !== false))
      return 'Sent. Poll host_session_read to see the result.'
    },
  },
  {
    name: 'host_session_read',
    description:
      "Show the current screen (recent scrollback) of a terminal session on the OWNER's Mac. Needs their approval. Interactive apps take time to respond, so poll this after host_session_send.",
    properties: { name: S('Session name'), lines: { type: 'number', description: 'Lines of scrollback to include (default 100, max 2000)' } },
    required: ['name'],
    surface: 'host_read',
    summary: (i) => `Read terminal session ${i.name}`,
    detail: raw,
    async run(i, c) {
      const lines = Math.min(2000, Math.max(1, Math.floor(optNum(i.lines) ?? 100)))
      return cap((await tmux(c, readCmd(i.name, lines))).trimEnd() || '(empty screen)')
    },
  },
  {
    name: 'host_session_stop',
    description: "Kill a terminal session on the OWNER's Mac. Needs their approval.",
    properties: { name: S('Session name') },
    required: ['name'],
    surface: 'host_shell',
    summary: (i) => `Stop terminal session ${i.name}`,
    detail: raw,
    async run(i, c) {
      await tmux(c, stopCmd(i.name))
      return `Stopped session ${i.name}`
    },
  },
]

/** Single request/response exchange; throws on refusal or file_error. */
async function one(c: ToolCtx, frame: Parameters<ToolCtx['ctx']['bridge']['request']>[0]): Promise<ResponseFrame> {
  const f = await c.ctx.bridge.request(frame, { signal: c.signal, timeoutMs: 60_000 })
  const bad = failure(f)
  if (bad) throw new Error(bad)
  return f
}
