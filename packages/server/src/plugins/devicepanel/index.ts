import type { PluginManifest } from '../types.js'
import { deviceRoutes } from './routes.js'
import { deviceTools } from './tools.js'

const GUIDE = 'Devices: device_list, device_open, device_screenshot, device_tap, device_type and device_close drive an iOS Simulator on the owner\'s Mac. Take a screenshot first; tap positions are fractions (0-1) of that screenshot. Tapping and typing ask the owner.'

/** The device panel beside a coding thread (owner) and the agent device tools. Off by default: enable it on a Bot to give it the tools. Mac only; simctl for the screen, idb for input. */
const devicepanel: PluginManifest = {
  id: 'devicepanel', name: 'Simulator', icon: 'phone', version: '1.0.0',
  description: 'Watch and drive an iOS Simulator in a panel beside your coding session, and let a Bot open, screenshot and tap it',
  tools: deviceTools, hot: ['device_open'], outbound: [], defaultEnabled: false, guide: GUIDE, routes: deviceRoutes,
}
export default devicepanel
