import { presentShell } from './present.js'
import { FETCHES_OUTSIDE, isDestructive } from '../../destructive.js'
import { backgroundLaunch, parsePid, shellJobKind } from '../../jobs.js'
import { redactSecrets } from '../../redact.js'
import { cap, errMsg } from '../../util.js'
import { optNum, S, SHELL_FG_MAX_SEC, str, type ToolDef } from '../../tools/types.js'
import { controlFor } from './control.js'
import { ComputerOff } from './off.js'
import { EDIT_PROPS, replaceText, requireUtf8 } from '../../tools/edit.js'
import { CUT_FILE, LINE_PROPS, READ_LESS, readRaw, refuseCutCopy } from '../../tools/range.js'

const fmt = (output: string, exitCode: number | null) => `${output.trim() ? output : '(no output)'}\n[exit code: ${exitCode ?? 'unknown'}]`

const SHOW_LOG = 'LOG=/tmp/box-shell.log'
/** `show`: opens the terminal window ('Bot shell') that follows the log, unless one is open. Runs as a command of its own: Stop ends all that a command started, and the owner still wants to read what it printed. */
const SHOW_WINDOW = `${SHOW_LOG}; : >>"$LOG"
pgrep -r R,S,D -u box -f '[t]ail -n 200 -F /tmp/box-shell.log' >/dev/null || (DISPLAY=:1 setsid nohup sh -c 'command -v lxterminal >/dev/null && exec lxterminal --no-remote -t "Bot shell" -e tail -n 200 -F "$1" || exec xterm -T "Bot shell" -fa Monospace -fs 10 -bg "#1e1e1e" -fg "#dddddd" -e tail -n 200 -F "$1"' sh "$LOG" >/dev/null 2>&1 &)`

/** `show`: run `command` with its output also tee'd into the log that window follows. The command travels base64-encoded (no quoting bugs); the exit code is bash's own (pipefail). */
export function showWrap(command: string): string {
  const b64 = Buffer.from(command).toString('base64')
  return [
    SHOW_LOG,
    `C=$(printf %s '${b64}' | base64 -d)`,
    'printf \'\\n$ %s\\n\' "$(printf %s "$C" | head -n1)" >>"$LOG"',
    'set -o pipefail; bash -c "$C" 2>&1 | tee -a "$LOG"',
  ].join('\n')
}

const OWNER_HAS_IT = 'The owner is controlling the screen right now, so your computer is paused. Stop and wait; try again in a moment.'

const SHELL_BASE = 'Run a bash command in your own computer (a Linux container with persistent /home/box): scripting, installs, builds, experiments. Returns stdout/stderr and the exit code. Long jobs: background=true returns a task id at once and messages you at the end; a foreground command is stopped after at most 9 minutes.'
const SHELL_BROWSING = " To browse, use the `computer` tool (its Chromium is on the visible screen), never headless Chromium. A browser you script opens on that screen: use `chromium` (Puppeteer and CHROME_PATH point at it); in Playwright pass headless: false."
/** box_shell for models that have no `computer` tool: the browsing sentences are left out. */
export const shellWithoutComputer = (t: ToolDef): ToolDef => (t.name === 'box_shell' ? { ...t, description: SHELL_BASE } : t)

/** ponytail: substring heuristic, a renamed binary or script file slips past; upgrade to destructive.parse argv matching if the ceiling bites. */
/** The screen's input tools: from the Bot's shell they drive the same X display the `computer` tool gates (the display has no auth), so after untrusted content they ask like the tool does. */
export const DRIVES_SCREEN = /\b(xdotool|xte|xvfb-run|vncdo|vncdotool|x11vnc|xinput|xsendevent|xclip|xsel|wmctrl|xprop|xwininfo|gtk-launch|[Aa]tspi|pyatspi|at-spi|gi\.repository|box-a11y|box-ax|ydotool|xdg-open|dbus-send)\b/
const EGRESS = /\b(curl|wget|nc|ncat|ssh|scp|rsync)\b|git\s+push|\/dev\/tcp|urllib|requests\.(post|put)|fetch\(/

export const boxTools: ToolDef[] = [
  {
    name: 'box_shell',
    description: SHELL_BASE + SHELL_BROWSING,
    properties: {
      command: S('Command (run with bash -lc)'),
      description: S("Short plain reason shown to the owner, e.g. 'List files to find the settings code'"),
      timeoutSec: { type: 'number', description: 'Timeout in seconds (default 120)' },
      background: { type: 'boolean', description: 'Return a task id at once' },
      show: { type: 'boolean', description: 'Also show it live in the Terminal window on your screen, so the owner can watch (foreground only)' },
    },
    required: ['command'],
    surface: 'box_shell',
    autoVet: true, // Auto vets the Bot's shell even when it would run unasked (box_write_file shares the surface but is vetted by path)
    outboundWhenTainted: true, // after untrusted content, a command that can carry data out asks (Skip does not waive)
    taintGate: (i) => EGRESS.test(String(i.command ?? '')) || DRIVES_SCREEN.test(String(i.command ?? '')),
    vault: {},
    present: (ctx, i, o) => presentShell(`Run a command on ${o.agent.name}'s computer?`)(ctx, i, o),
    destructive: (i) => isDestructive(String(i.command ?? '')),
    summary: (i) => `$ ${String(i.command).split('\n')[0].slice(0, 200)}`,
    detail: (i) => String(i.command),
    async run(i, c) {
      const command = str(i.command, 'command')
      const timeoutSec = optNum(i.timeoutSec)
      if (i.show === true && c.vaultAllows) throw new Error('Saved secrets cannot be used with show: the command and its output would appear on the screen. Run it without show')
      if (FETCHES_OUTSIDE.test(command)) (c.turn.tainted = true, c.turn.sources.add('computer'), c.turn.chat?.add('computer')) // its output is outside content
      // Same check as the `computer` tool. Code-mode calls come through this run() too, so they are refused as well.
      if (controlFor(c.ctx).blocksBot(c.t.agent.id)) return OWNER_HAS_IT
      const bind = () => ({ sessionId: c.t.tSessionId, where: 'box' as const, boxAgentId: c.t.agent.id, homeAgentId: c.t.agent.id, sources: [...c.turn.sources] })
      const title = () => redactSecrets(c.ctx.vault?.scrubAll?.(command) ?? command).slice(0, 80) // hidden before the cut
      if (i.background === true) {
        if ((await c.ctx.slots.get('sandbox', { agent: c.t.agent }).state(c.t.agent.id)) !== 'running') throw new ComputerOff() // the job runs after this call returns, past the card
        if (c.vaultAllows) throw new Error('Saved secrets cannot be used in a background command; run it in the foreground')
        const { task } = c.ctx.tasks.start(c.t.tAgentId, shellJobKind(command), title(), undefined, bind())
        const launched = backgroundLaunch(task.id, command, timeoutSec ?? 3600)
        const box = c.ctx.slots.get('sandbox', { agent: c.t.agent })
        c.ctx.tasks.attach(task.id, { logPath: launched.log, watchPid: true })
        box
          .exec(c.t.agent.id, launched.cmd, { timeoutSec: Math.min(timeoutSec ?? 30, 60) }) // no signal: cut off here, the command could be running with no pid to stop it by
          .then((r) => {
            const pid = parsePid(r.output)
            if (!pid) {
              c.ctx.tasks.finish(task.id, r.exitCode === 0 ? 'done' : 'failed', cap(fmt(r.output, r.exitCode), 20_000))
              return
            }
            c.ctx.tasks.attach(task.id, { pid, logPath: launched.log, where: 'box', boxAgentId: c.t.agent.id, watchPid: true })
          })
          .catch((e) => c.ctx.tasks.finish(task.id, 'failed', errMsg(e)))
        return `Started background task ${task.id}. You will get a message when it finishes.`
      }
      const box = c.ctx.slots.get('sandbox', { agent: c.t.agent })
      if (i.show === true) {
        await box.exec(c.t.agent.id, SHOW_WINDOW, { timeoutSec: 10, signal: c.signal })
        c.signal.throwIfAborted() // stopped while the window opened
      }
      const r = await box.exec(c.t.agent.id, i.show === true ? showWrap(command) : command, {
        timeoutSec: timeoutSec === undefined ? undefined : Math.min(timeoutSec, SHELL_FG_MAX_SEC), signal: c.signal, onChunk: c.tail,
        // The card already says it was stopped. From here it is a job being stopped: listed, the owner told once, and tried again until it is gone. A saved secret stays out of the title.
        onStopFailed: (job) => void c.ctx.tasks.cancel(c.ctx.tasks.start(c.t.tAgentId, shellJobKind(command), c.vaultAllows ? 'a command with a saved secret' : title(), undefined, { ...bind(), ...job, watchPid: true, stoppingAt: Date.now() }).task.id),
      })
      return fmt(r.output, r.exitCode)
    },
  },
  {
    name: 'box_read_file',
    noCut: READ_LESS,
    description: 'Read a text file from your own computer. from/to (1-based lines) read part of it.',
    properties: { path: S('Absolute path, or relative to /home/box'), ...LINE_PROPS },
    required: ['path'],
    strictLast: true,
    summary: (i) => `Read ${i.path}`,
    run: async (i, c) => readRaw('box_read_file', await c.ctx.slots.get('sandbox', { agent: c.t.agent }).readFile(c.t.agent.id, str(i.path, 'path'), { signal: c.signal }), i),
  },
  {
    name: 'box_view_image',
    description: 'Look at an image file on your own computer (a rendered slide, chart, screenshot). Use it to check your own visual work.',
    properties: { path: S('Absolute path, or relative to /home/box (.png, .jpg or .jpeg, up to 5 MB)') },
    required: ['path'],
    summary: (i) => `View ${i.path}`,
    async run(i, c) {
      const path = str(i.path, 'path')
      const mediaType = /\.png$/i.test(path) ? 'image/png' : /\.jpe?g$/i.test(path) ? 'image/jpeg' : undefined
      if (!mediaType) throw new Error('Only .png, .jpg and .jpeg files can be viewed')
      if (!c.attach) throw new Error('Images cannot be shown in this context')
      const box = c.ctx.slots.get('sandbox', { agent: c.t.agent })
      if (!box.copyOut) throw new Error('This sandbox cannot read images')
      const buf = await box.copyOut(c.t.agent.id, path, { maxBytes: 5 * 1024 * 1024, signal: c.signal })
      const magic = mediaType === 'image/png' ? [0x89, 0x50, 0x4e, 0x47] : [0xff, 0xd8, 0xff]
      if (!magic.every((b, k) => buf[k] === b)) throw new Error(`${path} is not a real ${mediaType === 'image/png' ? 'PNG' : 'JPEG'} image`)
      c.attach([{ mediaType, dataBase64: buf.toString('base64') }])
      return `Showing ${path}`
    },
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
      refuseCutCopy('box_write_file', content)
      await c.ctx.slots.get('sandbox', { agent: c.t.agent }).writeFile(c.t.agent.id, str(i.path, 'path'), content, { signal: c.signal })
      return `Wrote ${content.length} characters to ${i.path}`
    },
  },
  {
    name: 'box_edit_file',
    description: 'Change part of a file on your own computer instead of rewriting it with box_write_file. old must match exactly, whitespace included, and occur once unless replace_all.',
    properties: { path: S('Absolute path, or relative to /home/box'), ...EDIT_PROPS },
    required: ['path', 'old', 'new'],
    strictLast: true,
    surface: 'box_shell',
    summary: (i) => `Edit ${i.path}`,
    detail: (i) => `${i.path}\n\n- ${String(i.old).slice(0, 2000)}\n+ ${String(i.new).slice(0, 2000)}`,
    async run(i, c) {
      const path = str(i.path, 'path')
      const box = c.ctx.slots.get('sandbox', { agent: c.t.agent })
      const text = await box.readFile(c.t.agent.id, path, { signal: c.signal })
      if (CUT_FILE.test(text)) throw new Error('box_edit_file failed because the file is too large to edit safely. Use box_shell (sed, python).')
      requireUtf8('box_edit_file', text)
      const r = replaceText('box_edit_file', text, str(i.old, 'old'), str(i.new, 'new'), i.replace_all === true)
      await box.writeFile(c.t.agent.id, path, r.text, { signal: c.signal })
      return `Edited ${path}: ${r.n} replacement${r.n === 1 ? '' : 's'}`
    },
  },
  {
    name: 'box_list_directory',
    description: 'List a directory on your own computer (ls -la).',
    properties: { path: S('Directory path') },
    required: ['path'],
    summary: (i) => `List ${i.path}`,
    run: async (i, c) => cap(await c.ctx.slots.get('sandbox', { agent: c.t.agent }).list(c.t.agent.id, str(i.path, 'path'), { signal: c.signal })),
  },
]
