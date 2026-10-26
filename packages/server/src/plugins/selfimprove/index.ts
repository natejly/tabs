import type { MiddlewareHandler } from 'hono'
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { redactSecrets } from '../../redact.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { createFile, files, writeFile } from '../files/tools.js'
import type { PluginManifest } from '../types.js'

const DIR = 'self-improvement/', MAX_OCC = 10
const clip = (v: unknown, n: number): string => redactSecrets(typeof v === 'string' ? v.trim() : '').slice(0, n)
const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+/g) ?? []
const slug = (s: string): string => words(s).slice(0, 8).join('-') || 'gap'

/** The Library owner: the main Bot, so every Bot's gaps land in one folder. */
const home = (ctx: Ctx): string => (ctx.agents.list().find((a) => a.isMain) ?? ctx.agents.ensureMain()).id
const gaps = (ctx: Ctx): BotFile[] => files(ctx).list(home(ctx)).filter((f) => f.path?.startsWith(DIR) && f.path.endsWith('.md'))
const field = (f: BotFile, k: string): string => new RegExp(`^${k}: (.*)$`, 'm').exec(f.text)?.[1] ?? ''
export const isOpen = (f: BotFile): boolean => field(f, 'status') !== 'resolved'
const same = (a: string, b: string): boolean => {
  const x = new Set(words(a)), y = words(b)
  return x.size > 0 && y.length > 0 && y.filter((w) => x.has(w)).length / new Set([...x, ...y]).size >= 0.7
}
const find = (ctx: Ctx, title: string): BotFile | undefined => gaps(ctx).find((f) => f.path === `${DIR}${slug(title)}.md`) ?? gaps(ctx).find((f) => same(field(f, 'title'), title))

interface Gap { title: string; wanted: string; tried: string; why: string; fix: string; context: string }
const stamp = (c: ToolCtx): string => `${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${c.t.agent.name} (${c.t.agent.id}) · session ${c.t.tSessionId}`
const head = (status: string, count: number, first: string, last: string, title: string): string => `---\nstatus: ${status}\ncount: ${count}\nfirst: ${first}\nlast: ${last}\ntitle: ${title}\n---\n`
const section = (g: Gap, at: string): string =>
  `- ${at}\n  - Wanted: ${g.wanted}\n  - Tried: ${g.tried || '-'}\n  - Why it failed: ${g.why}\n  - Suggested fix: ${g.fix || '-'}\n  - Context: ${g.context || '-'}\n`

/** Write a new gap file, or merge into the matching one (count, last seen, capped occurrences; a resolved gap reopens). */
export function logGap(ctx: Ctx, g: Gap, at: string): { file: BotFile; count: number; reopened: boolean } {
  const now = new Date().toISOString(), cur = find(ctx, g.title)
  if (!cur) {
    const text = `${head('open', 1, now, now, g.title)}# ${g.title}\n\n## Occurrences\n${section(g, at)}`
    return { file: createFile(ctx, home(ctx), `${DIR}${slug(g.title)}.md`, text, 'agent'), count: 1, reopened: false }
  }
  const count = Number(field(cur, 'count') || 1) + 1
  const i = cur.text.indexOf('## Occurrences\n') + 15, occ = cur.text.slice(i).split(/^(?=- )/m).filter(Boolean)
  const body = cur.text.slice(cur.text.indexOf('\n---\n', 4) + 5, i) + [...occ, section(g, at)].slice(-MAX_OCC).join('')
  const file = writeFile(ctx, { ...cur, text: head('open', count, field(cur, 'first'), now, field(cur, 'title')) + body }, 'agent')
  return { file, count, reopened: field(cur, 'status') === 'resolved' }
}

export function resolveGap(ctx: Ctx, id: string, resolved = true): BotFile | undefined {
  const f = gaps(ctx).find((x) => x.id === id)
  return f && writeFile(ctx, { ...f, text: f.text.replace(/^status: .*$/m, `status: ${resolved ? 'resolved' : 'open'}`) }, 'agent')
}

const HEADER = 'The Boathouse app (an AI assistant app) hit the limits below while doing what its owner asked. Work out how to fix or extend the app so each of these works. Each section is one capability gap: what was wanted, what was tried, why it failed, and a suggested fix.\n\n'
/** All open gaps as one prompt for a coding agent. */
export function exportPrompt(ctx: Ctx): string {
  const open = gaps(ctx).filter(isOpen)
  if (!open.length) return ''
  return HEADER + open.map((f, n) => `# ${n + 1}. ${field(f, 'title')}\nSeen ${field(f, 'count')}x, first ${field(f, 'first').slice(0, 10)}, last ${field(f, 'last').slice(0, 10)}\n${f.text.slice(f.text.indexOf('## Occurrences'))}`).join('\n')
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
    return `Logged in the Library as ${r.file.path} (seen ${r.count}x${r.reopened ? ', reopened' : ''}). Carry on and tell the owner plainly what you cannot do.`
  },
}

const manageTool: ToolDef = {
  name: 'improvement_ideas',
  description: 'List logged capability gaps, mark one resolved (action "resolve" with its path), or get all open ones as one prompt for a coding agent (action "prompt").',
  properties: { action: { type: 'string', enum: ['list', 'resolve', 'prompt'] }, path: S('Gap file path, for resolve') },
  required: ['action'],
  summary: (i) => `Improvement ideas: ${String(i.action)}`,
  async run(i, c) {
    if (i.action === 'prompt') return exportPrompt(c.ctx) || 'No open gaps.'
    if (i.action === 'resolve') {
      const f = gaps(c.ctx).find((x) => x.path === i.path)
      if (!f || !resolveGap(c.ctx, f.id)) throw new Error('No such gap')
      return `Resolved ${f.path}.`
    }
    return gaps(c.ctx).map((f) => `${f.path} · ${field(f, 'status')} · ${field(f, 'count')}x`).join('\n') || 'No gaps logged.'
  },
}

const selfimprove: PluginManifest = {
  id: 'selfimprove',
  name: 'Self-improvement',
  icon: 'sparkle',
  version: '1.0.0',
  description: 'When a Bot cannot do what you ask, it logs the gap in the Library (self-improvement/) so you can hand it to a coding agent',
  tools: [logTool, manageTool],
  hot: ['log_capability_gap'],
  outbound: [],
  suggestable: false,
  listed: true,
  defaultEnabled: true,
  // Once: existing Bots have an explicit plugin list, so defaultEnabled would never reach them. A later per-Bot disable sticks.
  migrate: (ctx) => {
    if (kvGet(ctx.db, 'selfimprove.given')) return
    for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('selfimprove')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'selfimprove'] })
    kvSet(ctx.db, 'selfimprove.given', '1')
  },
  routes: (app, ctx) => {
    const guard: MiddlewareHandler = async (c, next) => ctx.plugins.isOff('selfimprove') ? c.json({ error: 'off', message: 'Self-improvement is off in Settings > Plugins' }, 404) : next()
    app.use('/api/selfimprove', guard)
    app.use('/api/selfimprove/*', guard)
    app.get('/api/selfimprove', (c) => c.json(gaps(ctx).map((f) => ({ id: f.id, path: f.path, title: field(f, 'title'), status: field(f, 'status'), count: Number(field(f, 'count')), last: field(f, 'last') }))))
    app.get('/api/selfimprove/prompt', (c) => c.json({ prompt: exportPrompt(ctx) }))
    app.post('/api/selfimprove/:id/resolve', async (c) => {
      const body = (await c.req.json().catch(() => ({}))) as { resolved?: boolean }
      return resolveGap(ctx, c.req.param('id'), body.resolved !== false) ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404)
    })
  },
}
export default selfimprove
