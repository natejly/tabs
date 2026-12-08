import type { PluginManifest } from '../types.js'
import { ack } from './ack.js'

/** A short model-written acknowledgement when the owner steers a running turn. Not Bot-facing; runs for every Bot and never blocks the steer. */
const steerack: PluginManifest = {
  id: 'steerack',
  name: 'Steer acknowledgement',
  icon: 'sparkle',
  version: '1.0.0',
  description: 'Acknowledges a message sent while a Bot is mid-task',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  onSteer(ctx, t) { void ack(ctx, t) },
}
export default steerack
