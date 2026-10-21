import { boxTools } from '../../tools/box.js'
import type { PluginManifest } from '../types.js'

const computer: PluginManifest = {
  id: 'computer',
  name: "Bot's computer",
  icon: 'terminal',
  version: '1.0.0',
  description: "Shell and files on the Bot's own Linux computer",
  tools: boxTools,
  hot: ['box_shell', 'box_read_file', 'box_write_file', 'box_list_directory'],
  outbound: [],
  defaultEnabled: true,
  requires: 'box',
}
export default computer
