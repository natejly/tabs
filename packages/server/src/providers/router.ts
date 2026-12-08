import type { AnyProviderId } from '@boathouse/protocol'
import { ConfigError, type BetaMessage, type ClaudeClient } from '../claude.js'
import type { PlanSource } from '../plugins/chatgpt/pay.js'
import { createFireworks } from './fireworks.js'
import { splitModel } from './models.js'
import { createOpenAI } from './openai.js'

/** Picks the client by the model's `provider:` prefix. Only the Claude plan, the ChatGPT login (openai:) and local models exist; old anthropic:/fireworks:/custom prefixes are mapped to the plan by splitModel. */
export function createRouter(key: (p: AnyProviderId) => string | undefined, f?: typeof fetch, localBase?: () => string, plan?: () => PlanSource | undefined, cli?: () => ClaudeClient | undefined): ClaudeClient {
  const openai = createOpenAI({ key: () => undefined, fetch: f, plan })
  const local = createFireworks({ name: 'Local', key: () => key('local') || 'local', fetch: f, base: () => localBase?.() || (() => { throw new Error('No local model server is running') })() })
  const pick = (m: string) => {
    const { provider } = splitModel(m)
    const client = provider === 'openai' ? openai : provider === 'local' ? local : cli?.()
    if (!client) throw new ConfigError('Turn on Claude plan in Settings → Models first.')
    return { client, provider }
  }
  return {
    async stream(req, h) {
      return pick(req.model).client.stream(req, h)
    },
    async review(req) {
      return pick(req.model).client.review(req)
    },
    /** No client for a CLI-driven provider means pick() would throw, so it cannot run. */
    runsUnattended(model, source) {
      const p = splitModel(model).provider
      if (p !== 'claude-cli') return true
      const c = cli?.()
      return !!c && c.runsUnattended?.(model, source) !== false
    },
    limitedUntil(model, source) {
      return splitModel(model).provider === 'claude-cli' ? cli?.()?.limitedUntil?.(model, source) ?? 0 : 0
    },
    /** Only a client that runs a long-lived process (the Claude plan backend) has a step to interrupt. */
    interrupt: (agentId, sessionId) => cli?.()?.interrupt?.(agentId, sessionId) ?? false,
    /** Only Anthropic has a cache to warm, and the Claude plan backend a process to pre-spawn; other providers do nothing. */
    async prewarm(req) {
      const none = { content: [] } as unknown as BetaMessage
      return splitModel(req.model).provider === 'claude-cli' ? cli?.()?.prewarm?.(req) ?? none : none
    },
  }
}
