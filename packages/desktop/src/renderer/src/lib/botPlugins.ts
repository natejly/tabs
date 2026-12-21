import type { Agent } from '@boathouse/protocol'

/**
 * Does this Bot have plugin `id`? The Bot's stored list when it has one; a Bot with no stored list is a legacy Bot and gets `whenUnset`
 * (true for the plugins the legacy list holds, such as computer; the default false for the opt-in ones, which the legacy list lacks).
 * No Bot (not loaded, or a crew) has nothing.
 */
export const botHas = (agent: Pick<Agent, 'plugins'> | undefined | null, id: string, whenUnset = false): boolean => {
  if (!agent) return false
  return agent.plugins ? agent.plugins.includes(id) : whenUnset
}
