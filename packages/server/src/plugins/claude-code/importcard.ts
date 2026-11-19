import { NATIVE_ENGINES, type NativeEngine } from '@boathouse/protocol'
import { S, type ToolDef } from '../../tools/types.js'
import type { WidgetType } from '../types.js'
import { HttpError } from '../../util.js'
import { adopt, listFor } from './import.js'
import { resolveRepo } from './repos.js'

/** `data` of the `claude-code.import` card: the owner's earlier CLI sessions in one repo, as the server read them. Only the ids listed here can be adopted from this card. */
export interface ImportItem { engine: NativeEngine; id: string; title: string; branch?: string; updatedAt: number; messages: number }
export interface ImportData { repo: string; repoLabel: string; items: ImportItem[]; adopted: Record<string, string>; dismissed?: true }
const SHOWN = 6
const key = (e: string, id: string): string => `${e}:${id}`

export const importWidget: WidgetType = {
  parse(v) {
    const d = v as Partial<ImportData>
    if (!d || typeof d.repo !== 'string' || typeof d.repoLabel !== 'string' || !Array.isArray(d.items)) throw new Error('Invalid import card')
    return {
      repo: d.repo.slice(0, 200), repoLabel: d.repoLabel.slice(0, 80),
      items: d.items.slice(0, SHOWN).filter((x): x is ImportItem => !!x && NATIVE_ENGINES.includes(x.engine) && typeof x.id === 'string' && typeof x.title === 'string' && typeof x.updatedAt === 'number')
        .map((x) => ({ engine: x.engine, id: x.id.slice(0, 100), title: x.title.slice(0, 200), ...(typeof x.branch === 'string' ? { branch: x.branch.slice(0, 120) } : {}), updatedAt: x.updatedAt, messages: Number(x.messages) || 0 })),
      adopted: Object.fromEntries(Object.entries(d.adopted && typeof d.adopted === 'object' ? d.adopted : {}).filter(([, v2]) => typeof v2 === 'string').slice(0, SHOWN)),
      ...(d.dismissed ? { dismissed: true as const } : {}),
    } satisfies ImportData
  },
  actions: {
    // Owner click only (widget actions are owner-gated); the Bot that posted the card cannot call this.
    adopt: {
      ownerOnly: true,
      input: { engine: { type: 'string', max: 20 }, id: { type: 'string', max: 100 } },
      async run(ctx, w, i) {
        const d = w.body.data as ImportData
        const item = d.items.find((x) => x.engine === i.engine && x.id === i.id)
        if (!item) throw new HttpError(400, 'That session is not on this card')
        const r = await adopt(ctx, { engine: item.engine, id: item.id, repo: d.repo, agentId: w.agentId })
        return { data: { ...d, adopted: { ...d.adopted, [key(item.engine, item.id)]: r.session.id } }, note: r.already ? 'Already imported' : 'Imported' }
      },
    },
    dismiss: { run: async (_c, w) => ({ data: { ...(w.body.data as ImportData), dismissed: true }, state: 'done', note: 'Not now' }) },
  },
}

/** The Bot asks; the owner chooses. The Bot never sees a title or any transcript text: it learns only how many sessions there are. */
export const importTool: ToolDef = {
  name: 'code_import',
  description: "Offer the owner their earlier Claude Code and Codex sessions in a repo, so they can pick some to continue here. Posts a card the owner answers; you cannot import, read or see those sessions yourself. Use when the owner asks to bring over, continue or import sessions they ran in a terminal.",
  properties: { repo: S('Repo name, or an absolute folder path (omit for the repo used last)') },
  required: [],
  readOnly: true,
  strictLast: true,
  parentOnly: true,
  summary: (i) => `Offer earlier coding sessions${i.repo ? ` in ${String(i.repo)}` : ''}`,
  async run(i, c) {
    const r = await resolveRepo(c.ctx, c.t.agent.id, typeof i.repo === 'string' ? i.repo : undefined)
    if ('ask' in r) throw new Error(`Not offered: ${r.ask}`)
    if ('unapproved' in r) throw new Error('Not offered: that folder is not approved yet. Start a coding task there first so the owner can approve it.')
    const l = await listFor(c.ctx, r.repo.id)
    const items = l.sessions.filter((s) => !s.adopted).slice(0, SHOWN).map((s): ImportItem => ({ engine: s.engine, id: s.id, title: s.title, ...(s.branch ? { branch: s.branch } : {}), updatedAt: s.updatedAt, messages: s.messages }))
    if (!items.length) return `There are no earlier Claude Code or Codex sessions to import in ${r.repo.label}.`
    const data: ImportData = { repo: r.repo.id, repoLabel: r.repo.label, items, adopted: {} }
    c.widget('claude-code.import', data, `Earlier sessions in ${r.repo.label}: ${items.length} the owner can import from this card.`)
    return `Posted a card for the owner with ${items.length} earlier session${items.length === 1 ? '' : 's'} in ${r.repo.label}. They choose; nothing was imported and you cannot see their contents.`
  },
}
