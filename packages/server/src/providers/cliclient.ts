import type { ClaudeClient } from '../claude.js'

/** Filled by a plugin when it starts (Claude plan, OpenCode); the router reads it per call. Undefined until then. */
const cur = new Map<string, ClaudeClient>()
export const setProviderClient = (id: string, c: ClaudeClient | undefined): void => { if (c) cur.set(id, c); else cur.delete(id) }
export const providerClient = (id: string): ClaudeClient | undefined => cur.get(id)
export const setCliClient = (c: ClaudeClient | undefined): void => setProviderClient('claude-cli', c)
export const cliClient = (): ClaudeClient | undefined => providerClient('claude-cli')
