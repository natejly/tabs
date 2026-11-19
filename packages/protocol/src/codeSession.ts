import { CODE_ENGINE_LABELS, type CodeEngineId, type CodeSession, type CodeSessionState } from './index.js'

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

// ---- attachments, @file and /goal (docs/coding-orchestration.md rows 30 and 35) ----

/** What a composer may attach to a coding session, by sniffed type (never the file's name or the client's content type). */
export type CodeAttachKind = 'image' | 'pdf' | 'text'
/** A stored attachment as the tab and the transcript see it. */
export interface CodeAttachmentRef { id: string; name: string; kind: CodeAttachKind; mime: string; size: number }
/** Caps per file, per message and per session. The server enforces them; the composer shows them. */
export const CODE_ATTACH_LIMITS = { fileBytes: 10 * 1024 * 1024, textBytes: 1024 * 1024, perMessage: 6, messageBytes: 20 * 1024 * 1024, perSession: 60, sessionBytes: 256 * 1024 * 1024, globalBytes: 2 * 1024 * 1024 * 1024, unsentMs: 24 * 3600_000, imageBytes: 3 * 1024 * 1024 + 768 * 1024, imagePx: 7900, messageText: 300_000, fileRefs: 8, fileRefBytes: 100 * 1024 } as const
/** POST /api/claude-code/sessions/:id/send also takes these (all optional): ids from the upload route, and worktree paths for @file. */
export interface CodeSendExtras { attachments?: string[]; files?: string[] }

/** The pinned goal. `native`: the engine owns it (Claude Code `/goal`, Codex thread goal); otherwise Boathouse re-sends it as context each message. */
export interface CodeGoal { text: string; native: boolean; setAt: number; /** Who set it: the Mac, a paired phone, or the agent itself (it rewrote the goal). A Bot cannot. */ by?: 'owner' | 'phone' | 'agent'; /** Engine-reported progress, native goals only. */ status?: string; iterations?: number; reason?: string }
export interface CodeGoalReq { text: string | null }

/** What each engine takes in a message and how it handles /goal. ACP images depend on the agent, so they are tried and the agent's own refusal is shown. */
export const CODE_ENGINE_ATTACH: Record<CodeEngineId, { images: boolean | 'agent'; pdf: boolean; goal: 'native' | 'pinned'; compact: boolean }> = {
  'claude-code': { images: true, pdf: true, goal: 'native', compact: true },
  codex: { images: true, pdf: false, goal: 'native', compact: false },
  opencode: { images: false, pdf: false, goal: 'pinned', compact: false },
  cursor: { images: false, pdf: false, goal: 'pinned', compact: false },
  acp: { images: 'agent', pdf: false, goal: 'pinned', compact: false },
}
/** Why this engine cannot take these kinds, in plain words; undefined when it can. */
export function attachRefusal(engine: CodeEngineId | undefined, kinds: readonly CodeAttachKind[]): string | undefined {
  const id = engine ?? 'claude-code', c = CODE_ENGINE_ATTACH[id]
  const name = CODE_ENGINE_LABELS[id]
  if (kinds.includes('image') && c.images === false) return `${name} can't take images. Remove the picture or switch agent.`
  if (kinds.includes('pdf') && !c.pdf) return `${name} can't take PDFs. Remove the file, or paste its text.`
  return undefined
}

export interface SlashCommand { name: string; desc: string; arg?: string }
/** The "/" menu for an engine: only commands that mean something there. */
export function slashFor(engine: CodeEngineId | undefined): SlashCommand[] {
  const c = CODE_ENGINE_ATTACH[engine ?? 'claude-code']
  return [
    { name: 'goal', arg: '<what done looks like>', desc: c.goal === 'native' ? 'Keep working until this is true (the agent checks it)' : 'Pin a goal; sent with every message' },
    ...(c.compact ? [{ name: 'compact', desc: 'Summarise the conversation to free up context' }] : []),
  ]
}
/** `/goal <text>` or `/goal clear` as a whole message; undefined for anything else (a bare `/goal` too). */
export function parseGoal(text: string): { text: string | null } | undefined {
  const m = /^\/goal\s+([\s\S]*\S)\s*$/.exec(text.trim())
  if (!m) return undefined
  return { text: /^(clear|off|none)$/i.test(m[1]!) ? null : m[1]! }
}
