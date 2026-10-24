import type { ProviderId } from '@boathouse/protocol'
import { createClaude, type BetaMessage, type ClaudeClient } from '../claude.js'
import type { PlanSource } from '../plugins/chatgpt/pay.js'
import { createFireworks } from './fireworks.js'
import { splitModel } from './models.js'
import { createOpenAI } from './openai.js'

/** Picks the client by the model's `provider:` prefix. `key` is read per call so a changed key applies immediately. */
export function createRouter(key: (p: ProviderId) => string | undefined, f?: typeof fetch, localBase?: () => string, plan?: () => PlanSource | undefined): ClaudeClient {
  let anth: { key?: string; client: ClaudeClient } | undefined
  const anthropic = (): ClaudeClient => {
    const k = key('anthropic')
    if (!anth || anth.key !== k) anth = { key: k, client: createClaude(k) }
    return anth.client
  }
  const openai = createOpenAI({ key: () => key('openai'), fetch: f, plan })
  const fireworks = createFireworks({ key: () => key('fireworks'), fetch: f })
  const local = createFireworks({ name: 'Local', key: () => key('local') || 'local', fetch: f, base: () => localBase?.() || (() => { throw new Error('No local model server is running') })() })
  const pick = (m: string) => {
    const { provider, id } = splitModel(m)
    const client = provider === 'openai' ? openai : provider === 'fireworks' ? fireworks : provider === 'local' ? local : anthropic()
    return { client, provider, id }
  }
  return {
    stream(req, h) {
      const { client, provider, id } = pick(req.model)
      return client.stream(provider === 'anthropic' ? { ...req, model: id } : req, h)
    },
    review(req) {
      const { client, provider, id } = pick(req.model)
      return client.review(provider === 'anthropic' ? { ...req, model: id } : req)
    },
    /** Only Anthropic has a cache to warm; other providers do nothing. */
    async prewarm(req) {
      const { client, provider, id } = pick(req.model)
      return provider === 'anthropic' ? client.prewarm!({ ...req, model: id }) : ({ content: [] } as unknown as BetaMessage)
    },
  }
}
