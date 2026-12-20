import fs from 'node:fs'
import path from 'node:path'
import { CUSTOM_THEME_LIMIT, THEME_FILE_MAX_BYTES, freeThemeId, parseThemeImport, pickThemePatch, setCustomThemes, type CustomTheme } from '@boathouse/protocol'

// Environment themes: T3 Code publishes themes from a folder on the server (`themes/<id>.json`, an optional background image of the same base name)
// and `t3 theme set <id>` makes one the default. Here the folder is `<data root>/themes`, and "set" writes the theme into the owner's custom themes
// (source.kind 'env') and picks it, so every connected client switches once through the normal settings stream; later manual edits win.

export const THEME_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/
export const IMAGE_MAX = 16 * 1024 * 1024
export type ImageType = 'jpeg' | 'png' | 'webp'
const IMAGE_EXT: Record<ImageType, string[]> = { jpeg: ['.jpg', '.jpeg'], png: ['.png'], webp: ['.webp'] }
export const IMAGE_MIME: Record<ImageType, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

export interface Published { id: string; name: string; base: 'light' | 'dark'; image?: ImageType; error?: string }
export interface Current { id: string; setAt: number }

export const themesDir = (root: string): string => path.join(root, 'themes')
const currentFile = (root: string): string => path.join(root, 'environment-theme.json')

/** The image type by its first bytes (the file name is not trusted). */
export function sniffImage(b: Buffer): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

/** The background image next to a theme file: a JPEG, PNG or WebP of the same base name, up to 16 MB. */
export function imageOf(root: string, id: string): { file: string; type: ImageType; size: number } | null {
  if (!THEME_ID.test(id)) return null
  for (const [type, exts] of Object.entries(IMAGE_EXT) as [ImageType, string[]][]) {
    for (const ext of exts) {
      const file = path.join(themesDir(root), id + ext)
      try {
        const st = fs.statSync(file)
        if (!st.isFile() || st.size > IMAGE_MAX || st.size < 12) continue
        const fd = fs.openSync(file, 'r')
        try { const head = Buffer.alloc(12); fs.readSync(fd, head, 0, 12, 0); if (sniffImage(head) === type) return { file, type, size: st.size } } finally { fs.closeSync(fd) }
      } catch { /* not there */ }
    }
  }
  return null
}

export function readThemeText(root: string, id: string): string | null {
  if (!THEME_ID.test(id)) return null
  const file = path.join(themesDir(root), `${id}.json`)
  try { const st = fs.statSync(file); return st.isFile() && st.size <= THEME_FILE_MAX_BYTES ? fs.readFileSync(file, 'utf8') : null } catch { return null }
}

/** Every theme file in the folder; one that does not parse is listed with its error so the owner can fix it. */
export function listThemes(root: string): Published[] {
  let names: string[] = []
  try { names = fs.readdirSync(themesDir(root)) } catch { return [] }
  const out: Published[] = []
  for (const n of names.sort()) {
    if (!n.endsWith('.json')) continue
    const id = n.slice(0, -5)
    if (!THEME_ID.test(id)) continue
    const text = readThemeText(root, id)
    const image = imageOf(root, id)?.type
    const r = text === null ? ({ error: `That file is over ${THEME_FILE_MAX_BYTES / 1024} KB` } as const) : parseThemeImport(text, id)
    if ('error' in r) out.push({ id, name: id, base: 'dark', error: r.error })
    else out.push({ id, name: r.themes[0]!.label, base: r.themes[0]!.base, ...(image ? { image } : {}) })
  }
  return out
}

export function readCurrent(root: string): Current | null {
  try { const c = JSON.parse(fs.readFileSync(currentFile(root), 'utf8')) as Current; return THEME_ID.test(c.id) && Number.isFinite(c.setAt) ? { id: c.id, setAt: c.setAt } : null } catch { return null }
}
export function writeCurrent(root: string, id: string, now = Date.now()): Current {
  const c = { id, setAt: now }
  fs.writeFileSync(currentFile(root), JSON.stringify(c), { mode: 0o600 })
  return c
}
export const clearCurrent = (root: string): boolean => { try { fs.rmSync(currentFile(root)); return true } catch { return false } }

/** Publish a theme file (and its image; `null` removes the old one, undefined leaves it). Throws a plain message when the file is not a theme. */
export function writeThemeFile(root: string, id: string, text: string, image?: Buffer | null): void {
  if (!THEME_ID.test(id)) throw new Error('A theme id is lowercase letters, digits, - and _ (at most 48 characters)')
  const r = parseThemeImport(text, id)
  if ('error' in r) throw new Error(r.error)
  let type: ImageType | null = null
  if (image) {
    if (image.length > IMAGE_MAX) throw new Error('A background image is at most 16 MB')
    type = sniffImage(image)
    if (!type) throw new Error('A background image must be a JPEG, PNG or WebP')
  }
  const dir = themesDir(root)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(dir, `${id}.json`), text, { mode: 0o600 })
  if (image !== undefined) {
    for (const exts of Object.values(IMAGE_EXT)) for (const e of exts) fs.rmSync(path.join(dir, id + e), { force: true })
    if (image && type) fs.writeFileSync(path.join(dir, id + IMAGE_EXT[type][0]!), image, { mode: 0o600 })
  }
}

export type Materialized = { list: CustomTheme[]; mine: CustomTheme[] } | { error: string }
const slug = (id: string): string => id.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/**
 * The owner's custom themes with this published theme added (or refreshed, when an earlier copy still carries its source).
 * A copy the owner edited or duplicated has no source and is never overwritten: the new one gets another id. `follow: false` is Duplicate: no source at all.
 */
export function materialize(list: readonly CustomTheme[], id: string, text: string, o: { image: boolean; at: number; follow: boolean }): Materialized {
  const r = parseThemeImport(text, id)
  if ('error' in r) return { error: r.error }
  const next = [...list]
  const mine: CustomTheme[] = []
  r.themes.forEach((t, i) => {
    const want = o.follow ? `custom-env-${slug(id)}${i ? `-${t.base}` : ''}` : ''
    const at = want ? next.findIndex((c) => c.id === want) : -1
    const ours = at >= 0 && next[at]!.source?.kind === 'env' && next[at]!.source!.id === id
    const base: CustomTheme = { ...t, id: want || freeThemeId(t.label, next.map((c) => c.id)) }
    if (at >= 0 && !ours) base.id = freeThemeId(`env-${slug(id)}`, next.map((c) => c.id))
    if (o.follow) base.source = { kind: 'env', id, at: o.at, ...(o.image ? { image: true } : {}) }
    const clash = (n: string): boolean => next.some((c, j) => c.id !== base.id && c.label.trim().toLowerCase() === n.trim().toLowerCase() && !(at >= 0 && j === at))
    if (clash(base.label)) base.label = `${base.label} (${id})`.slice(0, 48)
    if (at >= 0 && ours) next[at] = base
    else next.push(base)
    mine.push(base)
  })
  return next.length > CUSTOM_THEME_LIMIT ? { error: `You can keep ${CUSTOM_THEME_LIMIT} custom themes` } : { list: next, mine }
}

/** The settings patch that makes these themes show: each becomes its half's pick; a single theme also switches the mode to itself. */
export function pickAll(s: { theme: string; themeLight: string; themeDark: string }, list: readonly CustomTheme[], mine: readonly CustomTheme[]): Partial<{ theme: string; themeLight: string; themeDark: string }> {
  setCustomThemes(list) // pickThemePatch reads each theme's base from the registered list
  let cur = { ...s }
  let patch: Record<string, string> = {}
  for (const m of mine) { const p = pickThemePatch(cur, m.id); cur = { ...cur, ...p }; patch = { ...patch, ...p } }
  if (mine.length === 1) patch.theme = mine[0]!.id
  return patch
}
