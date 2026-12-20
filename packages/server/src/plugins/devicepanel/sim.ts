import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

/** Runs a command and returns stdout. Injectable so tests drive a fake Simulator. */
export type Run = (cmd: string, args: string[]) => Promise<Buffer>
export const exec: Run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { encoding: 'buffer', maxBuffer: 32 << 20, timeout: 30_000 }, (e, out, err) => (e ? rej(new Error(err.toString().trim() || e.message)) : res(out))))

export interface Sim { udid: string; name: string; os: string; state: string; booted: boolean }
const UDID = /^[0-9A-Fa-f-]{36}$/
export const udidOf = (s: unknown): string => { if (typeof s !== 'string' || !UDID.test(s)) throw new Error('Not a simulator id'); return s }

/** Available iOS Simulators from `simctl list devices -j`. Empty when Xcode tools are missing. */
export function parseSims(json: string): Sim[] {
  const rt = (JSON.parse(json) as { devices?: Record<string, { udid: string; name: string; state: string; isAvailable?: boolean }[]> }).devices ?? {}
  return Object.entries(rt).flatMap(([k, ds]) => ds.filter((d) => d.isAvailable !== false).map((d) => ({ udid: d.udid, name: d.name, os: k.replace(/^.*SimRuntime\./, '').replace(/^([A-Za-z]+)-/, '$1 ').replace(/-/g, '.'), state: d.state, booted: d.state === 'Booted' })))
}
export const listSims = async (run: Run = exec): Promise<Sim[]> => { try { return parseSims((await run('xcrun', ['simctl', 'list', 'devices', '-j'])).toString()) } catch { return [] } }
export const boot = async (id: string, run: Run = exec): Promise<void> => { try { await run('xcrun', ['simctl', 'boot', udidOf(id)]) } catch (e) { if (!/current state: Booted/i.test(String((e as Error).message))) throw e } }
export const shutdown = async (id: string, run: Run = exec): Promise<void> => void (await run('xcrun', ['simctl', 'shutdown', udidOf(id)]).catch(() => undefined))
export const screenshot = (id: string, run: Run = exec): Promise<Buffer> => run('xcrun', ['simctl', 'io', udidOf(id), 'screenshot', '--type=png', '-'])

// Input needs Facebook's idb (simctl cannot tap). Without it the panel still shows the screen and the Bot can open a URL.
const NO_IDB = 'Tapping, swiping and typing need Facebook idb (brew install idb-companion) on this Mac.'
const idb = async (run: Run, args: string[]): Promise<Buffer> => { try { return await run('idb', args) } catch (e) { if (/ENOENT/.test(String((e as Error).message))) throw new Error(NO_IDB); throw e } }
const frac = (n: unknown): number => { const v = Number(n); if (!(v >= 0 && v <= 1)) throw new Error('x and y are fractions from 0 to 1 of the screenshot'); return v }

/** Screen size in points, from `idb describe`. */
export async function pointSize(id: string, run: Run = exec): Promise<{ w: number; h: number }> {
  const d = JSON.parse((await idb(run, ['describe', '--udid', udidOf(id), '--json'])).toString()) as { screen_dimensions?: { width_points: number; height_points: number } }
  if (!d.screen_dimensions) throw new Error('Could not read the screen size')
  return { w: d.screen_dimensions.width_points, h: d.screen_dimensions.height_points }
}
const pt = async (id: string, x: unknown, y: unknown, run: Run) => { const s = await pointSize(id, run); return [String(Math.round(frac(x) * s.w)), String(Math.round(frac(y) * s.h))] }
export async function tap(id: string, x: unknown, y: unknown, run: Run = exec): Promise<void> { await idb(run, ['ui', 'tap', ...(await pt(id, x, y, run)), '--udid', udidOf(id)]) }
export async function swipe(id: string, from: [unknown, unknown], to: [unknown, unknown], run: Run = exec): Promise<void> { await idb(run, ['ui', 'swipe', ...(await pt(id, ...from, run)), ...(await pt(id, ...to, run)), '--udid', udidOf(id)]) }
export const typeText = async (id: string, text: string, run: Run = exec): Promise<void> => void (await idb(run, ['ui', 'text', '--udid', udidOf(id), '--', text.slice(0, 500)]))
export const home = async (id: string, run: Run = exec): Promise<void> => void (await idb(run, ['ui', 'button', 'HOME', '--udid', udidOf(id)]))
export const openUrl = async (id: string, url: string, run: Run = exec): Promise<void> => { if (!/^https?:\/\//i.test(url)) throw new Error('Only http and https links'); await run('xcrun', ['simctl', 'openurl', udidOf(id), url]) }

export const lock = async (id: string, run: Run = exec): Promise<void> => void (await idb(run, ['ui', 'button', 'LOCK', '--udid', udidOf(id)]))

/** The accessibility elements on screen as fractions of the screen (idb `ui describe-all`), for the panel's overlay and for a Bot that wants labels, not pixels. */
export interface AxItem { label: string; type: string; x: number; y: number; w: number; h: number }
export function parseAx(json: string, size: { w: number; h: number }): AxItem[] {
  const raw = JSON.parse(json) as { AXLabel?: string | null; type?: string; role_description?: string; frame?: { x: number; y: number; width: number; height: number } }[]
  return raw.filter((e) => e.frame && e.frame.width > 0 && e.frame.height > 0).map((e) => ({ label: String(e.AXLabel ?? ''), type: String(e.type ?? e.role_description ?? ''), x: e.frame!.x / size.w, y: e.frame!.y / size.h, w: e.frame!.width / size.w, h: e.frame!.height / size.h }))
}
export async function accessibility(id: string, run: Run = exec): Promise<AxItem[]> {
  const u = udidOf(id), size = await pointSize(u, run)
  return parseAx((await idb(run, ['ui', 'describe-all', '--udid', u, '--json'])).toString(), size)
}

/** Bundle ids of the apps running now (`launchctl list` inside the Simulator); the foreground one is not exposed by simctl, so the panel lists them all. */
export const runningApps = async (id: string, run: Run = exec): Promise<string[]> => [...new Set([...(await run('xcrun', ['simctl', 'spawn', udidOf(id), 'launchctl', 'list'])).toString().matchAll(/UIKitApplication:([\w.-]+)\[/g)].map((m) => m[1]!))]
/** Installed app bundle ids (`simctl listapps`), for the permission and push pickers. */
export const installedApps = async (id: string, run: Run = exec): Promise<string[]> => [...new Set([...(await run('xcrun', ['simctl', 'listapps', udidOf(id)])).toString().matchAll(/CFBundleIdentifier\s*=\s*"?([\w.-]+)"?;/g)].map((m) => m[1]!))].sort()

export const SIZES = ['extra-small', 'small', 'medium', 'large', 'extra-large', 'extra-extra-large', 'extra-extra-extra-large', 'accessibility-medium', 'accessibility-large', 'accessibility-extra-large', 'accessibility-extra-extra-large', 'accessibility-extra-extra-extra-large'] as const
export const SERVICES = ['all', 'calendar', 'contacts', 'location', 'location-always', 'photos', 'photos-add', 'media-library', 'microphone', 'motion', 'reminders', 'siri'] as const
const bundle = z.string().regex(/^[A-Za-z0-9.-]{1,155}$/)
/** The Tools drawer: one request, validated, becomes one fixed simctl (or idb) command line. Nothing from the body reaches a shell. */
export const ToolBody = z.discriminatedUnion('t', [
  z.object({ t: z.literal('appearance'), mode: z.enum(['light', 'dark']) }),
  z.object({ t: z.literal('textSize'), size: z.enum(SIZES) }),
  z.object({ t: z.literal('contrast'), on: z.boolean() }),
  z.object({ t: z.literal('voiceover'), on: z.boolean() }),
  z.object({ t: z.literal('location'), lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }),
  z.object({ t: z.literal('clearLocation') }),
  z.object({ t: z.literal('permission'), action: z.enum(['grant', 'revoke', 'reset']), service: z.enum(SERVICES), bundle }),
  z.object({ t: z.literal('push'), bundle, title: z.string().max(100).default('Test'), body: z.string().max(300).default('Test notification') }),
  z.object({ t: z.literal('rotate'), dir: z.enum(['left', 'right']) }),
  z.object({ t: z.literal('lock') }),
])
export type ToolBody = z.infer<typeof ToolBody>

const MENU = (item: string) => ['-e', `tell application "System Events" to tell process "Simulator" to click menu item "${item}" of menu "Device" of menu bar 1`]
export async function runTool(id: string, b: ToolBody, run: Run = exec): Promise<void> {
  const u = udidOf(id), sc = (...a: string[]) => run('xcrun', ['simctl', ...a]).then(() => undefined)
  switch (b.t) {
    case 'appearance': return sc('ui', u, 'appearance', b.mode)
    case 'textSize': return sc('ui', u, 'content_size', b.size)
    case 'contrast': return sc('ui', u, 'increase_contrast', b.on ? 'enabled' : 'disabled')
    case 'voiceover': return sc('spawn', u, 'defaults', 'write', 'com.apple.Accessibility', 'VoiceOverTouchEnabled', '-int', b.on ? '1' : '0') // unverified on a Mac: simctl has no VoiceOver switch, this is the preference it reads
    case 'location': return sc('location', u, 'set', `${b.lat},${b.lon}`)
    case 'clearLocation': return sc('location', u, 'clear')
    case 'permission': return sc('privacy', u, b.action, b.service, ...(b.service === 'all' && b.action !== 'reset' ? [] : [b.bundle]))
    case 'push': {
      const dir = mkdtempSync(join(tmpdir(), 'tabs-push-')), f = join(dir, 'p.json')
      try { writeFileSync(f, JSON.stringify({ aps: { alert: { title: b.title, body: b.body } } })); return await sc('push', u, b.bundle, f) } finally { rmSync(dir, { recursive: true, force: true }) }
    }
    // Rotating drives Simulator.app's own menu (simctl and idb cannot): needs Simulator open and the Mac's Accessibility permission for Tabs. Unverified on a Mac.
    case 'rotate': return run('osascript', MENU(b.dir === 'left' ? 'Rotate Left' : 'Rotate Right')).then(() => undefined)
    case 'lock': return lock(u, run)
  }
}
