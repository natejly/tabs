import type { ThreadInfo } from '@boathouse/protocol'
import { runWord } from './bean'
import { formatTokens } from './format'
import { costLabel } from './visibility'

/** GET /api/usage/thread/:sid (server plugin `usage`). */
export interface ThreadUsage { calls: number; toolCalls: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number; priced: number; unpriced: number; models: { model: string; calls: number }[] }
export type OutputState = 'new' | 'reviewed' | 'reverted'
/** GET /api/files/outputs (server plugin `files`). */
export interface FileOutput { id: string; name: string; path: string; kind: string; botVersion: number; firstVersion: number; created: boolean; version: number; state: OutputState; baseVersion?: number; updatedAt: number }

export type BandKind = 'ready' | 'thinking' | 'working' | 'queued' | 'needs'
/** The band's pill: an approval waiting beats everything; then what the Bot is doing in this thread. `agentStatus` is the Bot's own (it may be busy in another thread). */
export function bandStatus(t: Pick<ThreadInfo, 'state' | 'approval'> | undefined, agentStatus: string): { kind: BandKind; label: string } {
  if (t?.approval) return { kind: 'needs', label: runWord(true, agentStatus) }
  if (t?.state === 'working') return { kind: agentStatus === 'thinking' ? 'thinking' : 'working', label: runWord(false, agentStatus) }
  if (t?.state === 'queued') return { kind: 'queued', label: 'Queued' }
  return { kind: 'ready', label: 'Ready' }
}

/** "" under 10 s, then 5 s steps, then whole minutes. */
export function elapsedText(ms: number): string {
  if (!(ms >= 10_000)) return ''
  return ms < 60_000 ? `${Math.floor(ms / 5000) * 5}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m` : `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m`
}

/** "Sonnet 5.5 · $0.04": just the model before the first call. The cost is the thread's own ledger rows. */
export function costLine(model: string, u: ThreadUsage | undefined): string {
  if (!u || u.calls === 0) return model
  return `${model} · ${costLabel(u.usd, u.priced, u.unpriced)}`
}

export const tokenLine = (u: ThreadUsage): string => `${formatTokens(u.input + u.cacheRead + u.cacheWrite)} in · ${formatTokens(u.output)} out`

export const extOf = (name: string): string => { const m = /\.([A-Za-z0-9]{1,5})$/.exec(name); return m ? m[1]!.toUpperCase() : 'FILE' }
export const STATE_LABEL: Record<OutputState, string> = { new: 'New', reviewed: 'Reviewed', reverted: 'Reverted' }
/** "Review all" opens the first New output (newest first). */
export const firstNew = (o: FileOutput[]): FileOutput | undefined => o.find((x) => x.state === 'new')
/** A revert needs a version to go back to; a file the Bot created has none. A reverted output offers the way back instead. */
export const revertTarget = (o: FileOutput): { label: 'Revert' | 'Undo revert'; version: number } | undefined =>
  o.state === 'reverted' ? { label: 'Undo revert', version: o.botVersion } : o.baseVersion !== undefined ? { label: 'Revert', version: o.baseVersion } : undefined
