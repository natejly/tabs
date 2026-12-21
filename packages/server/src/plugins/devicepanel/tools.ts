import { S, str, type ToolDef } from '../../tools/types.js'
import type { Ctx } from '../../ctx.js'
import * as sim from './sim.js'
import { backendFor } from './backends.js'

export { runner } from './backends.js'
const srcOf = (i: Record<string, unknown>) => (typeof i.source === 'string' && i.source ? i.source : undefined)
/** The device a Bot opened last: the desktop floats it over the chat (when "Float a device a Bot opens" is on) and clears it on close. */
export const opened: { udid: string | null; at: number } = { udid: null, at: 0 }
const setting = (ctx: Ctx, key: string): boolean => ctx.settings.pluginSetting('devicepanel', key) === true
export const useDevices = (ctx: Ctx): boolean => setting(ctx, 'useDevices')
export const agentDevices = (ctx: Ctx): boolean => setting(ctx, 'useDevices') && setting(ctx, 'agentDevices')
const gate = { when: (ctx: Ctx) => agentDevices(ctx), whenNot: 'turned off in Settings > Devices (Use devices, Agents can use devices)' }
const pick = async (ctx: Ctx, i: Record<string, unknown>): Promise<sim.Sim> => {
  const all = await backendFor(ctx, srcOf(i)).list(), want = typeof i.device === 'string' ? i.device.trim() : ''
  const hit = want ? all.find((d) => d.udid === want || d.name.toLowerCase() === want.toLowerCase()) : all.find((d) => d.booted)
  if (!hit) throw new Error(want ? `No simulator "${want}". device_list shows them.` : 'No simulator is open. Call device_open first.')
  return hit
}
const dev = S('Simulator name or id (default: the one that is open)')
const source = S('Device source id from device_list (default: this Mac). Needs Remote device sources in Settings > Devices.')
const xy = { x: { type: 'number', description: 'Fraction 0-1 from the left of the screenshot' }, y: { type: 'number', description: 'Fraction 0-1 from the top of the screenshot' } }

export const deviceTools: ToolDef[] = ([
  { name: 'device_list', readOnly: true, description: 'List the iOS Simulators on the owner\'s Mac and which are open.', properties: { source }, required: [], summary: () => 'List simulators',
    async run(i, c) { const l = await backendFor(c.ctx, srcOf(i)).list(); return l.length ? l.map((d) => `${d.name} (${d.os}) ${d.booted ? 'open' : 'closed'} id=${d.udid}`).join('\n') : 'No simulators found (needs Xcode on a Mac).' } },
  { name: 'device_open', surface: 'computer', description: 'Open (boot) an iOS Simulator so you can screenshot and drive it. The owner sees it in the device panel.', properties: { device: dev, source }, required: [], summary: (i) => `Open simulator ${String(i.device ?? '')}`.trim(),
    async run(i, c) { const b = backendFor(c.ctx, srcOf(i)), all = await b.list(), want = typeof i.device === 'string' ? i.device.trim().toLowerCase() : ''; const d = (want ? all.find((x) => x.udid.toLowerCase() === want || x.name.toLowerCase() === want) : all.find((x) => x.booted) ?? all.find((x) => /iphone/i.test(x.name))); if (!d) return 'No such simulator.'; await b.boot(d.udid); opened.udid = d.udid; opened.at = Date.now(); return `Opened ${d.name} (${d.udid}).` } },
  { name: 'device_screenshot', readOnly: true, requires: ['vision', 'imageResults'], description: 'Take a screenshot of an open simulator. Tap positions use fractions of this image.', properties: { device: dev, source }, required: [], summary: () => 'Screenshot simulator',
    async run(i, c) { const d = await pick(c.ctx, i); c.attach?.([{ mediaType: 'image/png', dataBase64: (await backendFor(c.ctx, srcOf(i)).screenshot(d.udid)).toString('base64') }]); return `Screenshot of ${d.name}.` } },
  { name: 'device_tap', surface: 'computer', description: 'Tap the simulator screen (needs idb installed on the Mac).', properties: { device: dev, source, ...xy }, required: ['x', 'y'], summary: (i) => `Tap simulator at ${String(i.x)},${String(i.y)}`,
    async run(i, c) { const d = await pick(c.ctx, i); await backendFor(c.ctx, srcOf(i)).tap(d.udid, i.x, i.y); return 'Tapped.' } },
  { name: 'device_type', surface: 'computer', description: 'Type text into the focused field of the simulator (needs idb).', properties: { device: dev, source, text: S('Text to type') }, required: ['text'], summary: (i) => `Type into simulator: ${String(i.text ?? '').slice(0, 40)}`,
    async run(i, c) { const d = await pick(c.ctx, i); await backendFor(c.ctx, srcOf(i)).text(d.udid, str(i.text, 'text')); return 'Typed.' } },
  { name: 'device_swipe', surface: 'computer', description: 'Swipe from one point to another on the simulator screen (needs idb). Positions are fractions 0-1 of the screenshot.', properties: { device: dev, source, x: xy.x, y: xy.y, x2: { type: 'number', description: 'End, fraction from the left' }, y2: { type: 'number', description: 'End, fraction from the top' } }, required: ['x', 'y', 'x2', 'y2'], summary: () => 'Swipe on simulator',
    async run(i, c) { const d = await pick(c.ctx, i); await backendFor(c.ctx, srcOf(i)).swipe(d.udid, [i.x, i.y], [i.x2, i.y2]); return 'Swiped.' } },
  { name: 'device_home', surface: 'computer', description: 'Press the Home button on the simulator (needs idb).', properties: { device: dev, source }, required: [], summary: () => 'Simulator Home',
    async run(i, c) { const d = await pick(c.ctx, i); await backendFor(c.ctx, srcOf(i)).home(d.udid); return 'Pressed Home.' } },
  { name: 'device_inspect', readOnly: true, description: 'List what is on the simulator screen as accessibility elements (label, type, position as fractions 0-1 of the screenshot), so you can tap by label. Needs idb.', properties: { device: dev, source }, required: [], summary: () => 'Inspect simulator screen',
    async run(i, c) { const d = await pick(c.ctx, i); const l = await backendFor(c.ctx, srcOf(i)).accessibility(d.udid); return l.length ? l.slice(0, 120).map((e) => `${e.type} "${e.label}" x=${e.x.toFixed(3)} y=${e.y.toFixed(3)} w=${e.w.toFixed(3)} h=${e.h.toFixed(3)}`).join('\n') : 'Nothing on screen has an accessibility element.' } },
  { name: 'device_close', surface: 'computer', description: 'Remove the simulator from the owner\'s device panel. shutdown=true also turns it off (default: it keeps running).', properties: { device: dev, source, shutdown: { type: 'boolean', description: 'Also shut the simulator down' } }, required: [], summary: (i) => (i.shutdown === true ? 'Close and shut down simulator' : 'Close simulator panel'),
    async run(i, c) { const d = await pick(c.ctx, i); if (opened.udid === d.udid) opened.udid = null; opened.at = Date.now(); if (i.shutdown === true) await backendFor(c.ctx, srcOf(i)).shutdown(d.udid); return i.shutdown === true ? `Closed and shut down ${d.name}.` : `Closed ${d.name} in the panel; it is still running.` } },
] as ToolDef[]).map((t) => (t.name === 'device_list' || t.name.startsWith('device_') ? { ...t, ...gate } : t))
