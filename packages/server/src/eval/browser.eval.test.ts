/**
 * Browser agent eval: the current agent (the `chrome` tool, driven by a scripted model) vs the OpenAI Decisions loop (`browse`), on 3 tasks
 * against a fake extension with fake pages. Opt in:
 *   BOATHOUSE_EVAL_BROWSER=1 npx tsx --test src/eval/browser.eval.test.ts            # or: pnpm --filter @boathouse/server eval:browser
 * Dry run (the default without OPENAI_API_KEY, or with BOATHOUSE_EVAL_DRY=1) scripts both models. With a key the Decisions row calls the real
 * Responses API (OPENAI_DECISIONS_MODEL); the chrome row stays a scripted reference trajectory, so compare steps and approvals, not model quality.
 * Steps = model rounds (tool rounds + the final answer). Approvals are auto-granted and counted; nothing touches a real Chrome.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runBrowse } from '../plugins/chromectl/decisions-browser.js'
import { FakeWeb, mkChrome, type FakePage } from '../plugins/chromectl/fake-ext.js'
import { chromeTool } from '../plugins/chromectl/tool.js'

interface Task { name: string; prompt: string; pages: Record<string, FakePage>; start: string; ok(web: FakeWeb, answer: string): boolean; chrome: Record<string, unknown>[]; answer: string; decisions: unknown[][] }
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
  },
  {
    name: 'fill form (approval)', prompt: 'On the contact form, put "Ada" in Name and press Send.',
    start: 'https://forms.example.org/contact',
    pages: { 'https://forms.example.org/contact': { title: 'Contact', text: 'Contact us', els: [{ ref: '1', role: 'textbox', name: 'Name' }, { ref: '2', role: 'button', name: 'Send' }] } },
    ok: (w) => w.typed['1'] === 'Ada' && w.log.includes('click Send'),
    chrome: [{ action: 'read_page' }, { action: 'type', ref: '1', text: 'Ada' }, { action: 'click', ref: '2' }], answer: 'Sent.',
    decisions: [[fc('read_page', { filter: 'all' }, 1)], [fc('type', { text: 'Ada', target: '1' }, 2)], [fc('click', { target: '2' }, 3)], [msg('Sent.')]],
  },
  {
    name: 'read text answer', prompt: 'What are the opening hours?',
    start: 'https://shop.example.com/about',
    pages: { 'https://shop.example.com/about': { title: 'About', text: 'Opening hours: 9-5 weekdays.', els: [] } },
    ok: (_w, a) => a.includes('9-5'),
    chrome: [{ action: 'get_text' }], answer: 'Open 9-5 on weekdays.',
    decisions: [[fc('get_page_text', {}, 1)], [msg('Open 9-5 on weekdays.')]],
  },
]

const live = !!process.env.OPENAI_API_KEY && !process.env.BOATHOUSE_EVAL_DRY && !process.argv.includes('--dry-run')

async function arena(task: Task) {
  const web = new FakeWeb(task.pages)
  web.url = task.start
  const c = await mkChrome(web)
  let approvals = 0
  c.ctx.approvals.gate = async () => (approvals++, { ok: true, authorizedBy: 'approval' })
  return { ...c, web, approvals: () => approvals }
}

async function runChrome(task: Task) {
  const a = await arena(task)
  try {
    const tc = { ctx: a.ctx, t: a.t, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }, signal: new AbortController().signal }
    for (const step of task.chrome) {
      const prep = await chromeTool.prepare!(step, tc)
      // the chrome tool's own rule: gated unless it is read-only or skipApproval says the site is allowed
      const gated = chromeTool.surface instanceof Function && chromeTool.surface(prep) && !chromeTool.skipApproval!(prep, { ctx: a.ctx, t: a.t, tainted: false, turn: tc.turn })
      if (gated) await a.ctx.approvals.gate({} as never)
      await chromeTool.run(prep, { ...tc, toolUseId: 't', toolEntryId: '', widget: () => '', authorizedBy: gated ? 'approval' : 'standing', tail() {}, source: 'user', isChild: false })
    }
    return { success: task.ok(a.web, task.answer), steps: task.chrome.length + 1, approvals: a.approvals() }
  } finally { await a.cleanup() }
}

async function runDecisions(task: Task) {
  const a = await arena(task)
  const saved = process.env.OPENAI_API_KEY
  try {
    let n = 0
    process.env.OPENAI_API_KEY ??= 'sk-dry-run'
    const fetch = live ? undefined : (async () => new Response(JSON.stringify({ output: task.decisions[n++], usage: { input_tokens: 100, output_tokens: 10 } }), { status: 200 })) as unknown as typeof globalThis.fetch
    const r = await runBrowse({ ctx: a.ctx, t: a.t, task: task.prompt, source: 'user', fetch })
    return { success: !r.error && task.ok(a.web, r.text), steps: r.steps, approvals: a.approvals() }
  } finally { if (saved === undefined) delete process.env.OPENAI_API_KEY; await a.cleanup() }
}

test('browser agent eval: chrome tool vs OpenAI Decisions loop', { skip: !process.env.BOATHOUSE_EVAL_BROWSER, timeout: 600_000 }, async () => {
  const rows: string[][] = [['task', 'agent', 'success', 'steps', 'approvals']]
  for (const t of TASKS) {
    for (const [agent, run] of [['chrome (current)', runChrome], ['openai-decisions', runDecisions]] as const) {
      const r = await run(t)
      rows.push([t.name, agent, r.success ? 'yes' : 'NO', String(r.steps), String(r.approvals)])
      if (!live) assert.ok(r.success, `${t.name} / ${agent} (dry run) must succeed`)
    }
  }
  const w = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)))
  console.log(`\nbrowser eval (${live ? 'live Decisions model' : 'dry run, scripted models'})\n${rows.map((r) => r.map((c, i) => c.padEnd(w[i]!)).join('  ')).join('\n')}\n`)
})
