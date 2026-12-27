import fs from 'node:fs'
import type { Config } from './config.js'
import type { Ctx } from './ctx.js'
import { log } from './log.js'
import { errMsg } from './util.js'

/** Where a server is between its first line and its last. */
export type BootPhase = 'starting' | 'migrating' | 'hold' | 'running' | 'stopping'

const HOLD_POLL_MS = 500
/** A hook that hangs must not keep the server from starting. Env is a test seam. */
export const hookTimeoutMs = (): number => Number(process.env.BOATHOUSE_MIGRATE_TIMEOUT_MS) || 30_000

/** `p`, or a rejection after the hook timeout. */
export async function inTime<T>(p: T | Promise<T>): Promise<T> {
  const ms = hookTimeoutMs()
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`timed out after ${ms}ms`)), ms) })])
  } finally { clearTimeout(timer) }
}

/** `ctx.boot`: what a health check asks about the start, and whether new work may begin. */
export class BootState {
  phase: BootPhase = 'starting'
  /** No turn, routine or job may begin. Set during a hold (BOATHOUSE_HOLD_FILE) and while a stop waits for running work (BOATHOUSE_DRAIN_MS); without those settings, never. */
  quiet = false
  /** Plugins whose `migrate` failed at this start: their data may still be in the old shape. */
  failedMigrations: { plugin: string; error: string }[] = []
  private waiting: (() => unknown)[] = []

  /** A server that is stopping stays that way, whatever its start was still doing. */
  to(phase: BootPhase): void { if (this.phase !== 'stopping') this.phase = phase }

  /** For the part of a plugin's `migrate` that does more than migrate (settles sessions, calls a model): runs `fn` now, or when the hold ends. */
  afterHold<T>(fn: () => T): T | undefined {
    if (!this.quiet) return fn()
    this.waiting.push(fn)
    return undefined
  }

  /** The hold is over. */
  async open(): Promise<void> {
    this.quiet = false
    for (const fn of this.waiting.splice(0)) {
      try { await inTime(fn()) } catch (e) { log.error('migrate', '[migrate] after the hold:', { extra: errMsg(e) }) }
    }
  }
}

/** Is the hold file there? One that cannot be looked at counts: starting work by mistake is worse than waiting. */
export function onHold(cfg: Pick<Config, 'holdFile'>): boolean {
  if (!cfg.holdFile) return false
  try { fs.statSync(cfg.holdFile); return true } catch (e) { return !['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '') }
}

/** Resolves when the hold file is gone and what waited for that has run. A server told to stop meanwhile never gets past here. */
export async function waitOutHold(ctx: Ctx): Promise<void> {
  const { boot, cfg } = ctx
  boot.to('hold')
  log.info('server', `[server] on hold: its data is ready, and no turn, routine or job starts while ${cfg.holdFile} exists`)
  while (onHold(cfg)) await new Promise((r) => setTimeout(r, HOLD_POLL_MS))
  if (boot.phase !== 'stopping') {
    log.info('server', '[server] the hold is over; starting')
    boot.to('starting')
    await boot.open()
  }
  if ((boot.phase as BootPhase) === 'stopping') await new Promise(() => {})
}
