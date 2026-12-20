import type { PluginManifest } from '../types.js'
import { deviceRoutes } from './routes.js'
import { deviceTools } from './tools.js'

const GUIDE = 'Devices: device_list, device_open, device_screenshot, device_tap, device_type, device_swipe, device_home, device_inspect and device_close drive an iOS Simulator on the owner\'s Mac. Take a screenshot first; tap positions are fractions (0-1) of that screenshot. Tapping, swiping and typing ask the owner.'

/** The device panel beside a coding thread (owner) and the agent device tools. Off by default: enable it on a Bot to give it the tools. Mac only; simctl for the screen, idb for input. */
const devicepanel: PluginManifest = {
  id: 'devicepanel', name: 'Simulator', icon: 'phone', version: '1.0.0',
  description: 'Watch and drive an iOS Simulator in a panel beside your coding session, and let a Bot open, screenshot and tap it',
  tools: deviceTools, hot: ['device_open'], outbound: [], defaultEnabled: false, guide: GUIDE, routes: deviceRoutes,
  collections: ['device_sources'], // the remote device sources (P121 used the store without declaring it)
  settings: { fields: [
    { key: 'useDevices', kind: 'toggle', label: 'Use devices', desc: 'Lets the device panel list, open and drive iOS Simulators on this Mac. Off: nothing is started and the panel stays empty.', default: false },
    { key: 'agentDevices', kind: 'toggle', label: 'Agents can use devices', desc: 'Lets a Bot with the Simulator plugin open, screenshot, inspect, tap, swipe and type on a simulator. Open, tap, swipe, type and close still ask. Needs Use devices.', default: false },
    { key: 'phoneDevices', kind: 'toggle', label: 'Let a paired phone use devices', desc: 'Off (default): only this computer sees and drives the simulators. On: a paired iPhone gets a device button, with the screen, taps and swipes. The screen can show anything on the simulator. Needs Use devices. Not verified on a device yet.', default: false },
    { key: 'remoteSources', kind: 'toggle', label: 'Remote device sources', desc: 'Lets you add other Macs over SSH (key login only) and cloud simulator services as places to run devices, and lets a Bot with the Simulator plugin use them. Off: only simulators on this Mac. Built against fakes; not tried against a real host or account yet.', default: false },
    { key: 'poolsLabs', kind: 'toggle', label: 'Device pools (Labs)', desc: 'Adds device pools, including enrolled phones, as a kind of source. Alpha in T3; here it is untried. Needs Remote device sources.', default: false },
    { key: 'floatOnOpen', kind: 'toggle', label: 'Float a device a Bot opens', desc: 'A simulator a Bot opens floats over the chat. Off: it only shows in the panel when you open it.', default: true },
  ] },
}
export default devicepanel
