import { presentShell } from '../computer/present.js'
import { isDestructive } from '../../destructive.js'
import { Capture, cap } from '../../util.js'
import { optNum, S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'

/** H5: approval cards show the raw parameters exactly as the model sent them, never a model-written summary. */
const raw = (i: Record<string, unknown>): string =>
  Object.entries(i)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v.slice(0, 4000) : JSON.stringify(v)}`)
    .join('\n')

const exec = (c: ToolCtx) => c.ctx.slots.get('local-exec', { agent: c.t.agent })

export const hostTools: ToolDef[] = [
  {
    name: 'host_shell',
    description:
      "Run a shell command on the OWNER's computer, not yours. Needs their approval. Use only when the task requires their machine, files or apps. Returns combined stdout/stderr and the exit code.",
    properties: {
      command: S('Shell command'),
      cwd: S('Working directory on the owner computer'),
      timeoutSec: { type: 'number', description: 'Timeout in seconds (default 120)' },
    },
    required: ['command'],
    surface: 'host_shell',
    vault: {},
    summary: (i) => `$ ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: raw,
    present: presentShell('Run a command on your Mac?'),
    destructive: (i) => isDestructive(String(i.command ?? '')),
    async run(i, c) {
      const out = new Capture()
      const r = await exec(c).exec(str(i.command, 'command'), {
        cwd: typeof i.cwd === 'string' ? i.cwd : undefined, timeoutSec: optNum(i.timeoutSec) ?? 120, signal: c.signal, authorizedBy: c.authorizedBy,
        onChunk: (s) => { out.push(s); c.tail(out.recent()) },
      })
      return `${r.output.trim() ? r.output : '(no output)'}\n[exit code: ${r.exitCode}]`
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
      return exec(c).read(str(i.path, 'path'), c.authorizedBy)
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
      return cap((await exec(c).ls(str(i.path, 'path'), c.authorizedBy)).map((e) => `${e.type}\t${e.size}\t${e.name}`).join('\n') || '(empty)')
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
      await exec(c).write(str(i.path, 'path'), content, c.authorizedBy)
      return `Wrote ${content.length} characters to ${i.path}`
    },
  },
]
