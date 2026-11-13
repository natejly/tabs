import crypto from 'node:crypto'
import type { Platform } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

// Device rows and the two helpers other plugins import. Kept apart from index.ts (routes, ctx.bridge) so those importers do not pull the bridge into their import closure.
export interface DeviceRow { id: string; label: string; platform: Platform; tokenHash: string; createdAt: number; lastSeenAt: number; pairedVia?: string; revokedAt?: number
  /** Idle expiry (ms epoch), slid forward on use. Rows from before expiry existed fall back to lastSeenAt + TTL. */
  expiresAt?: number
  /** The token before the last refresh keeps working until `prevValidUntil`, so in-flight requests and open streams survive the swap. */
  prevTokenHash?: string; prevValidUntil?: number }

export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
export const TOUCH_MS = 60_000
export const TOKEN_TTL_MS = 30 * 86_400_000
export const REFRESH_GRACE_MS = 60_000
export const expiryOf = (d: DeviceRow) => d.expiresAt ?? d.lastSeenAt + TOKEN_TTL_MS
export const rows = (ctx: Ctx) => ctx.store<DeviceRow>('devices')

/**
 * A device row minted by a trusted local caller (the Chrome extension's loopback + Origin-checked pairing, no code).
 * One fixed id per kind, so re-pairing swaps the token hash in place: the old token stops working and no rows pile up.
 */
export function mintLocalDevice(ctx: Ctx, id: string, label: string, platform: Platform, refuseIfRevoked = false): { deviceId: string; deviceToken: string; expiresAt: number } | undefined {
  const old = rows(ctx).get(id)
  if (refuseIfRevoked && old?.revokedAt) return undefined // a revoke must stick against silent re-pairing
  const deviceToken = crypto.randomBytes(32).toString('hex')
  const now = Date.now()
  rows(ctx).put({ id, label, platform, tokenHash: sha(deviceToken), createdAt: old && !old.revokedAt ? old.createdAt : now, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS })
  return { deviceId: id, deviceToken, expiresAt: now + TOKEN_TTL_MS }
}
export const hasPhone = (ctx: Ctx) => rows(ctx).list().some((d) => d.platform === 'ios' && !d.revokedAt)
