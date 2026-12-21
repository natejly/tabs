import type { Completion, CompletionRequest } from '../../claude.js'
import { completeChat } from '../../providers/fireworks.js'

/**
 * One-shot completion for local models over chat completions. `base(model)` is the server base the router already holds (it throws when no local server runs).
 * Native fill-in-the-middle wires are added here later; the exports stay these two.
 */
export function createLocalComplete(o: { key(model?: string): string | undefined; fetch?: typeof fetch; base(model?: string): string }): {
  complete(req: CompletionRequest): Promise<Completion>
  canComplete(model: string): 'fast' | 'no'
} {
  const f = o.fetch ?? fetch
  return {
    complete: (req) => completeChat('Local', f, o.base(req.model).replace(/\/$/, ''), o.key(req.model) || 'local', req),
    canComplete(model) {
      try { o.base(model); return 'fast' } catch { return 'no' }
    },
  }
}
