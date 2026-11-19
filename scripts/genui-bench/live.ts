// Real-provider eval for genui. Costs money, so it only runs with GENUI_BENCH_LIVE=1 plus a key
// (ANTHROPIC_API_KEY, OPENAI_API_KEY and/or FIREWORKS_API_KEY). Otherwise it prints why and exits 0.
//   GENUI_BENCH_LIVE=1 ANTHROPIC_API_KEY=... pnpm --filter @boathouse/protocol exec tsx ../../scripts/genui-bench/live.ts
// For each golden prompt the model gets UI_GUIDE + uiComponentsDoc() (standing in for the tool_search load of ui_components)
// and a ui_render tool; the returned spec is parsed with parseBui. A case passes when root exists and no unknown
// component/function/disallowed warning appears. GATE: Claude and OpenAI >= 90% clean; Fireworks is reported, not gating.
// Override models with GENUI_BENCH_MODEL_<ANTHROPIC|OPENAI|FIREWORKS>.
import { parseBui, uiComponentsDoc, UI_GUIDE } from '../../packages/protocol/src/index.js'
import { GOLDEN } from './golden.js'

const SCHEMA = { type: 'object', properties: { title: { type: 'string' }, spec: { type: 'string', description: 'BUI text' }, data: { type: 'object' } }, required: ['title', 'spec'] }
const DESC = 'Draw an interactive UI from a BUI spec.'
const SYSTEM = `${UI_GUIDE}\n\n${uiComponentsDoc()}`
type Out = { spec: string; tokens: number }
const post = async (url: string, headers: Record<string, string>, body: unknown) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`)
  return (await r.json()) as any
}
const user = (c: (typeof GOLDEN)[number]) => `${c.prompt}\n\nData to pass as ui_render data: ${JSON.stringify(c.data ?? {}).slice(0, 4000)}`

const chat = (base: string, key: string, model: string, tokensKey: string) => async (c: (typeof GOLDEN)[number]): Promise<Out> => {
  const j = await post(`${base}/chat/completions`, { authorization: `Bearer ${key}` }, {
    model, [tokensKey]: 8000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user(c) }],
    tools: [{ type: 'function', function: { name: 'ui_render', description: DESC, parameters: SCHEMA } }], tool_choice: { type: 'function', function: { name: 'ui_render' } },
  })
  const args = j.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments
  return { spec: args ? String(JSON.parse(args).spec ?? '') : '', tokens: j.usage?.completion_tokens ?? 0 }
}
const anthropic = (key: string, model: string) => async (c: (typeof GOLDEN)[number]): Promise<Out> => {
  const j = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, {
    model, max_tokens: 8000, system: SYSTEM, messages: [{ role: 'user', content: user(c) }],
    tools: [{ name: 'ui_render', description: DESC, input_schema: SCHEMA }], tool_choice: { type: 'tool', name: 'ui_render' },
  })
  const use = j.content?.find((b: any) => b.type === 'tool_use')
  return { spec: String(use?.input?.spec ?? ''), tokens: j.usage?.output_tokens ?? 0 }
}

const env = process.env
const providers: { name: string; gating: boolean; run: (c: (typeof GOLDEN)[number]) => Promise<Out> }[] = []
if (env.ANTHROPIC_API_KEY) providers.push({ name: 'anthropic', gating: true, run: anthropic(env.ANTHROPIC_API_KEY, env.GENUI_BENCH_MODEL_ANTHROPIC ?? 'claude-sonnet-5-5') })
if (env.OPENAI_API_KEY) providers.push({ name: 'openai', gating: true, run: chat('https://api.openai.com/v1', env.OPENAI_API_KEY, env.GENUI_BENCH_MODEL_OPENAI ?? 'gpt-5-mini', 'max_completion_tokens') })
if (env.FIREWORKS_API_KEY) providers.push({ name: 'fireworks', gating: false, run: chat('https://api.fireworks.ai/inference/v1', env.FIREWORKS_API_KEY, env.GENUI_BENCH_MODEL_FIREWORKS ?? 'accounts/fireworks/models/llama4-maverick-instruct-basic', 'max_tokens') })

if (env.GENUI_BENCH_LIVE !== '1' || !providers.length) {
  console.log('genui live bench skipped: set GENUI_BENCH_LIVE=1 and ANTHROPIC_API_KEY, OPENAI_API_KEY and/or FIREWORKS_API_KEY.')
  process.exit(0)
}
const BAD = new Set(['unknown-component', 'unknown-function', 'disallowed'])
let failed = false
for (const p of providers) {
  let pass = 0, tokens = 0, ms = 0
  const bad: string[] = []
  for (const c of GOLDEN) {
    const t0 = Date.now()
    try {
      const o = await p.run(c)
      const r = parseBui(o.spec, { complete: true })
      const clean = !!r.root && !r.warnings.some((w) => BAD.has(w.code))
      if (clean) pass++
      else bad.push(`${c.id}: ${r.root ? r.warnings.filter((w) => BAD.has(w.code))[0]?.message : 'no root'}`)
      tokens += o.tokens
    } catch (e) { bad.push(`${c.id}: ${(e as Error).message}`) }
    ms += Date.now() - t0
  }
  const rate = pass / GOLDEN.length
  console.log(`${p.name.padEnd(10)} clean ${pass}/${GOLDEN.length} (${Math.round(rate * 100)}%)  mean out ${Math.round(tokens / GOLDEN.length)} tokens  mean ${Math.round(ms / GOLDEN.length)} ms  ${p.gating ? (rate >= 0.9 ? 'GATE ok' : 'GATE FAIL') : 'reported only'}`)
  bad.forEach((b) => console.log(`  - ${b}`))
  if (p.gating && rate < 0.9) failed = true
}
process.exit(failed ? 1 : 0)
