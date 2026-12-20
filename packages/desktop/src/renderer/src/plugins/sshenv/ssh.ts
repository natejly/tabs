// Pure helpers for the SSH environments section (unit-tested).

export interface DiscoveredHost { alias: string; hostName?: string; user?: string; port?: number; source: 'config' | 'known_hosts' }
export interface SshEnvView {
  id: string; label: string; host: string; user?: string; port?: number; stage: string; busy: boolean; error?: string; tunnel?: 'connecting' | 'up' | 'down' | 'needs-auth'
  runtimeVersion?: string; forwards: { id: string; remotePort: number; localPort: number }[]
}

const STAGES: Record<string, string> = {
  checking: 'Checking the host…', uploading: 'Copying the runtime…', tunnel: 'Opening the tunnel…', pairing: 'Joining this server…', verifying: 'Waiting for it to connect…',
  downloading: 'Preparing the update…', installing: 'Installing the update…', resuming: 'Restarting it…', done: 'Up to date', 'rolled-back': 'Update failed; the old version is back', failed: 'Update failed', error: 'Could not add', ready: 'Connected',
}
export const stageText = (e: Pick<SshEnvView, 'stage' | 'busy' | 'tunnel'>): string =>
  e.busy ? STAGES[e.stage] ?? e.stage : e.stage === 'ready' || e.stage === 'done' ? (e.tunnel === 'down' ? 'Tunnel down, reconnecting…' : e.tunnel === 'needs-auth' ? 'Needs a key or agent to reconnect' : 'Connected') : STAGES[e.stage] ?? e.stage

export const hostLabel = (h: DiscoveredHost): string => `${h.alias}${h.hostName || h.user ? ` (${h.user ? `${h.user}@` : ''}${h.hostName ?? h.alias}${h.port ? `:${h.port}` : ''})` : ''}`
export const outdated = (e: Pick<SshEnvView, 'runtimeVersion'>, latest?: string): boolean => !!latest && !!e.runtimeVersion && e.runtimeVersion !== latest
/** Seconds a question has left (never negative). */
export const secondsLeft = (expiresAt: number, now: number): number => Math.max(0, Math.ceil((expiresAt - now) / 1000))
export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
