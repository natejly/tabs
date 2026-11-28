import type { AnyProviderId } from '@boathouse/protocol'
import { ConfigError, createClaude, type BetaMessage, type ClaudeClient } from '../claude.js'
import type { PlanSource } from '../plugins/chatgpt/pay.js'
import { createFireworks } from './fireworks.js'
import { isBuiltin, splitModel } from './models.js'
import { createOpenAI } from './openai.js'

/** Picks the client by the model's `provider:` prefix. `key` is read per call so a changed key applies immediately. */
export function createRouter(key: (p: AnyProviderId) => string | undefined, f?: typeof fetch, localBase?: () => string, plan?: () => PlanSource | undefined, cli?: () => ClaudeClient | undefined, custom?: (id: string) => { name: string; baseUrl: string } | undefined, plugin?: (provider: string) => ClaudeClient | undefined): ClaudeClient {
  let anth: { key?: string; client: ClaudeClient } | undefined
  const anthropic = (): ClaudeClient => {
    const k = key('anthropic')
    if (!anth || anth.key !== k) anth = { key: k, client: createClaude(k) }
    return anth.client
  }
  const openai = createOpenAI({ key: () => key('openai'), fetch: f, plan })
  const fireworks = createFireworks({ key: () => key('fireworks'), fetch: f })
  const local = createFireworks({ name: 'Local', key: () => key('local') || 'local', fetch: f, base: () => localBase?.() || (() => { throw new Error('No local model server is running') })() })
  // One OpenAI-compatible client per custom provider and name; the base URL is read per call so an edit applies at once.
  const unset = (pid: string) => new ConfigError(`The model provider "${pid}" isn't set up. Add it in Settings → Models, or pick another model.`)
  const customs = new Map<string, ClaudeClient>()
  const customClient = (pid: string): ClaudeClient => {
    const name = custom?.(pid)?.name ?? pid
    let c = customs.get(`${pid}\n${name}`)
    if (!c) customs.set(`${pid}\n${name}`, (c = createFireworks({ name, key: () => key(pid) || 'none', fetch: f, base: () => custom?.(pid)?.baseUrl ?? (() => { throw unset(pid) })() }))) // keyless endpoints (LM Studio, Ollama) take any bearer
    return c
  }
  const pick = (m: string) => {
    const { provider, id } = splitModel(m)
    if (!isBuiltin(provider)) {
      if (!custom?.(provider)) throw unset(provider)
      return { client: customClient(provider), provider, id }
    }
    const client = provider === 'openai' ? openai : provider === 'fireworks' ? fireworks : provider === 'local' ? local : provider === 'claude-cli' ? cli?.() : provider === 'opencode' ? plugin?.(provider) : anthropic()
    if (!client) throw new ConfigError(provider === 'opencode' ? 'Turn on OpenCode models in Settings → Models first.' : 'Turn on Claude plan in Settings → Models first.')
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
    /** No client for a CLI-driven provider means pick() would throw, so it cannot run. */
    runsUnattended(model, source) {
      const p = splitModel(model).provider
      if (p !== 'claude-cli' && p !== 'opencode') return true
      const c = p === 'claude-cli' ? cli?.() : plugin?.(p)
      return !!c && c.runsUnattended?.(model, source) !== false
    },
    /** Only a client that runs a long-lived process (the Claude plan backend) has a step to interrupt. */
    interrupt: (agentId, sessionId) => cli?.()?.interrupt?.(agentId, sessionId) ?? false,
    /** Only Anthropic has a cache to warm, and the Claude plan backend a process to pre-spawn; other providers do nothing. */
    async prewarm(req) {
      const none = { content: [] } as unknown as BetaMessage
      const { provider, id } = splitModel(req.model)
      if (provider === 'claude-cli') return cli?.()?.prewarm?.(req) ?? none
      return provider === 'anthropic' ? anthropic().prewarm!({ ...req, model: id }) : none
    },
  }
}
