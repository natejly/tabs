import { hostTools } from '../../tools/host.js'
import type { PluginManifest } from '../types.js'

const mac: PluginManifest = {
  id: 'mac',
  childExcluded: true,
  name: 'Your Mac',
  icon: 'laptop',
  version: '1.0.0',
  description: "Run commands and read or write files on the owner's Mac, with approval",
  tools: hostTools,
  hot: [],
  outbound: [],
  defaultEnabled: true,
  requires: 'mac',
}
export default mac
