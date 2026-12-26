/** The Agents section's decisions, without React (T3's agentSetupSteps, enqueueSetup and openSetupAgent). */

/** `claude`, `codex`, `antigravity`, `cursor`, `grok`: the ids of /api/provider-updates, which are the CLIs Tabs can install. */
export const INSTALLABLE = ['claude', 'codex', 'antigravity', 'cursor', 'grok'] as const
export type AgentId = (typeof INSTALLABLE)[number]
export const isAgentId = (id: unknown): id is AgentId => (INSTALLABLE as readonly unknown[]).includes(id)

export const AGENT_LABEL: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', grok: 'Grok' }
/** Sign-ins Tabs cannot drive: the step shows the command to run in a terminal. */
export const TERMINAL_SIGN_IN: Partial<Record<AgentId, string>> = { antigravity: 'agy', cursor: 'cursor-agent login', grok: 'grok login' }
/** Always listed, in this order. */
export const FIRST_AGENTS: readonly AgentId[] = ['claude', 'codex', 'antigravity']

/** `wait`: the agent is still being checked. */
export type Phase = 'wait' | 'install' | 'signIn' | 'done'
export const phaseOf = (a: { installed?: boolean; signedIn?: boolean }): Phase => (a.signedIn ? 'done' : a.installed === undefined ? 'wait' : !a.installed ? 'install' : 'signIn')

export type StepKind = 'install' | 'signIn' | 'paste'
/** An open agent's numbered steps and the current one (`steps.length` once all are done). The paste step appears only when the sign-in asks for a code. */
export function agentSteps(phase: Phase, needsCode = false): { steps: StepKind[]; current: number } {
  const steps: StepKind[] = ['install', 'signIn', ...(needsCode && phase === 'signIn' ? ['paste' as const] : [])]
  const current = phase === 'done' ? steps.length : phase !== 'signIn' ? 0 : needsCode ? 2 : 1
  return { steps, current }
}

/** Adds agents to the Set up queue in the order given, keeping the ones already there first. */
export const enqueueSetup = <Id>(queue: readonly Id[], ids: readonly Id[]): Id[] => [...queue, ...ids.filter((id) => !queue.includes(id))]
/** A single Set up click opens that agent now; the rest of the queue waits behind it. */
export const setupNow = <Id>(queue: readonly Id[], id: Id): Id[] => [id, ...queue.filter((x) => x !== id)]
/** The agent open on the page: the first one queued that still needs work. */
export const openSetupAgent = <Id>(queue: readonly Id[], needsWork: (id: Id) => boolean): Id | null => queue.find(needsWork) ?? null

/** The server runs one install at a time: the next queued agent to install once it is free. One that was already tried waits for Try again. */
export function nextInstall<Id>(queue: readonly Id[], phase: (id: Id) => Phase, tried: ReadonlySet<Id>, busy: boolean): Id | undefined {
  return busy ? undefined : queue.find((id) => phase(id) === 'install' && !tried.has(id))
}

/** The other agents found on this computer that are not added yet (the native ones have their own rows). */
export function newlyDetected(found: readonly { id: string; name: string }[], added: readonly { preset?: string }[]): { id: string; name: string }[] {
  const have = new Set<string>([...added.map((a) => a.preset ?? ''), ...INSTALLABLE])
  return found.filter((f) => !have.has(f.id))
}
