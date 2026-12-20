import { execFile } from 'node:child_process'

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
