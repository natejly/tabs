import type { ClaudeClient, ReviewRequest, TurnRequest, BetaMessage } from '../../claude.js'
import { text, toolUse } from '../../testutil.js'

export interface Step { text?: string; pass?: boolean; /** call a tool, then the Bot's next step answers the result */ tool?: { name: string; input: Record<string, unknown> }; /** ms before the answer */ delay?: number; /** hold the answer until this many streams are in flight */ waitFor?: number; hang?: boolean; agrees?: boolean; usage?: { input_tokens: number; output_tokens: number } }
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res) => {
  const t = setTimeout(res, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); res() }, { once: true })
})

/** A scripted model and router for crew tests: each Bot (by id) plays its steps in order; a Bot with no step passes. */
export class Cast implements ClaudeClient {
  steps = new Map<string, Step[]>()
  calls: TurnRequest[] = []
  reviews: ReviewRequest[] = []
  active = 0
  maxActive = 0
  /** Floor manager answer per review call. */
  route: (r: ReviewRequest) => { id: string; confidence: number; focus?: string; reason?: string }[] = () => []
  /** The manager's clarify flag. */
  clarify = false
  /** Novelty check answer: default says every draft is new. */
  novelty: (r: ReviewRequest) => { novel: boolean; agreement: boolean; confidence: number } = () => ({ novel: true, agreement: false, confidence: 0.9 })
  /** Reviews by source. */
  manager(): ReviewRequest[] { return this.reviews.filter((r) => r.source === 'crew-floor') }
  gate(): ReviewRequest[] { return this.reviews.filter((r) => r.source === 'crew-novelty') }
  say(id: string, ...s: Step[]): this {
    this.steps.set(id, [...(this.steps.get(id) ?? []), ...s])
    return this
  }
  async stream(req: TurnRequest): Promise<BetaMessage> {
    this.calls.push(req)
    const step = this.steps.get(req.agentId ?? '')?.shift() ?? { pass: true }
    this.active++
    this.maxActive = Math.max(this.maxActive, this.active)
    try {
      if (step.waitFor) {
        const start = Date.now()
        while (this.active < step.waitFor && !req.signal?.aborted && Date.now() - start < 2000) await sleep(5, req.signal)
      }
      await sleep(step.hang ? 60_000 : step.delay ?? 0, req.signal)
    } finally { this.active-- }
    if (req.signal?.aborted) throw new Error('aborted')
    const content = step.pass ? [toolUse(`p${this.calls.length}`, 'pass', { agrees: step.agrees === true })] : step.tool ? [...(step.text ? [text(step.text)] : []), toolUse(`t${this.calls.length}`, step.tool.name, step.tool.input)] : [text(step.text ?? '')]
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content, stop_reason: step.pass || step.tool ? 'tool_use' : 'end_turn', usage: step.usage ?? { input_tokens: 1, output_tokens: 1 } } as unknown as BetaMessage
  }
  async review(r: ReviewRequest): Promise<unknown> {
    const props = (r.schema as { properties?: Record<string, unknown> }).properties ?? {}
    if (props.answer) return {} // a quick-check yes/no: not scripted
    this.reviews.push(r)
    if (props.novel) return this.novelty(r)
    return { picks: this.route(r).map((p) => ({ botId: p.id, confidence: p.confidence, focus: p.focus ?? `${p.id} focus`, reason: p.reason ?? 'fits' })), clarify: this.clarify }
  }
}
