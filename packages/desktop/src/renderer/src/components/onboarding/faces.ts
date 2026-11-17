import { cleanAvatar, type Agent, type MateColor, type MateShape } from '@boathouse/protocol'
import type { AgentPatch } from '../../api'

export const NAME_MAX = 40
/** The six faces step 4 offers: shape and body color are the Crewmate's own look (avatar.mate); `seed` only varies the idle wobble in the picker. */
export interface Face { k: string; name: string; shape: MateShape; color: MateColor; seed: number }
export const FACES: readonly Face[] = [
  { k: 'pebble', name: 'Pebble', shape: 'squircle', color: 'lavender', seed: 2 },
  { k: 'kite', name: 'Kite', shape: 'triangle', color: 'sky', seed: 5 },
  { k: 'clover', name: 'Clover', shape: 'flower', color: 'mint', seed: 9 },
  { k: 'drip', name: 'Drip', shape: 'drop', color: 'coral', seed: 14 },
  { k: 'hex', name: 'Hex', shape: 'hex', color: 'butter', seed: 21 },
  { k: 'moss', name: 'Moss', shape: 'blob', color: 'pink', seed: 30 },
]
export const faceOf = (k: string): Face => FACES.find((f) => f.k === k) ?? FACES[0]!
/** The face already worn by the Bot (its avatar.mate), else the first. */
export const faceOfAgent = (a: Pick<Agent, 'avatar'> | undefined): Face => FACES.find((f) => f.shape === a?.avatar?.mate?.shape && f.color === a?.avatar?.mate?.color) ?? FACES[0]!
export const nameOk = (n: string): boolean => n.trim().length > 0 && n.trim().length <= NAME_MAX
/** Picking a face renames the Bot only while the name is blank or still the previous face's. */
export const nameAfterPick = (name: string, prev: Face, next: Face): string => (!name.trim() || name === prev.name ? next.name : name)

/** Only what changed, so Skip with nothing touched writes nothing. */
export function botPatch(cur: Pick<Agent, 'name' | 'avatar'>, name: string, face: Face): AgentPatch {
  const p: AgentPatch = {}
  if (name.trim() !== cur.name) p.name = name.trim()
  if (cur.avatar?.mate?.shape !== face.shape || cur.avatar?.mate?.color !== face.color) { const av = cleanAvatar({ ...cur.avatar, mate: { shape: face.shape, color: face.color } }); if (av) { p.avatar = av; p.avatarBy = 'owner' } }
  return p
}
