import type { ReactNode } from 'react'
import { Icon, type IconName } from '../icons'

const MAP: Record<string, IconName> = { brain: 'brain', globe: 'globe', file: 'file', terminal: 'terminal', layout: 'panel', tool: 'tool', routines: 'routines', library: 'library', sparkle: 'sparkle', book: 'library', plug: 'tool', lock: 'lock', archive: 'lock', bell: 'info', message: 'send' }

/** The plugin icon on a soft tile (not a Pebble). Unknown icon names fall back to the first letter. */
export function AppIcon({ icon, name, size = 40 }: { icon: string; name: string; size?: number }): ReactNode {
  const known = MAP[icon]
  return (
    <span className="app-tile" style={{ width: size, height: size }} aria-hidden="true">
      {known ? <Icon name={known} size={Math.round(size * 0.46)} /> : <span>{name.slice(0, 1).toUpperCase()}</span>}
    </span>
  )
}
