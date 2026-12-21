import os from 'node:os'
import type { UsageResetCredits, UsageResetOutcome } from '@boathouse/protocol'
import { resolveCodex, startServer } from './cli.js'
import { handshake, Rpc } from './rpc.js'

/** One short-lived app-server for one read-only or one redeeming call (the status probe does the same). `home` is an engine account's folder; missing = the CLI's own sign-in. */
async function withRpc<T>(home: string | undefined, f: (rpc: Rpc) => Promise<T>): Promise<T> {
  const bin = resolveCodex()
  if (!bin) throw new Error('Codex is not installed')
  const server = startServer(bin, os.tmpdir(), process.env, home ? { home } : {})
  try {
    const rpc = new Rpc(server)
    void server.exited.then(() => rpc.failAll(new Error('Codex exited')))
    await handshake(rpc, '1')
    return await f(rpc)
  } finally { server.kill() }
}

/** `rateLimitResetCredits` of an `account/rateLimits/read` reply -> banked credits. Anything else = none known. */
export function parseResetCredits(reply: unknown): UsageResetCredits | undefined {
  const r = (reply as { rateLimitResetCredits?: { availableCount?: unknown; credits?: { status?: unknown; expiresAt?: unknown }[] | null } | null } | null)?.rateLimitResetCredits
  if (!r || typeof r.availableCount !== 'number') return undefined
  const exp = (r.credits ?? []).filter((c) => c.status === 'available' && typeof c.expiresAt === 'number').map((c) => c.expiresAt as number)
  return { availableCount: Math.max(0, Math.floor(r.availableCount)), ...(exp.length ? { nextExpiresAt: Math.min(...exp) * 1000 } : {}) }
}

export const codexResetCredits = (home?: string): Promise<UsageResetCredits | undefined> =>
  withRpc(home, async (rpc) => parseResetCredits(await rpc.request<unknown>('account/rateLimits/read', {}, 10_000)))

const OUTCOMES: UsageResetOutcome[] = ['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed']
/** Spends one banked credit. `key` is the idempotency key: a retry of the same redemption must send the same one. */
export const consumeCodexCredit = (key: string, home?: string): Promise<UsageResetOutcome> =>
  withRpc(home, async (rpc) => {
    const o = (await rpc.request<{ outcome?: unknown }>('account/rateLimitResetCredit/consume', { idempotencyKey: key }, 20_000)).outcome
    if (!OUTCOMES.includes(o as UsageResetOutcome)) throw new Error('Codex answered with an outcome Tabs does not know')
    return o as UsageResetOutcome
  })
