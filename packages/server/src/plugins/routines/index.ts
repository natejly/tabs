import { routineTools } from '../../tools/routines.js'
import type { PluginManifest } from '../types.js'

const routines: PluginManifest = {
  id: 'routines',
  name: 'Routines',
  icon: 'clock',
  version: '1.0.0',
  description: 'Recurring tasks on a schedule',
  tools: routineTools,
  hot: [],
  outbound: [],
  defaultEnabled: true,
}
export default routines
