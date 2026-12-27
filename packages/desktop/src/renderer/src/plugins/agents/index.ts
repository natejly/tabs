import type { PluginModule } from '../registry'

const mod: PluginModule = {
  id: 'agents',
  desktop: { id: 'agents', screens: [{ id: 'botfile', kind: 'panel', slot: 'shell' }, { id: 'import', kind: 'panel', slot: 'new-bot' }] },
}
export default mod
