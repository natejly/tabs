import { S, str, type ToolDef } from '../../tools/types.js'
import type { Ctx } from '../../ctx.js'
import * as sim from './sim.js'

/** Test seam: swap the command runner. */
export const runner = { run: sim.exec }
/** The device a Bot opened last: the desktop floats it over the chat (when "Float a device a Bot opens" is on) and clears it on close. */
export const opened: { udid: string | null; at: number } = { udid: null, at: 0 }
const setting = (ctx: Ctx, key: string): boolean => ctx.settings.pluginSetting('devicepanel', key) === true
export const useDevices = (ctx: Ctx): boolean => setting(ctx, 'useDevices')
export const agentDevices = (ctx: Ctx): boolean => setting(ctx, 'useDevices') && setting(ctx, 'agentDevices')
const gate = { when: (ctx: Ctx) => agentDevices(ctx), whenNot: 'turned off in Settings > Devices (Use devices, Agents can use devices)' }
const pick = async (i: Record<string, unknown>): Promise<sim.Sim> => {
  const all = await sim.listSims(runner.run), want = typeof i.device === 'string' ? i.device.trim() : ''
  const hit = want ? all.find((d) => d.udid === want || d.name.toLowerCase() === want.toLowerCase()) : all.find((d) => d.booted)
  if (!hit) throw new Error(want ? `No simulator "${want}". device_list shows them.` : 'No simulator is open. Call device_open first.')
  return hit
}
const dev = S('Simulator name or id (default: the one that is open)')
const xy = { x: { type: 'number', description: 'Fraction 0-1 from the left of the screenshot' }, y: { type: 'number', description: 'Fraction 0-1 from the top of the screenshot' } }

export const deviceTools: ToolDef[] = ([
  { name: 'device_list', readOnly: true, description: 'List the iOS Simulators on the owner\'s Mac and which are open.', properties: {}, required: [], summary: () => 'List simulators',
    async run() { const l = await sim.listSims(runner.run); return l.length ? l.map((d) => `${d.name} (${d.os}) ${d.booted ? 'open' : 'closed'} id=${d.udid}`).join('\n') : 'No simulators found (needs Xcode on a Mac).' } },
  { name: 'device_open', surface: 'computer', description: 'Open (boot) an iOS Simulator so you can screenshot and drive it. The owner sees it in the device panel.', properties: { device: dev }, required: [], summary: (i) => `Open simulator ${String(i.device ?? '')}`.trim(),
    async run(i) { const all = await sim.listSims(runner.run), want = typeof i.device === 'string' ? i.device.trim().toLowerCase() : ''; const d = (want ? all.find((x) => x.udid.toLowerCase() === want || x.name.toLowerCase() === want) : all.find((x) => x.booted) ?? all.find((x) => /iphone/i.test(x.name))); if (!d) return 'No such simulator.'; await sim.boot(d.udid, runner.run); opened.udid = d.udid; opened.at = Date.now(); return `Opened ${d.name} (${d.udid}).` } },
  { name: 'device_screenshot', readOnly: true, description: 'Take a screenshot of an open simulator. Tap positions use fractions of this image.', properties: { device: dev }, required: [], summary: () => 'Screenshot simulator',
    async run(i, c) { const d = await pick(i); c.attach?.([{ mediaType: 'image/png', dataBase64: (await sim.screenshot(d.udid, runner.run)).toString('base64') }]); return `Screenshot of ${d.name}.` } },
  { name: 'device_tap', surface: 'computer', description: 'Tap the simulator screen (needs idb installed on the Mac).', properties: { device: dev, ...xy }, required: ['x', 'y'], summary: (i) => `Tap simulator at ${String(i.x)},${String(i.y)}`,
    async run(i) { const d = await pick(i); await sim.tap(d.udid, i.x, i.y, runner.run); return 'Tapped.' } },
  { name: 'device_type', surface: 'computer', description: 'Type text into the focused field of the simulator (needs idb).', properties: { device: dev, text: S('Text to type') }, required: ['text'], summary: (i) => `Type into simulator: ${String(i.text ?? '').slice(0, 40)}`,
    async run(i) { const d = await pick(i); await sim.typeText(d.udid, str(i.text, 'text'), runner.run); return 'Typed.' } },
  { name: 'device_swipe', surface: 'computer', description: 'Swipe from one point to another on the simulator screen (needs idb). Positions are fractions 0-1 of the screenshot.', properties: { device: dev, x: xy.x, y: xy.y, x2: { type: 'number', description: 'End, fraction from the left' }, y2: { type: 'number', description: 'End, fraction from the top' } }, required: ['x', 'y', 'x2', 'y2'], summary: () => 'Swipe on simulator',
    async run(i) { const d = await pick(i); await sim.swipe(d.udid, [i.x, i.y], [i.x2, i.y2], runner.run); return 'Swiped.' } },
  { name: 'device_home', surface: 'computer', description: 'Press the Home button on the simulator (needs idb).', properties: { device: dev }, required: [], summary: () => 'Simulator Home',
    async run(i) { const d = await pick(i); await sim.home(d.udid, runner.run); return 'Pressed Home.' } },
  { name: 'device_inspect', readOnly: true, description: 'List what is on the simulator screen as accessibility elements (label, type, position as fractions 0-1 of the screenshot), so you can tap by label. Needs idb.', properties: { device: dev }, required: [], summary: () => 'Inspect simulator screen',
    async run(i) { const d = await pick(i); const l = await sim.accessibility(d.udid, runner.run); return l.length ? l.slice(0, 120).map((e) => `${e.type} "${e.label}" x=${e.x.toFixed(3)} y=${e.y.toFixed(3)} w=${e.w.toFixed(3)} h=${e.h.toFixed(3)}`).join('\n') : 'Nothing on screen has an accessibility element.' } },
  { name: 'device_close', surface: 'computer', description: 'Remove the simulator from the owner\'s device panel. shutdown=true also turns it off (default: it keeps running).', properties: { device: dev, shutdown: { type: 'boolean', description: 'Also shut the simulator down' } }, required: [], summary: (i) => (i.shutdown === true ? 'Close and shut down simulator' : 'Close simulator panel'),
    async run(i) { const d = await pick(i); if (opened.udid === d.udid) opened.udid = null; opened.at = Date.now(); if (i.shutdown === true) await sim.shutdown(d.udid, runner.run); return i.shutdown === true ? `Closed and shut down ${d.name}.` : `Closed ${d.name} in the panel; it is still running.` } },
] as ToolDef[]).map((t) => (t.name === 'device_list' || t.name.startsWith('device_') ? { ...t, ...gate } : t))
