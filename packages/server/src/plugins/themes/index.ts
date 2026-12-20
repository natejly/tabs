import fs from 'node:fs'
import { z } from 'zod'
import { setCustomThemes, slugFromName, themeCssBlocked, toHex, THEME_FILE_VERSION, type CustomTheme } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { S, type ToolDef } from '../../tools/types.js'
import { HttpError } from '../../util.js'
import { libraryBytes, resolveLibraryFile } from '../files/export.js'
import type { PluginManifest } from '../types.js'
import { THEME_ID, IMAGE_MIME, clearCurrent, imageOf, listThemes, materialize, pickAll, readCurrent, readThemeText, writeCurrent, writeThemeFile } from './envtheme.js'
import { afterRemoval, fetchExtension, installCollection, searchThemes, SORTS, type Fetcher, type Sort } from './openvsx.js'

const realFetch: Fetcher = (url) => fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json', 'user-agent': 'Tabs' } })
/** Tests swap this for a fake; nothing else ever reaches the network. */
export const net = { fetch: realFetch }

type Look = { theme: string; themeLight: string; themeDark: string }
const look = (ctx: Ctx): Look & { customThemes: CustomTheme[] } => { const s = ctx.settings.get(); return { theme: s.theme, themeLight: s.themeLight, themeDark: s.themeDark, customThemes: s.customThemes ?? [] } }

/**
 * Publish a theme from this computer (the `tabs theme set <file>` path and the Bot's restyle tool): write the file, make it the environment default,
 * add it to the owner's custom themes and pick it, which switches every connected client once through the settings stream.
 */
export function publishAndApply(ctx: Ctx, id: string, text: string, image: Buffer | null | undefined, now = Date.now()): { ids: string[] } {
  writeThemeFile(ctx.cfg.dataRoot, id, text, image)
  return applyPublished(ctx, id, now)
}
export function applyPublished(ctx: Ctx, id: string, now = Date.now()): { ids: string[] } {
  const root = ctx.cfg.dataRoot
  const text = readThemeText(root, id)
  if (text === null) throw new HttpError(404, `No theme "${id}" in the themes folder`)
  const s = look(ctx)
  const m = materialize(s.customThemes, id, text, { image: !!imageOf(root, id), at: now, follow: true })
  if ('error' in m) throw new HttpError(400, m.error)
  writeCurrent(root, id, now)
  ctx.settings.put({ customThemes: m.list, ...pickAll(s, m.list, m.mine) }, 'owner')
  return { ids: m.mine.map((t) => t.id) }
}

const body = z.object({ id: z.string().regex(THEME_ID) }).strict()
const publish = z.object({ id: z.string().regex(THEME_ID), text: z.string().max(260_000), imageBase64: z.string().max(23_000_000).optional(), set: z.boolean().optional() }).strict()
const add = z.object({ follow: z.boolean(), pick: z.boolean().optional() }).strict()
const inst = z.object({ ext: z.string().max(170) }).strict()

const ROLE = /^[a-zA-Z0-9]{1,32}$/
/** The theme file the restyle tool writes, from the model's few inputs. Everything is validated again by parseThemeImport when written. */
export function restyleFile(i: Record<string, unknown>): { id: string; text: string } {
  const name = typeof i.name === 'string' ? i.name.trim().slice(0, 48) : ''
  if (!name) throw new Error('"name" is required')
  const appearance = i.appearance
  if (appearance !== 'light' && appearance !== 'dark') throw new Error('"appearance" must be "light" or "dark"')
  const canvas = toHex(i.canvas), accent = toHex(i.accent)
  if (!canvas || !accent) throw new Error('"canvas" and "accent" must be colours such as #14161b')
  const colors: Record<string, string> = {}
  if (i.colors && typeof i.colors === 'object' && !Array.isArray(i.colors)) {
    for (const [k, v] of Object.entries(i.colors as Record<string, unknown>).slice(0, 40)) {
      if (!ROLE.test(k)) throw new Error(`"${k}" is not a colour role`)
      const h = toHex(v)
      if (!h) throw new Error(`The colour for ${k} must be a literal colour`)
      colors[k] = h
    }
  }
  const css = typeof i.css === 'string' && i.css.trim() ? i.css : undefined
  if (css) { const why = themeCssBlocked(css); if (why) throw new Error(why) }
  const id = slugFromName(name).slice(0, 48)
  if (!THEME_ID.test(id)) throw new Error('Pick a name with letters or digits')
  return { id, text: JSON.stringify({ version: THEME_FILE_VERSION, name, appearance, canvas, accent, colors, ...(css ? { css } : {}) }, null, 2) }
}

const restyle: ToolDef = {
  name: 'restyle_app',
  description: "Change how the owner's Tabs app looks: publishes a theme (a name, light or dark, a canvas and an accent colour, optional colour roles, CSS and a background image from your Library) and switches every connected window to it, once. The owner approves first, and any later edit they make themselves wins. Colour roles: bg, surface, surface2, surfaceHover, border, borderStrong, text, text2, text3, accent, accentHover, accentFg, ok, warn, bad, info, codeBg.",
  properties: {
    name: S('Theme name, up to 48 characters'),
    appearance: { type: 'string', enum: ['light', 'dark'], description: 'Whether it is a light or a dark theme' },
    canvas: S('Background colour, such as #14161b; the surfaces and text are derived from it'),
    accent: S('Accent colour, such as #7aa7ff'),
    colors: { type: 'object', description: 'Optional colour roles that replace the derived ones', additionalProperties: { type: 'string' } },
    css: S('Optional CSS that applies only with this theme (no @import, image-set() or url() except data: and #id)'),
    image: S('Optional Library file (id, path or name) to use as a background image: JPEG, PNG or WebP up to 16 MB, exposed as --theme-background-image'),
  },
  required: ['name', 'appearance', 'canvas', 'accent'],
  surface: () => 'host_write', // writes into the server's data folder and the owner's settings: always a card
  gateWhenTainted: true,
  summary: (i) => `Restyle the app: ${String(i.name ?? 'a new theme')}`,
  detail: (i) => [`name: ${String(i.name)}`, `appearance: ${String(i.appearance)}`, `canvas: ${String(i.canvas)}`, `accent: ${String(i.accent)}`, i.colors ? `colors: ${JSON.stringify(i.colors)}` : '', i.css ? `css:\n${String(i.css).slice(0, 2000)}` : '', i.image ? `image: ${String(i.image)}` : ''].filter(Boolean).join('\n'),
  async present(_ctx, i) {
    return { title: `Restyle Tabs as "${String(i.name ?? '')}"?`, fields: [{ label: 'Look', value: `${String(i.appearance)}, canvas ${String(i.canvas)}, accent ${String(i.accent)}` }, ...(i.colors ? [{ label: 'Colour roles', value: Object.keys(i.colors as object).join(', ').slice(0, 300) }] : []), ...(i.css ? [{ label: 'Custom CSS', value: String(i.css).slice(0, 600) }] : []), ...(i.image ? [{ label: 'Background image', value: String(i.image) }] : []), { label: 'Effect', value: 'Every open window switches to it once. You can pick another theme in Settings > Appearance at any time.' }] }
  },
  async run(i, c) {
    const { id, text } = restyleFile(i)
    let image: Buffer | undefined
    if (typeof i.image === 'string' && i.image.trim()) image = libraryBytes(c.ctx, resolveLibraryFile(c, i.image.trim()))
    publishAndApply(c.ctx, id, text, image ?? null)
    c.ctx.audit.log('restyle_app', c.t.agent.id, { theme: id, image: !!image, authorizedBy: c.authorizedBy })
    return `Published "${String(i.name)}" and switched the app to it. The owner can pick another theme in Settings > Appearance; their own edits are never overwritten.`
  },
}

/** Community themes (Open VSX) and the environment themes folder, with the `tabs theme` command's routes. Owner only. */
const themes: PluginManifest = {
  id: 'themes',
  name: 'Restyle the app',
  icon: 'sparkles',
  version: '1.0.0',
  description: 'Let a Bot publish a theme and switch your windows to it (you approve each one). Community themes and the themes folder are always in Settings > Appearance.',
  tools: [restyle],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  suggestable: false,
  listed: true,
  halt: () => 0,
  guide: 'restyle_app changes the look of the owner\'s app: only use it when they ask for a new look. It asks them first.',
  routes(app, ctx) {
    const root = ctx.cfg.dataRoot
    app.get('/api/themes/environment', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json({ current: readCurrent(root), themes: listThemes(root) }) })
    app.put('/api/themes/environment', async (c) => { // tabs theme set <id>
      const no = denyNonOwner(c); if (no) return no
      const b = body.safeParse(await c.req.json().catch(() => null)); if (!b.success) throw new HttpError(400, 'Send { id }')
      return c.json({ current: readCurrent(root), ...applyPublished(ctx, b.data.id) })
    })
    app.delete('/api/themes/environment', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json({ cleared: clearCurrent(root) }) }) // tabs theme clear: the copies stay
    app.post('/api/themes/environment/publish', async (c) => { // tabs theme set <file>
      const no = denyNonOwner(c); if (no) return no
      const b = publish.safeParse(await c.req.json().catch(() => null)); if (!b.success) throw new HttpError(400, 'Send { id, text, imageBase64?, set? }')
      try { writeThemeFile(root, b.data.id, b.data.text, b.data.imageBase64 ? Buffer.from(b.data.imageBase64, 'base64') : undefined) } catch (e) { throw new HttpError(400, (e as Error).message) }
      return c.json(b.data.set === false ? { ids: [] } : applyPublished(ctx, b.data.id))
    })
    app.post('/api/themes/environment/:id/add', async (c) => { // follow it, or Duplicate it into a copy that is the owner's own
      const no = denyNonOwner(c); if (no) return no
      const id = c.req.param('id')
      const b = add.safeParse(await c.req.json().catch(() => null)); if (!b.success) throw new HttpError(400, 'Send { follow, pick? }')
      const text = THEME_ID.test(id) ? readThemeText(root, id) : null
      if (text === null) throw new HttpError(404, 'No such theme in the themes folder')
      const s = look(ctx)
      const m = materialize(s.customThemes, id, text, { image: !!imageOf(root, id), at: Date.now(), follow: b.data.follow })
      if ('error' in m) throw new HttpError(400, m.error)
      ctx.settings.put({ customThemes: m.list, ...(b.data.pick ? pickAll(s, m.list, m.mine) : {}) }, 'owner')
      return c.json({ ids: m.mine.map((t) => t.id) })
    })
    app.get('/api/themes/environment/:id/background', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const img = imageOf(root, c.req.param('id'))
      if (!img) throw new HttpError(404, 'No background image')
      return new Response(fs.readFileSync(img.file), { headers: { 'content-type': IMAGE_MIME[img.type], 'cache-control': 'private, max-age=60' } })
    })
    app.get('/api/themes/openvsx/search', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const sort = c.req.query('sort') as Sort | undefined
      try { return c.json(await searchThemes(net.fetch, { q: c.req.query('q') ?? '', sort: sort && sort in SORTS ? sort : 'downloads', offset: Number(c.req.query('offset')) || 0 })) } catch (e) { throw new HttpError(503, `Could not reach Open VSX: ${(e as Error).message}`) }
    })
    app.post('/api/themes/openvsx/install', async (c) => { // install or update every variant of one extension
      const no = denyNonOwner(c); if (no) return no
      const b = inst.safeParse(await c.req.json().catch(() => null)); if (!b.success) throw new HttpError(400, 'Send { ext: "publisher.name" }')
      let got
      try { got = await fetchExtension(net.fetch, b.data.ext) } catch (e) { throw new HttpError(503, (e as Error).message) }
      const s = look(ctx)
      const r = installCollection(s.customThemes, got)
      if ('error' in r) throw new HttpError(409, r.error)
      const gone = new Set(s.customThemes.filter((x) => !r.list.some((y) => y.id === x.id)).map((x) => x.id))
      const undo = afterRemoval(s, gone)
      setCustomThemes(r.list)
      ctx.settings.put({ customThemes: r.list, ...undo }, 'owner')
      return c.json({ version: got.version, ids: r.added.map((t) => t.id), skipped: got.skipped })
    })
  },
}
export default themes
