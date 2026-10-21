import type { Agent } from '@grokbot/protocol'

/** Seam: the Bot-files branch replaces this body with the real file list/upload. */
export function BotFiles({ agent }: { agent: Agent }) {
  return <p className="hint">Files you add here are always available to {agent.name}.</p>
}
