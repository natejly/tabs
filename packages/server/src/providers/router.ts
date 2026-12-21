import type { AnyProviderId } from '@boathouse/protocol'
import { ConfigError, type BetaMessage, type ClaudeClient } from '../claude.js'
import type { PlanSource } from '../plugins/chatgpt/pay.js'
import { createLocalComplete } from '../plugins/local/complete.js'
import { createFireworks } from './fireworks.js'
import { ATTENDED, providerClient } from './cliclient.js'
import { isCliChat, splitModel, type CliChatProvider } from './models.js'
import { createOpenAI } from './openai.js'

/** What a `cursor:` / `grok:` model says when its plugin has registered no client (the plugin is off, or the CLI is missing): never the Claude plan's "turn it on". */
const CLI_CHAT_MISSING: Record<CliChatProvider, string> = { cursor: 'Cursor is not signed in. Run cursor-agent login in Terminal.', grok: 'Grok is not signed in. Run grok login in Terminal.' }

/**
 * Picks the client by the model's `provider:` prefix. The Claude plan, the ChatGPT login (openai:), local models and the Cursor / Grok CLIs (`chat`, registered by their plugins) exist; old anthropic:/fireworks:/custom prefixes are mapped to the plan by splitModel.
 * A `cursor:` or `grok:` model is never handed to the Claude client.
 */
export function createRouter(key: (p: AnyProviderId, model?: string) => string | undefined, f?: typeof fetch, localBase?: (model?: string) => string, plan?: () => PlanSource | undefined, cli?: () => ClaudeClient | undefined, chat: (p: CliChatProvider) => ClaudeClient | undefined = providerClient): ClaudeClient {
  const openai = createOpenAI({ key: () => undefined, fetch: f, plan })
  const localBaseOf = (m?: string) => localBase?.(m) || (() => { throw new Error('No local model server is running') })()
  const local = createFireworks({ name: 'Local', key: (m) => key('local', m) || 'local', fetch: f, base: localBaseOf })
  const localComplete = createLocalComplete({ key: (m) => key('local', m) || 'local', fetch: f, base: localBaseOf })
  const pick = (m: string) => {
    const { provider } = splitModel(m)
    if (isCliChat(provider)) {
      const c = chat(provider)
      if (!c) throw new ConfigError(CLI_CHAT_MISSING[provider])
      return { client: c, provider }
    }
    const client = provider === 'openai' ? openai : provider === 'local' ? local : cli?.()
    if (!client) throw new ConfigError('Turn on Claude plan in Settings → Models first.')
    return { client, provider }
  }
  return {
    /** Only the ChatGPT login and local models complete; the Claude plan (one CLI spawn per call), Cursor and Grok never do, and a missing client cannot throw here. */
    canComplete(model) {
      const p = splitModel(model).provider
      return p === 'openai' ? openai.canComplete!(model) : p === 'local' ? localComplete.canComplete(model) : 'no'
    },
    async complete(req) {
      const p = splitModel(req.model).provider
      if (p === 'openai') return openai.complete!(req)
      if (p === 'local') return localComplete.complete(req)
      throw new ConfigError('This model cannot do inline completions.')
    },
    async stream(req, h) {
      return pick(req.model).client.stream(req, h)
    },
    async review(req) {
      return pick(req.model).client.review(req)
    },
    /** No client for a CLI-driven provider means pick() would throw, so it cannot run. */
    runsUnattended(model, source) {
      const p = splitModel(model).provider
      if (isCliChat(p)) { const c = chat(p); return ATTENDED.has(source) && !!c && c.runsUnattended?.(model, source) !== false } // the owner's own CLI sign-in: only chats they are in
      if (p !== 'claude-cli') return true
      const c = cli?.()
      return !!c && c.runsUnattended?.(model, source) !== false
    },
    /** The CLI-backed clients spawn a process per review; the HTTP wires answer in one request. A missing client cannot throw here. */
    slowReview(model) {
      const p = splitModel(model).provider
      if (isCliChat(p)) return chat(p)?.slowReview?.(model) ?? false
      return p === 'claude-cli' ? cli?.()?.slowReview?.(model) ?? false : false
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
