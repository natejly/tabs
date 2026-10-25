// Bot avatar: a glyph on the chest plus optional hat, eyewear, accessory and an accent color. Pure; browser and node.
import { roleFingerprint } from './botid.js'

export const AVATAR_GLYPHS = ['none', 'briefcase', 'envelope', 'terminal', 'cursor', 'calendar', 'chart', 'book', 'search', 'code', 'camera', 'music', 'heart', 'leaf', 'dollar', 'wrench', 'chat', 'pen', 'globe', 'star', 'home', 'plane', 'cart', 'shield'] as const
export const AVATAR_HATS = ['none', 'cap', 'beanie', 'tophat', 'hardhat', 'chef', 'gradcap', 'headphones', 'beret', 'crown', 'party', 'cowboy'] as const
export const AVATAR_EYEWEAR = ['none', 'round', 'shades', 'monocle', 'goggles', 'square'] as const
export const AVATAR_ACCESSORIES = ['none', 'tie', 'bowtie', 'scarf', 'badge', 'pencil', 'mug', 'flower', 'lanyard', 'mic'] as const
export const AVATAR_ACCENTS = { ink: '#1b1d22', red: '#d9534f', blue: '#3b7dd8', green: '#3f9b5a', gold: '#e0a526', purple: '#7a5cc7', white: '#f7f5ee', brown: '#8a5a3b' } as const
export type AvatarGlyph = (typeof AVATAR_GLYPHS)[number]
export type AvatarHat = (typeof AVATAR_HATS)[number]
export type AvatarEyewear = (typeof AVATAR_EYEWEAR)[number]
export type AvatarAccessory = (typeof AVATAR_ACCESSORIES)[number]
export type AvatarAccent = keyof typeof AVATAR_ACCENTS
export interface AvatarSpec { glyph: AvatarGlyph; hat: AvatarHat; eyewear: AvatarEyewear; accessory: AvatarAccessory; colors: { accent: AvatarAccent } }

/** Picker labels by part id (ids are unique across the part lists, except 'none'). */
export const AVATAR_LABELS: Record<string, string> = {
  none: 'None', briefcase: 'Briefcase', envelope: 'Envelope', terminal: 'Terminal', cursor: 'Cursor', calendar: 'Calendar', chart: 'Chart', book: 'Book', search: 'Search', code: 'Code', camera: 'Camera', music: 'Music', heart: 'Heart', leaf: 'Leaf', dollar: 'Dollar', wrench: 'Wrench', chat: 'Chat', pen: 'Pen', globe: 'Globe', star: 'Star', home: 'Home', plane: 'Plane', cart: 'Cart', shield: 'Shield',
  cap: 'Cap', beanie: 'Beanie', tophat: 'Top hat', hardhat: 'Hard hat', chef: 'Chef hat', gradcap: 'Grad cap', headphones: 'Headphones', beret: 'Beret', crown: 'Crown', party: 'Party hat', cowboy: 'Cowboy hat',
  round: 'Round glasses', shades: 'Sunglasses', monocle: 'Monocle', goggles: 'Goggles', square: 'Square glasses',
  tie: 'Tie', bowtie: 'Bow tie', scarf: 'Scarf', badge: 'Badge', pencil: 'Pencil', mug: 'Mug', flower: 'Flower', lanyard: 'Lanyard', mic: 'Microphone',
  ink: 'Ink', red: 'Red', blue: 'Blue', green: 'Green', gold: 'Gold', purple: 'Purple', white: 'White', brown: 'Brown',
}

const ACCENT_KEYS = Object.keys(AVATAR_ACCENTS) as AvatarAccent[]
const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list as readonly unknown[]).includes(v) ? (v as T) : d

/** Validate untrusted input: unknown or missing parts become 'none' (accent 'ink'); null if not an object. Never throws. */
export function cleanAvatar(x: unknown): AvatarSpec | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null
  const o = x as Record<string, unknown>, c = o.colors && typeof o.colors === 'object' ? (o.colors as Record<string, unknown>) : {}
  return { glyph: pick(AVATAR_GLYPHS, o.glyph, 'none'), hat: pick(AVATAR_HATS, o.hat, 'none'), eyewear: pick(AVATAR_EYEWEAR, o.eyewear, 'none'), accessory: pick(AVATAR_ACCESSORIES, o.accessory, 'none'), colors: { accent: pick(ACCENT_KEYS, c.accent, 'ink') } }
}

/** JSON schema for model output. */
export const AVATAR_SCHEMA = {
  type: 'object',
  properties: {
    glyph: { type: 'string', enum: [...AVATAR_GLYPHS] }, hat: { type: 'string', enum: [...AVATAR_HATS] }, eyewear: { type: 'string', enum: [...AVATAR_EYEWEAR] }, accessory: { type: 'string', enum: [...AVATAR_ACCESSORIES] },
    colors: { type: 'object', properties: { accent: { type: 'string', enum: ACCENT_KEYS } }, required: ['accent'], additionalProperties: false },
  },
  required: ['glyph', 'hat', 'eyewear', 'accessory', 'colors'],
  additionalProperties: false,
}

/** Fingerprint of what an auto avatar was made from (same idea as the role's). */
export const avatarFingerprint = roleFingerprint

type Parts = Partial<Omit<AvatarSpec, 'colors'>>
const RULES: [RegExp, Parts][] = [
  [/\b(recruit\w*|hiring|candidates?|hr)\b/, { glyph: 'briefcase', accessory: 'tie' }],
  [/\b(claude code|terminal|shell|cli)\b/, { glyph: 'terminal', hat: 'headphones' }],
  [/\bcursor\b/, { glyph: 'cursor' }],
  [/\b(inbox|e-?mails?|gmail|mail|newsletters?)\b/, { glyph: 'envelope' }],
  [/\b(calendar|schedul\w*|appointments?|agenda)\b/, { glyph: 'calendar' }],
  [/\b(budgets?|financ\w*|invoices?|expenses?|accounting|taxes)\b/, { glyph: 'chart', accessory: 'tie' }],
  [/\b(money|bank(ing)?|payments?)\b/, { glyph: 'dollar' }],
  [/\b(research\w*|search|look ?up)\b/, { glyph: 'search', eyewear: 'round' }],
  [/\b(code|coding|dev|developer|programming|engineer\w*)\b/, { glyph: 'code' }],
  [/\b(writing|writer|blog|notes?|journal|editor)\b/, { glyph: 'pen', accessory: 'pencil' }],
  [/\b(travel|trips?|flights?)\b/, { glyph: 'plane' }],
  [/\b(cook\w*|recipes?|meals?|chef|dinner)\b/, { glyph: 'heart', hat: 'chef' }],
  [/\b(school|study|learn\w*|tutor|homework|teacher)\b/, { glyph: 'book', hat: 'gradcap' }],
  [/\b(build\w*|fix\w*|repair|handyman|diy)\b/, { glyph: 'wrench', hat: 'hardhat' }],
  [/\b(music|songs?|playlists?|podcasts?)\b/, { glyph: 'music', hat: 'headphones' }],
  [/\b(health|fitness|workouts?|gym|wellness)\b/, { glyph: 'heart' }],
  [/\b(garden\w*|plants?|lawn)\b/, { glyph: 'leaf' }],
  [/\b(shopping|groceries|grocery|deals?)\b/, { glyph: 'cart' }],
  [/\b(security|privacy|passwords?)\b/, { glyph: 'shield' }],
  [/\b(social|chat|messages?|imessage|texts?|sms)\b/, { glyph: 'chat' }],
  [/\b(photos?|camera|pictures?)\b/, { glyph: 'camera' }],
  [/\b(home|house|household)\b/, { glyph: 'home' }],
]
const PLUGIN_GLYPH: [string, AvatarGlyph][] = [['google', 'envelope'], ['web', 'search'], ['code', 'code'], ['files', 'book'], ['computer', 'terminal'], ['mac', 'terminal']]
const fnv = (s: string): number => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h >>> 0 }

/** Deterministic avatar: keyword rules (name+role, then plugins, then instructions), remaining parts from a hash of id/name (mostly 'none'). `salt` varies the hash. */
export function fallbackAvatar(bot: { id?: string; name: string; role?: string; instructions?: string; plugins?: string[] }, salt = ''): AvatarSpec {
  const head = `${bot.name} ${bot.role ?? ''}`.toLowerCase(), plugins = bot.plugins ?? []
  const hit: Parts = RULES.find(([re]) => re.test(head))?.[1]
    ?? (() => { const g = PLUGIN_GLYPH.find(([p]) => plugins.includes(p))?.[1]; return g ? { glyph: g } : undefined })()
    ?? RULES.find(([re]) => re.test((bot.instructions ?? '').toLowerCase()))?.[1] ?? {}
  const h = fnv(`${bot.id ?? bot.name}${salt}`), at = <T extends string>(list: readonly T[], mod: number, shift: number): T => (h >>> shift) % mod === 0 ? list[1 + ((h >>> (shift + 4)) % (list.length - 1))] : list[0]
  return {
    glyph: hit.glyph ?? 'none',
    hat: hit.hat ?? at(AVATAR_HATS, 3, 0),
    eyewear: hit.eyewear ?? at(AVATAR_EYEWEAR, 4, 8),
    accessory: hit.accessory ?? at(AVATAR_ACCESSORIES, 4, 16),
    colors: { accent: ACCENT_KEYS[(h >>> 24) % ACCENT_KEYS.length] },
  }
}
