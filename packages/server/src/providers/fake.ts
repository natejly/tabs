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
