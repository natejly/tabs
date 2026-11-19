import type { CodeSession, CodeSessionState } from './index.js'

/** Who may drive a coding session. The other side reads only. Missing on a record = the Bot that started it (see controlOf). */
export interface CodeControl { holder: 'bot' | 'owner'; botId?: string; since: number }
/** Legacy records have no `control`: the Bot holds. */
export const controlOf = (s: Pick<CodeSession, 'agentId' | 'createdAt'> & { control?: CodeControl }): CodeControl => s.control ?? { holder: 'bot', botId: s.agentId, since: s.createdAt }

/** `code` tool action names for taking and giving control (added to the existing start|message|finish|stop). */
export const CODE_CONTROL_ACTIONS = ['take', 'give'] as const
export type CodeControlAction = (typeof CODE_CONTROL_ACTIONS)[number]

/** `code_status` blocks until one (`any`) or every (`all`) listed session reaches needs_you, ready, failed or done, or a capped timeout. */
export type CodeStatusWait = 'any' | 'all'

/** POST /api/claude-code/sessions/:id/take: the owner takes control (no card). Answers the new control. */
export type CodeTakeRes = { control: CodeControl }
/** POST /api/claude-code/sessions/:id/give: the owner hands control to a Bot (default: the one that started it). */
export interface CodeGiveReq { botId?: string }
export type CodeGiveRes = { control: CodeControl }
/** POST /api/claude-code/sessions/:id/send: owner-typed message; `steer` interrupts the running turn, else it queues. 409 unless the owner holds control. */
export interface CodeOwnerSendReq { text: string; steer?: boolean }
export type CodeOwnerSendRes = { ok: true; queued: boolean }
/** POST /api/claude-code/sessions/:id/plan: the owner answers a proposed plan. `approvalId` names the ask the card showed (a late click never answers the next one); missing for an engine that does not wait on its plan (the answer is then a message to the session). `plan` is the owner's edited text with accept. */
export interface CodePlanAnswerReq { decision: 'accept' | 'reject'; approvalId?: string; /** sha256 (hex) of the exact plan text the owner saw. A plain Accept of a waiting plan needs it to match the plan; a plan too long to show whole is accepted only through Edit. */ textHash?: string; plan?: string; reason?: string }
/** `how`: 'gate' settled the waiting approval; 'message' sent the answer to a session that was not waiting on it (409 unless the owner holds control). */
export type CodePlanAnswerRes = { ok: true; how: 'gate' | 'message'; queued?: boolean }
/** One pending question of a session (a Claude AskUserQuestion, a Codex question, or a post-restart resume card), as the tab draws it. */
export interface CodeQuestionCard { entryId: string; title: string; questions: { id: string; header?: string; question: string; options: { id: string; label: string }[]; multi: boolean }[]; /** The Bot answered for the owner; the owner may override or keep. */ decided?: { by: 'bot'; answers: string[]; reason: string } }
/** POST /api/claude-code/sessions/:id/question: `answers` is the card's JSON (Record<questionId, { options?: string[]; other?: string }>); `dismiss` closes it without answering. */
export interface CodeQuestionAnswerReq { entryId: string; answers?: string; dismiss?: boolean }
/** Plan and todo limits shared by the server's event cap and the tab. */
export const CODE_PLAN_MAX = 20_000
/** Why a Bot's message/finish/stop was refused while the owner holds control. */
export interface CodeControlRefusal { error: string; control: CodeControl }

/** SSE/bus event: the holder changed. `by` is who caused it. */
export interface CodeControlChanged { sessionId: string; control: CodeControl; previous: CodeControl; by: 'owner' | 'bot' | 'system'; state?: CodeSessionState }

/** A session-start ask (`mcp__<engine>__start_session`, e.g. the Cursor "cannot prove every path is gated" card) carries no command, so the whole-command rule does not apply to it. Unknown tools stay under the rule. */
export const isSessionStartAsk = (toolName?: string): boolean => /^mcp__[\w-]+__start_session$/.test(toolName ?? '')

/**
 * A command may be approved from a card (chat card, phone, any client) only when the whole of it is on that card: at most 240 characters and 4 lines, not cut by the server,
 * and printable ASCII plus tab and newline. Anything else (a homoglyph like a Cyrillic i, a combining mark, a variation selector, U+034F, U+180E, U+2800, NEL, a C0 control)
 * The rule runs on the structured `command` (the raw command; `detail` only for records that have none). It can look like something else, so it is read in the session tab first. The server enforces the same rule on the widget's approve action.
 */
export const wholeCommandShown = (w: { command?: string; detail?: string; detailCut?: boolean; toolName?: string }): boolean => {
  if (isSessionStartAsk(w.toolName)) return true // the card's text is Boathouse's own wording, not a command: judged as before #1066
  const d = w.command ?? w.detail ?? '' // the raw command, never the detail's derived lines (`In <dir>`, `Steps:`)
  return !w.detailCut && d.length <= 240 && d.split('\n').length <= 4 && /^[\t\n\x20-\x7E]*$/.test(d)
}
/** What the server answers when the rule above fails. */
export const OPEN_SESSION_TO_APPROVE = 'Open the session to approve this command'

/** Outside agents (T3 row 42): a coding agent elsewhere on this Mac (Claude Code, Codex or Cursor in the owner's own terminal) that reaches Boathouse's loopback `/mcp` with a token the owner made. Never the owner: an untrusted participant with its own name. */
export const OUTSIDE_CLIENTS = ['claude', 'codex', 'cursor', 'other'] as const
export type OutsideClient = (typeof OUTSIDE_CLIENTS)[number]
export const OUTSIDE_CLIENT_LABELS: Record<OutsideClient, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', other: 'Another MCP client' }
/** Whether it may start sessions: never, with the owner's card each time, or without asking (engines that must be attended still refuse). */
export const OUTSIDE_START_MODES = ['off', 'ask', 'auto'] as const
export type OutsideStart = (typeof OUTSIDE_START_MODES)[number]
export const OUTSIDE_START_LABELS: Record<OutsideStart, string> = { off: 'Not allowed', ask: 'Ask me each time', auto: 'Start without asking' }
export interface OutsideScopes { /** Repo ids it may use, or every repo. */ repos: 'all' | string[]; start: OutsideStart; message: boolean; finish: boolean; stop: boolean }
export const OUTSIDE_DEFAULT_SCOPES: OutsideScopes = { repos: 'all', start: 'ask', message: true, finish: false, stop: true }
export interface OutsideActivity { at: number; tool: string; ok: boolean; note: string; sessionId?: string }
/** One connected agent as Settings shows it. The token itself is shown once, at creation; the server keeps only its hash. */
export interface OutsideAgent { id: string; name: string; client: OutsideClient; /** The token's last 4 characters, to tell tokens apart. */ hint: string; createdAt: number; lastUsedAt?: number; scopes: OutsideScopes; activity: OutsideActivity[] }
export interface OutsideAgentsRes { agents: OutsideAgent[]; /** The MCP endpoint, e.g. http://127.0.0.1:4100/mcp. */ url: string }
export interface OutsideAgentCreated { agent: OutsideAgent; token: string; url: string }
/** Where each client's snippet goes. */
export const OUTSIDE_SNIPPET_WHERE: Record<OutsideClient, string> = { claude: 'Run this in a terminal.', codex: 'Add this to ~/.codex/config.toml.', cursor: 'Add this to ~/.cursor/mcp.json (or the project\'s .cursor/mcp.json).', other: 'Add a Streamable HTTP MCP server with this URL and header.' }
/** The ready-to-paste setup for each client. `token` is the raw token (only known right after creation). */
export function outsideSnippet(client: OutsideClient, url: string, token: string, name = 'boathouse'): string {
  if (client === 'claude') return `claude mcp add --transport http ${name} ${url} --header "Authorization: Bearer ${token}"`
  if (client === 'codex') return `[mcp_servers.${name}]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`
  return JSON.stringify({ mcpServers: { [name]: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
}
