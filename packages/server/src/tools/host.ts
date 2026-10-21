import { presentShell } from '../plugins/computer/present.js'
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
    vault: {},
    summary: (i) => `$ ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: raw,
    present: presentShell('Run a command on your Mac?'),
    async run(i, c) {
      const timeoutSec = optNum(i.timeoutSec) ?? 120
      const out = new Capture()
      const terminal = await c.ctx.bridge.request(
        { type: 'exec', requestId: uid(), kind: 'shell', command: str(i.command, 'command'), cwd: typeof i.cwd === 'string' ? i.cwd : undefined, timeoutSec, authorizedBy: c.authorizedBy },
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
      const text = out.toString()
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
]

/** Single request/response exchange; throws on refusal or file_error. */
async function one(c: ToolCtx, frame: Parameters<ToolCtx['ctx']['bridge']['request']>[0]): Promise<ResponseFrame> {
  const f = await c.ctx.bridge.request(frame, { signal: c.signal, timeoutMs: 60_000 })
  const bad = failure(f)
  if (bad) throw new Error(bad)
  return f
}
