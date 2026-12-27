import type { Ctx } from '../../ctx.js'

export type WatchKind = 'git' | 'github' | 'url' | 'log' | 'command' | 'schedule'
export type PauseReason = 'owner' | 'approval' | 'errors' | 'rate' | 'bot-paused'
export interface Watch {
  id: string; agentId: string; name: string; kind: WatchKind
  /** git: source (path or https URL) and branch. github: repo, what (prs|issues|ci), branch. url: url. log: path, pattern. command: command, pattern. schedule: cron, prompt. */
  config: Record<string, string>
  everyMs: number
  createdBy: 'owner' | 'bot'
  createdAt: number
  nextAt: number
  lastCheckedAt?: number
  lastChangeAt?: number
  /** Where the last poll left off (refs, hash, offset...). Opaque to everything but the poller. */
  state?: unknown
  /** A wake whose run has not succeeded: where the baseline moves once it does (or the owner dismisses it). */
  pending?: { key: string; ref: string; routineId: string; state: unknown; seen: string[] }
  /** Keys of events already delivered (bounded). */
  seen: string[]
  failures: number
  lastError?: string
  paused?: PauseReason
  /** When each wake happened in the last hour (rate cap). */
  wakes: number[]
  cooldownUntil?: number
  lastEvent?: string
  routineId?: string
}
export const watchesOf = (ctx: Ctx) => ctx.store<Watch>('botwatches')

export const LIMITS = {
  /** Watches per Bot. */
  perBot: 12, botCreated: 6,
  /** Poll gaps: the floor for each kind and the default. */
  minMs: { git: 60_000, github: 300_000, url: 300_000, log: 60_000, command: 120_000, schedule: 900_000 } as Record<WatchKind, number>,
  maxMs: 24 * 3_600_000,
  /** One watch waking the Bot more than this in an hour is paused; the same across all of a Bot's watches. */
  wakesPerHour: 6, botWakesPerHour: 12,
  maxFailures: 8,
  seenKeep: 500, textMax: 1500,
}
export const clampEvery = (kind: WatchKind, ms: number): number => Math.min(LIMITS.maxMs, Math.max(LIMITS.minMs[kind], Math.round(ms) || LIMITS.minMs[kind]))

/** Text from outside (a commit subject, a PR title, a log line): one line, no control characters, bounded. It is data in a prompt and never a link in a card. */
export const sanitize = (s: unknown, n = 200): string => String(s ?? '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)
