import { EventEmitter } from 'node:events'
import { z } from 'zod'
import { kvGet, kvSet } from '../../db.js'
import { log } from '../../log.js';
import { redactSecrets } from '../../redact.js'
import { CODE_NOTIFY_HOW_LABELS, CODE_NOTIFY_HOWS, CODE_NOTIFY_LABELS, CODE_NOTIFY_MODES, DEFAULT_CODE_NOTIFY, DEFAULT_CODE_PERMISSIONS } from '@tabs/protocol'
import { codeEventText, termAppend, termIsPty } from './term.js'
import type { SettingsSchema } from '@tabs/protocol'
import { setForgesOff } from './forge/offer.js'
import type { CutOff } from './cutoff.js'
import type { CodeAttachmentRef, CodeCardData, CodeConfig, CodeEvent, CodeMergeJob, CodePermissions, CodeRepo, CodeSession } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { capEvents, KEEP } from './eventcap.js'

/** The stored record: a CodeSession plus private bookkeeping that never leaves the server. */
export type Rec = CodeSession & { /** Helpers it ever started on linked servers: they count towards its lifetime limit. */ remoteHelpers?: number; /** The model another computer's Claude Code started this session on when none was asked for: Default there (defaultmodel.ts). */ awayModel?: string; /** The CLI's own queue (runner Live.inCli), mirrored so a restart can bring it back (queuepause.ts). */ cliQueue?: HeldMsg[]; /** Handed to the engine, not answered yet (unsent.ts). */ unread?: HeldMsg[]; /** What a restart or a crash cut, owed to the worker with its next message (cutoff.ts). */ cutOff?: CutOff; /** The owner pressed Stop after it had failed: nothing carries it on by itself. Cleared by the next start. */ stopAsked?: true; /** First of this worktree's ten ports (portblock.ts). */ portBase?: number; /** A session on another computer: its `claude` (the daemon's spawn `rid`) and how far into its output this server has stored. A restarted server takes the process over from here instead of starting another. */ remoteRun?: { rid: string; machineId: string; off: number }; /** Runs on a computer other than the server's: its folder is not on the server's disk, so server-side git, diffs and checkpoints do not apply. */ remote?: true; /** Who last set `title` and when (renametool.ts): the owner's own name is kept for a day against the agent's rename tool. Missing = auto (the brief or autotitle). */ titleBy?: 'owner' | 'agent' | 'auto'; titleAt?: number; /** Rewind (rewind.ts): the session's latest own assistant message uuid, what each settled turn ended on, and the uuid the next start resumes at (cleared by it). */ lastAsst?: string; rewindPts?: { turn: number; seq: number; uuid?: string; /** Codex turns the thread held when this turn ended (rollback target). */ ct?: number; /** No file checkpoint behind this point (a session on another computer, or a snapshot that failed): only the conversation can go back. */ nf?: true }[]; /** Codex: turns the thread has completed, and how many the next resume rolls back (`thread/rollback`) after a rewind. */ codexTurns?: number; codexDrop?: number; /** Cursor SDK: the run ids this session has finished (a rewind point counts them), and the run a rewind goes back to, applied when the next start opens the agent. */ cursorRuns?: string[]; cursorKeep?: string; resumeAt?: string; /** The private HOME an engine gave this session's shell (Cursor): the policy resolves `~` and $HOME to it and treats it as owner data. */ privateHome?: string; /** Thinking effort the owner asked for in words (intent.ts); Claude Code only. */ effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; cardId?: string; /** Adopted from a native CLI session: the first resume forks it (a new session id), so the owner's original history is never appended to and a still-running original is never raced. Cleared once the fork reports its id. */ forkOnResume?: true; /** The native session this was adopted from; it stays "adopted" after the fork changes `sdkSessionId`. */ importedFrom?: { engine: string; id: string }; stderrTail?: string; parent?: { agentId: string; name?: string; sessionId?: string }; lastBrief?: string; turnId?: string; /** "Always allow for this session" keys (prompts.allowKeys). */ allow?: string[]; /** The server's brief contract (ship.ts) was appended to the first turn. */ contractSent?: boolean; /** One-shot grants (callKey) from approved post-restart resume cards; the retried identical call consumes one. */ once?: string[]; /** Bot-answered cards (entry ids) that stop being overridable when the session ends. */ decidedCards?: string[]; /** Started or steered from a tainted turn (untrusted content read): prompts never auto-allow its Bash and its report keeps the parent tainted. */ tainted?: boolean; /** The untrusted sources the creating/steering turns had read (old records: none); their output keeps carrying them. */ taintSources?: string[]; /** When the current turn began (watchdog cap). */ turnAt?: number; /** The pty's pid, so a restart can reap an orphan. */ pid?: number; /** Where the session was launched (the SDK cwd for resume; rec.cwd moves with EnterWorktree). Missing = cwd. */ launchCwd?: string; /** The worktree path Tabs itself created for this session (runner.create). Ownership checks trust this, never the path's shape. */ madeWt?: string; /** Participant Bots (protocol codeBotsOf): who may act on it. Missing = the starting Bot. `agentId` stays the home: its chat gets the card and notices, and its approval modes govern the session (handing a session to a Bot never changes them). */ bots?: string[]; /** When the owner last sent this session input (message, steer or pty keystroke): a Bot's stop inside 10 minutes of it needs a card (control.ts ownerActive). */ ownerInputAt?: number; /** A delegated child's result was handed to its parent for this run (delegate.ts); cleared when it runs again, so a resumed child can wake again. */ taskWoke?: true; /** A delegated child's run is over and its parent has not taken the wake yet (delegate.ts deliver): kept on the record so a refusal or a restart cannot lose it. */ wakeOwed?: true; /** Messages held while a turn runs (runner.steer `next`), saved with the record so a restart or a dead process never loses them. Not shown to the client (`pub` drops it; `queued` is the count). Pictures and PDFs are not stored here: `refs` re-read them from the session's attachment folder when the message goes out. */ held?: HeldMsg[]; /** Ids of goal changes already handed to the engine (goal.ts claimGoal): a goal change is delivered once, even when the same queued message is met again after a restart, a resume or a move. Newest last. */ goalSent?: string[]; /** Bash-mode commands the owner ran (routes.claude.ts) and their output: they ride the owner's next message, then are cleared. */ bashCtx?: string[]; /** Earlier history carried in from elsewhere (cloudsync's Continue here), fenced as data: it rides the owner's next message, then is cleared. */ nextCtx?: string; /** When boot last resumed this session by itself after a restart cut it: a second cut soon after is only a notice, so a crash loop cannot respawn it forever. */ autoResumedAt?: number; /** Started by a scheduled task that settles quiet runs (routinerun.ts wantsSettle): a NO_REPLY turn with no file changes discards the session. */ settleQuiet?: true; /** The owner cleared the conversation (clearctx.ts): until the next start reports its own id, the CLI must not `--continue` the folder's last one. */ cleared?: true }
/** One held message: the words, who sent them, and the files that rode with them. */
export type HeldMsg = { text: string; from: 'owner' | 'bot' | 'system' | 'terminal'; botId?: string; /** An outside agent's name (it is not a Bot here). */ name?: string; /** File text that rode with it (attachmap `tail`): `text` stays the words. */ tail?: string; refs?: CodeAttachmentRef[]; /** A slash command: it goes alone, only when the turn ends. */ cmd?: true; /** The owner chose Queue: never slipped into the running turn at a step boundary. */ wait?: true; /** A goal change (goal.ts): the same id is never delivered twice, and it goes alone as the engine's own `/goal`, never joined into words. Saved with the message, so a restart keeps it a goal. */ goal?: { id: string; text: string | null }; /** The log position of its "(queued)" owner row: how Edit and Remove name it. */ seq?: number; /** On its way when its process died, so the engine may never have seen it (unsent.ts): an automatic continuation carries it. */ lost?: true; /** The helper whose end this message tells its parent (delegate.ts). */ wakeOf?: string }
/** Every session event: (sessionId, event). Read by the recovery plugin. */
export const codeBus = new EventEmitter().setMaxListeners(0)
export const sessions = (ctx: Ctx) => ctx.store<Rec>('claude_code_sessions')
/** Ids of sessions deleted here, newest 1000: with a linked computer off, an unknown id may be a session of its own, but these are known to be gone. */
const deleted = (ctx: Ctx) => ctx.store<{ id: string; at: number }>('claude_code_deleted')
export const wasDeleted = (ctx: Ctx, id: string): boolean => !!deleted(ctx).get(id)
/** It is on some computer after all (moved here again, or a linked one lists it). `seenAt`: when that was asked, so a list older than the delete does not count. */
export const forgetDeleted = (ctx: Ctx, id: string, seenAt = Infinity): void => { const d = deleted(ctx).get(id); if (d && d.at < seenAt) deleted(ctx).del(id) }
export function noteDeleted(ctx: Ctx, id: string, at = Date.now()): void {
  deleted(ctx).put({ id, at })
  const all = deleted(ctx).list()
  if (all.length > 1000) for (const x of all.sort((a, b) => a.at - b.at).slice(0, all.length - 1000)) deleted(ctx).del(x.id)
}
export const merges = (ctx: Ctx) => ctx.store<CodeMergeJob>('claude_code_merges')
const configs = (ctx: Ctx) => ctx.store<CodeConfig & { id: string }>('claude_code_config')
/** Missing origin on an old record is 'agent'. 'user' is only an explicit hand-open. */
export const originOf = (s: { origin?: string }): 'user' | 'agent' => (s.origin === 'user' ? 'user' : 'agent')
/** lastText is kept to 16 KB for the Bot (code_status); the UI keeps its 2 KB. */
/** The brief as the owner typed it: file contents that rode along (`<attachment>` and `<file>` fences) never leave the server, and it is cut short. */
export const briefOf = (b: string): string => b.replace(/<\s*(attachment|file)\b[\s\S]*?(?:<\s*\/\s*\1\s*>|$)/gi, '').replace(/\([^)]{1,80} attached these\.[^)]*\)/gi, '').trim().slice(0, 1000)
export const pub = ({ cardId: _c, stderrTail: _s, control: _k, handedTo: _h, ownerInputAt: _i, taskWoke: _w, wakeOwed: _o, held: _q, goalSent: _gs, bashCtx: _bc, nextCtx: _nc, cliQueue: _cq, unread: _ur, cutOff: _co, stopAsked: _sa, remoteHelpers: _rh, ...s }: Rec & { handedTo?: unknown }, machine?: (id?: string) => { id: string; label: string }): CodeSession => ({ ...s, ...(machine ? (({ id, label }) => ({ machineId: id, machineLabel: label }))(machine(s.machineId)) : {}), ...(s.lastBrief ? { lastBrief: briefOf(s.lastBrief) } : {}), origin: originOf(s), ...(s.lastText ? { lastText: s.lastText.slice(0, 2048) } : {}), ...(s.result?.message && s.result.message.length > 2048 ? { result: { ...s.result, message: s.result.message.slice(0, 2048) } } : {}) }) // the full worker message stays server-side (Bot status, notice)
/**
 * A session as the lists send it. They are read every few seconds (every window, the phone, each linked computer), so what only an open session shows comes with `GET /sessions/:id`.
 * A list that needs a field dropped here has to stop dropping it. The start of the prompt stays: it names a session that has no title.
 */
export const listRow = (s: CodeSession): CodeSession => {
  const { caps: _ca, agentCommands: _ac, agentOptions: _ao, outputSchema: _os, cc: _cc, context: _cx, tasks: _t, taskRepos: _tr, asides: _as, elicit: _el, suggestion: _su, statusLine: _sl, goal: _g, lastGoal: _lg, lastText: _lt, lastBrief: _lb,
    rewindPts: _rp, allow: _al, once: _on, decidedCards: _dc, cursorRuns: _cr, taintSources: _ts, prompt, result, ...row } = s as Rec
  const { message: _m, files: _f, ...facts } = result ?? {}
  // Never half an emoji: the phone's JSON reader refuses the whole list for one.
  return { ...row, ...(typeof prompt === 'string' ? { prompt: prompt.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '') } : {}), ...(result ? { result: facts } : {}) } as CodeSession
}

export const DEFAULT_CONFIG: CodeConfig = { repos: [], auth: 'cli', interactive: false }
/** The route's per-field checks for the scalar settings; the dual read validates stored plugins values with the same ones so they cannot drift. */
export const SCALAR = {
  auth: z.enum(['apiKey', 'cli']).transform(() => 'cli' as const), model: z.string().max(100).optional(), cliPath: z.string().trim().max(1000).optional().transform((v) => v || undefined), defaultAgentId: z.string().max(100).optional(),
}
type Key = keyof typeof SCALAR
const TEXT: Key[] = ['model', 'cliPath', 'defaultAgentId']
/** Non-safety scalars only. repos, permissions (approval modes) and interactive (turns off approval gating) stay in the claude_code_config collection. Desktop keeps its bespoke ReposSettings page, so no generic form renders this. */
/** How long a session may sit idle before its process is suspended. */
export const STALE_MS: Record<string, number | undefined> = { '1h': 3600_000, '6h': 6 * 3600_000, '24h': 24 * 3600_000, '3d': 72 * 3600_000, never: undefined }
const STALE_OPTIONS = [{ value: '1h', label: '1 hour' }, { value: '6h', label: '6 hours' }, { value: '24h', label: '24 hours' }, { value: '3d', label: '3 days' }, { value: 'never', label: 'Never' }]
export const staleMs = (ctx: Ctx): number | undefined => { const v = ctx.settings.pluginSetting('claude-code', 'staleAfter'); return typeof v === 'string' && v in STALE_MS ? STALE_MS[v] : STALE_MS['24h'] }
export const CODE_SETTINGS: SettingsSchema = { fields: [
  { key: 'auth', kind: 'select', label: 'Sign in with', options: [{ value: 'cli', label: 'Your Claude login (subscription)' }], default: 'cli' },
  { key: 'model', kind: 'text', label: 'Model', desc: 'Empty uses the Claude CLI default.', default: '' },
  { key: 'cliPath', kind: 'text', label: 'Claude CLI path', desc: 'Empty uses your installed Claude Code or the one that comes with Tabs, whichever is newer.', default: '' },
  { key: 'defaultAgentId', kind: 'text', label: 'Default Bot', desc: 'Empty means none.', default: '' },
  { key: 'notify', kind: 'select', label: 'Notifications', desc: 'Tell me when a coding session needs me, finishes, fails or its pull request is merged.', options: CODE_NOTIFY_MODES.map((value) => ({ value, label: CODE_NOTIFY_LABELS[value] })), default: DEFAULT_CODE_NOTIFY },
  { key: 'notifyHow', kind: 'select', label: 'How to tell me', desc: 'On this Mac: a banner, a sound, or both.', options: CODE_NOTIFY_HOWS.map((value) => ({ value, label: CODE_NOTIFY_HOW_LABELS[value] })), default: 'both' },
  { key: 'notifyToast', kind: 'toggle', label: 'Toast instead of a banner while Tabs is in front', desc: 'When you are in the app on another tab, a session that needs you, finishes or fails shows as a toast inside Tabs instead of a system banner.', default: false },
  { key: 'rowLayout', kind: 'text', label: 'Session rows', desc: 'Which details each coding-session row shows and on which line (set in Connections, under Claude Code).', default: '' },
  { key: 'snoozePresets', kind: 'text', label: 'Snooze presets', desc: 'The choices in a session\'s Snooze menu, up to 8 (set in Connections, under Claude Code). Empty uses the defaults.', default: '' },
  { key: 'autoSettleDays', kind: 'number', label: 'Settle idle sessions after (days)', desc: 'A finished session nobody has touched for this many days moves to Settled by itself, even with Tabs closed. 0 turns it off. Running sessions and ones waiting for you are never settled.', min: 0, max: 90, default: 7 },
  { key: 'autoSettleOnMerge', kind: 'toggle', label: 'Settle when its pull request merges or closes', desc: 'The session moves to Settled once its pull request is merged or closed.', default: true },
  { key: 'autoSettleKeepPrs', kind: 'toggle', label: 'Keep sessions that have a pull request', desc: 'Idle settling skips a session that has a pull request. A merged or closed one still settles when the switch above is on.', default: false },
  { key: 'hideTaggedThreads', kind: 'toggle', label: 'Hide tagged threads', desc: 'Off (default): every session shows. On: sessions carrying one of the tags below leave every list, along with their helper sessions and side chats. Search and the Bot chat history skip them too.', default: false },
  { key: 'hiddenThreadTags', kind: 'text', label: 'Tags to hide', desc: 'Comma separated, up to 16 tags, 64 characters each. Matches ignore case. Only used while "Hide tagged threads" is on.', default: '' },
  { key: 'sessionSort', kind: 'select', label: 'Sort sessions by', desc: 'The Sessions list orders by last activity, by when each session was created, or in your own order (drag rows; the date headings go away).', options: [{ value: 'updated', label: 'Last activity' }, { value: 'created', label: 'Created' }, { value: 'manual', label: 'Custom order' }], default: 'updated' },
  { key: 'sessionsLayout', kind: 'select', label: 'Group sessions', desc: 'The Sessions list by date (default), or in collapsible project folders.', options: [{ value: 'date', label: 'By date' }, { value: 'project', label: 'By project' }], default: 'date' },
  { key: 'projectGrouping', kind: 'select', label: 'Group checkouts', desc: 'Checkouts of one repository, on this computer or several, show as one project (default), or by folder path, or never merge.', options: [{ value: 'repository', label: 'By repository' }, { value: 'path', label: 'By repository path' }, { value: 'separate', label: 'Keep separate' }], default: 'repository' },
  { key: 'projectOrder', kind: 'select', label: 'Project order', desc: 'The order of project folders in the Sessions list: most recent activity (default), newest created, or the order you arrange with each folder\'s Move up and Move down.', options: [{ value: 'updated', label: 'Last activity' }, { value: 'created', label: 'Created' }, { value: 'manual', label: 'Manual' }], default: 'updated' },
  { key: 'threadGroups', kind: 'toggle', label: 'Thread groups (beta)', desc: 'Named, coloured groups that keep sessions with a shared goal together across projects and computers.', default: false },
  { key: 'codingReportTo', kind: 'select', label: 'When a coding session you started finishes', desc: "The Bot tells you in a sentence or two what the session found and what is left (one Bot turn), or stays quiet.", options: [{ value: 'bot', label: 'Tell the Bot in its chat' }, { value: 'none', label: "Don't" }], default: 'bot' },
  { key: 'sendMedia', kind: 'toggle', label: 'Let coding agents send me files', desc: 'A session may show you screenshots, charts, recordings, PDFs and other files in its chat (its send_to_owner tool). Only files from its own folder, never secrets.', default: true },
  { key: 'mediaMaxMb', kind: 'number', label: 'Largest file an agent may send (MB)', desc: '0 sends any size: above images 20, video 200, audio 50, PDF 50 and text 5 a file is a download instead of being shown.', min: 0, max: 2000, default: 0 },
  { key: 'staleAfter', kind: 'select', label: 'Put idle sessions to sleep after', desc: 'A session with no turn running, nothing waiting on you and no activity for this long has its process closed (never deleted). It shows as Sleeping and wakes with its next message. Closing a tab, quitting an app or a computer sleeping never stops a session.', options: STALE_OPTIONS, default: '24h' },
  { key: 'diffLayout', kind: 'select', label: 'Diff layout', desc: 'How the Diff view lays out a file: one column, or old and new side by side (only when there is room).', options: [{ value: 'stacked', label: 'Stacked' }, { value: 'split', label: 'Split' }], default: 'stacked' },
  { key: 'proactivePanels', kind: 'toggle', label: 'Open pull request, changes and subagent panels proactively', desc: 'Off (default): panels open only when you ask. On: Diff opens when a turn finishes with edits, Pull request when one is opened, and a subagent\'s timeline when it starts, all in the background. A panel you picked meanwhile is left alone, and a closed one stays closed until there is something new.', default: false },
  { key: 'fileWrap', kind: 'toggle', label: 'Word wrap in the file viewer', desc: 'On (default): a long line wraps in the Files view and the line numbers follow it. Each file has its own Wrap button.', default: true },
  { key: 'diffWrap', kind: 'toggle', label: 'Wrap long lines in diffs', desc: 'Off (default): a long line scrolls sideways.', default: false },
  { key: 'diffIgnoreWs', kind: 'toggle', label: 'Hide whitespace changes in diffs', desc: 'Off (default): a re-indented line shows as changed. On: it is left out (git diff -w).', default: false },
  { key: 'diffContext', kind: 'select', label: 'Lines around each change', desc: 'Unchanged lines shown above and below a change in a diff.', options: [{ value: '3', label: '3 lines' }, { value: '10', label: '10 lines' }, { value: '25', label: '25 lines' }, { value: '100', label: '100 lines' }], default: '3' },
  { key: 'diffHideTests', kind: 'toggle', label: 'Hide test files in diffs', desc: 'Off (default): test files are listed with the rest.', default: false },
  { key: 'diffColorblind', kind: 'toggle', label: 'Colour-blind colours in diffs', desc: 'Blue and orange instead of green and red for added and removed lines.', default: false },
  { key: 'phoneReview', kind: 'toggle', label: 'Let a paired phone review code', desc: 'Off (default): only this computer reads a session\'s diff, commits and files. On: a paired iPhone may read them (never edit, and secret files stay blocked).', default: false },
  { key: 'sharedTerminals', kind: 'toggle', label: 'Share terminals with a paired phone (unverified)', desc: 'Off (default): your terminals open only on this computer. On: a paired iPhone may watch them, read only. Several windows on one terminal share one size, and only one answers the shell\'s queries.', default: false },
  { key: 'sharedTerminalsOperate', kind: 'toggle', label: 'Let a paired phone type in shared terminals (unverified)', desc: 'Needs the switch above. Off (default): a phone only watches. On: it may type into your shell, which can run anything as you.', default: false },
  { key: 'globalSetup', kind: 'toggle', label: 'Use my global Claude Code setup', desc: 'Off (default): coding sessions ignore your own ~/.claude settings, hooks, plugins, MCP servers and CLAUDE.md, and use only the project\'s (project MCP servers are not loaded either). Your Claude login still works either way.', default: false },
] }

const SYNCED = 'claude_code.config_synced'
/** Stored plugins values that pass the route's checks; '' (text "unset") and anything invalid is dropped. */
const valid = (raw: unknown): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    const p = k in SCALAR ? SCALAR[k as Key].safeParse(v) : undefined
    if (p?.success && p.data !== undefined && p.data !== '') out[k] = p.data
  }
  return out
}
/** One-time: a stored 'ask' was the old default (every PUT stored the effective permissions, chosen or not), so it becomes the new default 'auto' once. The marker keeps a later owner choice of Ask from being overwritten at the next boot. */
export function migrateAutoPermissions(ctx: Ctx): void {
  const MARK = 'claude_code.permissions_auto_v1'
  if (kvGet(ctx.db, MARK)) return
  kvSet(ctx.db, MARK, '1')
  const rec = configs(ctx).get('main')
  if (rec?.permissions?.mode !== 'ask') return
  configs(ctx).put({ ...rec, permissions: { ...rec.permissions, mode: 'auto' } })
  kvSet(ctx.db, SYNCED, JSON.stringify(configs(ctx).get('main'))) // the copy in settings.plugins does not hold permissions: nothing to re-mirror
}
/** Marks a config row saved since structured became the default: only then is its `interactive` an owner choice. */
const INTERACTIVE_V = 2
export const config = (ctx: Ctx): CodeConfig & { permissions: CodePermissions } => {
  const { id: _id, interactiveV, ...c } =  (configs(ctx).get('main') ?? { id: 'main' }) as Partial<CodeConfig> & { id?: string; interactiveV?: number }
  if (interactiveV !== INTERACTIVE_V) delete c.interactive // saved while Live CLI was the default (and so persisted on every save): structured is the default now, an old value is not a choice
  const out = { ...DEFAULT_CONFIG, ...c, ...valid(ctx.settings.get().plugins?.['claude-code']), repos: (c.repos ?? []).map((r) => ({ ...r, permissionMode: r.permissionMode === 'edits' ? 'edits' as const : 'ask' as const })), permissions: { ...DEFAULT_CODE_PERMISSIONS, ...c.permissions } }
  setForgesOff(out.forgesOff)
  for (const k of ['maxBudgetUsd', 'idleCloseMin', 'stallMin', 'turnCapMin', 'maxSessions']) delete (out as Record<string, unknown>)[k] // removed limits: an old saved config may still carry them
  return out
}
/** The settings.plugins copy of a config: absent text is '' (unset). */
const mirror = (ctx: Ctx, c: Partial<CodeConfig>): Record<string, unknown> => {
  const m: Record<string, unknown> = {}
  for (const k of Object.keys(SCALAR) as Key[]) {
    const v = c[k] ?? (TEXT.includes(k) ? '' : undefined)
    if (v !== undefined && (v === '' || valid({ [k]: v })[k] !== undefined)) m[k] = v
  }
  return m
}
export const saveConfig = (ctx: Ctx, c: CodeConfig): void => {
  configs(ctx).put({ ...c, id: 'main', interactiveV: INTERACTIVE_V } as CodeConfig & { id: string }) // the collection stays authoritative for rollback builds
  ctx.settings.put({ plugins: { 'claude-code': mirror(ctx, c) } }, 'owner')
  kvSet(ctx.db, SYNCED, JSON.stringify(configs(ctx).get('main')))
}
/** Boot: the collection differs from the last copy (first run, or an older build wrote it after a rollback) -> copy its valid keys into settings.plugins['claude-code']. Idempotent; never deletes the collection record. */
export function syncCodeConfig(ctx: Ctx): void {
  const rec = configs(ctx).get('main')
  if (!rec) return
  const raw = JSON.stringify(rec)
  if (raw === kvGet(ctx.db, SYNCED)) return
  const m = mirror(ctx, rec)
  if (Object.keys(m).length) ctx.settings.put({ plugins: { 'claude-code': m } }, 'owner')
  kvSet(ctx.db, SYNCED, raw)
}
/** Settings > Coding: let sessions load the owner's user-level Claude Code setup (default off). */
export const useGlobalSetup = (ctx: Ctx): boolean => ctx.settings.pluginSetting('claude-code', 'globalSetup') === true
/** What the owner reads for a session's repo: its label, or "Scratch folder" for a scratch session (no project, no branch worth showing). */
export const repoLabel = (ctx: Ctx, s: { repoId: string; scratch?: true }): string => (s.scratch ? 'Scratch folder' : repoOf(ctx, s.repoId)?.label ?? s.repoId)
export const repoOf = (ctx: Ctx, idOrLabel: string): CodeRepo | undefined => config(ctx).repos.find((r) => r.id === idOrLabel || r.label === idOrLabel)

/** Test seam: the clock. */
export const env = { now: () => Date.now() }

export const cardData = (s: Rec, repoLabel: string): CodeCardData => ({
  sessionId: s.id, ...(s.continuedOn ? { continued: true as const } : {}), title: s.title, repo: repoLabel, ...(s.branch ? { branch: s.branch } : {}), state: s.state, live: s.live,
  ...(s.step ? { step: s.step } : {}), ...(s.profile ? { profile: s.profile.name } : {}),
  files: s.files.slice(0, 30), filesCount: s.files.length, costUsd: s.costUsd, turns: s.turns, startedAt: s.startedAt ?? s.createdAt,
  ...(s.endedAt ? { endedAt: s.endedAt } : {}), ...(s.waiting ? { waiting: s.waiting } : {}), // answerable from the chat card whoever holds it, until the Stage tab can answer it
  ...(s.phase ? { phase: s.phase } : {}), ...(s.editsAuto ? { editsAuto: true as const } : {}), ...(s.error ? { error: s.error.slice(0, 300) } : {}), ...(s.discardedAt ? { discarded: true } : {}), ...resultCard(s.result),
})
/** The result facts a card shows; the worker's message is an excerpt (the notice and status carry all of it). */
const resultCard = (r: Rec['result']): Partial<CodeCardData> => !r ? {} : {
  ...(r.base ? { base: r.base } : {}), ...(r.reviewOn ? { reviewOn: r.reviewOn } : {}),
  ...(r.commitsAhead !== undefined ? { commitsAhead: r.commitsAhead } : {}), ...(r.filesChanged !== undefined ? { filesChanged: r.filesChanged, insertions: r.insertions ?? 0, deletions: r.deletions ?? 0 } : {}),
  ...(r.dirty !== undefined ? { dirty: r.dirty } : {}), ...(r.pushed !== undefined ? { pushed: r.pushed } : {}),
  ...(r.mergedLocally ? { mergedLocally: true } : {}), ...(r.pr ? { pr: r.pr } : {}), ...(r.prNote ? { prNote: r.prNote } : {}), ...(r.message ? { message: r.message.slice(0, 1500) } : {}),
}
/** The plain-text twin of the card: the aria label, and what a model or a text-only client sees. Repo, branch and the worker's summary are in it so a past task can be found by them. */
export const fallback = (s: Rec, repo?: string): string => {
  const where = [repo, s.branch].filter(Boolean).join(' · ')
  const said = s.result?.message ? ` · ${s.result.message.replace(/\s+/g, ' ').slice(0, 200)}` : ''
  return `Coding "${s.title}"${where ? ` · ${where}` : ''} · ${s.phase ?? s.state} · ${s.step ?? '-'} · ${s.files.length} files · ${s.costUsd === 0 && s.turns > 0 ? 'cost n/a' : `$${s.costUsd.toFixed(2)}`}${said}`.slice(0, 600)
}

/** Post the card on first sync, update it in place afterwards. Never throws: a missing card must not break a session. */
export function syncCard(ctx: Ctx, s: Rec): void {
  try {
    const repo = repoLabel(ctx, s) + (s.remote && s.machineLabel ? ` on ${s.machineLabel}` : '')
    const body = {
      data: cardData(s, repo), fallback: fallback(s, repo),
      state: s.state === 'failed' ? ('failed' as const) : s.state === 'queued' || s.live ? ('active' as const) : ('done' as const),
    }
    if (s.cardId && ctx.tx.update(s.cardId, body)) return
    const a = ctx.agents.get(s.agentId)
    if (!a) return
    const e = ctx.tx.add(a.id, a.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', ...body })
    sessions(ctx).put({ ...s, cardId: e.entryId })
    s.cardId = e.entryId
  } catch (e) {
    log.error('claude-code', '[claude-code] card failed:', { extra: e instanceof Error ? e.message : e })
  }
}

export type EventBody = CodeEvent extends infer E ? (E extends unknown ? Omit<E, 'seq' | 'at'> : never) : never

export function addEvent(ctx: Ctx, sessionId: string, ev: EventBody): CodeEvent {
  const seq = ((ctx.db.prepare('SELECT MAX(seq) m FROM claude_code_events WHERE session_id=?').get(sessionId) as { m: number | null }).m ?? 0) + 1
  // token shapes too, not only vault values: output can cat a .env. Per string value, never the serialized row: a greedy match (`entity:\S+`) would eat the closing quote and corrupt the JSON.
  const scrub = (v: unknown): unknown => typeof v === 'string' ? redactSecrets(ctx.vault?.scrubAll?.(v) ?? v) : Array.isArray(v) ? v.map(scrub) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)])) : v
  const full = scrub({ ...ev, seq, at: env.now() }) as CodeEvent
  const json = JSON.stringify(full)
  ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)').run(sessionId, seq, json)
  capEvents(ctx, sessionId, seq)
  if (!termIsPty(ctx, sessionId)) termAppend(ctx, sessionId, codeEventText(full))
  codeBus.emit('event', sessionId, full)
  return full
}
/** A row an older build corrupted (redaction cut its JSON) is skipped: one bad row must not blank the whole session. `limit` of KEEP or more = the whole log, which a long talk can take past the cap (eventcap.ts). */
export const events = (ctx: Ctx, sessionId: string, after = 0, limit = 200): CodeEvent[] =>
  (ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=? AND seq>? ORDER BY seq LIMIT ?').all(sessionId, after, limit >= KEEP ? -1 : limit) as { data: string }[]).flatMap((r) => { try { return [JSON.parse(r.data) as CodeEvent] } catch { return [] } })

/** An archived session takes no new messages from anyone (owner, Bot, routine). Call where a message would start or steer it. */
export function refuseArchived(s: Pick<Rec, 'archivedAt'>): void {
  if (s.archivedAt) throw new HttpError(409, 'This session is archived. Unarchive it to send it work.')
}
/** A new message puts a settled or snoozed session back in the list (any new message reactivates it). Mutates the record the caller saves. */
export function reactivate(s: Pick<Rec, 'settledAt' | 'snoozedUntil'>): void {
  delete s.settledAt
  delete s.snoozedUntil
}
