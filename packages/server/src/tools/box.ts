import { cap, errMsg, STEERED, untilSteered } from '../util.js'
import { optNum, S, str, type ToolCtx, type ToolDef } from './types.js'

const fmt = (output: string, exitCode: number | null) => `${output.trim() ? output : '(no output)'}\n[exit code: ${exitCode ?? 'unknown'}]`

const track = (c: ToolCtx, id: string, work: Promise<{ output: string; exitCode: number | null }>) =>
  work
    .then((r) => c.ctx.tasks.finish(id, r.exitCode === 0 ? 'done' : 'failed', cap(fmt(r.output, r.exitCode), 20_000)))
    .catch((e) => c.ctx.tasks.finish(id, 'failed', errMsg(e)))

export const boxTools: ToolDef[] = [
  {
    name: 'box_shell',
    description:
      "Run a bash command in your own computer (a Linux container with persistent /home/box). Use it for any scripting, installs, builds and experiments. Returns combined stdout/stderr and the exit code. Long jobs: set background=true to get a task id immediately and be messaged when it finishes.",
    properties: {
      command: S('Bash command to run (executed with bash -lc)'),
      timeoutSec: { type: 'number', description: 'Timeout in seconds (default 120)' },
      background: { type: 'boolean', description: 'Run as an async task and return immediately' },
    },
    required: ['command'],
    surface: 'box_shell',
    vault: {},
    summary: (i) => `$ ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: (i) => String(i.command),
    async run(i, c) {
      const command = str(i.command, 'command')
      const timeoutSec = optNum(i.timeoutSec)
      if (i.background === true) {
        if (c.vaultAllows) throw new Error('Saved secrets cannot be used in a background command; run it in the foreground')
        const { task, signal } = c.ctx.tasks.start(c.t.tAgentId, 'shell', command.slice(0, 80))
        track(c, task.id, c.ctx.box.exec(c.t.agent.id, command, { timeoutSec: timeoutSec ?? 3600, signal }))
        return `Started background task ${task.id}. You will get a message when it finishes.`
      }
      const ac = new AbortController()
      c.signal.addEventListener('abort', () => ac.abort(), { once: true })
      const work = c.ctx.box.exec(c.t.agent.id, command, { timeoutSec, signal: ac.signal, onChunk: c.tail })
      const r = c.vaultAllows ? await work : await untilSteered(work, c.steer) // a call that used vault secrets is never handed off
      if (r !== STEERED) return fmt(r.output, r.exitCode)
      const { task } = c.ctx.tasks.start(c.t.tAgentId, 'shell', command.slice(0, 80), ac)
      track(c, task.id, work)
      return `Handed off: the owner sent a message, so this command keeps running as background task ${task.id}; its output arrives as a message when it finishes.`
    },
  },
  {
    name: 'box_read_file',
    description: 'Read a text file from your own computer.',
    properties: { path: S('Absolute path, or relative to /home/box') },
    required: ['path'],
    summary: (i) => `Read ${i.path}`,
    run: async (i, c) => cap(await c.ctx.box.readFile(c.t.agent.id, str(i.path, 'path'))),
  },
  {
    name: 'box_write_file',
    description: 'Write (create or overwrite) a text file on your own computer. Parent directories are created.',
    properties: { path: S('Absolute path, or relative to /home/box'), content: S('Full file contents') },
    required: ['path', 'content'],
    surface: 'box_shell',
    summary: (i) => `Write ${i.path}`,
    detail: (i) => `${i.path}\n\n${String(i.content).slice(0, 4000)}`,
    async run(i, c) {
      const content = str(i.content, 'content')
      await c.ctx.box.writeFile(c.t.agent.id, str(i.path, 'path'), content)
      return `Wrote ${content.length} characters to ${i.path}`
    },
  },
  {
    name: 'box_list_directory',
    description: 'List a directory on your own computer (ls -la).',
    properties: { path: S('Directory path') },
    required: ['path'],
    summary: (i) => `List ${i.path}`,
    run: async (i, c) => cap(await c.ctx.box.list(c.t.agent.id, str(i.path, 'path'))),
  },
]
