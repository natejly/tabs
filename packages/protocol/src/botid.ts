// Bot identity helpers: look (color + blade pattern), role line, corner badge, overlap + naming. Pure; browser and node.
import type { Agent } from './index.js'
import { THEMES } from './themes.js'

// ---- Look ----
/** Blade colors: soft, mid-saturation, solid; readable on light and dark. */
export const BLADE_COLORS = { teal: '#2BB3A3', coral: '#F07B6B', lilac: '#9B8CF2', sage: '#7FB685', sky: '#5DA9E9', butter: '#F2C14E', rose: '#E58FB5', tangerine: '#F39A4B' } as const
export const BLADE_PATTERNS = ['solid', 'stripes', 'hoops', 'chevron', 'quarters', 'spots', 'cross', 'diagonal', 'checks'] as const
export type BladePattern = (typeof BLADE_PATTERNS)[number]
export const BLADE_PATTERN_LABELS: Record<BladePattern, string> = {
  solid: 'Solid', stripes: 'Stripes', hoops: 'Hoops', chevron: 'Chevron', quarters: 'Quarters', spots: 'Spots', cross: 'Cross', diagonal: 'Diagonal', checks: 'Checks',
}
export type BadgeId = 'mail' | 'calendar' | 'money' | 'research' | 'computer' | 'code' | 'files' | 'imessage' | 'meetings'

const PALETTE = Object.values(BLADE_COLORS) as string[]

/** sRGB hex -> OKLab [L, a, b]; null if not #rrggbb. */
export function oklab(hex: string): [number, number, number] | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
const toLin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16) / 255))
const lum = (hex: string): number => { const [r, g, b] = rgb(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
/** WCAG contrast ratio (1-21) of two #rrggbb colors; 1 if either is unparseable. */
export function contrast(a: string, b: string): number {
  if (!oklab(a) || !oklab(b)) return 1
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
/** Chat surface tokens (--bg, --surface, --surface-2, --surface-hover) of every theme, by base: text must stay readable on all of them. */
const bgsOf = (base: 'light' | 'dark'): string[] => [...new Set(THEMES.filter((t) => t.base === base).flatMap((t) => [t.t.bg, t.t.surface, t.t.surface2, t.t.surfaceHover]))]
export const INK_BGS = { light: bgsOf('light'), dark: bgsOf('dark') } as const
/** OKLab -> #rrggbb, scaling chroma down until in sRGB gamut. */
function fromLab(L: number, a: number, b: number): string {
  for (let k = 1; ; k -= 0.02) {
    const l = (L + 0.3963377774 * a * k + 0.2158037573 * b * k) ** 3, m = (L - 0.1055613458 * a * k - 0.0638541728 * b * k) ** 3, s = (L - 0.0894841775 * a * k - 1.291485548 * b * k) ** 3
    const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    if (k > 0.001 && c.some((v) => v < -0.0005 || v > 1.0005)) continue
    return '#' + c.map((v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0')).join('')
  }
}
/**
 * Text color from a Bot color: same hue/chroma feel, OKLab lightness stepped (down on light bgs, up on dark) until
 * contrast >= 4.5 against every bg in `bgs`. '' for an unparseable hex.
 */
export function readableInk(hex: string, bgs: readonly string[]): string {
  const lab = oklab(hex)
  if (!lab) return ''
  const dark = lum(bgs[0]) < 0.5, [L, a, b] = lab
  for (let l = L; l >= 0 && l <= 1; l += dark ? 0.01 : -0.01) {
    const c = fromLab(l, a, b)
    if (bgs.every((g) => contrast(c, g) >= 4.5)) return c
  }
  return dark ? '#ffffff' : '#000000'
}
/** Both inks for a Bot color: [for light themes, for dark themes]; ['', ''] if invalid. */
export const inkPair = (hex: string): [string, string] => [readableInk(hex, INK_BGS.light), readableInk(hex, INK_BGS.dark)]

/** Euclidean OKLab distance x100. Unparseable colors count as far (100). */
export function deltaE(a: string, b: string): number {
  const x = oklab(a), y = oklab(b)
  if (!x || !y) return 100
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}
/**
 * Differing patterns add this to the color distance. Palette neighbors sit roughly 8-30 apart, so 10 makes
 * same-color-different-pattern clearly distinct while a far color (>10) still beats a pattern-only change.
 */
export const PATTERN_PENALTY = 10
export function lookDistance(a: { color: string; blade: string }, b: { color: string; blade: string }): number {
  return deltaE(a.color, b.color) + (a.blade === b.blade ? 0 : PATTERN_PENALTY)
}

/** Best unused look: maximizes the minimum lookDistance to `existing`. Ties go to 'solid', then palette order. */
export function pickLook(existing: { color?: string; blade?: string }[]): { color: string; blade: BladePattern } {
  const have = existing.filter((e) => e.color && oklab(e.color)).map((e) => ({ color: e.color as string, blade: e.blade || 'solid' }))
  let best = { color: PALETTE[0], blade: 'solid' as BladePattern }, bestD = -1
  for (const blade of BLADE_PATTERNS) {
    for (const color of PALETTE) {
      const d = have.reduce((m, h) => Math.min(m, lookDistance({ color, blade }, h)), Infinity)
      if (d > bestD + 1e-9) { best = { color, blade }; bestD = d }
    }
  }
  return best
}

/** Looks for Bots that lack a blade. Idempotent: once patched, a second run returns []. */
export function migrateLooks(bots: Agent[]): { id: string; color: string; blade: BladePattern }[] {
  const looked: { color?: string; blade?: string }[] = bots.filter((b) => b.kind === 'bot' && b.blade).map((b) => b)
  const out: { id: string; color: string; blade: BladePattern }[] = []
  for (const b of bots.filter((x) => x.kind === 'bot' && !x.isMain && !x.blade).sort((x, y) => x.createdAt - y.createdAt)) {
    const l = pickLook(looked)
    looked.push(l)
    out.push({ id: b.id, ...l })
  }
  return out
}

// ---- Text helpers ----
const STOP = new Set('a an the and or of to for in on at by with from into my me i you your our we it its is are be been this that these those as so do does can will should would please just also any all some more most very about up out over then than not no use using used get make help helps want need needs bot bots assistant agent job role task'.split(' '))
const SYN: Record<string, string> = { inbox: 'email', mail: 'email', mails: 'email', emails: 'email' }
const stem = (w: string): string => {
  const s = w.length > 4 && /ies$/.test(w) ? w.slice(0, -3) + 'y' : w.length > 4 && /ied$/.test(w) ? w.slice(0, -3) + 'y' : w.length > 5 && /ing$/.test(w) ? w.slice(0, -3) : w.length > 4 && /ed$/.test(w) ? w.slice(0, -2) : w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w
  return SYN[s] ?? s
}
const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+/g) ?? []
const tokens = (s: string): string[] => words(s).filter((w) => w.length > 1 && !STOP.has(w)).map(stem)
const jaccard = (a: Set<string>, b: Set<string>): number => {
  if (!a.size && !b.size) return 1
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n / (a.size + b.size - n)
}

// ---- Role ----
export const ROLE_MAX = 32
/** Collapse whitespace and cut at a word boundary to ROLE_MAX (hard cut only for a single huge word). */
export function clampRole(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim()
  if (t.length <= ROLE_MAX) return t
  const cut = t.slice(0, ROLE_MAX + 1)
  const sp = cut.lastIndexOf(' ')
  return (sp > 0 ? cut.slice(0, sp) : cut.slice(0, ROLE_MAX)).replace(/[\s,;:&-]+$/, '')
}
const SMALL = new Set(['a', 'an', 'and', 'or', 'of', 'the', 'to', 'for', 'in', 'on', 'my', 'with', 'at', 'by'])
const titleCase = (s: string): string => s.split(' ').map((w, i) => (i && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ')

/** Plugin id -> short role phrase, in priority order. */
const PLUGIN_ROLE: [string, string][] = [['google', 'Mail & calendar'], ['web', 'Web research'], ['code', 'Code helper'], ['files', 'File helper'], ['computer', 'Computer helper'], ['mac', 'Mac helper'], ['voice', 'Voice notes']]

function firstPhrase(instructions: string): string {
  for (const raw of instructions.split('\n')) {
    let l = raw.replace(/^[\s#>*\-\d.)]+/, '').replace(/[*_`]/g, '').trim()
    l = l.split(/(?<=[.!?:])\s/)[0].replace(/[.!?:]+$/, '')
    l = l
      .replace(/^(you are|you're|you will be|act as|i am|i'm)\s+/i, '')
      .replace(/^(your (job|role|task|goal|purpose) is( to)?|(your )?(job|task|goal):?)\s+/i, '')
      .replace(/^(an?\s+|the\s+)?(assistant|helper|bot|agent)\s+(that|who|which)\s+/i, '')
      .replace(/^(help|assist)\s+(me|the owner|users?)\s+(to\s+|with\s+)?/i, '')
      .replace(/^(please|to)\s+/i, '')
      .trim()
    if (l.length >= 3) return l
  }
  return ''
}
/** Deterministic role: first meaningful instruction line, else plugin capability, else the name. Never empty, <= ROLE_MAX. */
export function fallbackRole(name: string, instructions: string, plugins: string[] = []): string {
  const p = firstPhrase(instructions)
  if (p) return clampRole(titleCase(p))
  const hit = PLUGIN_ROLE.find(([id]) => plugins.includes(id))
  if (hit) return hit[1]
  return clampRole(name) || 'Helper'
}

const CAP_PLUGINS = ['google', 'mac', 'computer', 'code', 'files', 'web', 'voice']
const caps = (plugins: string[]): string[] => CAP_PLUGINS.filter((p) => plugins.includes(p))
const FP_TOKENS = 60
/** Compact "tok,tok|plugin,plugin" string of what the auto role was made from. */
export function roleFingerprint(name: string, instructions: string, plugins: string[]): string {
  const t = [...new Set(tokens(instructions.trim() ? instructions : name))].slice(0, FP_TOKENS).sort()
  return `${t.join(',')}|${caps(plugins).join(',')}`
}
/** True when there is no previous fingerprint, a capability plugin was added/removed, or the instruction token sets are < 0.6 similar. */
export function roleStale(prev: string | undefined, name: string, instructions: string, plugins: string[]): boolean {
  if (prev === undefined) return true
  const [pt = '', pc = ''] = prev.split('|'), [nt, nc] = roleFingerprint(name, instructions, plugins).split('|')
  if (pc !== nc) return true
  return jaccard(new Set(pt.split(',').filter(Boolean)), new Set(nt.split(',').filter(Boolean))) < 0.6
}

// ---- Badge ----
export const BADGES: { id: BadgeId; label: string; emoji: string; plugins: string[]; keywords: RegExp }[] = [
  { id: 'money', label: 'Money', emoji: '💰', plugins: [], keywords: /\b(invoices?|budgets?|bank(ing)?|money|financ\w*|expenses?|payments?|accounting|bookkeeping|taxes)\b/i },
  { id: 'meetings', label: 'Meetings', emoji: '🎙️', plugins: ['voice'], keywords: /\b(meetings?|minutes|transcripts?|standups?)\b/i },
  { id: 'imessage', label: 'iMessage', emoji: '💬', plugins: [], keywords: /\b(imessage|text messages?|sms|texts)\b/i },
  { id: 'mail', label: 'Mail', emoji: '✉️', plugins: ['google'], keywords: /\b(e-?mails?|inbox|gmail|newsletters?)\b/i },
  { id: 'calendar', label: 'Calendar', emoji: '📅', plugins: ['google'], keywords: /\b(calendar|schedul\w*|appointments?|agenda)\b/i },
  { id: 'research', label: 'Research', emoji: '🔎', plugins: ['web'], keywords: /\b(research\w*|web search|look ?up)\b/i },
  { id: 'code', label: 'Code', emoji: '💻', plugins: ['code'], keywords: /\b(code|coding|programming|developer|typescript|python|bugs?)\b/i },
  { id: 'files', label: 'Files', emoji: '📁', plugins: ['files'], keywords: /\b(files?|documents?|spreadsheets?|pdfs?)\b/i },
  { id: 'computer', label: 'Computer', emoji: '🖥️', plugins: ['computer', 'mac'], keywords: /\b(computer|terminal|shell)\b/i },
]
/** Every badge id plus the two overrides, as a z.enum-ready tuple. */
export const BADGE_CHOICES: ['none', 'auto', ...BadgeId[]] = ['none', 'auto', ...BADGES.map((b) => b.id)] as ['none', 'auto', ...BadgeId[]]
/**
 * Badge for a Bot. Override wins ('none' -> null); the main Bot gets none.
 * Otherwise three tiers, each scanned in BADGES order (money, meetings, imessage, mail, calendar, research, code, files, computer):
 * 1. a keyword in the name or role, 2. an enabled plugin that implies it, 3. a keyword in the instructions.
 */
export function badgeFor(bot: Pick<Agent, 'plugins' | 'badge' | 'name' | 'role' | 'instructions' | 'kind' | 'isMain'>): BadgeId | null {
  if (bot.badge === 'none') return null
  if (bot.badge) return bot.badge
  if (bot.isMain) return null
  const head = `${bot.name} ${bot.role ?? ''}`, plugins = bot.plugins ?? []
  return (
    BADGES.find((b) => b.keywords.test(head)) ??
    BADGES.find((b) => b.plugins.some((p) => plugins.includes(p))) ??
    BADGES.find((b) => b.keywords.test(bot.instructions))
  )?.id ?? null
}

// ---- Overlap + naming ----
const OVERLAP_MIN = 0.3
/** Cheap lexical prefilter: share of the description's key words found in a Bot (name/role count full, instructions 0.6). */
export function overlapCandidates(description: string, bots: Pick<Agent, 'id' | 'name' | 'role' | 'instructions' | 'kind'>[], limit = 3): { id: string; score: number }[] {
  const d = [...new Set(tokens(description))]
  if (!d.length) return []
  return bots
    .filter((b) => b.kind === 'bot')
    .map((b) => {
      const head = new Set(tokens(`${b.name} ${b.role ?? ''}`)), body = new Set(tokens(b.instructions.slice(0, 2000)))
      return { id: b.id, score: d.reduce((s, t) => s + (head.has(t) ? 1 : body.has(t) ? 0.6 : 0), 0) / d.length }
    })
    .filter((x) => x.score >= OVERLAP_MIN)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

const NAME_MAX = 20
/** Short Title-case name from the description's first key words, made unique against `taken` (case-insensitive) with a number. */
export function suggestNameFallback(description: string, taken: string[]): string {
  const ws = [...new Set(words(description).filter((w) => w.length > 2 && !STOP.has(w)))].slice(0, 2)
  let base = ''
  for (const w of ws) {
    const next = titleCase(`${base} ${w}`.trim())
    if (next.length <= NAME_MAX) base = next
  }
  base = base || titleCase(ws[0] ?? 'New bot').slice(0, NAME_MAX).trim() || 'New Bot'
  const used = new Set(taken.map((t) => t.trim().toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const sfx = ` ${n}`, cand = base.slice(0, NAME_MAX - sfx.length).trim() + sfx
    if (!used.has(cand.toLowerCase())) return cand
  }
}
