import type { ImsgPane, ImsgPerson, ImsgStatus } from '@boathouse/protocol'

export type PermKey = ImsgPane
export type PermState = 'ok' | 'missing' | 'unknown' | 'unavailable'
export interface PermRow { key: PermKey; label: string; required: string; state: PermState }

/** `GET /api/apps/imessage/permissions` and `POST .../check`. */
export interface ImsgPermissions { available: boolean; hint?: string; status?: ImsgStatus }

const ROWS: { key: PermKey; label: string; required: string }[] = [
  { key: 'files', label: 'Full Disk Access', required: 'Required' },
  { key: 'automation', label: 'Automation > Messages', required: 'Required to send' },
  { key: 'contacts', label: 'Contacts', required: 'Optional' },
]

/** The three permission rows with a state each. Not available (no Mac / no daemon) greys everything out. */
export function permissionRows(status: ImsgStatus | undefined, available: boolean): PermRow[] {
  const st = (v: boolean | 'unknown' | undefined): PermState => (v === true ? 'ok' : v === false ? 'missing' : 'unknown')
  return ROWS.map((r) => ({ ...r, state: !available ? 'unavailable' : st(status?.[r.key === 'files' ? 'fullDiskAccess' : r.key]) }))
}

const FIX: Record<PermKey, { button: string; where: string }> = {
  files: { button: 'Open Full Disk Access settings', where: 'Full Disk Access' },
  automation: { button: 'Open Automation settings', where: 'Automation, under Messages' },
  contacts: { button: 'Open Contacts settings', where: 'Contacts' },
}

/** Plain steps + the one button for a missing permission; null when there is nothing to fix (or nothing can be fixed from here). */
export function fixIt(row: PermRow, hostApp?: string): { steps: string; button: string; pane: ImsgPane } | null {
  if (row.state !== 'missing') return null
  const f = FIX[row.key]
  const host = hostApp?.trim() || 'Boathouse'
  return { steps: `In ${f.where}, add ${host} to the list, then press Check again. macOS may ask you to reopen the app.`, button: f.button, pane: row.key }
}

/** Combobox options for the contacts picker; two people with the same name get their first handle appended so every option is unique. */
export function personOptions(people: ImsgPerson[]): { label: string; person: ImsgPerson }[] {
  const count = new Map<string, number>()
  for (const p of people) count.set(p.name, (count.get(p.name) ?? 0) + 1)
  return people.map((p) => ({ label: (count.get(p.name) ?? 0) > 1 ? `${p.name} (${p.handles[0] ?? '?'})` : p.name, person: p }))
}
