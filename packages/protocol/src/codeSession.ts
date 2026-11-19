import type { CodeEngineId, CodeSession, CodeSessionState } from './index.js'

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

// ---- switch engine and fork (docs/coding-orchestration.md rows 7 and 15) ----

/** A link between two sessions: the one a session was continued on, came from, or forked from. Stored on the record, so it survives a restart. */
export interface CodeLink { sessionId: string; engine?: CodeEngineId; title?: string; at: number }

/** One engine as the "Continue on..." menu lists it: only engines that are installed, turned on and signed in. `models` is the engine's own list (empty = it picks its own). */
export interface CodeEngineOption { id: CodeEngineId; label: string; models: { id: string; label: string }[]; /** The agent decides what it asks (no enforced Ask first): the tab says so. */ enforcesAsk: boolean }
export interface CodeEnginesRes { engines: CodeEngineOption[] }

/** POST /api/claude-code/sessions/:id/continue: end this session and start a new one in the same worktree on another engine, seeded with a handoff digest. `prompt` is what to tell it first (default: carry on). */
export interface CodeContinueReq { engine: CodeEngineId; model?: string; prompt?: string }
/** POST /api/claude-code/sessions/:id/fork: a new worktree from this session's HEAD (or the end of `turn`, a checkpoint), seeded the same way. The original keeps running. `engine` defaults to the original's. */
export interface CodeForkReq { turn?: number; engine?: CodeEngineId; model?: string; prompt?: string }
/** Both answer the new session's id (the tab opens it). */
export interface CodeHandoffRes { sessionId: string; session: CodeSession }

/** How long after the owner last wrote to a session a Bot's switch of it needs the owner's card. */
export const OWNER_RECENT_MIN = 10
