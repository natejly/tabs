import type { Ctx } from '../../ctx.js'

const PLUGIN = 'boathouse-browser'
/** `app`: tabs in a connected desktop app (watch and take over). `cloud`: Chromium on the server computer, which keeps going when the laptop is closed. `auto`: the app while one is connected, else cloud. */
export type Backend = 'auto' | 'app' | 'cloud'
export const BACKENDS: readonly Backend[] = ['auto', 'app', 'cloud']
export const isBackend = (v: unknown): v is Backend => BACKENDS.includes(v as Backend)

/** One row per Bot override (id = the Bot id) plus `relay` (the owner's pick of which computer Bot tabs open on). Plain choices, never a secret. */
interface Row { id: string; agentId?: string; backend?: Backend; device?: string; deviceName?: string }
const rows = (ctx: Ctx) => ctx.store<Row>('boathouse_browser_prefs')
const RELAY = 'relay'

/** The plugin setting. 'headless' is the value older builds stored for "Hidden Chromium only", which is cloud mode. */
export const globalBackend = (ctx: Ctx): Backend => {
  const v = ctx.settings.pluginSetting(PLUGIN, 'backend')
  return v === 'headless' ? 'cloud' : isBackend(v) ? v : 'auto'
}
export const overrideOf = (ctx: Ctx, agentId: string): Backend | undefined => rows(ctx).get(agentId)?.backend
export const backendOf = (ctx: Ctx, agentId: string): Backend => overrideOf(ctx, agentId) ?? globalBackend(ctx)
export function setOverride(ctx: Ctx, agentId: string, b: Backend | null): void {
  if (b === null) rows(ctx).del(agentId)
  else rows(ctx).put({ id: agentId, agentId, backend: b })
}
export const dropBotPrefs = (ctx: Ctx, agentId: string): void => rows(ctx).delByAgent(agentId)

/** The computer the owner chose for Bot tabs; undefined = whichever they used most recently. */
export const preferredDevice = (ctx: Ctx): { id: string; name: string } | undefined => { const r = rows(ctx).get(RELAY); return r?.device ? { id: r.device, name: r.deviceName ?? '' } : undefined }
export function setPreferredDevice(ctx: Ctx, device: { id: string; name: string } | null): void {
  if (!device) rows(ctx).del(RELAY)
  else rows(ctx).put({ id: RELAY, device: device.id, deviceName: device.name.slice(0, 60) })
}
