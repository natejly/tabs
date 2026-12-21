import { msgOf } from '@boathouse/protocol'
import { presentShell } from '../computer/present.js'
import { emitNotice } from '../../notices.js'
import { SETTINGS_PATHS } from '@boathouse/protocol'
import { fallbackPresentation } from '../../present.js'
import { FETCHES_OUTSIDE, clobbersFiles, isDestructive } from '../../destructive.js'
import { Capture, cap } from '../../util.js'
import { PLACEHOLDER } from '../vault/resolve.js'
import { parsePid } from '../../jobs.js'
import { extract, ExtractError } from '../../uploads/extract.js'
import { READ_CHARS } from '../../uploads/limits.js'
import { renderPdfPage } from '../../uploads/render.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EDIT_PROPS, replaceText, requireUtf8 } from '../../tools/edit.js'
import { LINE_PROPS, readRaw } from '../../tools/range.js'
import { optNum, S, SHELL_FG_MAX_SEC, str, type ToolCtx, type ToolDef } from '../../tools/types.js'

/** H5: approval cards show the raw parameters exactly as the model sent them, never a model-written summary. */
const raw = (i: Record<string, unknown>): string =>
  Object.entries(i)
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v.slice(0, 4000) : JSON.stringify(v)}`)
    .join('\n')

const UNDO_ID = /^Undo id: ([0-9a-f-]{36})/m

const undoWrite: NonNullable<ToolDef['undo']> = (i, output) => {
  const id = UNDO_ID.exec(output)?.[1]
  return id ? { label: 'Restore the previous file', tool: 'host_undo_write', input: { undoId: id, ...(typeof i.deviceId === 'string' && { machine: i.deviceId }) } } : undefined
}

const exec = (c: ToolCtx) => c.ctx.slots.get('local-exec', { agent: c.t.agent })

const mid = (i: Record<string, unknown>) => ({ machineId: typeof i.deviceId === 'string' ? i.deviceId : undefined })

/** Where a call runs, for card wording: `prepare` put the machine's label in `device`. */
const where = (i: Record<string, unknown>): string => (typeof i.device === 'string' && i.device ? i.device.replace(/ \(.* is offline\)$/, '') : 'a paired computer')

/** Card for a host tool: "<verb> on <machine>?" plus the raw fields (the machine is in the title, not a field). */
const hostCard = (tool: string, verb: string): NonNullable<ToolDef['present']> => async (_ctx, i) => {
  const { device: _d, deviceId: _id, ...rest } = i
  return fallbackPresentation(tool, rest, `${verb} on ${where(i)}?`)
}

/** The one optional input every host_* tool takes. */
const MACHINE_PROP = { machine: S("Computer to run on: its name from \"Your computers\" (omit: Run work on setting). One call per computer. Session tools and host_undo_write name the same computer as their start.") }

/** A path only the owner's own (local) computer is likely to have: macOS home folders, when the default computer is not a Mac. */
const LOCAL_PATH = /^\/Users\//

/**
 * Picks the machine this call runs on before the owner approves it (the model's `machine`, else the owner's Run work on rule); `device`/`deviceId` are set here, never by the model.
 * The secrets gate and the daemon's Commands level apply to the machine chosen, whoever chose it. Audited with why.
 */
const prepare: NonNullable<ToolDef['prepare']> = async (raw, c) => {
  const { device: _d, deviceId: _id, machine: ref, ...input } = raw // a model-supplied deviceId must never steer a call
  const { ctx } = c
  const secret = !!JSON.stringify(input).match(new RegExp(PLACEHOLDER.source))
  // A workflow or mission step's environment pins every host call of its chat to that computer, whatever the model names.
  const pin = ctx.plugins.list().map((m) => { try { return m.pinMachine?.(ctx, c.t.mSessionId) } catch { return undefined } }).find(Boolean)
  const want = pin ?? (typeof ref === 'string' ? ref : undefined)
  const explicit = want && want.trim() ? ctx.bridge.named(want).machineId : undefined // unknown, unpaired or offline: a plain error that lists what is there
  const interactive = c.turn.source === 'user'
  let needsLocal = ctx.approvals.ownerSaidLocal(c.t.mSessionId) ? 'you asked for it' : undefined
  if (!needsLocal && [input.path, input.cwd].some((p) => typeof p === 'string' && LOCAL_PATH.test(p))) {
    const would = ctx.bridge.cloudMachine(ctx.bridge.localMachine(c.t.agent.id, interactive))
    if (would && (would.platform ?? 'darwin') !== 'darwin') needsLocal = 'a /Users path exists only on a Mac'
  }
  const box = ctx.bridge.resolveBox(c.t.agent, ctx.settings.get(), { interactive, explicit, needsLocal, secrets: secret })
  if (!box) return input // run fails with the offline message
  const { machine, fallbackFrom } = box
  if (secret && !ctx.bridge.canReceiveSecrets(machine)) throw new Error(`Secrets are not allowed on ${machine.label}. Turn on "Can use saved secrets" for it in ${SETTINGS_PATHS.devices}.`)
  if (fallbackFrom) {
    const wanted = box.wanted ?? fallbackFrom.label
    if (!c.turn.quiet) emitNotice(ctx, c.t.tAgentId, c.t.tSessionId, msgOf('{wanted} is offline. Running on {machine} instead.', { wanted, machine: machine.label }))
    ctx.audit.log('agent_box_fallback', c.t.agent.id, { wanted: fallbackFrom.machineId, wantedLabel: fallbackFrom.label, ranOn: machine.machineId })
  }
  ctx.audit.log('host_machine_chosen', c.t.agent.id, { machineId: machine.machineId, machine: machine.label, why: box.why })
  return { ...input, device: fallbackFrom ? `${machine.label} (${box.wanted ?? `agent box ${fallbackFrom.label}`} is offline)` : machine.label, deviceId: machine.machineId }
}

/** Stores of other people's words (mail, messages, browser downloads): a shell command that opens one hands untrusted bytes back, like host_read_file. */
// ponytail: path-name heuristic; a copy kept elsewhere or a path built in a script slips past. Tainting every host_shell instead would card most Mac flows.
export const UNTRUSTED_STORES = /Library\/(Mail|Messages|Safari)|chat\.db|\/Downloads\b|\.(eml|emlx|mbox)\b/i

export const hostTools: ToolDef[] = [
  {
    name: 'host_shell',
    description:
      "Run a shell command on one of the owner's paired computers (not your own computer); name it with `machine`, or leave it out and Tabs chooses. Needs the owner's approval. Use only when the task needs a paired computer's files or apps; browsing, sign-ins, downloads and risky work belong on your own computer if you have one. Returns combined stdout/stderr and the exit code. A command is stopped after at most 9 minutes; for longer work use host_session_start.",
    properties: {
      command: S('Shell command'),
      description: S("Short plain-English reason shown to the owner, e.g. 'List files to find the settings code'"),
      cwd: S('Working directory on that computer'),
      timeoutSec: { type: 'number', description: 'Timeout in seconds (default 120)' },
    },
    required: ['command'],
    surface: 'host_shell',
    gateWhenTainted: true, // asks after outside content this turn, or new outside sources since the chat last allowed Mac use (Skip does not waive)
    prepare,
    vault: {},
    summary: (i) => `$ ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: raw,
    present: (c, i, o) => presentShell(`Run a command on ${where(i)}?`)(c, i, o),
    destructive: (i) => isDestructive(String(i.command ?? '')),
    askFirstDestructive: (i) => clobbersFiles(String(i.command ?? '')),
    async run(i, c) {
      const command = str(i.command, 'command')
      if (c.turn && (UNTRUSTED_STORES.test(command) || FETCHES_OUTSIDE.test(command))) (c.turn.tainted = true, c.turn.sources.add('mac'), c.turn.chat?.add('mac'))
      const out = new Capture()
      const r = await exec(c).exec(command, {
        cwd: typeof i.cwd === 'string' ? i.cwd : undefined, timeoutSec: Math.min(optNum(i.timeoutSec) ?? 120, SHELL_FG_MAX_SEC), signal: c.signal, authorizedBy: c.authorizedBy, ...mid(i),
        onChunk: (s) => { out.push(s); c.tail(out.recent()) },
      })
      return `${r.output.trim() ? r.output : '(no output)'}\n[exit code: ${r.exitCode}]`
    },
  },
  {
    name: 'host_read_file',
    description: "Read a text file on a paired computer (see `machine`). Needs the owner's approval. from/to (1-based lines) read part of it.",
    properties: { path: S('Path on that computer'), ...LINE_PROPS },
    required: ['path'],
    surface: 'host_read',
    prepare,
    present: hostCard('host_read_file', 'Read a file'),
    summary: (i) => `Read ${i.path}`,
    detail: raw,
    async run(i, c) {
      return readRaw('host_read_file', (await exec(c).readBytes(str(i.path, 'path'), c.authorizedBy, mid(i))).toString('utf8'), i)
    },
  },
  {
    name: 'host_read_pdf',
    keepImages: true,
    description: "Read a PDF on a paired computer (see `machine`): its text by page, or pages as images for figures and scans (the latest 12 page images stay visible for the whole turn, so read each once). Needs their approval, like host_read_file. For a PDF already in your Files use file_read or attachment_read. To make a PDF from a Markdown or HTML file in your Files, use export_pdf.",
    properties: {
      path: S('Path of the PDF on that computer'),
      pages: S('Pages to read, 1-based: "3" or "1-5" (default: from page 1 until the output limit)'),
      mode: { type: 'string', enum: ['text', 'images'], description: 'text (default), or images: each page in the range (at most 4) as a picture' },
    },
    required: ['path'],
    surface: 'host_read',
    prepare,
    present: hostCard('host_read_pdf', 'Read a PDF'),
    summary: (i) => `Read PDF ${i.path}`,
    detail: raw,
    async run(i, c) {
      const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(typeof i.pages === 'string' ? i.pages : '1-9999')
      if (!m) throw new Error('pages looks like "3" or "1-5"')
      const from = Number(m[1]), to = Number(m[2] ?? m[1])
      if (from < 1 || to < from) throw new Error('pages looks like "3" or "1-5"')
      const bytes = await exec(c).readBytes(str(i.path, 'path'), c.authorizedBy, mid(i))
      if (bytes.subarray(0, 1024).indexOf('%PDF-') < 0) throw new Error('Not a PDF')
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-pdf-'))
      try {
        if (i.mode === 'images') {
          if (c.can && !c.can('imageResults')) return `${i.path}: this model does not read images in tool results. Read the text: host_read_pdf without mode images.`
          const file = path.join(dir, 'in.pdf')
          fs.writeFileSync(file, bytes)
          let n = 0, pages = 0
          for (let p = from; p <= to && n < 4; p++, n++) {
            const out = path.join(dir, `${p}.png`)
            try { pages = (await renderPdfPage(file, p, out)).pages } catch (e) { if (n && /page/.test((e as Error).message)) break; throw e }
            c.attach?.([{ mediaType: 'image/png', dataBase64: fs.readFileSync(out).toString('base64') }])
          }
          return `${i.path} (${pages} pages): showing ${n} page image${n === 1 ? '' : 's'} from page ${from} (attached below)`
        }
        let x
        try { x = await extract('pdf', bytes) } catch (e) { throw e instanceof ExtractError ? new Error(e.message) : e }
        const total = x.pages ?? 0
        if (!x.text) return `${i.path} (${total} pages): no text layer; try mode "images"`
        const parts = x.text.split(/^--- page (\d+) ---$/m) // [pre, n, text, n, text, ...]
        const body: string[] = []
        let last = 0, chars = 0
        for (let k = 1; k < parts.length && chars < READ_CHARS; k += 2) { // whole pages up to the read budget
          const n = Number(parts[k])
          if (n < from || n > to) continue
          const t = `--- page ${n} ---${parts[k + 1]!.trimEnd()}`
          body.push(t); last = n; chars += t.length
        }
        if (!body.length) throw new Error(`This PDF has ${total} page${total === 1 ? '' : 's'}`)
        const more = last < Math.min(to, total) ? ` (output limit; continue with pages "${last + 1}-${Math.min(to, total)}")` : ''
        return `${i.path}: showing pages ${from}-${last} of ${total}${more}\n${cap(body.join('\n\n'), READ_CHARS * 2)}`
      } finally { fs.rmSync(dir, { recursive: true, force: true }) }
    },
  },
  {
    name: 'host_list_directory',
    description: "List a directory on a paired computer (see `machine`). Needs the owner's approval.",
    properties: { path: S('Directory path on that computer') },
    required: ['path'],
    surface: 'host_read',
    prepare,
    present: hostCard('host_list_directory', 'List a folder'),
    summary: (i) => `List ${i.path}`,
    detail: raw,
    async run(i, c) {
      return cap((await exec(c).ls(str(i.path, 'path'), c.authorizedBy, mid(i))).map((e) => `${e.type}\t${e.size}\t${e.name}`).join('\n') || '(empty)')
    },
  },
  {
    name: 'host_write_file',
    description: "Write (create or overwrite) a whole text file on a paired computer (see `machine`). Needs the owner's approval.",
    properties: { path: S('Path on that computer'), content: S('Full file contents') },
    required: ['path', 'content'],
    surface: 'host_write',
    gateWhenTainted: true, // asks after outside content this turn, or new outside sources since the chat last allowed Mac use (Skip does not waive)
    prepare,
    present: hostCard('host_write_file', 'Write a file'),
    summary: (i) => `Write ${i.path}`,
    detail: raw,
    // Same contract as routine_delete: the inverse is a tool the owner's Undo click or the model can run. The loop offers the button only
    // for calls that ran without a human approval card; an approved write is undone by the model calling host_undo_write with the id.
    undo: undoWrite,
    async run(i, c) {
      const content = str(i.content, 'content')
      const r = await exec(c).write(str(i.path, 'path'), content, c.authorizedBy, mid(i))
      const tail = r && r.undoId ? `\nUndo id: ${r.undoId} (host_undo_write puts the previous version back)` : r && r.note ? `\n(${r.note})` : ''
      return `Wrote ${content.length} characters to ${i.path}${tail}`
    },
  },
  {
    name: 'host_edit_file',
    description: "Change part of a text file on a paired computer (see `machine`): use this instead of rewriting the whole file with host_write_file. old must match exactly, including whitespace, and occur once unless replace_all. If the file may have changed since you read it, read it again first. Needs their approval; the result has an Undo id for host_undo_write.",
    properties: { path: S('Path on that computer'), ...EDIT_PROPS },
    required: ['path', 'old', 'new'],
    surface: 'host_write',
    gateWhenTainted: true, // asks after outside content this turn, or new outside sources since the chat last allowed Mac use (Skip does not waive)
    prepare,
    present: hostCard('host_edit_file', 'Edit a file'),
    summary: (i) => `Edit ${i.path}`,
    detail: raw,
    undo: undoWrite,
    async run(i, c) {
      const path = str(i.path, 'path')
      const bytes = await exec(c).readBytes(path, c.authorizedBy, mid(i))
      requireUtf8('host_edit_file', bytes)
      const r = replaceText('host_edit_file', bytes.toString('utf8'), str(i.old, 'old'), str(i.new, 'new'), i.replace_all === true)
      const w = await exec(c).write(path, r.text, c.authorizedBy, mid(i))
      const tail = w && w.undoId ? `\nUndo id: ${w.undoId} (host_undo_write puts the previous version back)` : w && w.note ? `\n(${w.note})` : ''
      return `Edited ${path}: ${r.n} replacement${r.n === 1 ? '' : 's'}${tail}`
    },
  },
  {
    name: 'host_undo_write',
    description: "Put back the file that a host_write_file or host_edit_file call replaced (or delete it if that call created it), using the Undo id from that call's result. Refuses if the file changed since. Needs their approval, like the write.",
    properties: { undoId: S('The Undo id from the host_write_file or host_edit_file result') },
    required: ['undoId'],
    surface: 'host_write',
    gateWhenTainted: true,
    prepare,
    present: hostCard('host_undo_write', 'Undo a file write'),
    summary: () => 'Undo a file write',
    detail: raw,
    async run(i, c) {
      const e = exec(c)
      if (!e.restore) throw new Error('This computer cannot undo file writes yet; update Tabs on it')
      return e.restore(str(i.undoId, 'undoId'), c.authorizedBy, mid(i))
    },
  },
  {
    name: 'host_session_start',
    description: "Start a persistent interactive terminal session (tmux) on a paired computer (see `machine`) for a program with no dedicated tool. Needs their approval. Not for a coding CLI; use Claude Code. Then host_session_send and host_session_read; stop with host_session_stop.",
    properties: { name: S('Session name: letters, digits, _ or -, up to 64'), command: S('Program to run in the session'), cwd: S('Working directory on that computer') },
    required: ['name', 'command'],
    surface: 'host_shell',
    gateWhenTainted: true, // asks after outside content this turn, or new outside sources since the chat last allowed Mac use (Skip does not waive)
    prepare,
    present: hostCard('host_session_start', 'Start a terminal session'),
    summary: (i) => `Start terminal session ${i.name}: ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: raw,
    async run(i, c) {
      const command = str(i.command, 'command')
      const cwd = typeof i.cwd === 'string' && i.cwd ? i.cwd : undefined
      const target = sessionTarget(i.name)
      const log = `/tmp/bh-tmux-${target}.log`
      const out = await tmux(c, startCmd(i.name, command, cwd, log), i)
      const pid = parsePid(out)
      const home = typeof i.deviceId === 'string' && c.ctx.bridge.machines.get(i.deviceId)?.home === true
      c.ctx.tasks.start(c.t.tAgentId, 'cli', `Terminal ${target}: ${command.slice(0, 80)}`, undefined, {
        handle: `tmux:${target}`, sessionId: c.t.tSessionId, homeAgentId: c.t.agent.id, pid, logPath: home ? log : undefined, cwd, where: 'host',
        // ponytail: only the home machine's pid is polled. A remote Mac's pid is a different machine, so kill(0) here would be the wrong process.
        watchPid: !!(home && pid),
      })
      return `Started session ${i.name}. Use host_session_read to see its screen.`
    },
  },
  {
    name: 'host_session_send',
    description: "Type into a terminal session on a paired computer (the one it started on). Needs their approval. 'input' is typed literally, then Enter is pressed unless enter=false. 'key' sends a tmux key name (Enter, Escape, C-c, Up, Down, Tab) without typing it; input may be empty if key is given. Interactive apps take time to respond: poll host_session_read afterwards.",
    properties: {
      name: S('Session name'),
      input: S('Text to type (may be empty if key is given)'),
      key: S('tmux key name such as Enter, Escape, C-c, Up, Down, Tab'),
      enter: { type: 'boolean', description: 'Press Enter after the input (default true)' },
    },
    required: ['name'],
    surface: 'host_shell',
    gateWhenTainted: true, // asks after outside content this turn, or new outside sources since the chat last allowed Mac use (Skip does not waive)
    prepare,
    present: hostCard('host_session_send', 'Type into a terminal session'),
    summary: (i) => `Send to terminal session ${i.name}`,
    detail: raw,
    async run(i, c) {
      await tmux(c, sendCmd(i.name, typeof i.input === 'string' ? i.input : '', typeof i.key === 'string' && i.key ? i.key : undefined, i.enter !== false), i)
      return 'Sent. Poll host_session_read to see the result.'
    },
  },
  {
    name: 'host_session_read',
    description: "Show the current screen (recent scrollback) of a terminal session on a paired computer (the one it started on). Needs their approval. Interactive apps take time to respond, so poll this after host_session_send.",
    properties: { name: S('Session name'), lines: { type: 'number', description: 'Lines of scrollback to include (default 100, max 2000)' } },
    required: ['name'],
    surface: 'host_read',
    gateWhenTainted: true, // asks after outside content this turn, or new outside sources since the chat last allowed Mac use (Skip does not waive)
    prepare,
    present: hostCard('host_session_read', 'Read a terminal session'),
    summary: (i) => `Read terminal session ${i.name}`,
    detail: raw,
    async run(i, c) {
      const lines = Math.min(2000, Math.max(1, Math.floor(optNum(i.lines) ?? 100)))
      return cap((await tmux(c, readCmd(i.name, lines), i)).trimEnd() || '(empty screen)')
    },
  },
  {
    name: 'host_session_stop',
    description: "Kill a terminal session on a paired computer (the one it started on). Needs their approval.",
    properties: { name: S('Session name') },
    required: ['name'],
    surface: 'host_shell',
    gateWhenTainted: true, // asks after outside content this turn, or new outside sources since the chat last allowed Mac use (Skip does not waive)
    prepare,
    present: hostCard('host_session_stop', 'Stop a terminal session'),
    summary: (i) => `Stop terminal session ${i.name}`,
    detail: raw,
    async run(i, c) {
      const target = sessionTarget(i.name)
      await tmux(c, stopCmd(i.name), i)
      c.ctx.tasks.finishHandle(`tmux:${target}`, 'cancelled', 'stopped', false)
      return `Stopped session ${i.name}`
    },
  },
]

for (const t of hostTools) t.properties = { ...t.properties, ...MACHINE_PROP }

/** Single-quote a value for a POSIX shell. */
export const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
const TMUX_CHECK = "command -v tmux >/dev/null || { echo 'tmux is not installed on this computer (install it with brew or apt)'; exit 127; }; "
/** Validated bare tmux session name (safe chars only); the bh- prefix keeps the Bot away from the owner's own sessions. */
export function sessionTarget(name: unknown): string {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error('"name" must be 1-64 characters of letters, digits, _ or -')
  return `bh-${name}`
}
export const startCmd = (name: unknown, command: string, cwd?: string, log?: string): string => {
  const n = sessionTarget(name)
  // With a log, the program runs in `sh -c` and its status goes to <log>.exit, so a session that ends by itself is told apart from a killed one.
  const run = log ? `rm -f ${q(`${log}.exit`)}; sh -c ${q(command)}; echo $? > ${q(`${log}.exit`)}` : command
  const base = `${TMUX_CHECK}tmux new-session -d -s ${q(n)} -x 200 -y 50${cwd ? ` -c ${q(cwd)}` : ''} ${q(run)}`
  if (!log) return base
  const t = q(`=${n}`), p = q(`=${n}:`)
  // pipe-pane writes the log; the pane pid is how we watch the process. Not a screen scrape.
  // Pane targets need the trailing colon on tmux 3.x; on failure kill only the session we just made.
  return `${base} && { tmux pipe-pane -t ${p} -o ${q(`cat >> ${log}`)} && tmux display-message -p -t ${p} '#{pane_pid}' || { tmux kill-session -t ${t}; exit 1; }; }`
}
export function sendCmd(name: unknown, input: string, key: string | undefined, enter: boolean): string {
  const n = sessionTarget(name)
  const t = q(`=${n}`), p = q(`=${n}:`)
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

async function tmux(c: ToolCtx, cmd: string, i: Record<string, unknown>): Promise<string> {
  const r = await exec(c).exec(cmd, { timeoutSec: 30, signal: c.signal, authorizedBy: c.authorizedBy, ...mid(i) })
  if (r.exitCode !== 0) throw new Error(`${(r.output || '').trim() || 'tmux failed'} [exit code: ${r.exitCode}]`)
  return r.output
}
