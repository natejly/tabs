import { boxTools } from '../../tools/box.js'
import type { PluginManifest } from '../types.js'
import { controlFor } from './control.js'
import { closeViewers, displayRoutes, displayUpgrades } from './display.js'
import { computerTool } from './tool.js'

const computer: PluginManifest = {
  id: 'computer',
  name: "Bot's computer",
  icon: 'terminal',
  version: '1.1.0',
  description: "Shell and files on the Bot's own Linux computer, and a screen you can watch",
  tools: [...boxTools, computerTool],
  // Computer use is Claude-shaped (its schema mirrors Anthropic's); other models keep the shell tools only.
  forProvider: (provider) => (provider === 'anthropic' ? {} : { tools: boxTools }),
  hot: ['box_shell', 'box_read_file', 'box_write_file', 'box_list_directory'],
  outbound: [],
  // Screenshots show web pages: reading one taints the turn like web_fetch does.
  untrusted: ['computer'],
  defaultEnabled: true,
  requires: 'box',
  routes: displayRoutes,
  upgrades: displayUpgrades,
  onAgentDelete: (ctx, id) => closeViewers(id, 'Bot deleted'),
  // Prompt bytes stay as they were: the how-to lives in the tool description, and this block appears only after the owner took the screen.
  context(ctx, agent, has) {
    return has('computer') && controlFor(ctx).takenSinceAction(agent.id) !== undefined
      ? 'The owner took control of your screen since you last acted. Take a fresh screenshot before you act.'
      : undefined
  },
}
export default computer
