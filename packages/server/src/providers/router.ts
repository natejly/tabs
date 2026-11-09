import type { ProviderId } from '@boathouse/protocol'
import { ConfigError, createClaude, type BetaMessage, type ClaudeClient } from '../claude.js'
import type { PlanSource } from '../plugins/chatgpt/pay.js'
import { createFireworks } from './fireworks.js'
import { splitModel } from './models.js'
import { createOpenAI } from './openai.js'

/** Picks the client by the model's `provider:` prefix. `key` is read per call so a changed key applies immediately. */
export function createRouter(key: (p: ProviderId) => string | undefined, f?: typeof fetch, localBase?: () => string, plan?: () => PlanSource | undefined, cli?: () => ClaudeClient | undefined): ClaudeClient {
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
    const client = provider === 'openai' ? openai : provider === 'fireworks' ? fireworks : provider === 'local' ? local : provider === 'claude-cli' ? cli?.() : anthropic()
    if (!client) throw new ConfigError('Turn on Claude plan in Settings → Models first.')
    return { client, provider, id }
  }
  return {
    async stream(req, h) {
      const { client, provider, id } = pick(req.model)
      return client.stream(provider === 'anthropic' ? { ...req, model: id } : req, h)
    },
    async review(req) {
      const { client, provider, id } = pick(req.model)
      return client.review(provider === 'anthropic' ? { ...req, model: id } : req)
    },
    /** No client for claude-cli means pick() would throw, so it cannot run. */
    runsUnattended(model, source) {
      if (splitModel(model).provider !== 'claude-cli') return true
      const c = cli?.()
      return !!c && c.runsUnattended?.(model, source) !== false
    },
    /** Only Anthropic has a cache to warm, and the Claude plan backend a process to pre-spawn; other providers do nothing. */
    async prewarm(req) {
      const none = { content: [] } as unknown as BetaMessage
      const { provider, id } = splitModel(req.model)
      if (provider === 'claude-cli') return cli?.()?.prewarm?.(req) ?? none
      return provider === 'anthropic' ? anthropic().prewarm!({ ...req, model: id }) : none
    },
  }
}
