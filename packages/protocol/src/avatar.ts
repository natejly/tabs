// Bot avatar: a glyph on the chest plus optional hat, eyewear, accessory and an accent color. Pure; browser and node.
import { roleFingerprint } from './botid.js'

export const AVATAR_GLYPHS = ['none', 'briefcase', 'envelope', 'terminal', 'cursor', 'calendar', 'chart', 'book', 'search', 'code', 'camera', 'music', 'heart', 'leaf', 'dollar', 'wrench', 'chat', 'pen', 'globe', 'star', 'home', 'plane', 'cart', 'shield'] as const
export const AVATAR_HATS = ['none', 'cap', 'beanie', 'tophat', 'hardhat', 'chef', 'gradcap', 'headphones', 'beret', 'crown', 'party', 'cowboy', 'visor', 'headset', 'hood'] as const
export const AVATAR_EYEWEAR = ['none', 'round', 'shades', 'monocle', 'goggles', 'square'] as const
export const AVATAR_ACCESSORIES = ['none', 'tie', 'bowtie', 'scarf', 'badge', 'pencil', 'mug', 'flower', 'lanyard', 'mic'] as const
export const AVATAR_ACCENTS = { ink: '#1b1d22', red: '#d9534f', blue: '#3b7dd8', green: '#3f9b5a', gold: '#e0a526', purple: '#7a5cc7', white: '#f7f5ee', brown: '#8a5a3b' } as const
export const AVATAR_SHAPES = ['pebble', 'round', 'bean', 'blob'] as const
export const AVATAR_EXPRESSIONS = ['auto', 'smile', 'grin', 'wink', 'sleepy', 'surprised', 'determined', 'starry'] as const
export const AVATAR_OUTFITS = ['none', 'hoodie', 'labcoat', 'apron', 'vest'] as const
export const AVATAR_PROPS = ['none', 'laptop', 'clipboard', 'magnifier', 'calculator', 'quill', 'planner', 'palette', 'wrench', 'lightbulb', 'envelope', 'clock', 'book', 'mic'] as const
export const AVATAR_BADGES = ['none', 'star', 'check', 'heart', 'bolt', 'sparkle'] as const
export const AVATAR_BACKGROUNDS = ['none', 'dots', 'sparkles', 'stripes', 'halo', 'waves'] as const
/** Crewmate characters: a body shape plus a color, drawn by the desktop Crewmate renderer (iOS still draws the classic parts). */
export const MATE_SHAPES = ['squircle', 'circle', 'pebble', 'triangle', 'drop', 'flower', 'hex', 'blob'] as const
export const MATE_COLORS = { lavender: '#8E8CF8', mint: '#5ED3A6', coral: '#FF8A6B', butter: '#F4C64E', sky: '#5DB4F6', pink: '#F38DC2' } as const
export type MateShape = (typeof MATE_SHAPES)[number]
export type MateColor = keyof typeof MATE_COLORS
export const MATE_SHAPE_LABELS: Record<MateShape, string> = { squircle: 'Squircle', circle: 'Circle', pebble: 'Pebble', triangle: 'Triangle', drop: 'Drop', flower: 'Flower', hex: 'Hex', blob: 'Blob' }
export type AvatarShape = (typeof AVATAR_SHAPES)[number]
export type AvatarExpression = (typeof AVATAR_EXPRESSIONS)[number]
export type AvatarOutfit = (typeof AVATAR_OUTFITS)[number]
export type AvatarProp = (typeof AVATAR_PROPS)[number]
export type AvatarBadge = (typeof AVATAR_BADGES)[number]
export type AvatarBackground = (typeof AVATAR_BACKGROUNDS)[number]
export type AvatarGlyph = (typeof AVATAR_GLYPHS)[number]
export type AvatarHat = (typeof AVATAR_HATS)[number]
export type AvatarEyewear = (typeof AVATAR_EYEWEAR)[number]
export type AvatarAccessory = (typeof AVATAR_ACCESSORIES)[number]
export type AvatarAccent = keyof typeof AVATAR_ACCENTS
/** Stored avatar. Everything after `colors` is optional so specs saved before the Pebble redesign keep working; cleanAvatar fills the defaults. */
export interface AvatarSpec {
  glyph: AvatarGlyph; hat: AvatarHat; eyewear: AvatarEyewear; accessory: AvatarAccessory; colors: { accent: AvatarAccent }
  shape?: AvatarShape; expression?: AvatarExpression; blush?: boolean; outfit?: AvatarOutfit; prop?: AvatarProp; badge?: AvatarBadge; background?: AvatarBackground
  /** Crewmate look. Missing on specs saved before Crewmates: `mateFor` derives one from the Bot id. */
  mate?: { shape: MateShape; color: MateColor }
  /** Archetype id that produced this spec (see archetypes.ts). */
  archetype?: string
  /** Owner photo as a small image data URL; when set the renderer shows it clipped to the body instead of the drawn character. */
  photo?: string
}
/** cleanAvatar output: every drawn field present. */
export type FullAvatar = AvatarSpec & Required<Pick<AvatarSpec, 'shape' | 'expression' | 'blush' | 'outfit' | 'prop' | 'badge' | 'background'>>

/** Picker labels by part id (ids are unique across the part lists, except 'none'). */
export const AVATAR_LABELS: Record<string, string> = {
  none: 'None', briefcase: 'Briefcase', envelope: 'Envelope', terminal: 'Terminal', cursor: 'Cursor', calendar: 'Calendar', chart: 'Chart', book: 'Book', search: 'Search', code: 'Code', camera: 'Camera', music: 'Music', heart: 'Heart', leaf: 'Leaf', dollar: 'Dollar', wrench: 'Wrench', chat: 'Chat', pen: 'Pen', globe: 'Globe', star: 'Star', home: 'Home', plane: 'Plane', cart: 'Cart', shield: 'Shield',
  cap: 'Cap', beanie: 'Beanie', tophat: 'Top hat', hardhat: 'Hard hat', chef: 'Chef hat', gradcap: 'Grad cap', headphones: 'Headphones', beret: 'Beret', crown: 'Crown', party: 'Party hat', cowboy: 'Cowboy hat', visor: 'Visor', headset: 'Headset', hood: 'Hood',
  round: 'Round glasses', shades: 'Sunglasses', monocle: 'Monocle', goggles: 'Goggles', square: 'Square glasses',
  tie: 'Tie', bowtie: 'Bow tie', scarf: 'Scarf', badge: 'Badge', pencil: 'Pencil', mug: 'Mug', flower: 'Flower', lanyard: 'Lanyard', mic: 'Microphone',
  ink: 'Ink', red: 'Red', blue: 'Blue', green: 'Green', gold: 'Gold', purple: 'Purple', white: 'White', brown: 'Brown',
  pebble: 'Pebble', bean: 'Bean', blob: 'Blob', // 'round' stays the glasses label; the shape picker uses AVATAR_SHAPE_LABELS
  auto: 'Auto', smile: 'Smile', grin: 'Grin', wink: 'Wink', sleepy: 'Sleepy', surprised: 'Surprised', determined: 'Determined', starry: 'Starry-eyed',
  hoodie: 'Hoodie', labcoat: 'Lab coat', apron: 'Apron', vest: 'Vest',
  laptop: 'Laptop', clipboard: 'Clipboard', magnifier: 'Magnifier', calculator: 'Calculator', quill: 'Quill', planner: 'Planner', palette: 'Palette', lightbulb: 'Light bulb', clock: 'Clock',
  check: 'Check', bolt: 'Bolt', sparkle: 'Sparkle',
  dots: 'Dots', sparkles: 'Sparkles', stripes: 'Stripes', halo: 'Halo', waves: 'Waves',
}
export const AVATAR_SHAPE_LABELS: Record<AvatarShape, string> = { pebble: 'Pebble', round: 'Round', bean: 'Bean', blob: 'Blob' }

const MATE_COLOR_KEYS = Object.keys(MATE_COLORS) as MateColor[]
/** FNV-1a: stable across runs and platforms. */
const hash = (s: string): number => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h >>> 0 }
/** The Crewmate look for a Bot: the stored one, else a deterministic shape and color from its id (so every old Bot is a distinct character with no migration). The main Bot is always the lavender squircle. */
export function mateFor(id: string | undefined, avatar?: unknown, isMain = false): { shape: MateShape; color: MateColor } {
  if (isMain) return { shape: 'squircle', color: 'lavender' }
  const c = cleanAvatar(avatar)?.mate
  if (c) return c
  const h = hash(id ?? '')
  return { shape: MATE_SHAPES[h % MATE_SHAPES.length]!, color: MATE_COLOR_KEYS[Math.floor(h / MATE_SHAPES.length) % MATE_COLOR_KEYS.length]! }
}

const ACCENT_KEYS = Object.keys(AVATAR_ACCENTS) as AvatarAccent[]
const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => (list as readonly unknown[]).includes(v) ? (v as T) : d

export const AVATAR_PHOTO_MAX = 300_000
/** Photos are the one free-form field, so the trust boundary is strict: small raster data URLs only (no SVG, no remote URLs). */
export const isAvatarPhoto = (v: unknown): v is string => typeof v === 'string' && v.length <= AVATAR_PHOTO_MAX && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v)

/** Validate untrusted input: unknown or missing parts become their defaults ('none', accent 'ink', pebble, auto face, blush on); null if not an object. Never throws. */
export function cleanAvatar(x: unknown): FullAvatar | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null
  const o = x as Record<string, unknown>, c = o.colors && typeof o.colors === 'object' ? (o.colors as Record<string, unknown>) : {}
  const arch = typeof o.archetype === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(o.archetype) ? o.archetype : undefined
  return {
    glyph: pick(AVATAR_GLYPHS, o.glyph, 'none'), hat: pick(AVATAR_HATS, o.hat, 'none'), eyewear: pick(AVATAR_EYEWEAR, o.eyewear, 'none'), accessory: pick(AVATAR_ACCESSORIES, o.accessory, 'none'), colors: { accent: pick(ACCENT_KEYS, c.accent, 'ink') },
    shape: pick(AVATAR_SHAPES, o.shape, 'pebble'), expression: pick(AVATAR_EXPRESSIONS, o.expression, 'auto'), blush: typeof o.blush === 'boolean' ? o.blush : true,
    outfit: pick(AVATAR_OUTFITS, o.outfit, 'none'), prop: pick(AVATAR_PROPS, o.prop, 'none'), badge: pick(AVATAR_BADGES, o.badge, 'none'), background: pick(AVATAR_BACKGROUNDS, o.background, 'none'),
    ...(o.mate && typeof o.mate === 'object' && !Array.isArray(o.mate) ? { mate: { shape: pick(MATE_SHAPES, (o.mate as Record<string, unknown>).shape, 'squircle'), color: pick(MATE_COLOR_KEYS, (o.mate as Record<string, unknown>).color, 'lavender') } } : {}),
    ...(arch ? { archetype: arch } : {}), ...(isAvatarPhoto(o.photo) ? { photo: o.photo } : {}),
  }
}

/** JSON schema for model output (the model picks the four classic parts; the archetype supplies the rest). */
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
