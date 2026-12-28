// Owner-facing copy shared by the desktop and the Chrome side panel. Self-contained (type imports only): clients/browser-extension/display.js is generated from this file (displayWeb.ts).
import type { Surface } from './index.js'

/** A translatable message from the server or the protocol: `id` is the English template (the catalog key, `{name}` placeholders), `args` fill it.
 *  Clients translate with their catalog; `fillMsg` is the English text (what older clients and logs show). */
export interface Msg { id: string; args?: Record<string, string | number> }
export const msgOf = (id: string, args?: Record<string, string | number>): Msg => (args ? { id, args } : { id })
export const fillMsg = (m: Msg): string => (m.args ? m.id.replace(/\{([A-Za-z0-9_]+)\}/g, (x, k: string) => (k in m.args! ? String(m.args![k]) : x)) : m.id)

/** The one status text for a card that waits on the owner, on every surface. */
export const APPROVAL_WAITING = 'Needs you'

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

/** Strip anything secret-looking from text shown or sent to a cheap model. */
const SECRET_TEXT: [RegExp, string][] = [
  [/\{\{vault:[^}]*\}\}/g, '[secret]'],
  [/\bBearer\s+[\w.~+/=-]+/gi, 'Bearer [hidden]'],
  [/\b(?:sk|pk|rk|ghp|gho|ghs|xox[abprs]|AKIA|AIza)[-_A-Za-z0-9]{12,}/g, '[hidden]'],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1[hidden]@'], // url credentials
  [/\b([\w-]*(?:password|passwd|token|secret|api[_-]?key|auth)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&"',;]+)/gi, '$1[hidden]'],
  [/(--(?:password|passwd|token|api-?key|secret)\s+)(?!-)("[^"]*"|'[^']*'|\S+)/gi, '$1[hidden]'], // flag form; the space form is never prose
]
// Long opaque strings are hidden, but a path is not one: a rooted path ("/", "~/", "./", "../" after whitespace, a quote, "=" or a bracket) with a folder below its first segment, and a file name with an extension, are kept whole, however long a folder, UUID or file name in them is.
// A lone "/token" (no second slash, no extension) stays subject to the check, so a base64 secret that happens to start with "/" is still hidden.
const FILE_EXT = '(?:docx?|xlsx?|pptx?|pdf|csv|tsv|txt|md|json|ya?ml|html?|xml|png|jpe?g|gif|webp|svg|zip|tar|gz|tgz|mp[34]|wav|mov|py|js|ts|tsx|jsx|sh|rtf|odt|ods|odp|key|numbers|pages)'
const OPAQUE = /\b[A-Za-z0-9+/_-]{32,}={0,2}/g
const ROOTED = /^(?:~|\.{1,2})?\//
const HAS_EXT = new RegExp(`\\.${FILE_EXT}$`, 'i')
// path token | long file name with an extension | any other long token
const KEEP = new RegExp(`(?<![\\w/.~:-])(?:~|\\.{1,2})?\\/[^\\s"'\`;&|)<>,]*|\\b[A-Za-z0-9_/-]{32,}(?:\\.[A-Za-z0-9_-]+)*\\.${FILE_EXT}\\b|\\b[A-Za-z0-9+/_-]{32,}={0,2}`, 'gi')
// What stays of a long token that is not a path: lowercase words joined by "/" with every segment short.
const opaque = (m: string): string => (m.includes('/') && /^[a-z/_-]+$/.test(m) && m.split('/').every((p) => p.length < 32) ? m : '[hidden]')
const keepOrHide = (m: string): string => (ROOTED.test(m) ? (m.split('/').length > 2 || HAS_EXT.test(m) ? m : m.replace(OPAQUE, opaque)) : HAS_EXT.test(m) ? m : m.replace(OPAQUE, opaque))
export const scrubSecrets = (s: string): string => SECRET_TEXT.reduce((t, [re, to]) => t.replace(re, to as string), s).replace(KEEP, keepOrHide)

const host = (u: string): string | undefined => {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) && x.hostname ? x.hostname.replace(/^www\./, '') : undefined } catch { return undefined }
}

/** Plain-language step per tool family, first match wins: [name, doing (live line), done (transcript line)]. Owner terms, never ids or args. */
const STEPS: [RegExp, string, string][] = [
  [/^(calendar|gcal|cal)_.*(create|update|delete|rsvp|respond|insert|patch|move|add|remove)/, 'Updating your calendar', 'Updated your calendar'],
  [/^(calendar|gcal|cal)_/, 'Reading your calendar', 'Read your calendar'],
  [/^(gmail|mail|email)_.*send$|^(send_email|queue_mail)$/, 'Sending an email', 'Sent an email'],
  [/^messages_send$|^slack_post_message$/, 'Sending a message', 'Sent a message'],
  [/^gmail_draft$/, 'Writing an email', 'Wrote an email'],
  [/^gmail_modify$/, 'Updating your email', 'Updated your email'],
  [/^(gmail|mail|email)_|^read_inbox$/, 'Reading your email', 'Read your email'],
  [/^messages_/, 'Reading your messages', 'Read your messages'],
  [/^(docs_(create|append)|sheets_(write|create)|write_document)$/, 'Writing a document', 'Wrote a document'],
  [/^(docs|sheets|drive|document)_|^search_docs$/, 'Reading your documents', 'Read your documents'],
  [/^tasks_.*(create|update|complete)/, 'Updating your tasks', 'Updated your tasks'],
  [/^tasks_/, 'Reading your tasks', 'Read your tasks'],
  [/^contacts_/, 'Looking up a contact', 'Looked up a contact'],
  [/^meeting_/, 'Reading your meetings', 'Read your meetings'],
  [/^canvas_delete$/, 'Deleting a canvas', 'Deleted a canvas'],
  [/^canvas_(create|edit|style)/, 'Updating a canvas', 'Updated a canvas'],
  [/^canvas_/, 'Reading a canvas', 'Read a canvas'],
  [/^deck_/, 'Building a deck', 'Built a deck'],
  [/^ui_(read|list|components)/, 'Looking at the interface', 'Looked at the interface'],
  [/^ui_/, 'Updating the interface', 'Updated the interface'],
  [/^export_pdf$/, 'Exporting a PDF', 'Exported a PDF'],
  [/^share_page$/, 'Sharing a page', 'Shared a page'],
  [/^file_delete$/, 'Deleting a file', 'Deleted a file'],
  [/^file_move$/, 'Moving a file', 'Moved a file'],
  [/^(file_(create)|write|write_file|(box|host)_write_file)$/i, 'Writing a file', 'Wrote a file'],
  [/^(file_edit|box_edit_file|host_edit_file|edit|multiedit|edit_file|notebookedit)$/i, 'Editing a file', 'Edited a file'],
  [/^(file_(search|list)|grep|glob|search|(box|host)_list_directory)$/i, 'Finding files', 'Found files'],
  [/^(read|read_file|file_read|(box|host)_read_file|host_read_pdf|output_read|attachment_read|document_read)$/i, 'Reading a file', 'Read a file'],
  [/^box_view_image$/, 'Looking at an image', 'Looked at an image'],
  [/^memory_(note|nap|forget)$/, 'Updating memory', 'Updated memory'],
  [/^memory_|^ctx_|^ctxtree_/, 'Checking memory', 'Checked memory'],
  [/^conversation_search$/, 'Searching past conversations', 'Searched past conversations'],
  [/^conversation_read$/, 'Reading a past conversation', 'Read a past conversation'],
  [/^vault_/, 'Making a secure request', 'Made a secure request'],
  [/^message_bot$/, 'Messaging another Bot', 'Messaged another Bot'],
  [/^(ask_bot|spawn_subagent|run_in_background)$|^task$/i, 'Asking a helper', 'Asked a helper'],
  [/^ask_owner$/, 'Asking you a question', 'Asked you a question'],
  [/^code_status$/, 'Checking on a coding session', 'Checked on a coding session'],
  [/^code$/, 'Working with a coding session', 'Worked with a coding session'],
  [/^claude_code[._]wait$/, 'Waiting on Claude Code', 'Waited on Claude Code'],
  [/^claude_code[._](status|logs)$/, 'Checking on Claude Code', 'Checked on Claude Code'],
  [/^claude_code[._](stop|interrupt)$/, 'Stopping Claude Code', 'Stopped Claude Code'],
  [/^claude_code[._]merge$/, "Merging Claude Code's changes", "Merged Claude Code's changes"],
  [/^claude_code[._](start|resume)$/, 'Starting Claude Code', 'Started Claude Code'],
  [/^claude_code[._]?(Bash)$/, 'Running a command', 'Ran a command'],
  [/^claude_code/, 'Working with Claude Code', 'Worked with Claude Code'],
  [/^voice_/, 'Talking with you', 'Talked with you'],
  [/^(bash|shell)$|_shell$|_session_/i, 'Running a command', 'Ran a command'],
  [/^(computer|agent_desktop)$/, 'Using the computer', 'Used the computer'],
  [/^(browser_|boathouse_browser$)/, 'Using the browser', 'Used the browser'],
  [/^(web_search|websearch)$/i, 'Searching the web', 'Searched the web'],
  [/^(web_fetch|webfetch)$/i, 'Reading a page', 'Read a page'],
  [/^routine_list$/, 'Checking your routines', 'Checked your routines'],
  [/^routine_delete$/, 'Removing a routine', 'Removed a routine'],
  [/^routine_report$/, 'Reporting back', 'Reported back'],
  [/^routine_restore$/, 'Restoring a routine', 'Restored a routine'],
  [/^routine_/, 'Setting up a routine', 'Set up a routine'],
  [/^reply_to$/, 'Replying to a message', 'Replied to a message'],
  [/^react$/, 'Considering a reaction', 'Considered a reaction'], // true either way: the Bot may find that words are owed instead
  [/^request_handoff$/, 'Asking you to take over', 'Asked you to take over'],
  [/^(log_capability_gap|improvement_ideas)$/, 'Noting an improvement idea', 'Noted an improvement idea'],
  [/^schedule_reminder$/, 'Setting a reminder', 'Set a reminder'],
  [/^(todo_|submit_plan$|ambition_plan$|outcome_|todowrite$)/i, 'Planning', 'Planned'],
  [/^(skill_|propose_bot_profile$|profile_replace$)/, 'Updating a Bot setting', 'Updated a Bot setting'],
  [/^read_app_settings$/, 'Checking settings', 'Checked settings'],
  [/^tool_search_tool_bm25$/, 'Looking for a tool', 'Looked for a tool'],
]

/** Plain step for a tool, from its name and SAFE args only (a web_fetch host). Never query text, message bodies, recipients, titles, commands or typed text. null = unknown tool. */
export function stepPhrase(name: string, input?: unknown): { doing: string; done: string } | null {
  if (/^(web_fetch|webfetch)$/i.test(name)) { const h = host(str(input, 'url')); if (h) return { doing: `Reading ${h}`, done: `Read ${h}` } }
  const r = STEPS.find(([re]) => re.test(name))
  return r ? { doing: r[1], done: r[2] } : null
}

/** An id as words: "some_new_tool" -> "Some new tool"; "claude_code.x" -> "Claude Code x". */
const worded = (name: string): string => { const mcp = mcpToolLabel(name); if (mcp) return mcp; const w = name.replace(/^claude_code\./, 'Claude Code ').replace(/[_.]+/g, ' ').trim(); return w ? w[0]!.toUpperCase() + w.slice(1) : name }

const known = (name: string, input: unknown): string | undefined => {
  const q = (...k: string[]) => trunc(scrubSecrets(str(input, ...k)))
  switch (name) {
    case 'box_shell': case 'host_shell': return `Ran \`${q('command')}\``
    case 'box_read_file': case 'host_read_file': case 'host_read_pdf': return `Read ${str(input, 'path')}`.trim()
    case 'box_view_image': return `Looked at ${str(input, 'path')}`.trim()
    case 'box_list_directory': case 'host_list_directory': return `Listed ${str(input, 'path') || 'a directory'}`
    case 'box_write_file': case 'host_write_file': return `Wrote ${str(input, 'path')}`.trim()
    case 'box_edit_file': case 'host_edit_file': return `Edited ${str(input, 'path')}`.trim()
    case 'host_undo_write': return 'Undid a file write'
    case 'job_status': return str(input, 'id') ? 'Checked a background job' : 'Listed background jobs'
    case 'job_stop': return 'Stopped a background job'
    case 'host_session_start': return `Started terminal session ${str(input, 'name')}`
    case 'host_session_send': return `Typed into terminal session ${str(input, 'name')}`
    case 'host_session_read': return `Read terminal session ${str(input, 'name')}`
    case 'host_session_stop': return `Stopped terminal session ${str(input, 'name')}`
    case 'web_search': return `Searched the web for ${q('query')}`.trim()
    case 'web_fetch': return `Fetched ${trunc(scrubSecrets(str(input, 'url').replace(/[?#].*$/, '')), 80)}`.trim() // query and fragment carry tokens
    case 'memory_note': return 'Saved a memory'
    case 'memory_recall': return 'Searched memories'
    case 'memory_nap': return 'Compressed memories'
    case 'memory_zoom': return 'Opened a memory'
    case 'memory_forget': return 'Dropped a memory summary'
    case 'conversation_search': return 'Searched past conversations'
    case 'spawn_subagent': return 'Started a helper'
    case 'write_document': return 'Wrote a document'
    case 'canvas_create': return 'Made a canvas'
    case 'canvas_edit': return 'Edited a canvas'
    case 'canvas_read': return 'Read a canvas'
    case 'canvas_list': return 'Listed canvases'
    case 'canvas_delete': return 'Deleted a canvas'
    case 'file_create': return 'Made a file'
    case 'file_edit': return 'Edited a file'
    case 'file_read': return 'Read a file'
    case 'file_list': return 'Listed files'
    case 'routine_create': return 'Created a routine'
    case 'routine_update': return 'Updated a routine'
    case 'routine_delete': return 'Deleted a routine'
    case 'routine_list': return 'Listed routines'
    case 'routine_report': return 'Reported to you'
  }
}

/** Tabs' own coding-session tools (the per-session MCP host, server `boathouse`): plain verbs, not the tool id. */
const SESSION_TOOLS: Record<string, string> = { delegate_task: 'Start a helper', task_status: 'Check helpers', task_send: 'Message a helper', task_cancel: 'Stop a helper', list_engines: 'List coding engines' }

/** An MCP tool name as people say it: `mcp__boathouse__delegate_task` is "Start a helper", `mcp__github__create_issue` is "Create issue (github)". undefined when `name` is not an MCP tool. */
export function mcpToolLabel(name: string): string | undefined {
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  if (!m) return undefined
  const server = m[1]!, tool = m[2]!
  if (server === 'boathouse') {
    if (Object.hasOwn(SESSION_TOOLS, tool)) return SESSION_TOOLS[tool]
    if (/^(browser_|boathouse_browser$)/.test(tool)) return 'Use the browser'
  }
  return `${worded(tool)} (${server.replace(/[_-]+/g, ' ')})`
}

/** A call that has not run (waiting, denied, stopped), named without claiming it did: "Run a command", "Send an email", never "Ran" or "Sent". */
export function toolNoun(name: string): string {
  if (/_shell$|^(Bash|shell)$/i.test(name)) return 'Run'
  return toolAction(name) ?? mcpToolLabel(name) ?? worded(name)
}

/** Compact past-tense label for one tool call, e.g. "Ran `ls -la`". Unmapped tools read as words, never as the raw id. */
export function toolLabel(name: string, input: unknown): string {
  return known(name, input) ?? mcpToolLabel(name) ?? stepPhrase(name, input)?.done ?? worded(name)
}

/** Gate-class titles (server SURFACE_TITLES); a title equal to one of these is the generic default and may be made specific. */
const GENERIC = new Set([
  'Run a command on your local computer', 'Read files on your local computer', 'Write files on your local computer', "Run a command on Tabs's computer",
  'Create or change a routine', 'Start a subagent', 'Start a helper', 'Send or share something outside Tabs', 'Use a connected app', "Operate the Bot's screen", 'Act in your Chrome', 'Use the Tabs browser',
  "Run a command on Boathouse's computer", 'Send or share something outside Boathouse', 'Use the Boathouse browser', // cards stored before the rename
])

/** Per tool: [card title, what "remember" covers]. `{bot}` is the chat's Bot. */
const TOOLS: Record<string, [string, string]> = {
  box_shell: ["Run a command on {bot}'s computer", 'running commands on its computer'],
  box_write_file: ["Write a file on {bot}'s computer", 'writing files'],
  box_edit_file: ["Edit a file on {bot}'s computer", 'editing files'],
  job_stop: ["Stop a background job on {bot}'s computer", 'stopping background jobs'],
  host_shell: ['Run a command on your computer', 'running commands on your computer'],
  host_read_file: ['Read a file on your computer', 'reading files'],
  host_read_pdf: ['Read a PDF on your computer', 'reading PDFs'],
  host_list_directory: ['List a folder on your computer', 'listing folders'],
  host_write_file: ['Write a file on your computer', 'writing files'],
  host_edit_file: ['Edit a file on your computer', 'editing files'],
  host_undo_write: ['Undo a file write on your computer', 'undoing file writes'],
  host_session_start: ['Start a terminal session on your computer', 'starting terminal sessions'],
  host_session_send: ['Type into a terminal session on your computer', 'typing into terminal sessions'],
  host_session_read: ['Read a terminal session on your computer', 'reading terminal sessions'],
  host_session_stop: ['Stop a terminal session on your computer', 'stopping terminal sessions'],
  routine_create: ['Create a routine', 'creating routines'],
  routine_update: ['Change a routine', 'changing routines'],
  routine_delete: ['Delete a routine', 'deleting routines'],
  spawn_subagent: ['Start a helper', 'starting helpers'],
  task: ['Start a helper', 'starting helpers'],
  code: ['Start or steer a coding session on your computer', 'working with coding sessions'],
  claude_code_start: ['Start a Claude Code session on your computer', 'starting Claude Code sessions'],
  claude_code_steer: ['Send a message to a Claude Code session', 'messaging Claude Code sessions'],
  claude_code_resume: ['Continue a Claude Code session', 'continuing Claude Code sessions'],
  claude_code_merge: ['Run checks and merge a Claude Code session', 'merging Claude Code sessions'],
}

/** Card title by what will actually happen, not the gate class. A title a tool or plugin chose itself is kept. `bot` is the chat's Bot name. */
/** "Claude Code: Write" / "Codex (subagent "x"): Bash (merge: ...)": an engine's own card heading, split into who asks and what it is. */
export function splitEngineTitle(title: string): { who: string; rest: string } | null {
  const m = /^(Claude Code|Codex|Cursor|OpenCode|Other agent)(?: \([^)]*\))?: (.+)$/.exec(title)
  return m ? { who: m[1]!, rest: m[2]! } : null
}

/** EnterWorktree / ExitWorktree are tool names, not acts: "Create worktree greeting", "Leave worktree". The name sits in the card's command text ("Create worktree greeting and work there"). */
function worktreeAct(rest: string, detail?: string): string | undefined {
  if (/^EnterWorktree\b/.test(rest)) {
    const create = /Create worktree (\S+) and work there/.exec(detail ?? '')?.[1]
    const path = /Work in the existing worktree (\S+)/.exec(detail ?? '')?.[1]
    return create ? `Create worktree ${create}` : path ? `Use worktree ${path.split('/').filter(Boolean).pop() ?? path}` : 'Create a worktree'
  }
  if (/^ExitWorktree\b/.test(rest)) return /remove/i.test(detail ?? '') ? 'Leave and remove the worktree' : 'Leave the worktree'
  return undefined
}

/** A tool name that stands for an act reads as the act wherever the card prints it (the summary line, the Waiting row): "EnterWorktree" becomes "Create worktree x". Anything else is returned as is. */
export const plainAct = (text: string, detail?: string): string => worktreeAct(text.trim(), detail) ?? text

/** The card title as a message: the English template and its arguments, so a client can translate the fixed parts. A title the server or a tool wrote itself is its own id (translated only when the catalog has it). */
export function approvalTitleMsg(a: { title: string; toolName?: string; surface?: Surface | string; /** The server's plain one-liner ("Write greeting.ts"). */ intent?: string; /** The card's command text, where a tool's own wording of the act lives. */ detail?: string }, bot: string): Msg {
  const who = bot || 'the Bot'
  const eng = splitEngineTitle(a.title)
  if (eng) {
    const wt = worktreeAct(eng.rest, a.detail)
    if (wt) return msgOf(wt) // a coding agent's card reads as the act ("Write greeting.ts"); who asks is the card's context line
    const intent = a.intent?.trim()
    const flag = /( \([^)]*\))$/.exec(eng.rest)?.[1] ?? '' // "(merge: the owner decides)" must survive
    return msgOf(intent && !/^\W*(Bot|Claude|Worker|Agent|Model) says\b/i.test(intent) && intent.length <= 80 ? intent + flag : eng.rest) // worker-written text ("Bot says: ...") is never the headline
  }
  const q = a.title.endsWith('?') ? '?' : '' // server present.ts makes every card title a question
  const base = q ? a.title.slice(0, -1) : a.title
  if (!GENERIC.has(base)) return msgOf(a.title)
  const tpl = a.toolName && Object.hasOwn(TOOLS, a.toolName) ? TOOLS[a.toolName]![0] : undefined
  if (tpl) return msgOf(tpl + q, { bot: who })
  return msgOf(base.replace("Tabs's computer", `${who}'s computer`).replace("Boathouse's computer", `${who}'s computer`).replace('Start a subagent', 'Start a helper') + q) // old stored cards
}

export const approvalTitle = (a: Parameters<typeof approvalTitleMsg>[0], bot: string): string => fillMsg(approvalTitleMsg(a, bot))

/** The plain action for a tool whose card title names no Bot ("Create a routine"); undefined for the rest. */
export const toolAction = (name: string): string | undefined => {
  const t = Object.hasOwn(TOOLS, name) ? TOOLS[name]![0] : undefined
  return t && !t.includes('{bot}') ? t : undefined
}

/** "Remembers writing files for this chat only": what "Allow for this chat" covers, in words. `scope` is the server label ("Bash: git status*"). */
export function chatScopeHint(a: { toolName?: string; chatScope?: string }): string {
  const known = a.toolName && Object.hasOwn(TOOLS, a.toolName) ? TOOLS[a.toolName]![1] : ''
  const pattern = /^[^:]+: (.+)$/.exec(a.chatScope ?? '')?.[1]
  const what = pattern ? `\`${pattern}\` commands` : known || (a.chatScope ?? 'this').replace(/^claude_code\./, 'Claude Code ').replace(/_/g, ' ')
  return `Remembers ${what} for this chat only`
}

/** One row of a Bot's "Always allowed" list: the same words the card's "Always allow" used. */
export function grantName(tool: string): string {
  const what = Object.hasOwn(TOOLS, tool) ? TOOLS[tool]![1] : toolNoun(tool)
  return what[0]!.toUpperCase() + what.slice(1)
}

/** Hover text for "Always allow": the grant is per Bot, every chat. */
export function grantHint(a: { toolName?: string }, bot: string): string {
  const what = a.toolName && Object.hasOwn(TOOLS, a.toolName) ? TOOLS[a.toolName]![1] : a.toolName ? worded(a.toolName).toLowerCase() : 'this'
  return `Stops asking before ${what}, in every chat with ${bot || 'this Bot'}`
}

export const APPROVAL_ALWAYS_LABEL = 'Always allow'
export const APPROVAL_CHAT_LABEL = 'Allow for this chat'
