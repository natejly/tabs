import { badgeFor, type Agent, type BadgeId } from '@boathouse/protocol'
import { Icon, type IconName } from './icons'

export const BADGE_ICON: Record<BadgeId, IconName> = {
  mail: 'mail', calendar: 'calendar', money: 'money', research: 'search', computer: 'computer', code: 'code', files: 'folder', imessage: 'chat', meetings: 'mic',
}

type BadgeSource = Partial<Pick<Agent, 'plugins' | 'badge' | 'name' | 'role' | 'instructions' | 'kind' | 'isMain'>>

/** Badge for any Bot-like object (partials included); null for none, rooms and the main Bot. */
export const badgeOf = (a: BadgeSource): BadgeId | null => badgeFor({ name: '', instructions: '', ...a } as Parameters<typeof badgeFor>[0])

/** Corner glyph badge: a small disc with the capability icon. `size` is the disc in px. */
export function RoleBadge({ id, size = 16, label }: { id: BadgeId; size?: number; label?: string }) {
  return (
    <span className="role-badge" style={{ width: size, height: size }} role="img" aria-label={label ?? id} title={label}>
      <Icon name={BADGE_ICON[id]} size={Math.round(size * .68)} />
    </span>
  )
}
