import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { open } from '../../secrets.js'
import { HttpError } from '../../util.js'
import * as sim from './sim.js'
import { ensureHelpers, LOCAL, restBackend, SessionCaps, simBackend, sshRun, type Backend, type Source } from './sources.js'

/** Test seam: swap the command runner of this Mac. */
export const runner = { run: sim.exec }
const caps = new CtxWeakMap<SessionCaps>()
const helperRuns = new CtxWeakMap<Map<string, Promise<unknown>>>()
export const sources = (ctx: Ctx) => ctx.store<Source>('device_sources')
const on = (ctx: Ctx, key: string): boolean => ctx.settings.pluginSetting('devicepanel', key) === true
export const remoteOn = (ctx: Ctx): boolean => on(ctx, 'useDevices') && on(ctx, 'remoteSources')
export const poolsOn = (ctx: Ctx): boolean => remoteOn(ctx) && on(ctx, 'poolsLabs')
export const capsOf = (ctx: Ctx): SessionCaps => caps.get(ctx) ?? (caps.set(ctx, new SessionCaps()), caps.get(ctx)!)

export function sourceOf(ctx: Ctx, id: string | undefined): Source | null {
  if (!id || id === LOCAL) return null
  if (!remoteOn(ctx)) throw new HttpError(409, 'Turn on Remote device sources in Settings > Devices first.')
  const s = sources(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such device source')
  if (s.kind === 'pool' && !poolsOn(ctx)) throw new HttpError(409, 'Device pools are a Labs feature: turn on Device pools in Settings > Devices.')
  return s
}
export const tokenOf = (ctx: Ctx, s: Source): string | undefined => s.tokenSealed ? open(ctx.cfg.dataRoot, s.tokenSealed) : undefined

/** Put the device helpers on an SSH machine, once per source. Only owner routes call this (the owner just asked for that source): a Bot's device tool never installs software on a machine. */
export async function installHelpers(ctx: Ctx, s: Source): Promise<void> {
  if (s.kind !== 'ssh') return
  const m = helperRuns.get(ctx) ?? (helperRuns.set(ctx, new Map()), helperRuns.get(ctx)!)
  if (!s.helpersAt && !m.has(s.id)) m.set(s.id, ensureHelpers(s).then((r) => { if (!r.error) sources(ctx).put({ ...s, helpersAt: Date.now() }) }, () => undefined))
  await m.get(s.id)
}

/** The backend for a source id (this Mac when absent). With `install` (owner routes only), a machine over SSH gets its helpers installed on its first listing; tools never install. */
export function backendFor(ctx: Ctx, id: string | undefined, install = false): Backend {
  const s = sourceOf(ctx, id)
  if (!s) return simBackend(runner.run)
  if (s.kind === 'ssh') {
    const b = simBackend(sshRun(s))
    if (!install) return b
    return { ...b, async list() { await installHelpers(ctx, s); return b.list() } }
  }
  return restBackend(s, tokenOf(ctx, s), capsOf(ctx))
}
