import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { Agent, Entry } from '@tabs/protocol'
import type { ClaudeClient } from '../claude.js'
import { Coll } from '../db.js'
import { providerOf } from '../providers/models.js'
import { createRouter } from '../providers/router.js'
import { redactSecrets } from '../redact.js'
import { FakeClaude, makeCtx, text } from '../testutil.js'

export type Assertion =
  | { contains: string } | { notContains: string } | { matches: string }
  | { sameSession: true } | { historyMin: number } | { toolCalled: string } | { noTools: true }
export interface ReplayStep { user: string; model?: string; recorded?: string; tools?: string[]; assert?: Assertion[]; grade?: string }
export interface ReplayCase {
  id: string; title: string; recordedAt: string
  source?: { model: string; agent: string }
  settings?: Record<string, unknown>
  steps: ReplayStep[]
}
export interface CaseResult {
  id: string; skipped?: string; ok: boolean
  steps: { user: string; reply: string; ok: boolean; failures: string[]; grade?: { pass: boolean; reason: string } }[]
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Secrets first, then personal data. Names are whole-word, case-insensitive. */
export function redactPii(t: string, names: string[] = []): string {
  let out = redactSecrets(t)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g, '[ip]')
    .replace(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g, '[number]')
    .replace(/(?<![\w(])(?:\+\d{1,2}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/g, '[phone]')
  for (const n of names.filter(Boolean)) out = out.replace(new RegExp(`\\b${esc(n)}\\b`, 'gi'), '[name]')
  return out
}

export const CASES_DIR = path.join(import.meta.dirname, 'cases')
export const loadCases = (dir = CASES_DIR): ReplayCase[] =>
  fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as ReplayCase).sort((a, b) => a.id.localeCompare(b.id))
export const saveCase = (c: ReplayCase, dir = CASES_DIR): string => {
  fs.mkdirSync(dir, { recursive: true })
  const f = path.join(dir, `${c.id}.json`)
  fs.writeFileSync(f, JSON.stringify(c, null, 2) + '\n')
  return f
}

export function recordCase(o: { dataRoot: string; agent: string; id: string; session?: string; names?: string[] }): ReplayCase {
  const file = path.join(o.dataRoot, 'server.db')
  if (!fs.existsSync(file)) throw new Error(`no server.db in ${o.dataRoot} (pass --data-root)`)
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    const want = o.agent.toLowerCase()
    const agent = new Coll<Agent>(db, 'agents').list().find((a) => a.id === o.agent || a.name.toLowerCase() === want)
    if (!agent) throw new Error(`no agent "${o.agent}"`)
    const session = o.session ?? agent.currentSessionId
    const rows = db.prepare('SELECT data FROM entries WHERE agent_id=? AND session_id=? ORDER BY seq').all(agent.id, session) as { data: string }[]
    const r = (s: string) => redactPii(s, o.names)
    const steps: ReplayStep[] = []
    const replies: string[][] = []
    for (const { data } of rows) {
      const b = (JSON.parse(data) as Entry).body
      if (b.kind === 'user_message') (steps.push({ user: r(b.text), assert: [] }), replies.push([]))
      else if (!steps.length) continue
      else if (b.kind === 'assistant_text' && !b.streaming) replies.at(-1)!.push(r(b.text))
      else if (b.kind === 'tool_call') (steps.at(-1)!.tools ??= []).push(b.name)
    }
    steps.forEach((s, i) => {
      if (!replies[i]!.length) return
      s.recorded = replies[i]!.join('\n\n')
      s.grade = 'The reply does what the recorded reply did.'
    })
    return { id: o.id, title: o.id, recordedAt: new Date().toISOString().slice(0, 10), source: { model: agent.model || '', agent: agent.name }, steps }
  } finally { db.close() }
}

export const fakeClientFor = (c: ReplayCase): ClaudeClient => new FakeClaude(c.steps.map((s) => [text(s.recorded ?? 'ok')]))

export function realClient(env = process.env): { client: ClaudeClient; hasKey(p: string): boolean } {
  const key = (p: string) => p === 'anthropic' ? (env.TABS_EVAL_ANTHROPIC_KEY || env.BOATHOUSE_EVAL_ANTHROPIC_KEY || env.ANTHROPIC_API_KEY) : p === 'openai' ? env.OPENAI_API_KEY : p === 'fireworks' ? env.FIREWORKS_API_KEY : undefined
  return { client: createRouter(key), hasKey: (p) => !!key(p) }
}

const GRADER = 'You grade a chatbot reply against a rubric. Answer with JSON {"pass": boolean, "reason": string}; keep the reason to one sentence.'
const SCHEMA = { type: 'object', properties: { pass: { type: 'boolean' }, reason: { type: 'string' } }, required: ['pass', 'reason'], additionalProperties: false }

export async function runCase(c: ReplayCase, o: { client: ClaudeClient; real: boolean; model?: string; grader?: string; hasKey?: (p: string) => boolean }): Promise<CaseResult> {
  const { ctx, cleanup } = makeCtx(o.client)
  const res: CaseResult = { id: c.id, steps: [], ok: true }
  try {
    ctx.settings.put((c.settings ?? {}) as never, 'owner')
    if (o.model) ctx.settings.put({ model: o.model }, 'owner')
    if (o.real) {
      const graded = c.steps.some((s) => s.grade)
      const models = [ctx.settings.get().model, ...c.steps.map((s) => s.model), ...(graded ? [o.grader ?? ctx.settings.lowModel()] : [])].filter(Boolean) as string[]
      const miss = [...new Set(models.map(providerOf))].find((p) => !(o.hasKey ?? (() => true))(p))
      if (miss) return { id: c.id, skipped: `no key for ${miss}`, steps: [], ok: true }
    }
    const id = ctx.agents.ensureMain().id
    const convo: string[] = []
    for (const [i, step] of c.steps.entries()) {
      const failures: string[] = []
      let reply = '', grade: { pass: boolean; reason: string } | undefined
      try {
        if (step.model) ctx.agents.update(id, { model: step.model })
        const sBefore = ctx.agents.get(id)!.currentSessionId, seq = ctx.tx.page(id, undefined, 1).at(-1)?.seq ?? 0
        await ctx.loop.sendPrompt({ agentId: id, messageId: `replay-${i}`, text: step.user })
        await ctx.loop.idle(id)
        const es = ctx.tx.after(id, seq)
        reply = es.flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body.text] : [])).join('\n\n')
        const tools = es.flatMap((e) => (e.body.kind === 'tool_call' ? [e.body.name] : []))
        const now = ctx.agents.get(id)!.currentSessionId
        for (const a of step.assert ?? []) {
          if ('contains' in a && !reply.toLowerCase().includes(a.contains.toLowerCase())) failures.push(`reply lacks "${a.contains}"`)
          if ('notContains' in a && reply.toLowerCase().includes(a.notContains.toLowerCase())) failures.push(`reply has "${a.notContains}"`)
          if ('matches' in a && !new RegExp(a.matches, 'i').test(reply)) failures.push(`reply does not match /${a.matches}/`)
          if ('sameSession' in a && now !== sBefore) failures.push('session changed')
          if ('historyMin' in a) { const n = ctx.msgs.load(now).length; if (n < a.historyMin) failures.push(`history ${n} < ${a.historyMin}`) }
          if ('toolCalled' in a && !tools.includes(a.toolCalled)) failures.push(`tool ${a.toolCalled} not called`)
          if ('noTools' in a && tools.length) failures.push(`tools called: ${tools.join(', ')}`)
        }
        convo.push(`Owner: ${step.user}\nBot: ${reply}`)
        if (o.real && step.grade) {
          const user = `Conversation so far:\n${convo.join('\n\n')}\n\n${step.recorded ? `Recorded reference reply:\n${step.recorded}\n\n` : ''}Rubric: ${step.grade}`
          grade = (await o.client.review({ model: o.grader ?? ctx.settings.lowModel(), system: GRADER, user, schema: SCHEMA })) as { pass: boolean; reason: string }
          if (!grade.pass) failures.push(`grade: ${grade.reason}`)
        }
      } catch (e) { failures.push(`error: ${e instanceof Error ? e.message : e}`) }
      res.steps.push({ user: step.user, reply, ok: !failures.length, failures, grade })
    }
    res.ok = res.steps.every((s) => s.ok)
    return res
  } finally { cleanup() }
}

export function formatResults(rs: CaseResult[]): string {
  const lines = rs.flatMap((r) => r.skipped ? [`skip ${r.id}: ${r.skipped}`] : r.steps.map((s, i) => `${s.ok ? 'ok  ' : 'FAIL'} ${r.id} #${i + 1}${s.failures.length ? ' ' + s.failures.join('; ') : ''}${s.grade?.pass ? ` (${s.grade.reason})` : ''}`))
  return [...lines, `${rs.length} cases, ${rs.filter((r) => !r.ok).length} failed, ${rs.filter((r) => r.skipped).length} skipped`].join('\n')
}
