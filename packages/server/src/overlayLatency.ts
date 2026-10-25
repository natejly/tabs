import { log } from './log.js';
import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from './ctx.js'

// Not under plugins/meetings: that folder must never touch the filesystem (the no-audio-on-disk test). This writes ms numbers only.
// Overlay latency: segment id -> when its chunk arrived and was transcribed/stored. In memory, entries older than 10 min are dropped; only ids and ms are ever logged.
export interface Stamp { speechEnd?: number; received: number; transcribed: number; stored: number; engine?: 'server' | 'cli' }
const stamps = new Map<string, Stamp>()
export function stampSegs(ids: string[], s: Stamp): void {
  for (const [k, v] of stamps) if (s.stored - v.stored > 600_000) stamps.delete(k)
  for (const id of ids) stamps.set(id, s)
}
export function logLatency(ctx: Ctx, segId: string, askAt: number, first: number): void {
  const s = stamps.get(segId)
  if (!s) return
  stamps.delete(segId) // once per segment
  const row = { at: first, segId, engine: s.engine, ...(s.speechEnd ? { cutMs: s.received - s.speechEnd, totalMs: first - s.speechEnd } : {}), transcribeMs: s.transcribed, storedToAskMs: askAt - s.stored, askToFirstTokenMs: first - askAt }
  log.info('overlay-latency', `[overlay-latency] ${Object.entries(row).filter(([k]) => k !== 'at' && k !== 'segId').map(([k, v]) => `${k}=${v}`).join(' ')}`)
  const dir = path.join(ctx.cfg.dataRoot, 'logs')
  fs.promises.mkdir(dir, { recursive: true }).then(() => fs.promises.appendFile(path.join(dir, 'overlay-latency.jsonl'), `${JSON.stringify(row)}\n`)).catch(() => {})
}
