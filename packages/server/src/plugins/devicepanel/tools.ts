import { S, str, type ToolDef } from '../../tools/types.js'
import * as sim from './sim.js'

/** Test seam: swap the command runner. */
export const runner = { run: sim.exec }
const pick = async (i: Record<string, unknown>): Promise<sim.Sim> => {
  const all = await sim.listSims(runner.run), want = typeof i.device === 'string' ? i.device.trim() : ''
  const hit = want ? all.find((d) => d.udid === want || d.name.toLowerCase() === want.toLowerCase()) : all.find((d) => d.booted)
  if (!hit) throw new Error(want ? `No simulator "${want}". device_list shows them.` : 'No simulator is open. Call device_open first.')
  return hit
}
const dev = S('Simulator name or id (default: the one that is open)')
const xy = { x: { type: 'number', description: 'Fraction 0-1 from the left of the screenshot' }, y: { type: 'number', description: 'Fraction 0-1 from the top of the screenshot' } }

export const deviceTools: ToolDef[] = [
  { name: 'device_list', readOnly: true, description: 'List the iOS Simulators on the owner\'s Mac and which are open.', properties: {}, required: [], summary: () => 'List simulators',
    async run() { const l = await sim.listSims(runner.run); return l.length ? l.map((d) => `${d.name} (${d.os}) ${d.booted ? 'open' : 'closed'} id=${d.udid}`).join('\n') : 'No simulators found (needs Xcode on a Mac).' } },
  { name: 'device_open', surface: 'computer', description: 'Open (boot) an iOS Simulator so you can screenshot and drive it. The owner sees it in the device panel.', properties: { device: dev }, required: [], summary: (i) => `Open simulator ${String(i.device ?? '')}`.trim(),
    async run(i) { const all = await sim.listSims(runner.run), want = typeof i.device === 'string' ? i.device.trim().toLowerCase() : ''; const d = (want ? all.find((x) => x.udid.toLowerCase() === want || x.name.toLowerCase() === want) : all.find((x) => x.booted) ?? all.find((x) => /iphone/i.test(x.name))); if (!d) return 'No such simulator.'; await sim.boot(d.udid, runner.run); return `Opened ${d.name} (${d.udid}).` } },
  { name: 'device_screenshot', readOnly: true, description: 'Take a screenshot of an open simulator. Tap positions use fractions of this image.', properties: { device: dev }, required: [], summary: () => 'Screenshot simulator',
    async run(i, c) { const d = await pick(i); c.attach?.([{ mediaType: 'image/png', dataBase64: (await sim.screenshot(d.udid, runner.run)).toString('base64') }]); return `Screenshot of ${d.name}.` } },
  { name: 'device_tap', surface: 'computer', description: 'Tap the simulator screen (needs idb installed on the Mac).', properties: { device: dev, ...xy }, required: ['x', 'y'], summary: (i) => `Tap simulator at ${String(i.x)},${String(i.y)}`,
    async run(i) { const d = await pick(i); await sim.tap(d.udid, i.x, i.y, runner.run); return 'Tapped.' } },
  { name: 'device_type', surface: 'computer', description: 'Type text into the focused field of the simulator (needs idb).', properties: { device: dev, text: S('Text to type') }, required: ['text'], summary: (i) => `Type into simulator: ${String(i.text ?? '').slice(0, 40)}`,
    async run(i) { const d = await pick(i); await sim.typeText(d.udid, str(i.text, 'text'), runner.run); return 'Typed.' } },
  { name: 'device_close', surface: 'computer', description: 'Shut a simulator down.', properties: { device: dev }, required: [], summary: () => 'Close simulator',
    async run(i) { const d = await pick(i); await sim.shutdown(d.udid, runner.run); return `Closed ${d.name}.` } },
]
