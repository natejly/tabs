import type { ReactNode } from 'react'
import { Icon, type IconName } from '../icons'
import { useLinkIcon } from '../LinkIcon'

const MAP: Record<string, IconName> = { brain: 'brain', globe: 'globe', file: 'file', terminal: 'terminal', code: 'code', layout: 'panel', tool: 'tool', routines: 'routines', library: 'library', sparkle: 'sparkle', book: 'library', plug: 'tool', lock: 'lock', archive: 'lock', bell: 'bell', message: 'chat', laptop: 'laptop', key: 'key', mail: 'mail', user: 'user', users: 'usersGroup', mic: 'mic', check: 'check', folder: 'folder', activity: 'activity', chart: 'usage', clock: 'routines', refresh: 'routines', list: 'tasks', 'file-text': 'file', search: 'search', sparkles: 'sparkle' }

/** Built-in apps with no homepage of their own, by name: the homepage whose bundled mark (lib/linkicons) stands in. */
const BRAND_HOME: Record<string, string> = { 'claude code': 'https://claude.ai', 'chatgpt plan': 'https://chatgpt.com', messages: 'https://apple.com', codex: 'https://openai.com', cursor: 'https://cursor.com' }
export const brandHomepage = (name: string, homepage?: string): string | undefined => homepage ?? BRAND_HOME[name.toLowerCase()]

/** The service's brand icon (from its homepage) or the plugin icon on a soft tile (not a Pebble). Unknown icon names fall back to the first letter. */
export function AppIcon({ icon, name, size = 40, homepage }: { icon: string; name: string; size?: number; homepage?: string }): ReactNode {
  const known = MAP[icon]
  const brand = useLinkIcon(brandHomepage(name, homepage)) // the service's bundled mark or favicon; the glyph below stays when there is none
  return (
    <span className="app-tile" style={{ width: size, height: size }} aria-hidden="true">
      {brand ? <img src={brand} alt="" width={Math.round(size * 0.6)} height={Math.round(size * 0.6)} /> : known ? <Icon name={known} size={Math.round(size * 0.46)} /> : <span>{name.slice(0, 1).toUpperCase()}</span>}
    </span>
  )
}
