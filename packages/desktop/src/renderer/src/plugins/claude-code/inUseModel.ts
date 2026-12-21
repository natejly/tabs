import type { Agent } from '@boathouse/protocol'
import { botHas } from '../../lib/botPlugins'

/** Coding is "in use" when any one holds: a project is added, any session exists, or any live Bot has the coding plugin (an unset list is legacy and does not count). */
export const codingInUse = (a: { repos?: number; sessions?: number; bots?: Pick<Agent, 'plugins' | 'archived' | 'kind'>[] }): boolean =>
  (a.repos ?? 0) > 0 || (a.sessions ?? 0) > 0 || (a.bots ?? []).some((b) => b.kind === 'bot' && !b.archived && botHas(b, 'claude-code'))

export interface InUseFetch { repos: number; sessions: number }
const TTL = 10_000

/** Reads the project and session counts once per `ttl`: two callers inside it share one fetch. A failed read counts as none. */
export function createInUseCache(load: () => Promise<InUseFetch>, now: () => number = Date.now, ttl = TTL) {
  let at = -Infinity
  let hit: Promise<InUseFetch> | null = null
  return {
    get(): Promise<InUseFetch> {
      if (!hit || now() - at >= ttl) { at = now(); hit = load().catch(() => ({ repos: 0, sessions: 0 })) }
      return hit
    },
    clear(): void { hit = null; at = -Infinity },
  }
}
