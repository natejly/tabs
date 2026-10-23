import { clampRole } from '@boathouse/protocol'

/** Role fields to send. `owner`: the person typed it. `regen`: they pressed Regenerate. `creating`: a new Bot (a suggested role is kept as auto). */
export function roleFields(s: { value: string; owner: boolean; regen: boolean; creating: boolean }): { role?: string; roleBy?: 'auto' | 'owner' } {
  const text = clampRole(s.value)
  if (s.owner && text) return { role: text, roleBy: 'owner' }
  if (s.owner || s.regen) return { role: '', roleBy: 'auto' }
  if (s.creating && text) return { role: text, roleBy: 'auto' }
  return {}
}
