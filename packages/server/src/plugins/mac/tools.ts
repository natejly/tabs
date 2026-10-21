import { presentShell } from '../computer/present.js'
import { isDestructive } from '../../destructive.js'
import { Capture, cap } from '../../util.js'
import { PLACEHOLDER } from '../vault/resolve.js'
import { optNum, S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'

/** H5: approval cards show the raw parameters exactly as the model sent them, never a model-written summary. */
const raw = (i: Record<string, unknown>): string =>
  Object.entries(i)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v.slice(0, 4000) : JSON.stringify(v)}`)
    .join('\n')

const exec = (c: ToolCtx) => c.ctx.slots.get('local-exec', { agent: c.t.agent })

const mid = (i: Record<string, unknown>) => ({ machineId: typeof i.deviceId === 'string' ? i.deviceId : undefined })

/** Picks the machine this call runs on (the Bot's agent box) before the owner approves; `device`/`deviceId` are set by the server, never the model. */
const prepare: NonNullable<ToolDef['prepare']> = async (input, c) => {
  const box = c.ctx.bridge.resolveBox(c.t.agent, c.ctx.settings.get())
  if (!box) return input // run fails with the offline message
  const { machine, fallbackFrom } = box
  const secret = machine.home !== true && JSON.stringify(input).match(new RegExp(PLACEHOLDER.source))
  if (secret) throw new Error(`Secrets stay on your home device; this would send {{vault:${secret[1]}}} to ${machine.label}`)
  if (fallbackFrom) {
    if (!c.turn.quiet) c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'notice', text: `Agent box ${fallbackFrom.label} is offline. Running on ${machine.label} instead.` }, c.t.author)
    c.ctx.audit.log('agent_box_fallback', c.t.agent.id, { wanted: fallbackFrom.machineId, wantedLabel: fallbackFrom.label, ranOn: machine.machineId })
  }
  return { ...input, device: fallbackFrom ? `${machine.label} (agent box ${fallbackFrom.label} is offline)` : machine.label, deviceId: machine.machineId }
}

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
    prepare,
    vault: {},
    summary: (i) => `$ ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: raw,
    present: presentShell('Run a command on your Mac?'),
    destructive: (i) => isDestructive(String(i.command ?? '')),
    async run(i, c) {
      const out = new Capture()
      const r = await exec(c).exec(str(i.command, 'command'), {
        cwd: typeof i.cwd === 'string' ? i.cwd : undefined, timeoutSec: optNum(i.timeoutSec) ?? 120, signal: c.signal, authorizedBy: c.authorizedBy, ...mid(i),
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
    prepare,
    summary: (i) => `Read ${i.path}`,
    detail: raw,
    async run(i, c) {
      return exec(c).read(str(i.path, 'path'), c.authorizedBy, mid(i))
    },
  },
  {
    name: 'host_list_directory',
    description: "List a directory on the OWNER's computer. Needs their approval.",
    properties: { path: S('Directory path on the owner computer') },
    required: ['path'],
    surface: 'host_read',
    prepare,
    summary: (i) => `List ${i.path}`,
    detail: raw,
    async run(i, c) {
      return cap((await exec(c).ls(str(i.path, 'path'), c.authorizedBy, mid(i))).map((e) => `${e.type}\t${e.size}\t${e.name}`).join('\n') || '(empty)')
    },
  },
  {
    name: 'host_write_file',
    description: "Write (create or overwrite) a whole text file on the OWNER's computer. Needs their approval.",
    properties: { path: S('Path on the owner computer'), content: S('Full file contents') },
    required: ['path', 'content'],
    surface: 'host_write',
    prepare,
    summary: (i) => `Write ${i.path}`,
    detail: raw,
    async run(i, c) {
      const content = str(i.content, 'content')
      await exec(c).write(str(i.path, 'path'), content, c.authorizedBy, mid(i))
      return `Wrote ${content.length} characters to ${i.path}`
    },
  },
]
