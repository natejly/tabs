import { profileInitials, type EngineProfile } from '@boathouse/protocol'

/** The account's initials on its accent colour: how a picker tells a work and a personal login apart. The Default has none. */
export function AccountBadge({ p }: { p: Pick<EngineProfile, 'name' | 'color' | 'badge' | 'default'> }) {
  if (p.default) return null
  return <span className={`acct-badge${p.color ? ` t-${p.color}` : ''}`} aria-hidden="true">{p.badge || profileInitials(p.name)}</span>
}
