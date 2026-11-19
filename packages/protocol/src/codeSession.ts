import type { CodeSession, CodeSessionState } from './index.js'

/** Participants (docs/coding-orchestration.md section 3): the Bots that may see, message, steer, wait on, finish and stop a session. A Bot-started session starts with that Bot; an owner-started one (the New tab) may start with none. Records from before this field read as the starting Bot. */
export const codeBotsOf = (s: Pick<CodeSession, 'agentId'> & { bots?: string[] }): string[] => s.bots ?? [s.agentId]
/** POST /api/claude-code/sessions/:id/bots { botId }: the owner (or a paired phone) hands the session to a Bot, no card. DELETE /sessions/:id/bots/:botId removes one. Both answer the participant list. */
export interface CodeBotsReq { botId: string }
export type CodeBotsRes = { bots: string[] }

/** `code_status` blocks until one (`any`) or every (`all`) listed session reaches needs_you, ready, failed or done, or a capped timeout. */
export type CodeStatusWait = 'any' | 'all'

/** Co-input (docs/coding-orchestration.md section 3): the owner and the starting Bot may both send, queue and steer a session at any time; there is no holder. Old records may carry a `control` field; nothing reads it. */
/** POST /api/claude-code/sessions/:id/send: owner-typed message (the owner's Mac or a paired phone); `steer` interrupts the running turn, else it queues behind it. */
export interface CodeOwnerSendReq { text: string; steer?: boolean }
export type CodeOwnerSendRes = { ok: true; queued: boolean }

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
