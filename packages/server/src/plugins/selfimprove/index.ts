import { SETTINGS_PATHS } from '@boathouse/protocol'
import { rawCtx } from '../../rawctx.js'
import type { MiddlewareHandler } from 'hono'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { redactSecrets } from '../../redact.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { files } from '../files/tools.js'
import type { PluginManifest } from '../types.js'

const MAX_OCC = 10
const clip = (v: unknown, n: number): string => redactSecrets(typeof v === 'string' ? v.trim() : '').slice(0, n)
const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+/g) ?? []
const slug = (s: string): string => words(s).slice(0, 8).join('-') || 'gap'

// Paused: no Library files (self-improvement/*.md) until a review surface exists; gaps live in this plugin's own kv row.
const KEY = 'selfimprove.gaps'
export interface GapRec { id: string; title: string; status: 'open' | 'resolved'; count: number; first: string; last: string; occ: string[] }
const gaps = (ctx: Ctx): GapRec[] => { try { return JSON.parse(kvGet(ctx.db, KEY) ?? '[]') as GapRec[] } catch { return [] } }
const save = (ctx: Ctx, g: GapRec[]): void => kvSet(ctx.db, KEY, JSON.stringify(g))
export const isOpen = (g: GapRec): boolean => g.status !== 'resolved'
const same = (a: string, b: string): boolean => {
  const x = new Set(words(a)), y = words(b)
  return x.size > 0 && y.length > 0 && y.filter((w) => x.has(w)).length / new Set([...x, ...y]).size >= 0.7
}

interface Gap { title: string; wanted: string; tried: string; why: string; fix: string; context: string }
const stamp = (c: ToolCtx): string => `${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${c.t.agent.name} (${c.t.agent.id}) · session ${c.t.tSessionId}`
const section = (g: Gap, at: string): string =>
  `- ${at}\n  - Wanted: ${g.wanted}\n  - Tried: ${g.tried || '-'}\n  - Why it failed: ${g.why}\n  - Suggested fix: ${g.fix || '-'}\n  - Context: ${g.context || '-'}\n`

/** Record a new gap, or merge into the matching one (count, last seen, capped occurrences; a resolved gap reopens). */
export function logGap(ctx: Ctx, g: Gap, at: string): { rec: GapRec; count: number; reopened: boolean } {
  const now = new Date().toISOString(), all = gaps(ctx), id = slug(g.title)
  const cur = all.find((x) => x.id === id) ?? all.find((x) => same(x.title, g.title))
  const rec: GapRec = cur
    ? { ...cur, status: 'open', count: cur.count + 1, last: now, occ: [...cur.occ, section(g, at)].slice(-MAX_OCC) }
    : { id, title: g.title, status: 'open', count: 1, first: now, last: now, occ: [section(g, at)] }
  save(ctx, cur ? all.map((x) => (x === cur ? rec : x)) : [...all, rec])
  return { rec, count: rec.count, reopened: cur?.status === 'resolved' }
}

const OLD_DIR = 'self-improvement/'
/** Old gap path (`self-improvement/<slug>.md`) or bare id -> id. */
const idOf = (p: string): string => p.replace(OLD_DIR, '').replace(/\.md$/, '')

/** Once: pull gaps the Library-file writer left under `self-improvement/` into the kv row. The files stay untouched. */
function importOldGaps(ctx: Ctx): void {
  if (kvGet(ctx.db, 'selfimprove.imported')) return
  const have = gaps(ctx), add: GapRec[] = []
  const home = (ctx.agents.list().find((a) => a.isMain) ?? ctx.agents.ensureMain()).id
  for (const f of files(ctx).list(home)) {
    if (!f.path?.startsWith(OLD_DIR) || !f.path.endsWith('.md')) continue
    const id = idOf(f.path), field = (k: string): string => new RegExp(`^${k}: (.*)$`, 'm').exec(f.text)?.[1] ?? ''
    if (have.some((g) => g.id === id) || add.some((g) => g.id === id)) continue
    const at = f.text.indexOf('## Occurrences\n')
    add.push({
      id, title: field('title') || id, status: field('status') === 'resolved' ? 'resolved' : 'open', count: Number(field('count')) || 1,
      first: field('first'), last: field('last'), occ: at < 0 ? [] : f.text.slice(at + 15).split(/^(?=- )/m).filter(Boolean),
    })
  }
  if (add.length) save(ctx, [...have, ...add])
  kvSet(ctx.db, 'selfimprove.imported', '1')
}

export function resolveGap(ctx: Ctx, id: string, resolved = true): GapRec | undefined {
  const all = gaps(ctx), g = all.find((x) => x.id === id)
  if (!g) return undefined
  g.status = resolved ? 'resolved' : 'open'
  save(ctx, all)
  return g
}

const HEADER = 'The Tabs app (an AI assistant app) hit the limits below while doing what its owner asked. Work out how to fix or extend the app so each of these works. Each section is one capability gap: what was wanted, what was tried, why it failed, and a suggested fix.\n\n'
/** All open gaps as one prompt for a coding agent. */
export function exportPrompt(ctx: Ctx): string {
  const open = gaps(ctx).filter(isOpen)
  if (!open.length) return ''
  return HEADER + open.map((g, n) => `# ${n + 1}. ${g.title}\nSeen ${g.count}x, first ${g.first.slice(0, 10)}, last ${g.last.slice(0, 10)}\n## Occurrences\n${g.occ.join('')}`).join('\n')
}

const logTool: ToolDef = {
  name: 'log_capability_gap',
  description: 'Call when you can\'t do what the owner asked (no tool, permission or support, repeated failures, "you can\'t X"). Logs it for the developers; same title merges.',
  properties: { title: S('Gap name'), wanted: S('Owner\'s ask'), tried: S('What you tried'), why: S('Error or missing capability'), fix: S('Suggested fix'), context: S('Tools, errors') },
  required: ['title', 'wanted', 'why'],
  summary: () => 'Logged as improvement idea',
  async run(i, c) {
    const g: Gap = { title: clip(str(i.title, 'title'), 80).replace(/\s+/g, ' '), wanted: clip(i.wanted, 600), tried: clip(i.tried, 600), why: clip(i.why, 600), fix: clip(i.fix, 600), context: clip(i.context, 600) }
    if (!g.title || !g.wanted || !g.why) throw new Error('title, wanted and why are required')
    const r = logGap(c.ctx, g, stamp(c))
    return `Logged as ${r.rec.id} (seen ${r.count}x${r.reopened ? ', reopened' : ''}). Carry on and tell the owner plainly what you cannot do.`
  },
}

const manageTool: ToolDef = {
  name: 'improvement_ideas',
  description: 'List logged capability gaps, mark one resolved (action "resolve" with its path), or get all open ones as one prompt for a coding agent (action "prompt").',
  properties: { action: { type: 'string', enum: ['list', 'resolve', 'prompt'] }, path: S('Gap id, for resolve') },
  required: ['action'],
  summary: (i) => `Improvement ideas: ${String(i.action)}`,
  async run(i, c) {
    if (i.action === 'prompt') return exportPrompt(c.ctx) || 'No open gaps.'
    if (i.action === 'resolve') {
      if (!resolveGap(c.ctx, idOf(String(i.path)))) throw new Error('No such gap')
      return `Resolved ${idOf(String(i.path))}.`
    }
    return gaps(c.ctx).map((g) => `${g.id} · ${g.status} · ${g.count}x`).join('\n') || 'No gaps logged.'
  },
}

const selfimprove: PluginManifest = {
  id: 'selfimprove',
  name: 'Self-improvement',
  icon: 'sparkle',
  version: '1.0.0',
  description: 'When a Bot cannot do what you ask, it logs the gap for you to hand to a coding agent',
  tools: [logTool, manageTool],
  hot: [],
  outbound: [],
  suggestable: false,
  listed: true,
  defaultEnabled: true,
  coreSection: 'Self-improvement', // listed under Core in Settings; keeps its own per-Bot switch
  // Once: existing Bots have an explicit plugin list, so defaultEnabled would never reach them. A later per-Bot disable sticks.
  migrate: (ctx) => {
    importOldGaps(ctx)
    if (kvGet(ctx.db, 'selfimprove.given')) return
    for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('selfimprove')) rawCtx(ctx).agents.update(a.id, { plugins: [...a.plugins, 'selfimprove'] })
    kvSet(ctx.db, 'selfimprove.given', '1')
  },
  routes: (app, ctx) => {
    const guard: MiddlewareHandler = async (c, next) => ctx.plugins.isOff('selfimprove') ? c.json({ error: 'off', message: `Self-improvement is off in ${SETTINGS_PATHS.builtIn}` }, 404) : next()
    app.use('/api/selfimprove', guard)
    app.use('/api/selfimprove/*', guard)
    app.get('/api/selfimprove', (c) => c.json(gaps(ctx).map((g) => ({ id: g.id, path: g.id, title: g.title, status: g.status, count: g.count, last: g.last }))))
    app.get('/api/selfimprove/prompt', (c) => c.json({ prompt: exportPrompt(ctx) }))
  },
}
export default selfimprove
