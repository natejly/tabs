import type { PaletteAction } from '../../lib/pluginActions'
import { openSetup } from './store'

/** ⌘N command: the same Debate dialog /debate opens, for the open Bot. */
export const paletteActions = (): PaletteAction[] => [{ id: 'debate', label: 'Debate: ask two Bots or two models', run: (e) => openSetup(e.agentId ?? null) }]
