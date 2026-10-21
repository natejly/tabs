import type { BetaMessage, ClaudeClient, Msg } from '../claude.js'

const lastUserText = (ms: Msg[]): string => {
  const m = [...ms].reverse().find((x) => x.role === 'user')
  if (!m) return ''
  return typeof m.content === 'string' ? m.content : (m.content as any[]).map((b) => (b.type === 'text' ? b.text : '')).join(' ')
}

/** Offline stand-in for the model (GROKBOT_FAKE_PROVIDER=1, used by the e2e harness): echoes the last user text in a few streamed chunks. */
export function createFakeClaude(): ClaudeClient {
  return {
    async stream(req, h) {
      const words = `Mock reply: ${lastUserText(req.messages).trim().slice(0, 200)}`.split(' ')
      h.start('text')
      for (const w of words) {
        h.delta('text', w + ' ')
        await new Promise((r) => setTimeout(r, 30))
      }
      return {
        id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, stop_reason: 'end_turn',
        content: [{ type: 'text', text: words.join(' ') + ' ', citations: null }],
        usage: { input_tokens: 10, output_tokens: words.length, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      } as unknown as BetaMessage
    },
    review: async () => ({ verdict: 'allow', reason: 'fake provider' }),
  }
}

/** Long, deterministic model lists for the e2e harness (overflow coverage); only used when GROKBOT_FAKE_PROVIDER=1. */
export function fakeModels(p: string): { id: string; label: string; hint?: string }[] {
  const real = p === 'anthropic' ? [{ id: 'anthropic:claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }, { id: 'anthropic:claude-haiku-5-5', label: 'Claude Haiku 5.5' }] : []
  return [...real, ...Array.from({ length: 30 }, (_, i) => ({ id: `${p}:fake-model-${String(i + 1).padStart(2, '0')}`, label: `${p} fake model ${i + 1}, with a rather long descriptive name`, hint: i % 3 ? 'long context' : undefined }))]
}
