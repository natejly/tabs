import { createHash } from 'node:crypto'
import path from 'node:path'
import { jsonForScript } from '@boathouse/protocol/scriptjson'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { kitSource, renderHtmlPng, tsxPage, withRenderCsp } from '../../uploads/sandboxRender.js'
import { HttpError } from '../../util.js'
import { createThumbs } from '../files/thumb.js'
import { renderHtml } from '../genui/htmlpreview.js'
import { compiledFor } from './compile.js'
import { canvases, versions } from './tools.js'

// A picture of a canvas for clients that must not run it (the phone). The page is drawn offline on this computer.
export const PICTURE_MAX_H = 2400
export type PictureRenderer = (html: string, o: { width: number; dark: boolean }) => Promise<Buffer | undefined>

/** A headless browser follows the content's height; without one, the sandboxed helper draws one screen. Undefined = no renderer. */
const draw: PictureRenderer = async (html, o) => {
  try {
    return Buffer.from((await renderHtml(withRenderCsp(html), { ...o, viewport: 120, maxHeight: PICTURE_MAX_H, scale: 2 })).png, 'base64')
  } catch { return renderHtmlPng(html, { width: o.width, height: 844, wait: 600 }) }
}
let renderer = draw
/** Tests only: stand in for the real renderer (no argument puts it back). */
export const setPictureRenderer = (r: PictureRenderer = draw): void => { renderer = r }

const caches = new CtxWeakMap<Map<string, ReturnType<typeof createThumbs>>>()
/** Cached on disk and drawn at most two at a time, as thumbnails are; one cache per size and scheme. */
function cache(ctx: Ctx, width: number, dark: boolean) {
  let all = caches.get(ctx)
  if (!all) caches.set(ctx, all = new Map())
  const k = `${width}${dark ? 'd' : 'l'}`
  let c = all.get(k)
  if (!c) all.set(k, c = createThumbs({ dir: path.join(ctx.cfg.dataRoot, 'pictures'), cap: 100 * 1024 * 1024, render: async (s) => { const png = await renderer(s.page!, { width, dark }); return png && { bytes: png, type: 'image/png' } } }))
  return c
}

export function pictureRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/canvases/:id/picture', async (c) => {
    const cv = canvases(ctx).get(c.req.param('id'))
    if (!cv) throw new HttpError(404, 'No such canvas')
    const version = Number(c.req.query('v') ?? cv.version)
    const at = version === cv.version ? cv : versions(ctx).get(`${cv.id}:${version}`) as { html: string; format?: string } | undefined
    if (!at) throw new HttpError(404, 'No such version')
    const width = Math.min(1200, Math.max(240, Math.round(Number(c.req.query('width')) || 390)))
    const dark = c.req.query('theme') === 'dark'
    // A tsx page shows what the owner last set it to, so the picture is keyed by that too.
    const state = at.format === 'tsx' ? ctx.store<{ id: string; state: Record<string, unknown> }>('canvas_state').get(cv.id)?.state ?? {} : {}
    const set = createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 8)
    const out = await cache(ctx, width, dark).get(`${cv.id}-${version}-${set}-${width}${dark ? 'd' : 'l'}`, () => {
      if (at.format !== 'tsx') return { name: 'page.html', page: at.html }
      const kit = kitSource()
      if (!kit) return
      // `cv-export` makes the kit draw at once with this state, without waiting for a host to answer.
      try { return { name: 'page.html', page: tsxPage(compiledFor(cv.id, version, at.html), kit).replace('<script id="cv-js"', () => `<script id="cv-export" type="application/json">${jsonForScript({ state })}</script><script id="cv-js"`) } } catch { return }
    })
    if (!out) throw new HttpError(404, 'No picture')
    return new Response(new Uint8Array(out.bytes), { headers: { 'content-type': out.type, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' } })
  })
}
