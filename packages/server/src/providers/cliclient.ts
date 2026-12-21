import type { ClaudeClient, Completion, CompletionRequest } from '../claude.js'

/** Filled by a plugin when it starts (Claude plan); the router reads it per call. Undefined until then. */
const cur = new Map<string, ClaudeClient>()
export const setProviderClient = (id: string, c: ClaudeClient | undefined): void => { if (c) cur.set(id, c); else cur.delete(id) }
export const providerClient = (id: string): ClaudeClient | undefined => cur.get(id)
/** Inline-completion backends (local models), registered by wiring code (builtin.ts); the router builds one per provider id on first use. */
export type CompleterOpts = { key(model?: string): string | undefined; fetch?: typeof fetch; base(model?: string): string }
export type Completer = { complete(req: CompletionRequest): Promise<Completion>; canComplete(model: string): 'fast' | 'no' }
const completers = new Map<string, (o: CompleterOpts) => Completer>()
export const setProviderCompleter = (id: string, f: ((o: CompleterOpts) => Completer) | undefined): void => { if (f) completers.set(id, f); else completers.delete(id) }
export const providerCompleterFactory = (id: string): ((o: CompleterOpts) => Completer) | undefined => completers.get(id)
export const setCliClient = (c: ClaudeClient | undefined): void => setProviderClient('claude-cli', c)
export const cliClient = (): ClaudeClient | undefined => providerClient('claude-cli')
/** Chats the owner is sitting at. A CLI-driven model (Claude plan, Cursor, Grok) runs these only: it is the owner's own sign-in. */
export const ATTENDED = new Set<string>(['user', 'task', 'triage'])
