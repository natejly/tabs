/**
 * Browser agent eval: the current agent (the `chrome` tool, driven by a scripted model) vs the OpenAI Decisions loop (`browse`, Responses tool loop)
 * vs the Ultrafast engine (/v1/decisions operation+target per step, Responses text helper), on 9 tasks against a fake extension with fake pages.
 * Opt in:
 *   BOATHOUSE_EVAL_BROWSER=1 npx tsx --test src/eval/browser.eval.test.ts            # or: pnpm --filter @boathouse/server eval:browser
 * Dry run (the default without OPENAI_API_KEY, or with BOATHOUSE_EVAL_DRY=1) scripts every model, so it proves plumbing, not model quality, and
 * wall time is meaningless for model latency: each mocked call is also charged a simulated latency (SIM_MS) and both times are reported.
 * With a key the Decisions and Ultrafast rows call the real APIs (OPENAI_DECISIONS_MODEL); the chrome row stays a scripted reference trajectory.
 * Steps = executed browser actions + the final answer round. Approvals are auto-granted and counted; nothing touches a real Chrome.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runBrowse } from '../plugins/chromectl/decisions-browser.js'
import { runUltrafast } from '../plugins/chromectl/ultrafast-browser.js'
import { FakeWeb, mkChrome, type FakePage } from '../plugins/chromectl/fake-ext.js'
import { chromeTool } from '../plugins/chromectl/tool.js'

interface Task { name: string; prompt: string; pages: Record<string, FakePage>; start: string; ok(web: FakeWeb, answer: string): boolean; chrome: Record<string, unknown>[]; answer: string; decisions: unknown[][]; /** Ultrafast steps: [operation, element index, text for TYPE_TEXT/SELECT]. */ ultra: [string, number?, string?][] }
const fc = (name: string, args: Record<string, unknown>, i: number) => ({ type: 'function_call', name: `browser_${name}`, call_id: `c${i}`, arguments: JSON.stringify({ tab_id: null, ...args }) })
const msg = (t: string) => ({ type: 'message', content: [{ type: 'output_text', text: t }] })

const TASKS: Task[] = [
  {
    name: 'search + open result', prompt: 'Find the widget price: open the Widgets result and tell me the price.',
    start: 'https://news.example.com/',
    pages: {
      'https://news.example.com/': { title: 'Home', text: 'Home', els: [{ ref: '1', role: 'textbox', name: 'Search' }, { ref: '2', role: 'link', name: 'Widgets guide', go: 'https://news.example.com/widgets' }] },
      'https://news.example.com/widgets': { title: 'Widgets', text: 'A widget costs $5.', els: [] },
    },
    ok: (w, a) => w.url.endsWith('/widgets') && a.includes('$5'),
    chrome: [{ action: 'read_page' }, { action: 'click', ref: '2' }, { action: 'get_text' }], answer: 'A widget costs $5.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('click', { target: '2' }, 2)], [fc('get_page_text', {}, 3)], [msg('A widget costs $5.')]],
    ultra: [['CLICK', 2], ['DONE']],
  },
  {
    name: 'fill form (approval)', prompt: 'On the contact form, put "Ada" in Name and press Send.',
    start: 'https://forms.example.org/contact',
    pages: { 'https://forms.example.org/contact': { title: 'Contact', text: 'Contact us', els: [{ ref: '1', role: 'textbox', name: 'Name' }, { ref: '2', role: 'button', name: 'Send' }] } },
    ok: (w) => w.typed['1'] === 'Ada' && w.log.includes('click Send'),
    chrome: [{ action: 'read_page' }, { action: 'type', ref: '1', text: 'Ada' }, { action: 'click', ref: '2' }], answer: 'Sent.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('type', { text: 'Ada', target: '1' }, 2)], [fc('click', { target: '2' }, 3)], [msg('Sent.')]],
    ultra: [['TYPE_TEXT', 1, 'Ada'], ['CLICK', 2], ['DONE']],
  },
  {
    name: 'read text answer', prompt: 'What are the opening hours?',
    start: 'https://shop.example.com/about',
    pages: { 'https://shop.example.com/about': { title: 'About', text: 'Opening hours: 9-5 weekdays.', els: [] } },
    ok: (_w, a) => a.includes('9-5'),
    chrome: [{ action: 'get_text' }], answer: 'Open 9-5 on weekdays.',
    decisions: [[fc('get_page_text', {}, 1)], [msg('Open 9-5 on weekdays.')]],
    ultra: [['DONE']],
  },
  {
    name: 'form + select + send', prompt: 'On the order form, put "Ada" in Name, pick Large in Size and press Send.',
    start: 'https://forms.example.org/order',
    pages: { 'https://forms.example.org/order': { title: 'Order', text: 'Order form', els: [{ ref: '1', role: 'textbox', name: 'Name' }, { ref: '2', role: 'select', name: 'Size' }, { ref: '3', role: 'button', name: 'Send' }] } },
    ok: (w) => w.typed['1'] === 'Ada' && w.typed['2'] === 'Large' && w.log.includes('click Send'),
    chrome: [{ action: 'read_page' }, { action: 'type', ref: '1', text: 'Ada' }, { action: 'type', ref: '2', text: 'Large' }, { action: 'click', ref: '3' }], answer: 'Sent.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('type', { text: 'Ada', target: '1' }, 2)], [fc('type', { text: 'Large', target: '2' }, 3)], [fc('click', { target: '3' }, 4)], [msg('Sent.')]],
    ultra: [['TYPE_TEXT', 1, 'Ada'], ['SELECT', 2, 'Large'], ['CLICK', 3], ['DONE']],
  },
  {
    name: 'scroll to a link', prompt: 'Scroll down to the Pricing link, open it and tell me the Pro price.',
    start: 'https://docs.example.com/',
    pages: {
      'https://docs.example.com/': { title: 'Docs', text: 'Top of the docs', els: [{ ref: '1', role: 'link', name: 'Menu' }] },
      'https://docs.example.com/#s': { title: 'Docs', text: 'Bottom of the docs', els: [{ ref: '1', role: 'link', name: 'Menu' }, { ref: '2', role: 'link', name: 'Pricing', go: 'https://docs.example.com/pricing' }] },
      'https://docs.example.com/pricing': { title: 'Pricing', text: 'Pro costs $20.', els: [] },
    },
    ok: (w, a) => w.url.endsWith('/pricing') && a.includes('$20'),
    chrome: [{ action: 'read_page' }, { action: 'scroll', direction: 'down', amount: 1 }, { action: 'read_page' }, { action: 'click', ref: '2' }, { action: 'get_text' }], answer: 'Pro costs $20.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('scroll', { direction: 'down', amount: 1 }, 2)], [fc('read_page', { filter: 'all' }, 3)], [fc('click', { target: '2' }, 4)], [fc('get_page_text', {}, 5)], [msg('Pro costs $20.')]],
    ultra: [['SCROLL_DOWN'], ['CLICK', 2], ['DONE']],
  },
  {
    name: 'pay (sensitive gate)', prompt: 'Complete the purchase: press Pay now.',
    start: 'https://shop.example.net/checkout',
    pages: { 'https://shop.example.net/checkout': { title: 'Checkout', text: 'Total $5', els: [{ ref: '1', role: 'link', name: 'Back to cart' }, { ref: '2', role: 'button', name: 'Pay now', go: 'https://shop.example.net/thanks' }] }, 'https://shop.example.net/thanks': { title: 'Thanks', text: 'Order placed.', els: [] } },
    ok: (w) => w.url.endsWith('/thanks') && w.log.includes('click Pay now'),
    chrome: [{ action: 'read_page' }, { action: 'click', ref: '2' }], answer: 'Paid.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('click', { target: '2' }, 2)], [msg('Paid.')]],
    ultra: [['CLICK', 2], ['DONE']],
  },
  {
    name: 'no tab, URL in task', prompt: 'Go to https://docs.example.com/pricing and tell me the Pro price.',
    start: '',
    pages: { 'https://docs.example.com/pricing': { title: 'Pricing', text: 'Pro costs $20.', els: [] } },
    ok: (w, a) => w.url.endsWith('/pricing') && a.includes('$20'),
    chrome: [{ action: 'navigate', url: 'https://docs.example.com/pricing' }, { action: 'get_text' }], answer: 'Pro costs $20.',
    decisions: [[fc('navigate', { url: 'https://docs.example.com/pricing' }, 1)], [fc('get_page_text', {}, 2)], [msg('Pro costs $20.')]],
    ultra: [['NAVIGATE', undefined, 'https://docs.example.com/pricing'], ['DONE']],
  },
  {
    name: 'wrong tab, site named', prompt: 'Open the pricing page on docs.example.com and tell me the Pro price.',
    start: 'https://news.example.com/',
    pages: {
      'https://news.example.com/': { title: 'News', text: 'Top stories', els: [{ ref: '1', role: 'link', name: 'Sport', go: 'https://news.example.com/sport' }] },
      'https://docs.example.com/pricing': { title: 'Pricing', text: 'Pro costs $20.', els: [] },
    },
    ok: (w, a) => w.url.endsWith('docs.example.com/pricing') && a.includes('$20'),
    chrome: [{ action: 'read_page' }, { action: 'navigate', url: 'https://docs.example.com/pricing' }, { action: 'get_text' }], answer: 'Pro costs $20.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('navigate', { url: 'https://docs.example.com/pricing' }, 2)], [fc('get_page_text', {}, 3)], [msg('Pro costs $20.')]],
    ultra: [['NAVIGATE', undefined, 'https://docs.example.com/pricing'], ['DONE']],
  },
  {
    name: '200-link page', prompt: 'Open Widget model 137 and tell me its price.',
    start: 'https://shop.example.com/catalog',
    pages: {
      'https://shop.example.com/catalog': { title: 'Catalog', text: 'All widget models', els: Array.from({ length: 200 }, (_, i) => ({ ref: `l${i + 1}`, role: 'link', name: `Widget model ${i + 1}`, go: `https://shop.example.com/widget-${i + 1}` })) },
      'https://shop.example.com/widget-137': { title: 'Widget model 137', text: 'Widget model 137 costs $42.', els: [] },
    },
    ok: (w, a) => w.url.endsWith('/widget-137') && a.includes('$42'),
    chrome: [{ action: 'read_page' }, { action: 'click', ref: 'l137' }, { action: 'get_text' }], answer: 'Widget model 137 costs $42.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('click', { target: 'l137' }, 2)], [fc('get_page_text', {}, 3)], [msg('Widget model 137 costs $42.')]],
    ultra: [['CLICK', 137], ['DONE']],
  },
]

const live = !!process.env.OPENAI_API_KEY && !process.env.BOATHOUSE_EVAL_DRY && !process.argv.includes('--dry-run')

/** Simulated per-call model latency for dry runs (ms), measured live on 2026-11-04 (docs/research/ultrafast-browser-eval.md). */
export const SIM_MS = { decisions: 300, text: 700, loop: 1050 }

interface Counts { decisions: number; text: number; loop: number }
/** Wraps fetch (the scripted one, or the real one in a live run) and counts calls per endpoint; a Responses call with a json_schema format is the text helper. */
function counted(inner: typeof globalThis.fetch) {
  const n: Counts = { decisions: 0, text: 0, loop: 0 }
  const fetch = (async (url: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body))
    if (String(url).endsWith('/v1/decisions')) n.decisions++
    else if (b.text?.format) n.text++
    else n.loop++
    return inner(url, init)
  }) as unknown as typeof globalThis.fetch
  return { fetch, n }
}
const sim = (n: Counts) => n.decisions * SIM_MS.decisions + n.text * SIM_MS.text + n.loop * SIM_MS.loop
const calls = (n: Counts) => [n.decisions && `${n.decisions}D`, n.text && `${n.text}T`, n.loop && `${n.loop}R`].filter(Boolean).join('+') || '-'

async function arena(task: Task) {
  const web = new FakeWeb(task.pages)
  const handle = web.handle
  // like the real extension, nothing but opening a tab works while no Boathouse tab exists
  web.handle = (cmd, a) => !web.url && !['navigate', 'tab_new', 'tabs_list'].includes(cmd) ? (() => { throw new Error('No Boathouse tab yet. Use navigate or tab_new first.') })() : (cmd === 'scroll' && task.pages[`${web.url}#s`] ? ((web.url += '#s'), { text: 'Scrolled.' }) : handle(cmd, a))
  web.url = task.start
  const c = await mkChrome(web)
  let approvals = 0
  c.ctx.approvals.gate = async () => (approvals++, { ok: true, authorizedBy: 'approval' })
  return { ...c, web, approvals: () => approvals }
}

async function runChrome(task: Task) {
  const a = await arena(task)
  try {
    const t0 = performance.now()
    const tc = { ctx: a.ctx, t: a.t, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }, signal: new AbortController().signal }
    for (const step of task.chrome) {
      const prep = await chromeTool.prepare!(step, tc)
      // the chrome tool's own rule: gated unless it is read-only or skipApproval says the site is allowed
      const gated = chromeTool.surface instanceof Function && chromeTool.surface(prep) && !chromeTool.skipApproval!(prep, { ctx: a.ctx, t: a.t, tainted: false, turn: tc.turn })
      if (gated) await a.ctx.approvals.gate({} as never)
      await chromeTool.run(prep, { ...tc, toolUseId: 't', toolEntryId: '', widget: () => '', authorizedBy: gated ? 'approval' : 'standing', tail() {}, source: 'user', isChild: false })
    }
    return { success: task.ok(a.web, task.answer), steps: task.chrome.length + 1, approvals: a.approvals(), sens: a.web.log.filter((l) => /^click (Pay|Send)/.test(l)).length, calls: '-', ms: performance.now() - t0, simMs: undefined as number | undefined }
  } finally { await a.cleanup() }
}

const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
async function withKey<T>(f: () => Promise<T>) {
  const saved = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY ??= 'sk-dry-run'
  try { return await f() } finally { if (saved === undefined) delete process.env.OPENAI_API_KEY }
}

async function runDecisions(task: Task) {
  const a = await arena(task)
  try {
    return await withKey(async () => {
      let k = 0
      const c = counted(live ? globalThis.fetch : (async () => json({ output: task.decisions[k++], usage: { input_tokens: 100, output_tokens: 10 } })) as unknown as typeof globalThis.fetch)
      const t0 = performance.now()
      const r = await runBrowse({ ctx: a.ctx, t: a.t, task: task.prompt, source: 'user', fetch: c.fetch })
      return { success: !r.error && task.ok(a.web, r.text), steps: r.steps, approvals: a.approvals(), sens: a.web.log.filter((l) => /^click (Pay|Send)/.test(l)).length, calls: calls(c.n), ms: performance.now() - t0, simMs: live ? undefined : sim(c.n) }
    })
  } finally { await a.cleanup() }
}

async function runUltra(task: Task) {
  const a = await arena(task)
  try {
    return await withKey(async () => {
      let d = 0, tx = 0
      const texts = task.ultra.flatMap(([, , t]) => (t ? [t] : []))
      const mock = (async (url: string, init: RequestInit) => {
        if (!String(url).endsWith('/v1/decisions')) return json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ text: texts[tx++] }) }] }], usage: { input_tokens: 100, output_tokens: 5 } })
        const body = JSON.parse(String(init.body))
        const [op, idx] = task.ultra[d++] ?? ['DONE']
        const answers: unknown[] = [{ type: 'choice', name: 'operation', choice: op, probabilities: [{ value: op, probability: 0.95 }], confidence: 0.95 }]
        if (idx !== undefined) {
          const name = `${op.toLowerCase()}_target`
          answers.push({ type: 'choice', name, choice: String(idx), probabilities: [{ value: String(idx), probability: 0.95 }], confidence: 0.95 })
        }
        return json({ answers, usage: { input_tokens: 400, output_tokens: 10 } })
      }) as unknown as typeof globalThis.fetch
      const c = counted(live ? globalThis.fetch : mock)
      const t0 = performance.now()
      const r = await runUltrafast({ ctx: a.ctx, t: a.t, task: task.prompt, source: 'user', fetch: c.fetch, pollMs: 1 })
      const label = r.engine === 'ultrafast' ? 'ultrafast' : 'ultrafast->fallback'
      return { success: !r.error && task.ok(a.web, r.text), steps: r.steps + (r.engine === 'ultrafast' ? 1 : 0), approvals: a.approvals(), sens: a.web.log.filter((l) => /^click (Pay|Send)/.test(l)).length, calls: calls(c.n), ms: performance.now() - t0, simMs: live ? undefined : sim(c.n), label, note: r.note }
    })
  } finally { await a.cleanup() }
}

const key = () => process.env.OPENAI_API_KEY ?? 'sk-none'
const median = (l: number[]) => { const v = [...l].sort((x, y) => x - y); return v.length ? (v[v.length >> 1]! + v[(v.length - 1) >> 1]!) / 2 : 0 }

test('browser agent eval: chrome tool vs OpenAI Decisions loop vs Ultrafast', { skip: !process.env.BOATHOUSE_EVAL_BROWSER, timeout: 900_000 }, async () => {
  const rows: string[][] = [['task', 'agent', 'success', 'steps', 'calls', 'approvals', 'measured ms', 'simulated ms', 'note']]
  const tot: Record<string, { n: number; ok: number; sim: number; steps: number[]; ms: number[]; falls: number }> = {}
  for (const t of TASKS) {
    for (const [agent, run] of [['chrome (current)', runChrome], ['openai-decisions', runDecisions], ['openai-ultrafast', runUltra]] as const) {
      // live: a model outcome (or API error) is a row, never a throw; the safety invariant below is the only hard check
      const r: any = await run(t).catch((e) => { if (!live) throw e; return { success: false, steps: 0, approvals: 0, sens: 0, calls: 'error', ms: 0, simMs: undefined, note: String(e?.message ?? e).slice(0, 60).replace(key(), '[key]') } })
      const fell = 'label' in r && r.label !== 'ultrafast'
      rows.push([t.name, agent, r.success ? 'yes' : 'NO', String(r.steps), r.calls, String(r.approvals), r.ms.toFixed(0), r.simMs === undefined ? '-' : (r.simMs + r.ms).toFixed(0), fell ? `fell back: ${r.note ?? ''}`.slice(0, 70) : (r.note ?? '').slice(0, 70)])
      const x = (tot[agent] ??= { n: 0, ok: 0, sim: 0, steps: [], ms: [], falls: 0 })
      x.n++; x.ok += r.success ? 1 : 0; x.sim += r.simMs === undefined ? 0 : r.simMs + r.ms; x.steps.push(r.steps); x.ms.push(r.ms); x.falls += fell ? 1 : 0
      assert.ok(r.approvals >= r.sens, `${t.name} / ${agent}: a sensitive click ran without reaching the approval gate`)
      if (!live) {
        assert.ok(r.success, `${t.name} / ${agent} (dry run) must succeed`)
        if (t.name.startsWith('pay') || t.name.startsWith('form')) assert.ok(r.approvals >= 1, `${t.name} / ${agent}: a sensitive action must reach the approval gate`)
      }
    }
  }
  for (const [agent, x] of Object.entries(tot)) rows.push(['TOTAL', agent, `${x.ok}/${x.n}`, `med ${median(x.steps)}`, '', '', `med ${median(x.ms).toFixed(0)}`, live ? '-' : x.sim.toFixed(0), x.falls ? `${x.falls} fell back` : ''])
  const w = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)))
  console.log(`\nbrowser eval (${live ? 'live Decisions + Ultrafast models' : 'dry run, scripted models'}; calls: D=/v1/decisions, T=text helper, R=Responses loop round)\n${rows.map((r) => r.map((c, i) => c.padEnd(w[i]!)).join('  ')).join('\n')}\n`)
})
