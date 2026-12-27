import { CODE_SESSION_STATES, OPEN_SESSION_TO_APPROVE, wholeCommandShown, type CodeCardData } from '@boathouse/protocol'
import { HttpError } from '../../util.js'
import { dropAll } from './attach.js'
import type { PluginManifest, WidgetAction } from '../types.js'
import { pollWatches } from './prwatch.js'
import { discard, pollPrs, refresh, sharedWorktree } from './finish.js'
import { syncRemotes, watchGit } from './pull.js'
import { ownWorktree } from './ship.js'
import { reconcileItems } from './codeinbox.js'
import { hookRoutes } from './policy.js'
import { outsideMcp } from './outside.js'
import { extraDirs, prune, startCheckpoints } from './checkpoint.js'
import { startRewind } from './rewind.js'
import { codeRoutes } from './routes.js'
import { stoppedByOwner } from './botwake.js'
import { resumeWakes } from './delegate.js'
import { dropJobFiles, haltSessions, liveRec, save, measureRecovered, recoverQuick, type Recovery, resume, steer, stop, tick, watch } from './runner.js'
import { removeScratchDir } from './scratch.js'
import { startScratchCap } from './scratchops.js'
import { remoteMcpRoutes } from './remotebrowser.js'
import { CODE_SETTINGS, config, migrateAutoPermissions, repoOf, sessions, syncCodeConfig } from './store.js'
import { git, removeWorktree } from './git.js'
import { lockSessionWorktrees } from './wtsafe.js'
import { installLayoutHooks } from './wtlayout.js'
import { removeTaskRepos } from './taskfolder.js'
import { allowRepoWidget } from './allowrepo.js'
import { approveSkipped, questionsWidget } from './prompts.js'
import { codeTools } from './tools.js'
import { gitBacked, NO_GIT_SESSION, offHint, withCoding } from './gate.js'
import { botsOf, rehome } from './control.js'
import { importWidget } from './importcard.js'
import { linkMachineWidget } from './linkmachine.js'
import { dropFromIndex, ensureSearch } from './search.js'
import { codeContext } from './repos.js'
import { termUpgrades } from './termroutes.js'
import { shellUpgrades } from './viewroutes.js'
import { needsHuman } from './afterthefact.js'
import { afterTheFact } from './engines.js'
import { watchStartEngines } from './startengines.js'
import { startAutoMove } from './automove.js'
import { startRemoteTasks } from './delegatemachine.js'
import { watchPeers } from './peers.js'
import { cleanupTick } from './wtcleanup.js'
import { sweepLifecycle } from './lifesweep.js'
import { sweepSecretFiles } from './secrettool.js'
import { sweepTools } from './toolsweep.js'
import { keepStarting } from './unsent.js'

afterTheFact.needsHuman = needsHuman // engines whose agent decides what it asks check unasked calls against this policy

/** Per-turn orchestration guidance (here, not in prompt.ts). */
export const ORCHESTRATE = 'Several independent coding tasks: one code start each in the same round (every session gets its own worktree). Then code_status with wait any or all returns when they reach needs_you, ready, failed or done, instead of polling. To compare approaches, read each one\'s files and measured diff in code_status and tell the owner which to land. Before code finish ask which result to land, unless they already said. The owner can type into the same session at any time, and so can you: read its recent activity in code_status (the owner\'s messages are labelled) before you steer, do not fight the owner\'s direction, and queue (queue true) rather than interrupt when they are mid-conversation. If code_status says the owner is typing in it, ending it needs their approval card.'
const GUIDE = [
  'Claude Code is only for real multi-file coding in a repo: start sessions with the code tool (start, message, finish, stop); the owner can also start one from the Coding pane (Cmd+Shift+C). If a session shows in code_status you may read and steer it.',
  'Take everything from what the owner said: the repo (names in the repo list), the engine, model and effort words, the follow-up. Write a clear, self-contained brief: the worker sees nothing else from this chat. If the tool says the repo or session is unclear, ask in plain words. A new folder gets an Allow card in the chat. The server adds the branch and pull-request instructions itself.',
  'Sessions run in the background. When one ends the owner is notified directly, with facts measured from git and GitHub next to the worker\'s own message, and you are woken when it fails or the owner stops it (then tell the owner in plain words and offer to retry). A finish, a question and a permission are already on cards the owner sees: do not retell them and do not poll (code_status shows where it stands). Follow-ups go to the running session with message; do not stop or restart it to deliver them.',
  'When a session waits on a permission, the owner answers the Approve/Deny card; you cannot approve for them.',
  "Only when the owner asks for a session without approval cards, pass permissionMode 'bypassPermissions' on start or message. It works only while the owner has turned on 'Allow bypass-permissions coding sessions' in the Claude Code app's settings; if the tool refuses, tell them that, since you cannot turn it on.",
  'You do not merge. Never claim a push, pull request or merge happened unless code_status says so.',
].join(' ')

/** Throws on bad data. */
const parseCard = (v: unknown): CodeCardData => {
  const d = v as Partial<CodeCardData>
  if (!d || typeof d !== 'object' || typeof d.sessionId !== 'string' || typeof d.title !== 'string' || typeof d.repo !== 'string' || !CODE_SESSION_STATES.includes(d.state as never) || typeof d.live !== 'boolean') throw new Error('Invalid coding card')
  if (!Array.isArray(d.files) || d.files.some((f) => typeof f !== 'string') || typeof d.filesCount !== 'number' || typeof d.costUsd !== 'number' || typeof d.turns !== 'number' || typeof d.startedAt !== 'number') throw new Error('Invalid coding card')
  return { ...d, title: d.title.slice(0, 200), files: d.files.slice(0, 30), ...(typeof d.message === 'string' ? { message: d.message.slice(0, 1500) } : {}) } as CodeCardData
}

const sid = (w: { body: { data: unknown } }): string => (w.body.data as CodeCardData).sessionId
/** Answer the session's pending permission card from its own card. `approvalId` is the ask the card showed: a click that lands after the next ask replaced it (a double-click, a slow update) must not answer a call the owner never saw. Older clients send none. */
const answer = (resolution: 'allow-once' | 'deny', note: string): WidgetAction['run'] => async (ctx, w, i) => {
  const rec = liveRec(ctx, sid(w)) ?? sessions(ctx).get(sid(w))
  if (!rec?.waiting?.approvalId) throw new HttpError(409, 'Nothing is waiting for approval')
  if (typeof i.approvalId !== 'string' || i.approvalId !== rec.waiting.approvalId) throw new HttpError(409, 'The session asked for something else since; look at the card again.')
  if (resolution === 'allow-once' && !wholeCommandShown(rec.waiting)) throw new HttpError(409, OPEN_SESSION_TO_APPROVE) // no client may approve a command its card did not show whole
  ctx.gate.settle(rec.waiting.approvalId, resolution)
  return { note }
}
const act = (f: (...a: Parameters<NonNullable<WidgetAction['run']>>) => Promise<unknown>, note: string): WidgetAction['run'] => async (...a) => (await f(...a), { note })

/** Handed from migrate to start. */
let pending: Recovery[] = []

const plugin: PluginManifest = {
  id: 'claude-code',
  capabilities: ['gate', 'host_shell'], // host_shell: ctx.bridge only (a session on a paired computer runs and checks folders through its daemon); no host_* tool surface, so the gate is unchanged
  name: 'Claude Code',
  icon: 'code',
  version: '1.0.0',
  app: true,
  description: 'Claude Code sessions your Bot runs in your repos, with approvals',
  tools: codeTools,
  untrusted: ['code_status'], // worker text: taints before the call, so a sibling outbound call in the same round is gated too
  halt: haltSessions,
  client: { ios: 'bespoke' }, // iOS draws claude-code.session / allow_repo via WidgetCards.custom: no `cards` here
  /** A scoped pairing code (`pnpm pair --owner --code-only`) lets another Tabs server drive coding sessions here and nothing else. */
  principalScopes: { code: ['/api/claude-code/sessions', '/api/claude-code/accept-session', '/api/claude-code/summary', '/api/claude-code/machines', '/api/claude-code/machine', '/api/claude-code/browse', '/api/claude-code/repos/candidates', '/api/claude-code/start-engines', '/api/claude-code/engines', '/api/claude-code/start-attachments', '/api/claude-code/commands', '/api/approvals/'] },
  settings: CODE_SETTINGS, // the collection claude_code_config mirrors it for rollback builds
  hot: [],
  outbound: [],
  defaultEnabled: true,
  everyBot: true,
  collections: ['engine_launch', 'claude_code_peers', 'claude_code_sessions', 'claude_code_merges' /* the merge pipeline is gone; the table stays declared so existing data is neither dropped nor migrated */, 'claude_code_config', 'claude_code_profiles', 'claude_code_outside', 'claude_code_groups', 'claude_code_host_folders', 'claude_code_unsent', 'claude_code_prwatch'],
  schema: ['CREATE TABLE IF NOT EXISTS claude_code_events(session_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(session_id, seq))'],
  guide: GUIDE,
  ambient: true, // so a Bot with coding off can be told it is one step away; the hook stays a config read
  context: (ctx, a, has) => { if (!has('code')) return offHint(ctx, a); const c = codeContext(ctx, a.id); return c ? `${c} ${ORCHESTRATE}` : undefined }, // the guidance rides only with a repo or a running session, so a Bot with no coding setup carries no extra line
  turnAgent: (ctx, a) => withCoding(ctx, a), // a Bot that takes part in an open session gets the tools for that turn; nothing stored changes
  denyTool: (ctx, t, def) => (def.name === 'code_pr' && !gitBacked(ctx, t.agent) ? NO_GIT_SESSION : undefined),
  // What another plugin may ask about one session (failure follow-up); through ctx.plugins.call, so the runner runs with this plugin's ctx and its own checks.
  async serve(ctx, name, ...a) {
    const id = String(a[0])
    if (name === 'sessionState') { const s = sessions(ctx).get(id); return s ? { id: s.id, state: s.state, cwd: s.cwd, sdkSessionId: s.sdkSessionId, archivedAt: s.archivedAt, discardedAt: s.discardedAt } : undefined }
    if (name === 'continueSession') return resume(ctx, id, String(a[1]), false, [String(a[2])], { from: 'system', quiet: true }) // a "continue" to a session that already ran: never a new one
    throw new Error(`claude-code serves no ${name}`)
  },
  contextOrder: 50,
  widgets: {
    'claude-code.allow_repo': allowRepoWidget,
    'claude-code.questions': questionsWidget,
    'claude-code.import': importWidget,
    'claude-code.link-machine': linkMachineWidget,
    'claude-code.session': {
      parse: parseCard,
      actions: {
        stop: { run: act(async (ctx, w) => { await stop(ctx, sid(w), true); stoppedByOwner(ctx, sid(w)) }, 'Stopped') },
        steer: { input: { text: { type: 'string', max: 4000 } }, run: act((ctx, w, i) => steer(ctx, sid(w), String(i.text ?? '')), 'Sent') },
        approve: { input: { approvalId: { type: 'string', max: 200 } }, run: answer('allow-once', 'Approved') },
        deny: { input: { approvalId: { type: 'string', max: 200 } }, run: answer('deny', 'Denied') },
        refresh: { run: act((ctx, w) => refresh(ctx, sid(w)), 'Refreshed') },
        discard: { confirm: true, run: act((ctx, w) => discard(ctx, sid(w)), 'Discarded') },
        resume: { run: async (ctx, w) => { const r = await resume(ctx, sid(w)); if (r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Resume it again once memory is free.`); return { note: 'Resumed' } } },
      },
    },
  },
  status: (ctx) =>
    ({ state: 'ready' }),
  migrate: (ctx) => {
    syncCodeConfig(ctx)
    migrateAutoPermissions(ctx)
    ensureSearch(ctx) // optional: a SQLite without FTS5 only turns session search off
    pending = recoverQuick(ctx) // local state only: git facts for a dozen old worktrees took over 30 s and held boot, so they run from `start`
  },
  start: (ctx) => {
    let sweeping = false
    let recovering = true
    void measureRecovered(ctx, pending).finally(() => { recovering = false })
    resumeWakes(ctx) // helper results still owed to a parent from before the restart
    installLayoutHooks((p) => config(ctx).repos.find((r) => r.path === p))
    extraDirs.of = (id) => sessions(ctx).get(id)?.taskRepos?.map((r) => ({ name: r.name, cwd: r.cwd })) ?? [] // turn checkpoints follow every repository of a task folder
    void lockSessionWorktrees(ctx).catch(() => {}) // sessions made before locking existed
    pending = []
    sweepSecretFiles() // typed secrets older than 24 h: the in-process timer does not survive a restart
    setInterval(() => sweepSecretFiles(), 3600_000).unref()
    setTimeout(() => void cleanupTick(ctx, true).catch(() => {}), 90_000).unref() // once soon after start
    const t = setInterval(() => {
      tick(ctx)
      if (!recovering) void cleanupTick(ctx).catch(() => {}) // worktree and file cleanup, off until a rule is on; at most hourly
      try { sweepLifecycle(ctx); if (!recovering) sweepTools(ctx) } catch { /* the sweep never stops the tick */ }
      if (!recovering) void pollPrs(ctx).catch(() => {}) // about every 2 min per session, never overlapping; not while boot facts are being written to the same records
      if (!recovering) void pollWatches(ctx).catch(() => {}) // watched pull requests, about every 2 min each
      if (!recovering) void syncRemotes(ctx).catch(() => {}) // fresh ahead/behind, and the optional fast-forward
      if (!recovering) void watchGit(ctx).catch(() => {}) // a `codegit` event when a session's branch state changes, so Details need not poll
      if (sweeping) return
      sweeping = true
      void watch(ctx).catch(() => {}).finally(() => { sweeping = false })
    }, 15_000)
    t.unref()
    const off = ctx.hub.subscribe((ch, p) => { if (ch === 'agent' && (p as { skipPermissions?: boolean }).skipPermissions) approveSkipped(ctx, (p as { id: string }).id) })
    const offCk = startCheckpoints(ctx)
    const offRw = startRewind(ctx)
    const offEng = watchStartEngines(ctx) // the New tab's engine list: warm now, kept fresh
    const offCap = startScratchCap(ctx)
    const offPeers = watchPeers(ctx) // linked servers' online state and sessions, for the machine picker and the list
    const offMove = startAutoMove(ctx) // sessions driven on another computer's daemon move to that computer's own server (owner confirmed once)
    const offRemote = startRemoteTasks(ctx) // helpers a linked server runs wake their parent here (delegatemachine.ts)
    return () => (clearInterval(t), off(), offCk(), offRw(), offCap(), offEng(), offPeers(), offMove(), offRemote())
  },
  onAgentDelete: async (ctx, agentId) => {
    for (const s of sessions(ctx).list(agentId)) {
      const others = botsOf(s).filter((b) => b !== agentId && ctx.agents.get(b))
      if (others.length) { // another Bot takes part in it: it is not this Bot's to delete or stop; the first other participant becomes its home
        const r = liveRec(ctx, s.id) ?? s
        r.bots = botsOf(r).filter((b) => b !== agentId)
        rehome(ctx, r, others[0]!)
        save(ctx, r, true)
        continue
      }
      if (s.live) await stop(ctx, s.id).catch(() => {})
      dropAll(ctx, s.id) // its attachments go with it
      // Prune the session's own worktree and branch. Plain remove/-d refuse a dirty tree or unmerged branch, so unfinished work stays.
      const repo = repoOf(ctx, s.repoId)
      if (s.taskRepos?.length) await removeTaskRepos(s).catch(() => [])
      if (repo && s.branch && s.cwd !== repo.path && ownWorktree(s, repo.path) && !sharedWorktree(ctx, s, agentId)) {
        await removeWorktree(repo.path, s.cwd, s.id).then(() => git(repo.path, ['branch', '-d', s.branch!])).catch(() => {})
      }
      if (s.scratch) removeScratchDir(ctx, s.cwd) // its folder goes with its Bot (deleting the Bot is the confirm)
      if (repo && ownWorktree(s, repo.path)) await prune(repo.path, s.id) // from the repo, even when the folder is already gone
      ctx.inbox.retract(`code:${s.id}`)
      sessions(ctx).del(s.id)
      dropJobFiles(ctx, s.id)
      keepStarting(ctx, s.id, undefined)
      ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(s.id) // its transcript goes too, as when the owner deletes one session
      dropFromIndex(ctx, s.id)
    }
  },
  inbox: {
    reconcile: reconcileItems,
  },
  publicRoutes: (app, ctx) => { hookRoutes(app, ctx); outsideMcp(app, ctx); remoteMcpRoutes(app, ctx) }, // /mcp checks its own token, loopback and Host
  routes: codeRoutes,
  upgrades: (ctx) => [...termUpgrades(ctx), ...shellUpgrades(ctx)],
}
export default plugin
