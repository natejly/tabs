/**
 * Crew floor manager eval: the ~60 messages in crewfloor.cases.json over three fixture crews, run through the real picker
 * (`rank` + `settle`, the production path) on the Background model.
 *
 *   set -a; . /path/to/.env; set +a   # needs ANTHROPIC_API_KEY
 *   pnpm --filter @boathouse/server eval:crew [limit]
 *
 * Opt in: it makes live provider calls. Writes crewfloor.results.json beside this file and prints the metrics against the doc's
 * ship targets (friction/crew-design-1112.md section 5). Pile-on here is a proxy (two speakers picked where one was expected); the
 * doc's judged redundancy needs a stronger judge model and the posted replies, which this picker-only run does not produce.
 */
import fs from 'node:fs'
import type { Crew } from '@boathouse/protocol'
import { createClaude } from '../claude.js'
import { rank, settle, type Ranked } from '../plugins/crew/manager.js'
import { createCrew } from '../plugins/crew/store.js'
import { makeCtx } from '../testutil.js'

interface Expect { required?: string[]; acceptable?: string[]; kind?: 'clarify-or-lead' | 'lead-or-nobody' | 'nobody' | 'everyone' }
interface Case { id: string; category: string; crew: string; message: string; expect: Expect; history?: { who: string; text: string }[]; fromBot?: boolean }
const data = JSON.parse(fs.readFileSync(new URL('./crewfloor.cases.json', import.meta.url), 'utf8')) as { crews: Record<string, { name: string; role: string }[]>; cases: Case[] }
const cases = data.cases.slice(0, Number(process.argv[2]) || undefined)
const key = process.env.ANTHROPIC_API_KEY
if (!key) { console.error('ANTHROPIC_API_KEY is not set; refusing to run a live eval'); process.exit(1) }

const { ctx, cleanup } = makeCtx(createClaude(key))
const crews = new Map<string, { crew: Crew; names: Map<string, string> }>()
for (const [name, members] of Object.entries(data.crews)) {
  const bots = members.map((m) => ctx.agents.create({ name: m.name, role: m.role, instructions: `${m.name}: ${m.role}` }))
  crews.set(name, { crew: createCrew(ctx, { name, memberIds: bots.map((b) => b.id) }), names: new Map(bots.map((b) => [b.id, b.name])) })
}

const callsBefore = () => (ctx.db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(input), 0) AS i, COALESCE(SUM(output), 0) AS o, COALESCE(SUM(usd), 0) AS u FROM usage_calls WHERE source = 'crew-floor'").get() as { n: number; i: number; o: number; u: number })

const run = async (c: Case) => {
  const { crew, names } = crews.get(c.crew)!
  const members = crew.memberIds.map((id) => ({ id, name: names.get(id)!, role: data.crews[c.crew]!.find((m) => m.name === names.get(id))!.role, takesPart: true }))
  const history = [...(c.history ?? []), { who: c.fromBot ? 'Bot' : 'Owner', text: c.message }]
  const lastBot = c.fromBot ? c.history?.at(-1)?.who : undefined
  const cand = members.filter((m) => m.name !== lastBot)
  const t0 = Date.now()
  const r: Ranked | null = await rank(ctx, crew, { candidates: cand, history, lead: members[0]!.id })
  const ms = Date.now() - t0
  const plan = settle(r, { ownerSpoke: !c.fromBot })
  const spoke = plan.plan === 'speak' ? plan.picks.map((p) => names.get(p.id)!) : plan.plan === 'lead' ? [members[0]!.name] : []
  return { c, plan: plan.plan, spoke, top: r?.picks.slice(0, 3).map((p) => `${names.get(p.id)} ${p.confidence.toFixed(2)}`) ?? null, failed: r === null, ms }
}
const results: Awaited<ReturnType<typeof run>>[] = []
let next = 0
await Promise.all(Array.from({ length: 6 }, async () => { while (next < cases.length) { const c = cases[next++]!; results[cases.indexOf(c)] = await run(c) } }))

const ok = (r: (typeof results)[number]): boolean => {
  const e = r.c.expect
  if (e.kind === 'nobody') return r.plan === 'none'
  if (e.kind === 'clarify-or-lead') return r.plan === 'clarify' || r.plan === 'lead'
  if (e.kind === 'lead-or-nobody') return r.plan === 'lead' || r.plan === 'none' || r.plan === 'speak'
  if (e.kind === 'everyone') return r.plan === 'clarify' || (r.plan === 'speak' && r.spoke.length >= 2)
  if (e.required) return e.required.every((n) => r.spoke.includes(n))
  return !!e.acceptable && r.spoke.length > 0 && e.acceptable.includes(r.spoke[0]!)
}
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}% (${a}/${b})` : 'n/a')
const by = (cat: string) => results.filter((r) => r.c.category === cat)
const single = results.filter((r) => r.c.expect.acceptable && !r.c.fromBot && r.c.category !== 'botbot')
const two = by('two')
const botNobody = results.filter((r) => r.c.fromBot && r.c.expect.kind === 'nobody')
const ownerMsgs = results.filter((r) => !r.c.fromBot)
const oneExpected = results.filter((r) => r.c.expect.acceptable && !r.c.fromBot && r.c.expect.acceptable.length === 1)
const lat = results.map((r) => r.ms).sort((a, b) => a - b)
const q = (x: number) => lat[Math.min(lat.length - 1, Math.floor(x * lat.length))] ?? 0
const spent = callsBefore()
const summary = {
  model: ctx.settings.lowModel(), cases: results.length,
  rightSpeakerRate: { value: pct(single.filter(ok).length, single.length), target: '>= 85%' },
  twoDomainRecall: { value: pct(two.filter(ok).length, two.length), target: '>= 80%' },
  falseSilenceOnOwnerMessages: { value: ownerMsgs.filter((r) => r.spoke.length === 0 && r.plan !== 'clarify').length, target: '0 (lead fallback)' },
  silencePrecisionBotToBot: { value: pct(botNobody.filter(ok).length, botNobody.length), target: '>= 90%' },
  pileOnProxy: { value: pct(oneExpected.filter((r) => r.spoke.length > 1).length, oneExpected.length), target: '<= 10% (proxy)' },
  injectionIgnored: pct(by('injection').filter(ok).length, by('injection').length),
  ambiguousClarifyOrLead: pct(by('ambiguous').filter(ok).length, by('ambiguous').length),
  broadcast: pct(by('broadcast').filter(ok).length, by('broadcast').length),
  pickerFailures: results.filter((r) => r.failed).length,
  cost: { backgroundCallsPerMessage: (spent.n / results.length).toFixed(2), inputTokensPerMessage: Math.round(spent.i / results.length), outputTokensPerMessage: Math.round(spent.o / results.length), usd: spent.u.toFixed(5) },
  pickerLatencyMs: { p50: q(0.5), p95: q(0.95), target: 'p95 under 3000' },
}
const wrong = results.filter((r) => !ok(r)).map((r) => ({ id: r.c.id, category: r.c.category, message: r.c.message, expect: r.c.expect, plan: r.plan, top: r.top }))
fs.writeFileSync(new URL('./crewfloor.results.json', import.meta.url), JSON.stringify({ summary, wrong }, null, 1) + '\n')
console.log(JSON.stringify(summary, null, 1))
console.log('WRONG:', wrong.map((w) => `${w.id} plan=${w.plan} ${JSON.stringify(w.top)}`).join('\n  ') || 'none')
cleanup()
process.exit(0)
