import type { Agent } from '@boathouse/protocol'
import type { MenuLeaf } from '../ui'

// plugins/<id>/botmenu.ts exports `botMenu`: rows for the menu on a Bot in the rail. No edit here to add a plugin's.
type Mod = { botMenu?: (agent: Agent) => MenuLeaf[] }
const mods = Object.values(import.meta.glob<Mod>('../plugins/*/botmenu.ts', { eager: true }))

export const botMenuItems = (agent: Agent): MenuLeaf[] => mods.flatMap((m) => m.botMenu?.(agent) ?? [])
