import { CODE_SESSION_STATES, type CodeCardData } from '@boathouse/protocol'
import { resolveKey } from '../../providers/keys.js'
import { HttpError } from '../../util.js'
import type { PluginManifest, WidgetAction } from '../types.js'
import { enqueue, push, recoverMerges } from './merge.js'
import { discard, pollPrs, refresh } from './finish.js'
import { reconcileItems } from './codeinbox.js'
import { hookRoutes } from './policy.js'
import { codeRoutes } from './routes.js'
import { haltSessions, liveRec, recoverAll, resume, steer, stop, tick, watch } from './runner.js'
import { CODE_SETTINGS, config, merges, repoOf, sessions, syncCodeConfig } from './store.js'
import { git } from './git.js'
import { pickRepoWidget } from './pickrepo.js'
import { approveSkipped, questionsWidget } from './prompts.js'
import { codeTools } from './tools.js'
import { termUpgrades } from './termroutes.js'

const GUIDE = [
  'Claude Code is an app. You run its sessions yourself with the claude_code_* tools (start, status, steer, interrupt, note, wait, resume, logs, stop); the owner does not start them by hand.',
  'If no repo is named or configured, claude_code_start posts a Choose repo card, so never ask for a path. Write a clear, self-contained brief.',
  'status shows the worker tree (turn id, last brief); pass its turn id as expectedTurnId when steering. Use wait instead of polling.',
  'Sessions run in the background. When one ends the owner gets the full result in chat by itself (you are not woken): do not promise to report back and do not retell it unless asked. The owner can type into a live session (it shows as Owner); do not stop or restart it to deliver that.',
  'When a session waits on a permission, the owner answers the Approve/Deny card; you cannot approve for them.',
  'Do QA, open PRs or merge only when the owner asks. Never claim a merge or push happened unless claude_code_status says so.',
].join(' ')

/** Throws on bad data. */
const parseCard = (v: unknown): CodeCardData => {
  const d = v as Partial<CodeCardData>
  if (!d || typeof d !== 'object' || typeof d.sessionId !== 'string' || typeof d.title !== 'string' || typeof d.repo !== 'string' || !CODE_SESSION_STATES.includes(d.state as never) || typeof d.live !== 'boolean') throw new Error('Invalid coding card')
  if (!Array.isArray(d.files) || d.files.some((f) => typeof f !== 'string') || typeof d.filesCount !== 'number' || typeof d.costUsd !== 'number' || typeof d.turns !== 'number' || typeof d.startedAt !== 'number') throw new Error('Invalid coding card')
  return { ...d, title: d.title.slice(0, 200), files: d.files.slice(0, 30), ...(typeof d.message === 'string' ? { message: d.message.slice(0, 1500) } : {}) } as CodeCardData
}

const sid = (w: { body: { data: unknown } }): string => (w.body.data as CodeCardData).sessionId
/** Answer the session's pending permission card from its own card. */
const answer = (resolution: 'allow-once' | 'deny', note: string): WidgetAction['run'] => async (ctx, w) => {
  const rec = liveRec(ctx, sid(w)) ?? sessions(ctx).get(sid(w))
  if (!rec?.waiting?.approvalId) throw new HttpError(409, 'Nothing is waiting for approval')
  ctx.gate.settle(rec.waiting.approvalId, resolution)
  return { note }
}
const act = (f: (...a: Parameters<NonNullable<WidgetAction['run']>>) => Promise<unknown>, note: string): WidgetAction['run'] => async (...a) => (await f(...a), { note })

const plugin: PluginManifest = {
  id: 'claude-code',
  capabilities: ['gate'],
  name: 'Claude Code',
  icon: 'code',
  version: '1.0.0',
  app: true,
  description: 'Claude Code sessions your Bot runs in your repos, with approvals',
  tools: codeTools,
  halt: haltSessions,
  client: { ios: 'bespoke' }, // iOS draws claude-code.session / pick_repo via WidgetCards.custom: no `cards` here
  settings: CODE_SETTINGS, // the collection claude_code_config mirrors it for rollback builds
  hot: [],
  outbound: [],
  defaultEnabled: true,
  collections: ['claude_code_sessions', 'claude_code_merges', 'claude_code_config'],
  schema: ['CREATE TABLE IF NOT EXISTS claude_code_events(session_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(session_id, seq))'],
  guide: GUIDE,
  widgets: {
    'claude-code.pick_repo': pickRepoWidget,
    'claude-code.questions': questionsWidget,
    'claude-code.session': {
      parse: parseCard,
      actions: {
        stop: { run: act((ctx, w) => stop(ctx, sid(w)), 'Stopped') },
        steer: { input: { text: { type: 'string', max: 4000 } }, run: act((ctx, w, i) => steer(ctx, sid(w), String(i.text ?? '')), 'Sent') },
        approve: { run: answer('allow-once', 'Approved') },
        deny: { run: answer('deny', 'Denied') },
        merge: { confirm: true, run: act(async (ctx, w) => void enqueue(ctx, sid(w), 'merge'), 'Queued for QA and merge; you will get a push prompt when it is ready') },
        refresh: { run: act((ctx, w) => refresh(ctx, sid(w)), 'Refreshed') },
        discard: { confirm: true, run: act((ctx, w) => discard(ctx, sid(w)), 'Discarded') },
        resume: { run: async (ctx, w) => { const r = await resume(ctx, sid(w)); if (r) throw new HttpError(409, `Only ${r.freeMemoryPct}% of memory is free. Resume it again once memory is free.`); return { note: 'Resumed' } } },
      },
    },
  },
  status: (ctx) =>
    config(ctx).auth === 'apiKey' && !resolveKey(ctx, 'anthropic') ? { state: 'needs_connection', hint: 'Claude Code is set to use an Anthropic API key and none is saved. Add one, or switch Claude Code back to your Claude login.' }
    : { state: 'ready' },
  connectVia: () => ({ kind: 'key', provider: 'anthropic', label: 'Anthropic API key' }),
  migrate: async (ctx) => {
    syncCodeConfig(ctx)
    await recoverAll(ctx) // state, then facts + phase + the restart notice; also gives every old record its phase
    await recoverMerges(ctx)
  },
  start: (ctx) => {
    let sweeping = false
    const t = setInterval(() => {
      tick(ctx)
      void pollPrs(ctx).catch(() => {}) // about every 2 min per session, never overlapping
      if (sweeping) return
      sweeping = true
      void watch(ctx).catch(() => {}).finally(() => { sweeping = false })
    }, 15_000)
    t.unref()
    const off = ctx.hub.subscribe((ch, p) => { if (ch === 'agent' && (p as { skipPermissions?: boolean }).skipPermissions) approveSkipped(ctx, (p as { id: string }).id) })
    return () => (clearInterval(t), off())
  },
  onAgentDelete: async (ctx, agentId) => {
    for (const s of sessions(ctx).list(agentId)) {
      if (s.live) await stop(ctx, s.id).catch(() => {})
      // Prune the session's own worktree and branch. Plain remove/-d refuse a dirty tree or unmerged branch, so unfinished work stays.
      const repo = repoOf(ctx, s.repoId)
      if (repo && s.branch && s.cwd !== repo.path && s.cwd.includes('/worktrees/')) {
        await git(repo.path, ['worktree', 'remove', s.cwd]).then(() => git(repo.path, ['branch', '-d', s.branch!])).catch(() => {})
      }
      ctx.inbox.retract(`code:${s.id}`)
      sessions(ctx).del(s.id)
    }
  },
  inbox: {
    reconcile: reconcileItems,
    act: async (ctx, item, action) => {
      if (action.id !== 'push') throw new HttpError(400, 'Unknown action')
      const job = merges(ctx).get(item.id.replace(/^merge:/, ''))
      if (!job) throw new HttpError(404, 'No such merge')
      await push(ctx, job.id)
    },
  },
  publicRoutes: hookRoutes,
  routes: codeRoutes,
  upgrades: termUpgrades,
}
export default plugin
