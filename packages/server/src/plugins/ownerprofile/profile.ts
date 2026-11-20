import { kvGet, kvSet, type DB } from '../../db.js'

/** Letta-style core block: four fields, edited by replacing a copied span, not by appending a log line. */
export const FIELDS = ['name', 'location', 'people', 'preferences'] as const
export type ProfileField = (typeof FIELDS)[number]
export type OwnerProfile = Record<ProfileField, string>

const MAX: Record<ProfileField, number> = { name: 80, location: 120, people: 800, preferences: 800 }
const ONE_LINE = new Set<ProfileField>(['name', 'location'])
const KEY = 'owner.profile'
const LABEL: Record<ProfileField, string> = { name: 'Name', location: 'Location', people: 'People', preferences: 'Preferences' }

const isField = (f: string): f is ProfileField => (FIELDS as readonly string[]).includes(f)

export const emptyProfile = (): OwnerProfile => ({ name: '', location: '', people: '', preferences: '' })

export function readProfile(db: DB): OwnerProfile {
  const raw = kvGet(db, KEY)
  if (!raw) return emptyProfile()
  try {
    const o = JSON.parse(raw) as Partial<Record<string, unknown>>
    const p = emptyProfile()
    for (const f of FIELDS) if (typeof o[f] === 'string') p[f] = o[f]
    return p
  } catch {
    return emptyProfile()
  }
}

export const saveProfile = (db: DB, p: OwnerProfile): void => { kvSet(db, KEY, JSON.stringify(p)) }

/** Replace `old` once inside `field`. `old` of "" sets a field that is still empty. */
export function replaceInProfile(p: OwnerProfile, field: string, old: string, next: string): OwnerProfile {
  if (!isField(field)) throw new Error(`field must be one of: ${FIELDS.join(', ')}`)
  const cur = p[field]
  let value: string
  if (old === '') {
    if (cur !== '') throw new Error(`old is empty but ${field} is not. Copy the text you are replacing. Current ${field}: ${JSON.stringify(cur)}`)
    value = next
  } else {
    const n = cur.split(old).length - 1
    if (n === 0) throw new Error(`"${old}" is not in ${field}. Copy it from the Owner profile block. Current ${field}: ${JSON.stringify(cur)}`)
    if (n > 1) throw new Error(`"${old}" appears ${n} times in ${field}. Include more surrounding text so it matches once.`)
    value = cur.replace(old, next)
  }
  value = value.trim()
  if (ONE_LINE.has(field) && /[\r\n]/.test(value)) throw new Error(`${field} is one line.`)
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error(`${field} has a control character.`)
  if (value.length > MAX[field]) throw new Error(`${field} would be ${value.length} characters; limit ${MAX[field]}.`)
  return { ...p, [field]: value }
}

/** Prompt block. Omitted while every field is empty so a blank profile does not shift the cached prefix. */
export function profileBlock(p: OwnerProfile): string | undefined {
  if (FIELDS.every((f) => !p[f])) return undefined
  const body = FIELDS.map((f) => (p[f].includes('\n') ? `${LABEL[f]}:\n${p[f]}` : `${LABEL[f]}: ${p[f]}`)).join('\n')
  return `Owner profile (who the owner is; edit in place with profile_replace {field, old, new}; old is copied exactly from a field below, and is "" only when that field is empty):\n${body}`
}
