import { eventLine, quoted } from '../../eventline.js'
import type { WidgetType } from '../types.js'
import { HttpError } from '../../util.js'
import { addRepo, type PickChoice } from './repos.js'
import { create } from './runner.js'

export interface Brief { prompt: string; title?: string; worktree?: string; branch?: string; model?: string; resume?: string }
/** `data` of the `claude-code.pick_repo` card: the brief waiting for a folder, the choices, and the outcome once picked. */
export interface PickRepoData { brief: Brief; asked?: string; choices: PickChoice[]; result?: { sessionId: string; repo: string; title: string } }

const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined)

export const pickRepoWidget: WidgetType = {
  parse(v) {
    const d = v as Partial<PickRepoData>
    const b = d?.brief
    if (!b || typeof b.prompt !== 'string' || !Array.isArray(d.choices)) throw new Error('Invalid pick_repo card')
    const choices = d.choices.slice(0, 20).map((c) => {
      if (typeof c?.path !== 'string' || typeof c.label !== 'string') throw new Error('Invalid pick_repo choice')
      return { path: c.path.slice(0, 1000), label: c.label.slice(0, 80), configured: c.configured === true }
    })
    const r = d.result
    return {
      brief: { prompt: b.prompt.slice(0, 50_000), title: text(b.title, 200), worktree: text(b.worktree, 1000), branch: text(b.branch, 64), model: text(b.model, 100), resume: text(b.resume, 100) },
      ...(text(d.asked, 200) ? { asked: text(d.asked, 200) } : {}), choices,
      ...(r && typeof r.sessionId === 'string' ? { result: { sessionId: r.sessionId, repo: String(r.repo).slice(0, 80), title: String(r.title).slice(0, 200) } } : {}),
    } satisfies PickRepoData
  },
  actions: {
    pick: {
      input: { path: { type: 'string', max: 1000 } },
      async run(ctx, w, input) {
        const d = w.body.data as PickRepoData
        // Only this owner click adds a folder to the approved list; the agent that asked cannot.
        const { repo } = await addRepo(ctx, String(input.path ?? ''))
        const brief = Object.fromEntries(Object.entries(d.brief).filter(([, v]) => v !== undefined)) as unknown as Brief
        const s = await create(ctx, { ...brief, agentId: w.agentId, source: 'user', origin: 'agent', repoId: repo.id })
        if ('needsConfirmation' in s) throw new HttpError(409, `Free memory is ${s.freeMemoryPct}%, below 20%. Start it from the Claude Code panel to confirm.`)
        eventLine(ctx, w.agentId, w.sessionId, `Started coding ${quoted(s.title)}`, { kind: 'code', id: s.id })
        return { data: { ...d, result: { sessionId: s.id, repo: repo.label, title: s.title } }, state: 'done', note: `Started in ${repo.label}` }
      },
    },
  },
}
