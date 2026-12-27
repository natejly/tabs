import { CODE_ENGINE_LABELS, type CodeEngineId, type CodeSession, type CodeSessionState } from './index.js'

/** Participants (docs/coding-orchestration.md section 3): the Bots that may see, message, steer, wait on, finish and stop a session. A Bot-started session starts with that Bot; an owner-started one (the New tab) may start with none. Records from before this field read as the starting Bot. */
export const codeBotsOf = (s: Pick<CodeSession, 'agentId'> & { bots?: string[] }): string[] => s.bots ?? [s.agentId]
/** POST /api/claude-code/sessions/:id/bots { botId }: the owner (or a paired phone) hands the session to a Bot, no card. DELETE /sessions/:id/bots/:botId removes one. Both answer the participant list. */
export interface CodeBotsReq { botId: string }
export type CodeBotsRes = { bots: string[] }
/** PATCH /api/claude-code/sessions/:id { title }: the owner renames a session (one line, 1 to 200 characters). */
export interface CodeRenameReq { title: string }
export type CodeRenameRes = { title: string }
/** One row of GET /api/claude-code/sessions/:id/lineage (owner only). `Delegated by` names the parent of a helper; `Helper` is each child of a session that delegated (engine, phase and live say how it is going). */
export interface CodeLineageItem { id?: string; /** A helper's creation time: the parent's transcript draws its "Created thread" row there. */ createdAt?: number; agentId?: string; title: string; relation: string; state?: string; engine?: CodeEngineId; phase?: string; live?: boolean; /** This fork or side chat's reply was already merged back into the session it came from. */ mergedBack?: boolean }
export type CodeLineageRes = { items: CodeLineageItem[] }

/** `code_status` blocks until one (`any`) or every (`all`) listed session reaches needs_you, ready, failed or done, or a capped timeout. */
export type CodeStatusWait = 'any' | 'all'

/** Co-input (docs/coding-orchestration.md section 3): the owner and the starting Bot may both send, queue and steer a session at any time; there is no holder. Old records may carry a `control` field; nothing reads it. */
/** POST /api/claude-code/sessions/:id/send: owner-typed message (the owner's Mac or a paired phone); `steer` interrupts the running turn, else it queues behind it. */
export interface CodeOwnerSendReq { text: string; steer?: boolean }
export type CodeOwnerSendRes = { ok: true; queued: boolean }
/** POST /api/claude-code/sessions/:id/plan: the owner answers a proposed plan. `approvalId` names the ask the card showed (a late click never answers the next one); missing for an engine that does not wait on its plan (the answer is then a message to the session). `plan` is the owner's edited text with accept. */
export interface CodePlanAnswerReq { decision: 'accept' | 'reject'; approvalId?: string; /** sha256 (hex) of the exact plan text the owner saw. A plain Accept of a waiting plan needs it to match the plan; a plan too long to show whole is accepted only through Edit. */ textHash?: string; plan?: string; reason?: string }
/** `how`: 'gate' settled the waiting approval; 'message' sent the answer to a session that was not waiting on it . */
export type CodePlanAnswerRes = { ok: true; how: 'gate' | 'message'; queued?: boolean }
/** One pending question of a session (a Claude AskUserQuestion, a Codex question, or a post-restart resume card), as the tab draws it. */
export interface CodeQuestionCard { entryId: string; title: string; questions: { id: string; header?: string; question: string; options: { id: string; label: string }[]; multi: boolean }[]; /** The Bot answered for the owner; the owner may override or keep. */ decided?: { by: 'bot'; answers: string[]; reason: string } }
/** POST /api/claude-code/sessions/:id/question: `answers` is the card's JSON (Record<questionId, { options?: string[]; other?: string; files?: string[] }>), where `files` are attachment ids uploaded to the session (up to 100 across the set); `dismiss` closes it without answering. */
export interface CodeQuestionAnswerReq { entryId: string; answers?: string; dismiss?: boolean }
/**
 * A question card, on the session's notes about it: what was asked, how it ended and what the owner chose, so a client draws one row from the data and never reads the notes' words.
 * Older notes carry none.
 */
export interface CodeAskNote {
  /** The card's entry: notes with the same id are about one card. */
  id: string
  state: 'waiting' | 'answered' | 'dismissed' | 'timeout'
  /** The call that asked. Some engines log none. */
  call?: string
  questions: string[]
  /** `answered`: one per question, in order. `files` are ids of the note's `attachments`. */
  answers?: { text: string; files?: string[] }[]
}
/** Plan and todo limits shared by the server's event cap and the tab. */
export const CODE_PLAN_MAX = 20_000

/** A session-start ask (`mcp__<engine>__start_session`, e.g. the Cursor "cannot prove every path is gated" card) carries no command, so the whole-command rule does not apply to it. Unknown tools stay under the rule. */
export const isSessionStartAsk = (toolName?: string): boolean => /^mcp__[\w-]+__start_session$/.test(toolName ?? '')

/**
 * A command may be approved from a card (chat card, phone, any client) only when the whole of it is on that card: at most 240 characters and 4 lines, not cut by the server,
 * and printable ASCII plus tab and newline. Anything else (a homoglyph like a Cyrillic i, a combining mark, a variation selector, U+034F, U+180E, U+2800, NEL, a C0 control)
 * The rule runs on the structured `command` (the raw command; `detail` only for records that have none). It can look like something else, so it is read in the session tab first. The server enforces the same rule on the widget's approve action.
 */
export const wholeCommandShown = (w: { command?: string; detail?: string; detailCut?: boolean; toolName?: string }): boolean => {
  if (isSessionStartAsk(w.toolName)) return true // the card's text is Tabs's own wording, not a command: judged as before #1066
  const d = w.command ?? w.detail ?? '' // the raw command, never the detail's derived lines (`In <dir>`, `Steps:`)
  return !w.detailCut && d.length <= 240 && d.split('\n').length <= 4 && /^[\t\n\x20-\x7E]*$/.test(d)
}
/** What the server answers when the rule above fails. */
export const OPEN_SESSION_TO_APPROVE = 'Open the session to approve this command'

/** Outside agents (row 42): a coding agent elsewhere on this Mac (Claude Code, Codex or Cursor in the owner's own terminal) that reaches Boathouse's loopback `/mcp` with a token the owner made. Never the owner: an untrusted participant with its own name. */
export const OUTSIDE_CLIENTS = ['claude', 'codex', 'cursor', 'other'] as const
export type OutsideClient = (typeof OUTSIDE_CLIENTS)[number]
export const OUTSIDE_CLIENT_LABELS: Record<OutsideClient, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', other: 'Another MCP client' }
/** Whether it may start sessions: never, with the owner's card each time, or without asking (engines that must be attended still refuse). */
export const OUTSIDE_START_MODES = ['off', 'ask', 'auto'] as const
export type OutsideStart = (typeof OUTSIDE_START_MODES)[number]
export const OUTSIDE_START_LABELS: Record<OutsideStart, string> = { off: 'Not allowed', ask: 'Ask me each time', auto: 'Start without asking' }
/** Per-area switches beyond start/message/finish/stop (all off when missing): organize (pin, tags, group, settle), configure (model, effort), transfer (move to the computer it runs on), routines (scheduled tasks). */
export interface OutsideScopes { /** Repo ids it may use, or every repo. */ repos: 'all' | string[]; start: OutsideStart; message: boolean; finish: boolean; stop: boolean; organize?: boolean; configure?: boolean; transfer?: boolean; routines?: boolean }
export const OUTSIDE_DEFAULT_SCOPES: OutsideScopes = { repos: 'all', start: 'ask', message: true, finish: false, stop: true }
/** Access levels the setup wizard offers: read-only (watch only), ask (the default: each start asks), auto (starts without asking, may finish). The detailed switches stay editable. */
export const OUTSIDE_LEVELS = ['readonly', 'ask', 'auto'] as const
export type OutsideLevel = (typeof OUTSIDE_LEVELS)[number]
export const OUTSIDE_LEVEL_LABELS: Record<OutsideLevel, string> = { readonly: 'Read only: watch sessions, nothing else', ask: 'Ask me: it may start sessions, and I approve each start', auto: 'Auto: it may start, message, finish and stop without asking' }
export const outsideLevelScopes = (level: OutsideLevel, repos: OutsideScopes['repos'] = 'all'): OutsideScopes =>
  level === 'readonly' ? { repos, start: 'off', message: false, finish: false, stop: false } : level === 'auto' ? { repos, start: 'auto', message: true, finish: true, stop: true } : { ...OUTSIDE_DEFAULT_SCOPES, repos }
/** The level a set of scopes sits at, or 'custom' when it matches none. */
export const outsideLevelOf = (s: OutsideScopes): OutsideLevel | 'custom' => {
  if (s.organize || s.configure || s.transfer || s.routines) return 'custom'
  const same = (l: OutsideLevel) => { const t = outsideLevelScopes(l, s.repos); return t.start === s.start && t.message === s.message && t.finish === s.finish && t.stop === s.stop }
  return OUTSIDE_LEVELS.find(same) ?? 'custom'
}
/** A one-time code the owner mints (Settings): the outside agent exchanges it at POST /mcp/pair for its own token, so no token is ever copied by hand. */
export interface OutsidePairCode { code: string; expiresAt: number; url: string }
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

// ---- switch engine and fork (docs/coding-orchestration.md rows 7 and 15) ----

/** A link between two sessions: the one a session was continued on, came from, or forked from. Stored on the record, so it survives a restart. */
export interface CodeLink { sessionId: string; engine?: CodeEngineId; title?: string; at: number; /** Continued on another computer's Tabs server: where it lives now (the session is read-only here). */ machine?: { label: string; peerId: string } }

/** One engine as the "Continue on..." menu lists it: only engines that are installed, turned on and signed in. `models` is the engine's own list (empty = it picks its own). */
export interface CodeEngineOption { id: CodeEngineId; label: string; models: { id: string; label: string }[]; /** The engine's CLI has a faster service speed (Claude Code's fast mode, Codex's fast tier): the composer shows a Speed control only then. */ fast?: boolean; /** The agent decides what it asks (no enforced Ask first): the tab says so. */ enforcesAsk: boolean }
export interface CodeEnginesRes { engines: CodeEngineOption[] }

/** POST /api/claude-code/sessions/:id/continue: end this session and start a new one in the same worktree on another engine, seeded with a handoff digest. `prompt` is what to tell it first (default: carry on). */
export interface CodeContinueReq { engine: CodeEngineId; model?: string; /** An account of that engine (engineProfiles.ts id). Omitted: the same account when the engine is unchanged, else that engine's Default. */ profile?: string; prompt?: string }
/** POST /api/claude-code/sessions/:id/fork: a new worktree from this session's HEAD (or the end of `turn`, a checkpoint), seeded the same way. The original keeps running. `engine` defaults to the original's. */
export interface CodeForkReq { turn?: number; engine?: CodeEngineId; model?: string; profile?: string; prompt?: string }
/** Both answer the new session's id (the tab opens it). */
export interface CodeHandoffRes { sessionId: string; session: CodeSession }

/** Review guide (docs/coding-orchestration.md row 23). The facts are measured by the server from git; the narrative is a model's, written only when the owner presses "Write guide". */
export const CODE_REVIEW_FLAGS = ['auth', 'policy', 'migration', 'secrets', 'ci', 'lockfile', 'scripts'] as const
export type CodeReviewFlag = (typeof CODE_REVIEW_FLAGS)[number]
export interface CodeReviewFile { path: string; status: string; add: number; del: number; area: string; test: boolean; flags: CodeReviewFlag[]; /** A plan exists and neither this path nor its file name appears in it. */ unplanned?: boolean }
export interface CodeReviewFacts {
  base?: string
  branch?: string
  commits: { sha: string; subject: string }[]
  commitsMore: number
  files: CodeReviewFile[]
  filesMore: number
  areas: { name: string; files: number; add: number; del: number }[]
  add: number
  del: number
  /** Changed test files (paths). */
  tests: string[]
  /** Paths the agent edited that the latest plan does not mention. Missing when the session has no plan. */
  unplanned?: string[]
  /** Why part of the facts is missing (no base, folder gone, git failed). */
  note?: string
}
export interface CodeReviewNarrative { summary: string; order: string[]; checks: string[]; model: string; /** USD; missing when the call was not priced (subscription, local). */ costUsd?: number; at: number }
/** GET /api/claude-code/sessions/:id/review (owner only). `narrative` is the last one written for the same changes. */
export interface CodeReviewRes { facts: CodeReviewFacts; narrative?: CodeReviewNarrative; /** The last guide, written before the changes moved on. */ stale?: CodeReviewNarrative }

// ---- attachments, @file and /goal (docs/coding-orchestration.md rows 30 and 35) ----

/** What a composer may attach to a coding session, by sniffed type (never the file's name or the client's content type). */
/** `file`: anything else, or a text or PDF too long to sit in the message. The agent gets its path. */
export type CodeAttachKind = 'image' | 'pdf' | 'text' | 'file'
/** A stored attachment as the tab and the transcript see it. */
export interface CodeAttachmentRef { id: string; name: string; kind: CodeAttachKind; mime: string; size: number }
/** What the coding agent may send the owner on purpose (its `send_to_owner` tool): by sniffed type. `file` is shown as a download card only. */
export type CodeMediaKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'file'
/** A file the agent sent, kept in the session's media folder. `id` is a server-made name (`<16 hex>.<ext>`), never a path. */
export interface CodeMediaRef { id: string; name: string; kind: CodeMediaKind; mime: string; size: number; /** A page's visible words, capped: what find in thread matches. */ text?: string; /** The agent's own HTML page (html_render): shown live in a sandbox. Stored and served as plain text, so a client that ignores this shows a file. */ page?: true }
/** An html_render page with its pictures inside, in bytes: the most the server keeps and the desktop's sandbox runs (main/canvas.ts). */
export const CODE_PAGE_BYTES = 10 * 1024 * 1024
/** Caps per file, per message and per session. The server enforces them; the composer shows them. */
export const CODE_ATTACH_LIMITS = { fileBytes: 50 * 1024 * 1024, textBytes: 256 * 1024, pdfBytes: 10 * 1024 * 1024, perMessage: 100, messageBytes: 20 * 1024 * 1024, messageFileBytes: 200 * 1024 * 1024, perSession: 300, sessionBytes: 512 * 1024 * 1024, globalBytes: 2 * 1024 * 1024 * 1024, unsentMs: 24 * 3600_000, imageBytes: 3 * 1024 * 1024 + 768 * 1024, imagePx: 7900, messageText: 300_000, fileRefs: 8, fileRefBytes: 100 * 1024 } as const
/** POST /api/claude-code/sessions/:id/send also takes these (all optional): ids from the upload route, and worktree paths for @file. */
export interface CodeSendExtras { /** Keep the message on the server until the running turn ends (the owner's Queue follow-up). */ hold?: boolean; attachments?: string[]; files?: string[]; /** `@session` mentions: ids of other sessions of the same repo; their record rides the message as context (owner only). */ sessions?: string[]; /** `@model` mentions: model ids the agent should use for work it delegates this turn (its own model is unchanged). */ models?: string[]; /** `#123` mentions: pull request numbers of this repo, named to the agent as context. */ prs?: number[]; /** `@computer` mentions: machine ids, named to the agent as context. */ machines?: string[] }
/** What the owner gets back when they take a waiting message out of the queue: enough to send it again as it was. */
export interface CodeWithdrawn { text: string; /** It was waiting for the turn to end. */ hold?: true; attachments?: CodeAttachmentRef[] }
/** One row of the `@` list's second group: another coding session of the same repo. */
export interface CodeMentionSession { id: string; title: string; engine: CodeEngineId; /** Owned by a linked server: only a snapshot of its record travels, with the owner's name here. */ snapshot?: string }
/** A folder row of the `@` list's Projects group: a pick inserts its path. */
export interface CodeMentionProject { id: string; label: string; path: string }
/** A computer row of the `@` list's Machines group. */
export interface CodeMentionMachine { id: string; label: string }
/** A model row of the `@` list. */
export interface CodeMentionModel { id: string; label: string; engine: CodeEngineId }
/** A pull request row of the `#` list. */
export interface CodeMentionPr { number: number; title: string }
export interface CodeMentionsRes { files: string[]; sessions?: CodeMentionSession[]; models?: CodeMentionModel[]; projects?: CodeMentionProject[]; machines?: CodeMentionMachine[] }
export interface CodePrsRes { prs: CodeMentionPr[] }

/** The pinned goal. `native`: the engine owns it (Claude Code `/goal`, Codex thread goal); otherwise Boathouse re-sends it as context each message. */
export interface CodeGoal { text: string; native: boolean; setAt: number; /** Who set it: the Mac, a paired phone, or the agent itself (it rewrote the goal). A Bot cannot. */ by?: 'owner' | 'phone' | 'agent'; /** `pending`: sent, the engine has not confirmed it yet. `active`: it is working toward it. `met` / `cleared`: the goal is over (only on `CodeSession.lastGoal`). Codex reports its own words. */ status?: 'pending' | 'active' | 'met' | 'cleared' | (string & {}); /** Engine-reported progress, native goals only. */ iterations?: number; reason?: string; /** When it was met or cleared. */ endedAt?: number }
export interface CodeGoalReq { text: string | null }

/** What each engine takes in a message and how it handles /goal. ACP images depend on the agent, so they are tried and the agent's own refusal is shown. */
export const CODE_ENGINE_ATTACH: Record<CodeEngineId, { images: boolean | 'agent'; pdf: boolean; goal: 'native' | 'pinned'; compact: boolean }> = {
  'claude-code': { images: true, pdf: true, goal: 'native', compact: true },
  codex: { images: true, pdf: false, goal: 'native', compact: true },
  'cursor-cli': { images: false, pdf: false, goal: 'pinned', compact: false }, // the prompt is one argv string: text only
  grok: { images: false, pdf: false, goal: 'pinned', compact: false }, // the prompt is one argv string: text only
  acp: { images: 'agent', pdf: false, goal: 'pinned', compact: false },
  cursor: { images: true, pdf: false, goal: 'pinned', compact: false }, // the SDK takes `images` on a send; a PDF has no slot
}
/** Can the engine's worker commit and push itself? Mirrors the server (engines.ts shipsItself): Codex's sandbox has .git read-only and no network, so Boathouse does its git; Cursor's and Grok's CLIs have no approval hook, so Boathouse does its git too. */
export const engineShipsItself = (engine: CodeEngineId | undefined): boolean => engine !== 'codex' && engine !== 'cursor-cli' && engine !== 'grok'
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

// ---- side chats, merge back and moving a session to another project (docs: threads-projects-30, 33, 41) ----

/** POST /api/claude-code/sessions/:id/side { prompt }: the owner asks a question in a side chat. It starts from the session's record, folder, engine, model and permission step, and is hidden from the list. */
export interface CodeSideReq { prompt: string }
/** POST /api/claude-code/sessions/:id/merge-back: the fork's or side chat's last reply goes into the session it came from as a message from the owner. */
export type CodeMergeBackRes = { ok: true; queued: boolean; into: string }
/** POST /api/claude-code/sessions/:id/project: an idle session continues in another project's folder (`repoId`), or in a fresh scratch folder without a project (`scratch`). The conversation and links stay. */
export interface CodeProjectMoveReq { repoId?: string; scratch?: true }
/** The refusal a send gets while the session's folder is gone: the tab offers Check again, Change project folder and Continue without project. */
export const FOLDER_GONE = 'The working folder is gone. Check again, change the project folder, or continue without a project.'
/** A fork or side chat can merge back once a turn has finished and the session is not running. */
export const canMergeBack = (s: Pick<CodeSession, 'forkedFrom' | 'sideOf' | 'turns' | 'state'>): boolean => !!(s.forkedFrom ?? s.sideOf) && s.turns > 0 && s.state !== 'running' && s.state !== 'queued'
