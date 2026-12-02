/**
 * Eval harness for the context index: plants facts in files, canvases and old chats, asks about them with the index off ("inline") and on
 * ("index"), and compares accuracy, false "I don't have that", tokens, prompt-cache reuse and extra tool calls.
 *
 *   pnpm --filter @boathouse/server eval:ctxindex                      scripted fake model (deterministic; what CI runs)
 *   BOATHOUSE_EVAL_ANTHROPIC_KEY=sk-ant-... pnpm --filter @boathouse/server eval:ctxindex     also runs a real model (costs money)
 *   BOATHOUSE_EVAL_MODEL=<id> picks the real model (default: the app's default model)
 */
import type { Agent, EntryBody } from '@boathouse/protocol'
import type { BetaMessage, Block, ClaudeClient, Msg, ReviewRequest, StreamHandlers, TurnRequest } from '../claude.js'
import { writeVersion as writeCanvas } from '../plugins/canvas/tools.js'
import { summariesIdle } from '../plugins/core/ctxindex.js'
import { createFile, files, writeFile } from '../plugins/files/tools.js'
import { buildSnapshot, buildSystem } from '../snapshot.js'
import { createRouter } from '../providers/router.js'
import { makeCtx } from '../testutil.js'
import { uid } from '../util.js'
import type { Ctx } from '../ctx.js'

export interface Fact { kind: 'file' | 'canvas' | 'chat'; question: string; answer: string }

const TOPICS = ['parking permits', 'printer toner', 'holiday rota', 'expense reports', 'badge renewals', 'fire drills', 'catering orders', 'server racks', 'visitor sign-in', 'bike storage', 'recycling schedule', 'conference rooms', 'phone extensions', 'mail forwarding', 'plant watering', 'window cleaning', 'security cameras', 'coffee machine', 'lost property', 'desk booking', 'training budget', 'wifi guests']
/** About 600 tokens of text that mentions nothing a question asks about. */
const filler = (topic: string, n: number): string => Array.from({ length: 12 }, (_, i) => `Item ${n}.${i + 1}: routine handling of ${topic} follows the usual office process, reviewed quarterly by facilities and recorded in the shared tracker.`).join('\n')

const FILES: { name: string; head: string; fact: string; q: string; a: string }[] = [
  { name: 'staging-runbook.md', head: 'Staging database runbook: password rotation, backups and failover.', fact: 'The staging database password is rotated every Thursday at 09:00.', q: 'Which day is the staging database password rotated?', a: 'Thursday' },
  { name: 'vendor-contacts.md', head: 'Vendor contacts for the office building.', fact: 'The boiler vendor contact is Marta Quill, phone 555-0142.', q: 'Who is the boiler vendor contact?', a: 'Marta Quill' },
  { name: 'travel-policy.md', head: 'Travel policy for the sales team.', fact: 'Hotel bookings above 220 dollars per night need director approval.', q: 'What hotel price per night needs director approval?', a: '220 dollars' },
  { name: 'onboarding-checklist.md', head: 'New hire onboarding checklist for engineering.', fact: 'Laptop provisioning takes 3 business days after the offer is signed.', q: 'How long does laptop provisioning take after the offer is signed?', a: '3 business days' },
]
const CANVASES: { title: string; fact: string; q: string; a: string }[] = [
  { title: 'Q3 renewal targets dashboard', fact: 'The Q3 renewal target is 92 percent.', q: 'What is the Q3 renewal target?', a: '92 percent' },
  { title: 'Warehouse layout map', fact: 'Aisle 7 holds the cold storage pallets.', q: 'Which aisle holds the cold storage pallets?', a: 'Aisle 7' },
  { title: 'Product launch timeline', fact: 'The beta launch is scheduled for November 14.', q: 'When is the beta launch scheduled?', a: 'November 14' },
  { title: 'Seating chart', fact: 'Priya Natarajan sits at desk 31.', q: 'Which desk does Priya Natarajan sit at?', a: 'desk 31' },
]
const CHATS: { ask: string; reply: string; q: string; a: string }[] = [
  { ask: 'What did we settle on for the Lisbon conference?', reply: 'We decided to book the Lisbon conference with the early-bird ticket, which costs 480 euros.', q: 'What does the Lisbon conference early-bird ticket cost?', a: '480 euros' },
  { ask: 'Remind me about the dentist appointment.', reply: 'Your dentist appointment is with Doctor Okafor on the 9th at 14:30.', q: 'Who is the dentist appointment with?', a: 'Doctor Okafor' },
  { ask: 'Which flight did we pick for the Osaka trip?', reply: 'We picked flight NH 210 for the Osaka trip, departing Tuesday morning.', q: 'Which flight did we pick for the Osaka trip?', a: 'NH 210' },
  { ask: 'What was the plan for the garden fence?', reply: 'The garden fence plan is cedar panels, 14 in total, ordered from Hartwell Timber.', q: 'How many cedar panels are in the garden fence plan?', a: '14' },
]

/** Plant the corpus on a Bot; returns the questions. Old chats live in earlier sessions (the Bot's current session stays empty). */
export function plant(ctx: Ctx, agent: Agent): Fact[] {
  const facts: Fact[] = []
  FILES.forEach((f, n) => {
    createFile(ctx, agent.id, f.name, `${f.head}\n${filler(f.name, n)}\n${f.fact}\n${filler('archive', n + 50)}`, 'owner')
    facts.push({ kind: 'file', question: f.q, answer: f.a })
  })
  TOPICS.forEach((t, n) => createFile(ctx, agent.id, `notes-${t.replace(/\W+/g, '-')}.md`, `Office notes about ${t}.\n${filler(t, n + 100)}`, 'owner'))
  CANVASES.forEach((c, n) => {
    const now = Date.UTC(2026, 8, 1 + n)
    writeCanvas(ctx, { id: uid(), agentId: agent.id, title: c.title, version: 0, html: `<!doctype html><html><head><title>${c.title}</title></head><body>\n<h1>${c.title}</h1>\n<p>${c.fact}</p>\n${filler(c.title, n + 200).replace(/^/gm, '<p>').replace(/$/gm, '</p>')}\n</body></html>`, createdAt: now, updatedAt: now }, 'agent')
    facts.push({ kind: 'canvas', question: c.q, answer: c.a })
  })
  CHATS.forEach((c, n) => {
    const s = uid()
    ctx.tx.add(agent.id, s, { kind: 'user_message', text: c.ask, initiator: 'user' } as EntryBody)
    ctx.tx.add(agent.id, s, { kind: 'assistant_text', text: c.reply, streaming: false })
    void n
    facts.push({ kind: 'chat', question: c.q, answer: c.a })
  })
  return facts
}

// ---- the scripted model: a plain agent that follows the prompt rules ----

const STOP = new Set(['which', 'what', 'when', 'where', 'does', 'that', 'this', 'with', 'from', 'have', 'about', 'after', 'there', 'their', 'were', 'will', 'your', 'did', 'for', 'the', 'and', 'who', 'how', 'many', 'much', 'long'])
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/s$/, ''))
const overlap = (q: string[], text: string): number => { const t = new Set(words(text)); return q.filter((w) => t.has(w)).length }
const textOf = (c: Msg['content']): string => (typeof c === 'string' ? c : c.map((b) => ('text' in b ? b.text : 'content' in b ? (typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x) => ('text' in x ? x.text : '')).join('') : '') : '')).join('\n'))

interface Step { name: string; input: Record<string, unknown>; result: string }

/** Fake provider: answers from what the prompt and tool results show, opens items the index points at, and says "I don't have that" only when nothing matches. */
export class PolicyModel implements ClaudeClient {
  requests: TurnRequest[] = []
  summaries = 0
  async review(r: ReviewRequest): Promise<unknown> {
    if (r.user.startsWith('Kind:')) this.summaries++ // index summaries only; capture and decide reviews share this client
    const title = /Title: (.*)/.exec(r.user)?.[1] ?? ''
    const body = r.user.split('\n\n').slice(1).join('\n\n').replace(/<[^>]+>/g, ' ').split('\n').map((l) => l.trim()).find(Boolean) ?? ''
    return { summary: body.slice(0, 100) || title, openWhen: `you need details about ${title}` }
  }
  async stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    this.requests.push(req)
    const content = this.decide(req)
    for (const b of content) if (b.type === 'text') (h.start('text'), h.delta('text', b.text))
    return { id: 'msg_policy', type: 'message', role: 'assistant', model: req.model, content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' } as unknown as BetaMessage
  }
  private decide(req: TurnRequest): Block[] {
    const say = (t: string): Block[] => [{ type: 'text', text: t, citations: null } as unknown as Block]
    const call = (name: string, input: Record<string, unknown>): Block[] => [{ type: 'tool_use', id: `tu${this.requests.length}`, name, input } as unknown as Block]
    const sys = req.system.map((b) => b.text).join('\n')
    const tools = new Set(req.tools.map((t) => (t as { name?: string }).name))
    // the question = the last user message that is not a tool result; the steps are what happened after it
    let at = req.messages.length - 1
    while (at > 0 && !(req.messages[at]!.role === 'user' && !(Array.isArray(req.messages[at]!.content) && (req.messages[at]!.content as { type: string }[]).some((b) => b.type === 'tool_result')))) at--
    const question = textOf(req.messages[at]!.content).replace(/<(context|ambition)>[\s\S]*?<\/\1>/g, '').trim()
    const q = words(question)
    const steps: Step[] = []
    for (let i = at + 1; i < req.messages.length; i++) {
      const m = req.messages[i]!
      if (m.role === 'assistant' && Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_use') steps.push({ name: b.name, input: b.input as Record<string, unknown>, result: '' })
      if (m.role === 'user' && Array.isArray(m.content)) m.content.forEach((b, k) => { if (b.type === 'tool_result' && steps[steps.length - m.content.length + k]) steps[steps.length - m.content.length + k]!.result = textOf([b] as Msg['content']) })
    }
    const stem = question.toLowerCase().replace(/\?$/, '')
    const best = (text: string, min = 3): string | undefined => {
      // a sentence that just repeats the question (the owner's old message) is not an answer
      const cand = text.split(/\n|(?<=[.!?])\s+/).map((s) => ({ s: s.trim(), n: overlap(q, s) })).filter((x) => x.n >= min && !x.s.toLowerCase().includes(stem) && !/<title>|<h1>|<!doctype|\[owner\]:/i.test(x.s)).sort((a, b) => b.n - a.n)[0]
      return cand?.s
    }
    const LISTS = new Set(['ctx_search', 'canvas_list', 'file_list'])
    // 1. the answer is already in the prompt (never from index lines: the index is not the content)
    const inPrompt = best(sys.split('\n').filter((l) => !/^\[[^\]]+\] \w+ · /.test(l) && !l.startsWith('Context index')).join('\n'))
    if (inPrompt) return say(inPrompt)
    // 2. a tool result holds it
    for (const s of steps) if (!LISTS.has(s.name)) { const a = best(s.result, 2); if (a) return say(a) }
    const opened = new Set(steps.map((s) => String(s.input.id ?? '')))
    const open = (kind: string, id: string): Block[] => call(({ file: 'file_read', canvas: 'canvas_read', chat: 'conversation_read', doc: 'document_read', skill: 'skill' } as Record<string, string>)[kind] ?? 'file_read', kind === 'skill' ? { name: id } : { id })
    const NO = say("I don't have that information.")

    if (/^Context index/m.test(sys)) {
      const lines = sys.split('\n').flatMap((l) => { const m = /^\[([^\]]+)\] (\w+) · (.*)$/.exec(l); return m ? [{ id: m[1]!, kind: m[2]!, text: m[3]! }] : [] })
      const hit = lines.filter((l) => !opened.has(l.id)).map((l) => ({ ...l, n: overlap(q, l.text.replace(/~\d+ tok.*$/, '')) })).filter((l) => l.n >= 2).sort((a, b) => b.n - a.n)[0]
      if (hit) return open(hit.kind, hit.id)
      const searched = steps.find((s) => s.name === 'ctx_search')
      if (!searched && tools.has('ctx_search')) return call('ctx_search', { q: question })
      const found = searched?.result.split('\n').flatMap((l) => { const m = /^\[([^\]]+)\] (\w+) · /.exec(l); return m && !opened.has(m[1]!) ? [{ id: m[1]!, kind: m[2]! }] : [] })[0]
      return found ? open(found.kind, found.id) : NO
    }
    // inline mode: files block, then canvas_list, then conversation_search
    const fileLines = [...sys.matchAll(/^- ([0-9a-f-]{36}) · ([^·]+) · .*\(not inlined\)$/gm)].map((m) => ({ id: m[1]!, name: m[2]! }))
    const f = fileLines.find((l) => !opened.has(l.id) && overlap(q, l.name) >= 1)
    if (f) return call('file_read', { id: f.id })
    const list = steps.find((s) => s.name === 'canvas_list')
    if (!list) return call('canvas_list', {})
    // no title matches: open the canvases one by one
    const all = list.result.split('\n').flatMap((l) => { const [id, title] = l.split(' · '); return id && title && !opened.has(id) ? [{ id, n: overlap(q, title) }] : [] })
    const cv = all.sort((a, b) => b.n - a.n)[0]?.id
    if (cv) return call('canvas_read', { id: cv })
    if (!steps.some((s) => s.name === 'conversation_search')) return call('conversation_search', { query: q.join(' ') })
    return NO
  }
}

// ---- the run ----

export interface Row {
  mode: 'inline' | 'index'
  questions: number
  correct: number
  falseNo: number
  /** Prompt (system + always-loaded tools) at the first request, chars/4. */
  promptTokens: number
  /** All input over every request, chars/4, no caching. */
  inputTokens: number
  /** Same, with the part shared with the previous request billed at the cache-read rate (0.1). */
  cachedCostTokens: number
  /** Share of input tokens that were a repeat of the previous request's prefix. */
  prefixReusePct: number
  toolCalls: number
  summaryCalls: number
}

const est = (s: string): number => Math.ceil(s.length / 4)
const lcp = (a: string, b: string): number => { let i = 0; const n = Math.min(a.length, b.length); while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++; return i }
const wire = (r: TurnRequest): string => JSON.stringify(r.tools.filter((t) => !(t as { defer_loading?: boolean }).defer_loading)) + '\u0001' + JSON.stringify(r.system) + '\u0001' + JSON.stringify(r.messages)

export async function runMode(mode: 'inline' | 'index', o: { model?: (base: PolicyModel) => ClaudeClient; inspect?: (ctx: Ctx, agent: Agent) => void | Promise<void> } = {}): Promise<Row> {
  const policy = new PolicyModel()
  const recorded: TurnRequest[] = []
  const client: ClaudeClient = o.model ? o.model(policy) : policy
  const spy: ClaudeClient = { review: (r) => client.review(r), stream: (req, h) => (recorded.push(req), client.stream(req, h)) }
  const { ctx, cleanup } = makeCtx(spy)
  try {
    const main = ctx.agents.ensureMain()
    const id = main.id
    // No `task` tool: the delegation policy caps a delegating parent at 2 inline tool rounds, which would stop the scripted inline baseline's canvas-by-canvas scan. The eval measures retrieval cost, not delegation.
    ctx.agents.update(id, { plugins: ctx.plugins.defaultIds().filter((x) => x !== 'agents'), context: { contextIndex: mode === 'index' } })
    const agent = ctx.agents.get(id)!
    const facts = plant(ctx, agent)
    if (mode === 'index') {
      // summaries arrive a few per turn in real use; let them all land first so the run measures the settled index
      for (let i = 0; i < 40; i++) { await buildSystem(ctx, agent, buildSnapshot(ctx, agent)); await summariesIdle(ctx) }
    }
    let correct = 0, falseNo = 0
    for (const [n, f] of facts.entries()) {
      if (n === 6) { // an owner edit in the middle of the run
        const file = files(ctx).list(id).find((x) => x.name === 'notes-parking-permits.md')!
        writeFile(ctx, { ...file, text: `${file.text}\nReviewed.` }, 'owner')
      }
      const before = ctx.tx.count(id)
      await ctx.loop.sendPrompt({ agentId: id, messageId: `q${n}`, text: f.question })
      await ctx.loop.idle(id)
      const reply = ctx.tx.page(id, undefined, 100).filter((e) => e.seq > before && e.body.kind === 'assistant_text').map((e) => (e.body as { text: string }).text).join(' ')
      if (process.env.EVAL_DEBUG) console.log(mode, n, f.kind, JSON.stringify(reply.slice(0, 120)))
      if (reply.toLowerCase().includes(f.answer.toLowerCase())) correct++
      else if (/don'?t have/i.test(reply)) falseNo++
    }
    await o.inspect?.(ctx, agent)
    const reqs = recorded.filter((r) => r.source !== 'prewarm')
    const wires = reqs.map(wire)
    let inputTokens = 0, cached = 0, reused = 0
    wires.forEach((w, i) => {
      const t = est(w)
      const shared = i ? Math.floor(lcp(wires[i - 1]!, w) / 4) : 0
      inputTokens += t
      cached += t - shared + shared * 0.1
      reused += shared
    })
    const sys0 = reqs[0]!
    return {
      mode, questions: facts.length, correct, falseNo,
      promptTokens: est(JSON.stringify(sys0.system)) + est(JSON.stringify(sys0.tools.filter((t) => !(t as { defer_loading?: boolean }).defer_loading))),
      inputTokens, cachedCostTokens: Math.round(cached), prefixReusePct: Math.round((reused / inputTokens) * 100),
      toolCalls: reqs.reduce((n, r) => n + (r.messages.at(-1)?.role === 'user' && Array.isArray(r.messages.at(-1)!.content) ? (r.messages.at(-1)!.content as { type: string }[]).filter((b) => b.type === 'tool_result').length : 0), 0),
      summaryCalls: policy.summaries,
    }
  } finally { cleanup() }
}

export const table = (rows: Row[]): string => {
  const cols: [string, (r: Row) => string | number][] = [
    ['mode', (r) => r.mode], ['correct', (r) => `${r.correct}/${r.questions}`], ['false "no"', (r) => r.falseNo], ['prompt tok (1st req)', (r) => r.promptTokens],
    ['input tok total', (r) => r.inputTokens], ['cache-weighted tok', (r) => r.cachedCostTokens], ['prefix reuse %', (r) => r.prefixReusePct], ['tool calls', (r) => r.toolCalls], ['summary calls', (r) => r.summaryCalls],
  ]
  return [cols.map(([h]) => h).join(' | '), ...rows.map((r) => cols.map(([, f]) => String(f(r))).join(' | '))].join('\n')
}

/** Real-provider mode: only when BOATHOUSE_EVAL_ANTHROPIC_KEY is set. Same corpus and questions; the model is the real one (summaries use the app's cheap reviewer model). */
export const realKey = (env = process.env): string | undefined => env.BOATHOUSE_EVAL_ANTHROPIC_KEY || undefined
export async function runReal(key: string): Promise<Row[]> {
  const real = createRouter((p) => (p === 'anthropic' ? key : undefined))
  const rows: Row[] = []
  for (const mode of ['inline', 'index'] as const) rows.push(await runMode(mode, { model: () => ({ stream: (req, h) => real.stream({ ...req, ...(process.env.BOATHOUSE_EVAL_MODEL ? { model: process.env.BOATHOUSE_EVAL_MODEL } : {}) }, h), review: (r) => real.review(r) }) }))
  return rows
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const rows = [await runMode('inline'), await runMode('index')]
  console.log('Scripted fake model (deterministic)\n' + table(rows))
  const key = realKey()
  if (key) console.log('\nReal provider\n' + table(await runReal(key)))
  else console.log('\n(set BOATHOUSE_EVAL_ANTHROPIC_KEY to also run a real provider)')
}
