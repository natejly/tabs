import { CORE_PLUGIN } from '@boathouse/protocol'
import type { PackageInfo, PackageOrigin } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { appRows } from '../../apps.js'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { loadCatalog, parseRepo } from './catalog.js'
import { downloadZip } from './net.js'
import { cancel, install, installed, intact, readInstalled, register, remove, setOff, stage, type Installed } from './store.js'
import { fromFolder, LIMITS, PkgError, previewOf, unzip } from './validate.js'
import { rawCtx } from '../../rawctx.js'

const hex = z.string().regex(/^[0-9a-f]{64}$/, 'a SHA-256 is 64 hex characters')
const stageBody = z
  .object({ url: z.string().max(2000).optional(), catalogId: z.string().max(64).optional(), expectedSha256: hex.optional(), files: z.record(z.string()).optional(), name: z.string().max(200).optional() })
  .strict()
const guard = <T>(fn: () => T): T => { try { return fn() } catch (e) { throw e instanceof PkgError ? new HttpError(400, e.message) : e } }
const infoOf = (ctx: Ctx, r: Installed): PackageInfo => ({ origin: r.origin, sha256: r.sha256, installedAt: r.installedAt, signed: !!r.signature, ...(intact(ctx, r) ? {} : { needsReview: true }) })
const rowOf = (ctx: Ctx, id: string): Installed => installed(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such package') })()

/** Fetch (owner-triggered) and stage a package from its origin. */
async function stageOrigin(ctx: Ctx, origin: PackageOrigin, mustBe?: string, expectedSha256?: string) {
  let url = origin.value
  let expected = expectedSha256
  let from: 'catalog' | 'owner' = 'owner'
  if (origin.kind === 'catalog') {
    const e = (await loadCatalog(ctx, true))?.entries.find((x) => x.id === origin.value)
    if (!e) throw new HttpError(404, 'That plugin is not in the catalog any more. Refresh the catalog and try again.')
    url = e.url; expected = e.sha256; from = 'catalog'
  }
  const zip = await downloadZip(url)
  return stage(ctx, { files: guard(() => unzip(zip, true)), origin, expectedSha256: expected, expectedFrom: from, mustBe })
}

function routes(app: Hono, ctx: Ctx): void {
  app.get('/api/plugins/manage', (c) => c.json(appRows(ctx).map((r) => {
    const row = r.id.startsWith('pkg:') ? installed(ctx).get(r.id.slice(4)) : undefined
    return row ? { ...r, package: infoOf(ctx, row) } : r
  })))

  app.put('/api/plugins/:id/enabled', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const { enabled } = z.object({ enabled: z.boolean() }).parse(await c.req.json())
    const id = c.req.param('id')
    const m = ctx.plugins.get(id)
    if (!m) throw new HttpError(404, 'No such plugin')
    if (id === CORE_PLUGIN || id === 'packages') throw new HttpError(400, `${m.name} cannot be turned off`)
    if (m.partOfCore) throw new HttpError(400, `${m.name} is part of Core and cannot be turned off`)
    if (m.alwaysOn && !enabled) throw new HttpError(400, `${m.name} is always on and cannot be turned off`)
    setOff(ctx, id, !enabled)
    const row = id.startsWith('pkg:') ? installed(ctx).get(id.slice(4)) : undefined
    ctx.audit.log(enabled ? 'plugin_enabled' : 'plugin_disabled', undefined, { id, version: m.version, ...(row ? { sha256: row.sha256 } : {}) })
    return c.json({ ok: true })
  })

  // ---- catalog (declared before the :id routes) ----
  app.get('/api/pkgs/catalog', (c) => c.json({ repo: ctx.settings.get().pluginCatalog }))
  app.put('/api/pkgs/catalog', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const { repo } = z.object({ repo: z.string().max(300) }).parse(await c.req.json())
    if (repo.trim()) parseRepo(repo)
    rawCtx(ctx).settings.put({ pluginCatalog: repo.trim() }, 'owner')
    ctx.audit.log('pkg_catalog_set', undefined, { repo: repo.trim() })
    return c.json({ repo: repo.trim() })
  })
  app.get('/api/pkgs/catalog/entries', async (c) => c.json((await loadCatalog(ctx, c.req.query('refresh') === '1')) ?? { repo: '', entries: [], fetchedAt: 0 }))

  // ---- stage / install ----
  app.post('/api/pkgs/stage', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    if ((c.req.header('content-type') ?? '').startsWith('application/zip')) {
      if (Number(c.req.header('content-length') ?? 0) > LIMITS.zip) throw new HttpError(400, 'The zip is larger than 5 MB.')
      const buf = Buffer.from(await c.req.arrayBuffer())
      return c.json(stage(ctx, { files: guard(() => unzip(buf, true)), origin: { kind: 'local', value: (c.req.query('name') ?? 'zip').slice(0, 200) } }))
    }
    const b = stageBody.parse(await c.req.json())
    if (b.files) return c.json(stage(ctx, { files: guard(() => fromFolder(b.files!, true)), origin: { kind: 'local', value: (b.name ?? 'folder').slice(0, 200) } }))
    if (b.catalogId) return c.json(await stageOrigin(ctx, { kind: 'catalog', value: b.catalogId }))
    if (b.url) return c.json(await stageOrigin(ctx, { kind: 'url', value: b.url }, undefined, b.expectedSha256))
    throw new HttpError(400, 'Give a link, a catalog entry, a folder or a zip.')
  })
  app.post('/api/pkgs/stage/:token/install', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const { sha256 } = z.object({ sha256: z.string() }).parse(await c.req.json())
    const row = await install(ctx, c.req.param('token'), sha256)
    return c.json({ ...appRows(ctx).find((r) => r.id === `pkg:${row.id}`)!, package: infoOf(ctx, row) }, 201)
  })
  app.delete('/api/pkgs/stage/:token', (c) => denyNonOwner(c) ?? (cancel(ctx, c.req.param('token')), c.json({ ok: true })))

  // ---- one package ----
  app.get('/api/pkgs/:id', (c) => {
    const row = rowOf(ctx, c.req.param('id'))
    const disk = readInstalled(ctx, row.id)
    return c.json({ ...infoOf(ctx, row), version: row.version, preview: disk ? previewOf(disk) : null })
  })
  app.post('/api/pkgs/:id/check', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const row = rowOf(ctx, c.req.param('id'))
    if (row.origin.kind === 'local') throw new HttpError(400, 'This package was installed from your computer. Pick the folder or zip again to compare it.')
    return c.json(await stageOrigin(ctx, row.origin, row.id))
  })
  app.delete('/api/pkgs/:id', async (c) => { const no = denyNonOwner(c); if (no) return no; await remove(ctx, rowOf(ctx, c.req.param('id')).id); return c.json({ ok: true }) })
}

/** Declarative plugin packages (skills, remote MCP definitions, guide text; never code) and the Settings > Plugins manager. */
const packages: PluginManifest = {
  id: 'packages',
  name: 'Plugin packages',
  icon: 'plug',
  version: '1.0.0',
  description: 'Install declarative plugin packages',
  tools: [], hot: [], outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  collections: ['pkg_installed', 'pkg_staged'],
  routes,
  migrate: register,
}
export default packages
