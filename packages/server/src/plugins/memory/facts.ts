import type { Ctx } from '../../ctx.js'
import { SlotError } from '../../slots.js'
import { log } from '../../log.js'
import { errMsg } from '../../util.js'

const FACT = /^(?:please\s+)?(?:remember(?:\s+that)?|i prefer|i(?:'d| would) rather|i (?:always|never)|my name is|i (?:live|work) (?:in|at)|i (?:like|hate)|call me)\s+(.+)$/i
const TRIVIAL = /^(?:this|that|it|these|those|them)\b/i

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim()

/** One line the owner stated as a preference or a fact. Questions and "I like it" are skipped. */
export function factsIn(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\n+/)) {
    const raw = line.trim().replace(/\s+/g, ' ')
    if (!raw || raw.includes('?') || Buffer.byteLength(raw) > 280) continue
    const m = FACT.exec(raw.replace(/[.!]+$/, ''))
    if (!m || m[1].trim().length < 2 || TRIVIAL.test(m[1].trim())) continue
    out.push(raw)
  }
  return [...new Set(out)]
}

const same = (a: string, b: string) => {
  const x = norm(a), y = norm(b)
  if (!x || !y) return false
  return x === y || (x.length > 12 && y.length > 12 && (x.includes(y) || y.includes(x)))
}

/**
 * Save owner preferences and facts into shared memory. A line already stored (either scope) is skipped.
 * Returns how many were new. A missing memory provider saves nothing.
 */
export async function rememberFacts(ctx: Ctx, agentId: string, text: string): Promise<number> {
  const facts = factsIn(text)
  if (!facts.length) return 0
  let store
  try { store = ctx.slots.get('memory', { agent: ctx.agents.get(agentId) }) } catch (e) {
    if (e instanceof SlotError) return 0
    throw e
  }
  const have = [...(await store.list({ agentId, scope: 'bot' })), ...(await store.list({ scope: 'owner' }))]
  let n = 0
  for (const f of facts) {
    if (have.some((l) => same(l.text, f))) continue
    try {
      await store.note(agentId, f, { scope: 'owner', source: 'owner' })
    } catch (e) {
      log.error('plugin', `[plugin memory] fact skipped: ${errMsg(e)}`)
      continue
    }
    have.push({ id: '', agentId, index: have.length, text: f, createdAt: Date.now(), scope: 'owner' })
    n++
  }
  return n
}
