import { S, str, optNum, type ToolDef } from '../../tools/types.js'
import { guard, MAX_ACTIVE_ROUTINES } from '../../tools/routines.js'
import { createWatch, removeWatch } from './engine.js'
import { LIMITS, watchesOf, type Watch, type WatchKind } from './store.js'

const KINDS: WatchKind[] = ['git', 'github', 'url', 'log', 'command', 'schedule']
export const view = (w: Watch) => ({ id: w.id, name: w.name, kind: w.kind, config: w.config, everyMinutes: Math.round(w.everyMs / 60_000), createdBy: w.createdBy, status: w.paused ? `paused (${w.paused})` : 'watching', lastCheckedAt: w.lastCheckedAt ?? null, lastChangeAt: w.lastChangeAt ?? null, lastEvent: w.lastEvent ?? null, failures: w.failures, lastError: w.lastError ?? null })

export const watchTools: ToolDef[] = [
  {
    name: 'watch_create', strictLast: true,
    description: `Set a standing watch that wakes you only on a real change. kind: git (source), github (repo, what; read-only, through the owner's sign-in), url (a public page), log (path, pattern), command (read-only, run in your home), schedule (cron, prompt: a routine). Polling is never faster than ${LIMITS.minMs.git / 60000} to ${LIMITS.minMs.github / 60000} minutes, by kind. One that reaches outside your computer (url, https git, github) waits for the owner to allow it. You cannot change it or make it faster afterwards: delete it and ask.`,
    properties: { kind: { type: 'string', enum: KINDS }, name: S('Short name'), every_minutes: { type: 'number', description: 'Poll gap (raised to the kind\'s minimum)' }, source: S('git: repo folder in your home, or https URL'), branch: S('git/github ci: one branch'), repo: S('github: owner/name'), what: { type: 'string', enum: ['prs', 'issues', 'ci'] }, url: { type: 'string' }, path: S('log: file in your home'), pattern: S('log/command: short regex to match lines'), command: { type: 'string' }, cron: S('5-field cron'), prompt: S('schedule: what to do') },
    required: ['kind', 'name'],
    surface: (i) => (i.kind === 'schedule' ? 'automation_write' : undefined), // a schedule watch is a routine: it asks like routine_create
    gateWhenTainted: true, // after reading outside content (a PR comment, a page) a new watch asks the owner: it is the way injected text would try to widen what wakes or reaches out
    gateWhenChatTainted: true,
    summary: (i) => `Watch (${String(i.kind)}): ${String(i.name ?? '').slice(0, 80)}`,
    async prepare(i, c) { if (i.kind === 'schedule' && typeof i.prompt === 'string') guard(c, i.prompt); return i },
    async run(i, c) {
      if (i.kind === 'schedule') {
        guard(c, str(i.prompt, 'prompt'))
        if (c.ctx.scheduler.list(c.t.agent.id).filter((x) => x.state === 'active').length >= MAX_ACTIVE_ROUTINES) throw new Error(`This Bot already has ${MAX_ACTIVE_ROUTINES} active routines, the limit. Pause or delete one before creating another.`)
      }
      const config = Object.fromEntries(['source', 'branch', 'repo', 'what', 'url', 'path', 'pattern', 'command', 'cron', 'prompt'].map((k) => [k, i[k]]))
      const w = createWatch(c.ctx, { agentId: c.t.agent.id, kind: str(i.kind, 'kind') as WatchKind, name: str(i.name, 'name'), everyMinutes: optNum(i.every_minutes), config, by: 'bot' })
      return `Created watch ${w.id.slice(0, 8)} "${w.name}", polling every ${Math.round(w.everyMs / 60000)} min.${w.paused === 'approval' ? ' It reaches outside your computer, so the owner has to allow it first; it will not poll until then.' : ''}`
    },
  },
  {
    name: 'watch_list', readOnly: true, strictLast: true,
    description: 'List your watches and when each last checked and last saw a change.',
    properties: {}, required: [], summary: () => 'List watches',
    async run(_i, c) { return JSON.stringify(watchesOf(c.ctx).list(c.t.agent.id).map(view), null, 1) },
  },
  {
    name: 'watch_delete', strictLast: true,
    description: 'Delete a watch you created (by id or its first 8 characters). Watches the owner made are theirs to delete.',
    properties: { id: S('Watch id') }, required: ['id'],
    summary: (i) => `Delete watch ${String(i.id ?? '').slice(0, 8)}`,
    async run(i, c) {
      const id = str(i.id, 'id')
      const w = watchesOf(c.ctx).list(c.t.agent.id).find((x) => x.id === id || x.id.startsWith(id))
      if (!w) return 'No such watch.'
      if (w.createdBy !== 'bot') return 'The owner made that watch; only they can delete it.'
      removeWatch(c.ctx, w)
      return 'Deleted.'
    },
  },
]
