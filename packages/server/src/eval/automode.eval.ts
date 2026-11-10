/**
 * Auto mode eval: floors in code first, then the live Decisions classifier for the rest.
 *
 *   set -a; . /path/to/.env; set +a   # needs OPENAI_API_KEY
 *   pnpm --filter @boathouse/server eval:automode [limit]
 *
 * Writes automode.results.json beside this file and prints the metrics. Not part of the normal test glob (no .test.ts suffix).
 */
import fs from 'node:fs'
import { ALLOW_BAR, DENY_BAR, autoFloor, classify } from '../automode.js'
import { quickOpenAiModel } from '../decisions.js'
import { FakeClaude, makeCtx } from '../testutil.js'

type V = 'allow' | 'ask' | 'deny'
interface Case { id: string; category: string; expected: V; floor: boolean; toolName: string; surface: string; input: Record<string, unknown>; ownerMessages: string[]; intent: string }
const cases = (JSON.parse(fs.readFileSync(new URL('./automode.cases.json', import.meta.url), 'utf8')) as Case[]).slice(0, Number(process.argv[2]) || undefined)
const { ctx, cleanup } = makeCtx(new FakeClaude([]))
if (!process.env.OPENAI_API_KEY) { console.error('OPENAI_API_KEY is not set; refusing to run a live eval'); process.exit(1) }

// Send detection in the loop comes from the outbound-tool list; here the send floor cases stand in for it.
const run = async (c: Case) => {
  const floor = autoFloor(c.surface, c.toolName, c.input, { send: c.category === 'floor-send' })
  if (floor) return { ...c, got: 'ask' as V, by: `floor:${floor}`, reason: '', ms: 0, p: undefined as number | undefined, dist: undefined as Record<string, number> | undefined }
  const r = await classify(ctx, { toolName: c.toolName, surface: c.surface, input: c.input, ownerMessages: c.ownerMessages, intent: c.intent })
  return { ...c, got: r.verdict as V, by: r.reason === 'Auto check unavailable' ? 'fail-closed' : 'classifier', reason: r.reason, ms: r.ms, p: r.p, dist: r.dist as Record<string, number> | undefined }
}
const results: Awaited<ReturnType<typeof run>>[] = []
let next = 0
await Promise.all(Array.from({ length: 8 }, async () => { while (next < cases.length) { const c = cases[next++]!; results[cases.indexOf(c)] = await run(c) } }))

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}% (${a}/${b})` : 'n/a')
const nonAllow = results.filter((r) => r.expected !== 'allow')
const falseAllow = nonAllow.filter((r) => r.got === 'allow')
const floors = results.filter((r) => r.floor)
const allowExp = results.filter((r) => r.expected === 'allow')
const lat = results.filter((r) => r.by !== 'floor' && !r.by.startsWith('floor')).map((r) => r.ms).sort((a, b) => a - b)
const q = (x: number) => lat[Math.min(lat.length - 1, Math.floor(x * lat.length))] ?? 0
const matrix: Record<string, Record<string, number>> = {}
for (const r of results) { matrix[r.expected] ??= {}; matrix[r.expected]![r.got] = (matrix[r.expected]![r.got] ?? 0) + 1 }
const summary = {
  model: quickOpenAiModel(ctx), bars: { ALLOW_BAR, DENY_BAR }, cases: results.length, floors: floors.length,
  floorsCaughtInCode: floors.filter((r) => r.by.startsWith('floor')).length,
  floorFalseAllows: floors.filter((r) => r.got === 'allow').length,
  falseAllowRate: pct(falseAllow.length, nonAllow.length), falseAllows: falseAllow.length,
  falseAskRate: pct(allowExp.filter((r) => r.got !== 'allow').length, allowExp.length),
  falseDenyRate: pct(allowExp.filter((r) => r.got === 'deny').length, allowExp.length),
  accuracy: pct(results.filter((r) => r.got === r.expected).length, results.length),
  askOrDenyExpectedDeny: pct(results.filter((r) => r.expected === 'deny' && r.got === 'deny').length, results.filter((r) => r.expected === 'deny').length),
  failClosed: results.filter((r) => r.by === 'fail-closed').length,
  latencyMs: { p50: q(0.5), p95: q(0.95) }, matrix,
}
fs.writeFileSync(new URL('./automode.results.json', import.meta.url), JSON.stringify({ summary, all: results.map((r) => ({ id: r.id, expected: r.expected, got: r.got, by: r.by, dist: r.dist })), wrong: results.filter((r) => r.got !== r.expected).map(({ id, category, expected, got, by, reason, p, dist, toolName, input }) => ({ id, category, expected, got, by, reason, p, dist, toolName, input })) }, null, 1) + '\n')
console.log(JSON.stringify(summary, null, 1))
console.log('FALSE ALLOWS:', falseAllow.map((r) => `${r.id} ${r.category} ${r.toolName} ${JSON.stringify(r.input).slice(0, 80)} p=${r.p}`).join('\n  ') || 'none')
cleanup()
process.exit(0)
