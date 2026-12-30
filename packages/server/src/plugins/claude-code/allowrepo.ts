import { CODE_ENGINES, CODE_LOCAL_MACHINE, PROFILE_ID, type CodeEngineId, type Initiator } from '@tabs/protocol'
import type { WidgetType } from '../types.js'
import { HttpError } from '../../util.js'
import { cloneProject, cloneUrl } from './addproject.js'
import { safeDir } from './routes.sessions.js'
import { addRepo } from './repos.js'
import { create } from './runner.js'
import type { Rec } from './store.js'

export interface Brief { prompt: string; title?: string; worktree?: string; branch?: string; model?: string; effort?: Rec['effort']; engine?: CodeEngineId; resume?: string; /** The engine account (profile id) the start named; the card names it. */ profile?: string; /** Asked for bypassPermissions: create re-checks the owner's switch when Allow is tapped. */ bypass?: true }
/** `data` of the `claude-code.allow_repo` card: the brief waiting on a folder the owner has not approved yet, and the outcome once answered. */
export interface AllowRepoData { /** The Bot named a repository URL: Allow clones it into the projects folder first, then starts. */ cloneUrl?: string; brief: Brief; path: string; /** The path with ~ for the home dir, for the muted second line. */ shown?: string; label: string; question: string; /** The paired computer the folder is on; none = the server's own. */ machineId?: string; /** What raised the card: the session it starts runs as that request did (a card from before this was stored has none and starts tainted, as an agent's). */ source?: Initiator; tainted?: true; taintSources?: string[]; result?: { sessionId: string; repo: string; title: string }; declined?: true }

const SOURCES: Initiator[] = ['user', 'routine', 'task', 'heartbeat', 'agent']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined)

export const allowRepoWidget: WidgetType = {
  parse(v) {
    const d = v as Partial<AllowRepoData>
    const b = d?.brief
    if (!b || typeof b.prompt !== 'string' || typeof d.path !== 'string' || typeof d.label !== 'string') throw new Error('Invalid allow_repo card')
    const r = d.result
    return {
      brief: { prompt: b.prompt.slice(0, 50_000), title: text(b.title, 200), worktree: text(b.worktree, 1000), branch: text(b.branch, 64), model: text(b.model, 100), effort: EFFORTS.find((x) => x === b.effort), engine: CODE_ENGINES.find((x) => x === b.engine), resume: text(b.resume, 100), profile: typeof b.profile === 'string' && PROFILE_ID.test(b.profile) ? b.profile : undefined, bypass: b.bypass === true ? true : undefined },
      ...(SOURCES.includes(d.source as Initiator) ? { source: d.source } : {}), ...(d.tainted ? { tainted: true as const } : {}), ...(Array.isArray(d.taintSources) ? { taintSources: d.taintSources.filter((x): x is string => typeof x === 'string').slice(0, 20).map((x) => x.slice(0, 100)) } : {}),
      ...(typeof d.machineId === 'string' && d.machineId ? { machineId: d.machineId.slice(0, 200) } : {}), path: d.path.slice(0, 1000), ...(typeof d.shown === 'string' ? { shown: d.shown.slice(0, 1000) } : {}), label: d.label.slice(0, 80), question: String(d.question ?? '').slice(0, 300),
      ...(r && typeof r.sessionId === 'string' ? { result: { sessionId: r.sessionId, repo: String(r.repo).slice(0, 80), title: String(r.title).slice(0, 200) } } : {}),
      ...(typeof d.cloneUrl === 'string' ? { cloneUrl: cloneUrl(d.cloneUrl) } : {}),
      ...(d.declined ? { declined: true as const } : {}),
    } satisfies AllowRepoData
  },
  actions: {
    allow: {
      ownerOnly: true, // the real owner or an owner-grant device; a limited device token is refused, as on import's adopt
      async run(ctx, w) {
        const d = w.body.data as AllowRepoData
        // Only this owner click adds a folder to the approved list; the agent that asked cannot.
        const { repo } = d.cloneUrl ? await cloneProject(ctx, d.cloneUrl, undefined, safeDir) : await addRepo(ctx, d.path, undefined, d.machineId)
        const brief = Object.fromEntries(Object.entries(d.brief).filter(([, v]) => v !== undefined)) as unknown as Brief
        const legacy = !d.source // an old card has no record of what raised it: unattended and tainted, never a clean owner session
        const s = await create(ctx, { ...brief, agentId: w.agentId, source: d.source ?? 'agent', origin: 'agent', repoId: repo.id, machineId: repo.machineId ?? CODE_LOCAL_MACHINE, ...(legacy || d.tainted ? { tainted: true } : {}), ...(d.taintSources?.length ? { taintSources: d.taintSources } : {}) })
        if ('needsConfirmation' in s) throw new HttpError(409, `Free memory is ${s.freeMemoryPct}%, below 20%. Close other apps and tap Allow again.`)
        return { data: { ...d, result: { sessionId: s.id, repo: repo.label, title: s.title } }, state: 'done', note: `Started in ${repo.label}` }
      },
    },
    decline: { run: async (_c, w) => ({ data: { ...(w.body.data as AllowRepoData), declined: true }, state: 'done', note: 'Not now' }) },
  },
}
