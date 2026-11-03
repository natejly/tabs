// Owner-facing copy shared by the desktop and the Chrome side panel. Self-contained (type imports only): clients/browser-extension/display.js is generated from this file (displayWeb.ts).
import type { Surface } from './index.js'

/** The one status text for a card that waits on the owner, on every surface. */
export const APPROVAL_WAITING = 'Waiting for you'

/** Prompt scaffolding the model sees and sometimes echoes: `<msg id=".."/>` and the <ambition>/<excerpts>/<where>/<viewing> blocks.
 *  Tags inside inline code or ``` fences are prose, never stripped. An unclosed block (still streaming) is dropped to the end only when its tag starts a line. */
export function stripInjected(s: string): string {
  const code: Array<[number, number]> = []
  for (const m of s.matchAll(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g)) code.push([m.index!, m.index! + m[0].length])
  const inCode = (i: number) => code.some(([a, b]) => i >= a && i < b)
  const msg = /<msg id="[^"]*"\s*\/?>/g
  let out = '', pos = 0
  const open = /<(ambition|excerpts|where|viewing)>/g
  for (let m = open.exec(s); m; m = open.exec(s)) {
    if (m.index < pos || inCode(m.index)) continue
    const close = s.indexOf(`</${m[1]}>`, m.index + m[0].length)
    const atLineStart = m.index === 0 || s[m.index - 1] === '\n'
    if (close < 0 && !atLineStart) continue
    out += s.slice(pos, m.index)
    pos = close < 0 ? s.length : close + m[1]!.length + 3
    open.lastIndex = pos
  }
  out += s.slice(pos)
  // msg ids outside code only; code ranges shift after the strip, so mask by re-scan
  const parts: string[] = []
  let last = 0
  for (const m of out.matchAll(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g)) { parts.push(out.slice(last, m.index!).replace(msg, ''), m[0]); last = m.index! + m[0].length }
  parts.push(out.slice(last).replace(msg, ''))
  const res = parts.join('')
  return res === s ? s : res.trim()
}

const trunc = (s: string, n = 60) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}
const str = (input: unknown, ...keys: string[]): string => {
  const o = (input ?? {}) as Record<string, unknown>
  for (const k of keys) if (typeof o[k] === 'string' && o[k]) return o[k] as string
  return ''
}

/** Compact past-tense label for one tool call, e.g. "Ran `ls -la`". Unknown tools read as words, never as the raw id. */
export function toolLabel(name: string, input: unknown): string {
  switch (name) {
    case 'box_shell': case 'host_shell': return `Ran \`${trunc(str(input, 'command'))}\``
    case 'box_read_file': case 'host_read_file': case 'host_read_pdf': return `Read ${str(input, 'path')}`.trim()
    case 'box_view_image': return `Looked at ${str(input, 'path')}`.trim()
    case 'box_list_directory': case 'host_list_directory': return `Listed ${str(input, 'path') || 'a directory'}`
    case 'box_write_file': case 'host_write_file': return `Wrote ${str(input, 'path')}`.trim()
    case 'host_session_start': return `Started terminal session ${str(input, 'name')}`
    case 'host_session_send': return `Typed into terminal session ${str(input, 'name')}`
    case 'host_session_read': return `Read terminal session ${str(input, 'name')}`
    case 'host_session_stop': return `Stopped terminal session ${str(input, 'name')}`
    case 'web_search': return `Searched the web for ${trunc(str(input, 'query'))}`.trim()
    case 'web_fetch': return `Fetched ${trunc(str(input, 'url'), 80)}`.trim()
    case 'memory_note': return 'Saved a memory'
    case 'memory_recall': return 'Searched memories'
    case 'memory_nap': return 'Compressed memories'
    case 'memory_zoom': return 'Opened a memory'
    case 'memory_forget': return 'Dropped a memory summary'
    case 'conversation_search': return 'Searched past conversations'
    case 'spawn_subagent': return 'Started a subagent'
    case 'write_document': return 'Wrote a document'
    case 'canvas_create': return 'Made a canvas'
    case 'canvas_edit': return 'Edited a canvas'
    case 'canvas_read': return 'Read a canvas'
    case 'canvas_list': return 'Listed canvases'
    case 'file_create': return 'Made a file'
    case 'file_edit': return 'Edited a file'
    case 'file_read': return 'Read a file'
    case 'file_list': return 'Listed files'
    case 'routine_create': return 'Created a routine'
    case 'routine_update': return 'Updated a routine'
    case 'routine_delete': return 'Deleted a routine'
    case 'routine_list': return 'Listed routines'
    case 'routine_report': return 'Reported to you'
    default: { const w = name.replace(/^claude_code\./, 'Claude Code ').replace(/[_.]+/g, ' ').trim(); return w ? w[0]!.toUpperCase() + w.slice(1) : name }
  }
}

/** Gate-class titles (server SURFACE_TITLES); a title equal to one of these is the generic default and may be made specific. */
const GENERIC = new Set([
  'Run a command on your local computer', 'Read files on your local computer', 'Write files on your local computer', "Run a command on Boathouse's computer",
  'Create or change a routine', 'Start a subagent', 'Send or share something outside Boathouse', 'Use a connected app', "Operate the Bot's screen", 'Act in your Chrome',
])

/** Per tool: [card title, what "remember" covers]. `{bot}` is the chat's Bot. */
const TOOLS: Record<string, [string, string]> = {
  box_shell: ["Run a command on {bot}'s computer", 'running commands'],
  box_write_file: ["Write a file on {bot}'s computer", 'writing files'],
  host_shell: ['Run a command on your computer', 'running commands'],
  host_read_file: ['Read a file on your computer', 'reading files'],
  host_read_pdf: ['Read a PDF on your computer', 'reading files'],
  host_list_directory: ['List a folder on your computer', 'listing folders'],
  host_write_file: ['Write a file on your computer', 'writing files'],
  host_session_start: ['Start a terminal session on your computer', 'terminal sessions'],
  host_session_send: ['Type into a terminal session on your computer', 'terminal sessions'],
  host_session_read: ['Read a terminal session on your computer', 'reading terminal sessions'],
  host_session_stop: ['Stop a terminal session on your computer', 'terminal sessions'],
  routine_create: ['Create a routine', 'changing routines'],
  routine_update: ['Change a routine', 'changing routines'],
  routine_delete: ['Delete a routine', 'changing routines'],
  spawn_subagent: ['Start a subagent', 'starting subagents'],
  task: ['Start a subagent', 'starting subagents'],
}

/** Card title by what will actually happen, not the gate class. A title a tool or plugin chose itself is kept. `bot` is the chat's Bot name. */
export function approvalTitle(a: { title: string; toolName?: string; surface?: Surface | string }, bot: string): string {
  const who = bot || 'the Bot'
  const q = a.title.endsWith('?') ? '?' : '' // server present.ts makes every card title a question
  const base = q ? a.title.slice(0, -1) : a.title
  if (!GENERIC.has(base)) return a.title
  const t = a.toolName && Object.hasOwn(TOOLS, a.toolName) ? TOOLS[a.toolName]![0] : base
  return t.replace('{bot}', who).replace("Boathouse's computer", `${who}'s computer`) + q
}

/** "Remembers writing files for this chat only": what "Allow in this chat" covers, in words. `scope` is the server label ("Bash: git status*"). */
export function chatScopeHint(a: { toolName?: string; chatScope?: string }): string {
  const known = a.toolName && Object.hasOwn(TOOLS, a.toolName) ? TOOLS[a.toolName]![1] : ''
  const pattern = /^[^:]+: (.+)$/.exec(a.chatScope ?? '')?.[1]
  const what = pattern ? `\`${pattern}\` commands` : known || (a.chatScope ?? 'this').replace(/^claude_code\./, 'Claude Code ').replace(/_/g, ' ')
  return `Remembers ${what} for this chat only`
}

/** Hover text for "Always allow (all chats)": the grant is per Bot, every chat. */
export function grantHint(a: { toolName?: string }, bot: string): string {
  const what = a.toolName && Object.hasOwn(TOOLS, a.toolName) ? TOOLS[a.toolName]![1] : a.toolName ? toolLabel(a.toolName, {}).toLowerCase() : 'this'
  return `Stops asking before ${what}, in every chat with ${bot || 'this Bot'}`
}

export const APPROVAL_ALWAYS_LABEL = 'Always allow (all chats)'
export const APPROVAL_CHAT_LABEL = 'Allow in this chat'
