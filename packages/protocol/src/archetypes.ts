// Role archetypes: a Bot's job (read from its name, role, apps, instructions) picks a dressed-up preset of the one Pebble character. Pure; browser and node.
import { AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_BACKGROUNDS, AVATAR_BADGES, AVATAR_EXPRESSIONS, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_HATS, AVATAR_OUTFITS, AVATAR_PROPS, AVATAR_SHAPES, cleanAvatar, type AvatarAccent, type AvatarSpec, type FullAvatar } from './avatar.js'

type Parts = Partial<Omit<AvatarSpec, 'colors' | 'archetype' | 'photo'>> & { accent?: AvatarAccent }
export interface Archetype { id: string; label: string; /** Tested against name+role, then (after plugins) instructions. */ match: RegExp; /** Enabled app ids that imply this archetype when the text says nothing. Ignored when the Bot has most apps on (new Bots get ~20), since then they say nothing. */ plugins?: string[]; parts: Parts; /** Fill unset parts with light hashed variety (the generalist look). */ vary?: boolean }
export interface BotLike { id?: string; name: string; role?: string; instructions?: string; plugins?: string[] }

// Order is precedence: the first archetype whose text matches wins. Playful job clichés only; nothing about who a person is.
export const ARCHETYPES: Archetype[] = [
  { id: 'recruiter', label: 'Recruiter', match: /\b(recruit\w*|hiring|candidates?|hr)\b/, parts: { glyph: 'briefcase', accessory: 'lanyard', prop: 'clipboard', accent: 'blue' } },
  { id: 'coder', label: 'Coder', match: /\b(claude code|terminal|shell|cli|cursor|code|coding|dev|developer|programming|engineer\w*)\b/, plugins: ['computer', 'mac'], parts: { glyph: 'code', outfit: 'hoodie', prop: 'laptop', eyewear: 'round', accent: 'purple' } },
  { id: 'inbox', label: 'Inbox', match: /\b(inbox|e-?mails?|gmail|mail|newsletters?)\b/, plugins: ['google'], parts: { glyph: 'envelope', prop: 'envelope', hat: 'headset', accent: 'red' } },
  { id: 'scheduler', label: 'Scheduler', match: /\b(calendar|schedul\w*|appointments?|agenda)\b/, parts: { glyph: 'calendar', prop: 'planner', accessory: 'pencil', accent: 'green' } },
  { id: 'finance', label: 'Finance', match: /\b(budgets?|financ\w*|invoices?|expenses?|accounting|taxes|money|bank(ing)?|payments?)\b/, parts: { glyph: 'chart', hat: 'visor', prop: 'calculator', accessory: 'tie', accent: 'green' } },
  { id: 'researcher', label: 'Researcher', match: /\b(research\w*|search|look ?up)\b/, parts: { glyph: 'search', outfit: 'labcoat', prop: 'magnifier', eyewear: 'square', accent: 'blue' } },
  { id: 'writer', label: 'Writer', match: /\b(writing|writer|blog|notes?|journal|editor)\b/, parts: { glyph: 'pen', hat: 'beret', prop: 'quill', accent: 'brown' } },
  { id: 'designer', label: 'Designer', match: /\b(design\w*|ux|ui|illustrat\w*|brand\w*|logos?)\b/, parts: { glyph: 'pen', hat: 'beret', prop: 'palette', accent: 'purple' } },
  { id: 'ops', label: 'Ops', match: /\b(devops|ops|infra\w*|deploy\w*|servers?|build\w*|fix\w*|repair|handyman|diy)\b/, parts: { glyph: 'wrench', hat: 'hardhat', prop: 'wrench', outfit: 'vest', accent: 'gold' } },
  { id: 'ideas', label: 'Ideas', match: /\b(ideas?|brainstorm\w*|creative|inspiration)\b/, parts: { glyph: 'star', prop: 'lightbulb', hat: 'party', accent: 'gold' } },
  { id: 'chef', label: 'Chef', match: /\b(cook\w*|recipes?|meals?|chef|dinner)\b/, parts: { glyph: 'heart', hat: 'chef', outfit: 'apron', accent: 'red' } },
  { id: 'tutor', label: 'Tutor', match: /\b(school|study|learn\w*|tutor|homework|teacher)\b/, parts: { glyph: 'book', hat: 'gradcap', prop: 'book', eyewear: 'round', accent: 'blue' } },
  { id: 'music', label: 'Music', match: /\b(music|songs?|playlists?|podcasts?)\b/, parts: { glyph: 'music', hat: 'headphones', prop: 'mic', accent: 'purple' } },
  { id: 'support', label: 'Support', match: /\b(support|help ?desk|customers?|social|chat|messages?|imessage|texts?|sms)\b/, parts: { glyph: 'chat', hat: 'headset', accent: 'green' } },
  { id: 'travel', label: 'Travel', match: /\b(travel|trips?|flights?)\b/, parts: { glyph: 'plane', hat: 'cap', accessory: 'scarf', accent: 'blue' } },
  // Glyph-only roles the old keyword rules knew; they keep a little hashed variety.
  { id: 'wellness', label: 'Wellness', match: /\b(health|fitness|workouts?|gym|wellness)\b/, parts: { glyph: 'heart', accent: 'red' }, vary: true },
  { id: 'gardener', label: 'Gardener', match: /\b(garden\w*|plants?|lawn)\b/, parts: { glyph: 'leaf', accessory: 'flower', accent: 'green' }, vary: true },
  { id: 'shopper', label: 'Shopper', match: /\b(shopping|groceries|grocery|deals?)\b/, parts: { glyph: 'cart', accent: 'gold' }, vary: true },
  { id: 'guard', label: 'Guard', match: /\b(security|privacy|passwords?)\b/, parts: { glyph: 'shield', accent: 'blue' }, vary: true },
  { id: 'photographer', label: 'Photographer', match: /\b(photos?|camera|pictures?)\b/, parts: { glyph: 'camera', accent: 'ink' }, vary: true },
  { id: 'homebody', label: 'Homebody', match: /\b(home|house|household)\b/, parts: { glyph: 'home', accent: 'brown' }, vary: true },
]
export const GENERALIST: Archetype = { id: 'generalist', label: 'Generalist', match: /(?!)/, parts: {}, vary: true }

export const archetypeById = (id: string): Archetype | undefined => (id === GENERALIST.id ? GENERALIST : ARCHETYPES.find((a) => a.id === id))
/** Picker options: every archetype with its label. */
export const ARCHETYPE_CHOICES: { id: string; label: string }[] = [...ARCHETYPES, GENERALIST].map(({ id, label }) => ({ id, label }))

const MAX_SIGNAL_PLUGINS = 12
const fnv = (s: string): number => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h >>> 0 }
const ACCENT_KEYS = Object.keys(AVATAR_ACCENTS) as AvatarAccent[]

/** Archetype id for a Bot: name+role first, then enabled apps, then instructions (same precedence the old keyword rules had). */
export function inferArchetype(bot: BotLike): string {
  // ponytail: a Bot with a wide app list (the default set is ~23) carries no signal; the 12 cutoff is a heuristic, a per-app "explicitly added" flag would be exact.
  const head = `${bot.name} ${bot.role ?? ''}`.toLowerCase(), plugins = (bot.plugins ?? []).length > MAX_SIGNAL_PLUGINS ? [] : bot.plugins ?? [], body = (bot.instructions ?? '').toLowerCase()
  return (ARCHETYPES.find((a) => a.match.test(head)) ?? ARCHETYPES.find((a) => a.plugins?.some((p) => plugins.includes(p))) ?? ARCHETYPES.find((a) => a.match.test(body)) ?? GENERALIST).id
}

/** The preset for an archetype as a full spec. Deterministic in (id, bot id/name, salt); `salt` only varies the 'vary' archetypes. Unknown id -> generalist. */
export function archetypeAvatar(id: string, bot: BotLike, salt = ''): FullAvatar {
  const arch = archetypeById(id) ?? GENERALIST, p = arch.parts
  const h = fnv(`${bot.id ?? bot.name}${salt}`)
  // 1 in `mod` chance of a non-'none' pick, else the list's first entry ('none').
  const at = <T extends string>(list: readonly T[], mod: number, shift: number): T => (h >>> shift) % mod === 0 ? list[1 + ((h >>> (shift + 4)) % (list.length - 1))]! : list[0]!
  const v = arch.vary
  return cleanAvatar({
    glyph: p.glyph ?? 'none',
    hat: p.hat ?? (v ? at(AVATAR_HATS.filter((x) => x !== 'headset'), 3, 0) : 'none'),
    eyewear: p.eyewear ?? (v ? at(AVATAR_EYEWEAR, 4, 8) : 'none'),
    accessory: p.accessory ?? (v ? at(AVATAR_ACCESSORIES, 4, 16) : 'none'),
    colors: { accent: p.accent ?? (v ? ACCENT_KEYS[(h >>> 24) % ACCENT_KEYS.length] : 'ink') },
    outfit: p.outfit ?? 'none', prop: p.prop ?? 'none', shape: 'pebble', expression: 'auto', blush: true, badge: 'none', background: 'none',
    archetype: arch.id,
  })!
}

/** Deterministic avatar from the Bot's text (kept for existing callers). */
export function fallbackAvatar(bot: BotLike, salt = ''): FullAvatar {
  return archetypeAvatar(inferArchetype(bot), bot, salt)
}

/** A fully random but tidy spec: each slot is mostly empty so the result reads as a character, not a pile of accessories. Same seed, same spec. */
export function randomAvatar(seed: string): FullAvatar {
  let s = fnv(seed) || 1
  const rnd = (): number => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const any = <T extends string>(list: readonly T[], chance: number): T => (rnd() < chance ? list[1 + Math.floor(rnd() * (list.length - 1))]! : list[0]!)
  const always = <T extends string>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!
  return cleanAvatar({
    glyph: any(AVATAR_GLYPHS, 0.5), hat: any(AVATAR_HATS, 0.65), eyewear: any(AVATAR_EYEWEAR, 0.4), accessory: any(AVATAR_ACCESSORIES, 0.4),
    colors: { accent: always(ACCENT_KEYS) }, shape: always(AVATAR_SHAPES), expression: always(AVATAR_EXPRESSIONS), blush: rnd() < 0.85,
    outfit: any(AVATAR_OUTFITS, 0.4), prop: any(AVATAR_PROPS, 0.5), badge: any(AVATAR_BADGES, 0.3), background: any(AVATAR_BACKGROUNDS, 0.3),
  })!
}
