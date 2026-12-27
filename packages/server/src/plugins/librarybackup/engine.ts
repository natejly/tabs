import crypto from 'node:crypto'
import type { BotFile, Canvas, LibraryDocument } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { blobSize, readBlob, stageBuffer, discardStaged } from '../../uploads/blobs.js'
import { textKindOf } from '../../uploads/detect.js'
import { canvases, writeVersion } from '../canvas/tools.js'
import { crews } from '../crew/store.js'
import { prepareStaged, serial } from '../files/attach.js'
import { diskFiles } from '../files/disk.js'
import { isBotReadable, storeLibraryUpload } from '../files/libupload.js'
import { baseName, dirName, readFileSafe, type OwnerRef } from '../files/paths.js'
import { createFile, files, freePath, uploadFile, writeFile } from '../files/tools.js'
import { uid } from '../../util.js'
import { DriveError, type Drive } from './drive.js'

export const sha256 = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')
export const ROOT_NAME = 'Tabs Backup'
export const REMOVED = '_removed'
export const MANIFEST = 'manifest.json'
const PROP = { root: 'tabsBackup', scope: 'tabsScope', manifest: 'tabsManifest' } as const

// ---- what gets backed up ----

export type ScopeKind = 'bot' | 'crew'
export interface Scope { key: string; kind: ScopeKind; id: string; name: string }
export const scopeKey = (kind: ScopeKind, id: string) => `${kind}:${id}`
export const parseScope = (key: string): { kind: ScopeKind; id: string } | undefined => {
  const m = /^(bot|crew):([A-Za-z0-9_-]{1,80})$/.exec(key)
  return m ? { kind: m[1] as ScopeKind, id: m[2]! } : undefined
}

export interface Entry {
  id: string; type: 'file' | 'canvas' | 'doc'
  /** Where it sits in the scope's Drive folder. */
  path: string
  /** Files: the Library path to restore to. */
  libPath?: string
  title: string
  /** An upload kept as an original (PDF, image...), not a text file on disk. */
  blob?: boolean
  hash: string; size: number; modified: number; driveId: string
  /** Canvas sidecar: title, id, format, state. */
  meta?: { path: string; hash: string; driveId: string }
}
export interface Manifest {
  v: 1; scope: string; kind: ScopeKind; ownerId: string; name: string; updatedAt: number
  folderId: string; manifestId?: string
  /** Something changed since manifest.json was last written to Drive. */
  dirty?: boolean
  folders: Record<string, string>
  items: Record<string, Entry>
  removed: (Entry & { removedAt: number })[]
}
const MAX_REMOVED = 1000

interface Local {
  id: string; type: Entry['type']; path: string; libPath?: string; title: string; blob?: boolean; mime: string; modified: number
  read(): Buffer | undefined
  meta?: { path: string; read(): Buffer }
}

const MIME: Record<string, string> = { md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', tsx: 'text/plain', pdf: 'application/pdf' }
const mimeOf = (name: string, given?: string) => given ?? MIME[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? (textKindOf(name) ? 'text/plain' : 'application/octet-stream')
/** A title as a Drive file name: no slashes (they are our folder separator here) and not too long. */
const safe = (t: string) => t.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Untitled'

const isDiskText = (f: BotFile) => !f.blobId && f.kind !== 'other'
/** One file is held whole while it is sent, so a bigger one is reported instead of read. */
const HELD_MAX = 1024 * 1_048_576, FOLDER_MAX = 200 * 1_048_576
const tooBig = (n: number, max: number) => new Error(`This file is ${(n / 1_048_576).toFixed(0)} MB; the Library backup copies files up to ${max / 1_048_576} MB. Keep a copy of it yourself.`)
/** The bytes as the Library holds them: the file on disk, else the stored original. */
export function fileBytes(ctx: Ctx, f: BotFile): Buffer | undefined {
  const stored = f.blobId ? blobSize(ctx.cfg.dataRoot, f.blobId) ?? 0 : 0
  if (stored > HELD_MAX) throw tooBig(stored, HELD_MAX)
  if (f.blobId) return diskFiles(ctx).freshBytes(f.id) ?? readBlob(ctx.cfg.dataRoot, f.blobId)
  const at = diskFiles(ctx).locate(f.id)?.file
  if (at && (f.size ?? 0) > FOLDER_MAX) throw tooBig(f.size!, FOLDER_MAX)
  return at ? readFileSafe(at, FOLDER_MAX) : undefined
}

const canvasState = (ctx: Ctx, id: string): Record<string, unknown> => (ctx.store<{ id: string; state: Record<string, unknown> }>('canvas_state').get(id)?.state ?? {})
/** Stable fields only (no version or updatedAt), so restoring a canvas does not by itself make the next backup upload it again. */
export const sidecarOf = (ctx: Ctx, c: Canvas): Buffer => Buffer.from(JSON.stringify({ v: 1, id: c.id, title: c.title, format: c.format ?? 'html', ...(c.pinned ? { pinned: true } : {}), createdAt: c.createdAt, state: canvasState(ctx, c.id) }, null, 1))
export interface Sidecar { v: 1; id: string; title: string; format: 'html' | 'tsx'; pinned?: boolean; createdAt: number; state: Record<string, unknown> }

export function scopeItems(ctx: Ctx, s: Scope): Local[] {
  const shared = s.kind === 'crew'
  try { files(ctx).reconcile({ id: s.id, shared }) } catch { /* no folder yet */ }
  const out: Local[] = files(ctx).meta(s.id).filter((f) => !!f.ownerKind === shared).map((f) => {
    const p = f.path ?? f.name
    return { id: f.id, type: 'file' as const, path: p, libPath: p, title: f.name, ...(isDiskText(f) ? {} : { blob: true }), mime: mimeOf(f.name, f.mediaType), modified: f.updatedAt, read: () => fileBytes(ctx, f) }
  })
  if (shared) return out
  for (const c of canvases(ctx).list(s.id)) {
    const base = `_canvases/${safe(c.title)} (${c.id})`
    out.push({ id: c.id, type: 'canvas', path: `${base}.${c.format === 'tsx' ? 'tsx' : 'html'}`, title: c.title, mime: c.format === 'tsx' ? 'text/plain' : 'text/html', modified: c.updatedAt, read: () => Buffer.from(c.html, 'utf8'), meta: { path: `${base}.canvas.json`, read: () => sidecarOf(ctx, c) } })
  }
  // Legacy documents the migration could not move belong to no Bot: they travel with the main Bot.
  if (ctx.agents.get(s.id)?.isMain) for (const d of ctx.store<LibraryDocument>('documents').list()) {
    const ext = d.format === 'html' ? 'html' : 'md'
    out.push({ id: d.id, type: 'doc', path: `_documents/${safe(d.title)} (${d.id}).${ext}`, title: d.title, mime: MIME[ext]!, modified: d.updatedAt, read: () => Buffer.from(d.content, 'utf8') })
  }
  return out
}

/** Every Bot the owner picked (null: all), plus each crew with at least one of them when crews are on. */
export function scopesFor(ctx: Ctx, bots: string[] | null, withCrews: boolean): Scope[] {
  const picked = ctx.agents.list().filter((a) => !bots || bots.includes(a.id))
  const ids = new Set(picked.map((a) => a.id))
  const out: Scope[] = picked.map((a) => ({ key: scopeKey('bot', a.id), kind: 'bot', id: a.id, name: a.name }))
  if (withCrews) for (const c of crews(ctx).list()) if (!bots || c.memberIds.some((m) => ids.has(m))) out.push({ key: scopeKey('crew', c.id), kind: 'crew', id: c.id, name: `Crew - ${c.name}` })
  return out
}

// ---- backup ----

export interface Tally { uploaded: number; skipped: number; failed: number; removed: number; errors: { scope: string; path: string; error: string }[] }
export const tally = (): Tally => ({ uploaded: 0, skipped: 0, failed: 0, removed: 0, errors: [] })
const fail = (t: Tally, scope: string, p: string, e: unknown) => { t.failed++; if (t.errors.length < 20) t.errors.push({ scope, path: p, error: (e as Error).message.slice(0, 300) }) }
/** Sign-in, permission, offline and rate-limit errors (and token refusals) stop the run: every later call would fail the same way. The next run resumes. */
export const fatal = (e: unknown) => !(e instanceof DriveError) || e.fatal
const is404 = (e: unknown) => e instanceof DriveError && e.status === 404

export interface Store { load(scope: string): Manifest | undefined; save(m: Manifest): void }

/** The backup's root folder: the one we remember, else the one Drive has tagged as ours, else a new one. */
export async function ensureRoot(d: Drive, known: string | undefined): Promise<string> {
  if (known) { const f = await d.get(known); if (f && !f.trashed) return f.id }
  const found = (await d.byProp(PROP.root, '1')).find((f) => !f.trashed)
  return found?.id ?? (await d.folder(ROOT_NAME, 'root', { [PROP.root]: '1' })).id
}

async function readRemoteManifest(d: Drive, folderId: string): Promise<Manifest | undefined> {
  const f = (await d.byProp(PROP.manifest, '1', folderId))[0]
  if (!f) return undefined
  try { const m = JSON.parse((await d.download(f.id)).toString('utf8')) as Manifest; return m?.v === 1 && m.items ? { ...m, folderId, manifestId: f.id, folders: m.folders ?? {}, removed: m.removed ?? [] } : undefined } catch { return undefined }
}

/** The scope's folder and manifest: the remembered ones when the folder is still there; else what Drive holds (a new install), else fresh. */
async function openScope(d: Drive, rootId: string, s: Scope, local: Manifest | undefined): Promise<Manifest> {
  if (local) { const f = await d.get(local.folderId); if (f && !f.trashed) { if (f.name !== s.name) await d.update(f.id, { name: s.name }); return { ...local, name: s.name } } }
  const found = (await d.byProp(PROP.scope, s.key, rootId)).find((f) => !f.trashed)
  if (found) { const m = await readRemoteManifest(d, found.id); if (m) return { ...m, name: s.name, dirty: true } }
  const folderId = found?.id ?? (await d.folder(s.name, rootId, { [PROP.scope]: s.key })).id
  return { v: 1, scope: s.key, kind: s.kind, ownerId: s.id, name: s.name, updatedAt: Date.now(), folderId, folders: {}, items: {}, removed: [], dirty: true }
}

async function folderFor(d: Drive, m: Manifest, rel: string, save: () => void): Promise<string> {
  if (!rel) return m.folderId
  const hit = m.folders[rel]
  if (hit) return hit
  const parent = await folderFor(d, m, dirName(rel), save)
  const f = await d.folder(baseName(rel), parent)
  m.folders[rel] = f.id
  save()
  return f.id
}
/** A folder someone deleted in Drive: forget it and everything under it, so the next try makes it again. */
const forgetFolders = (m: Manifest, rel: string) => { for (const k of Object.keys(m.folders)) if (k === rel || k.startsWith(`${rel}/`)) delete m.folders[k] }

/** Put `bytes` at `path`: a new file, or the existing `driveId` updated (and moved when the path changed). Returns the Drive id. */
async function put(d: Drive, m: Manifest, save: () => void, o: { path: string; mime: string; bytes?: Buffer; driveId?: string; oldPath?: string; fresh: () => Buffer }): Promise<string> {
  const dir = dirName(o.path), name = baseName(o.path)
  for (let attempt = 0; ; attempt++) {
    const parent = await folderFor(d, m, dir, save)
    try {
      if (o.driveId) {
        const moved = o.oldPath !== undefined && o.oldPath !== o.path
        let removeParents: string[] | undefined
        if (moved && dirName(o.oldPath!) !== dir) removeParents = (await d.get(o.driveId))?.parents?.filter((p) => p !== parent)
        try { return (await d.update(o.driveId, { ...(moved ? { name } : {}), ...(o.bytes ? { bytes: o.bytes, mime: o.mime } : {}), ...(removeParents ? { addParent: parent, removeParents } : {}) })).id }
        catch (e) { if (!is404(e)) throw e; o = { ...o, driveId: undefined, bytes: o.bytes ?? o.fresh() } } // deleted in Drive: upload it again
      }
      return (await d.create(name, parent, o.mime, o.bytes ?? o.fresh())).id
    } catch (e) {
      if (!is404(e) || attempt > 0 || !dir) throw e
      forgetFolders(m, dir) // the parent folder was deleted in Drive
    }
  }
}

/** One scope, incrementally: changed or new items go up, unchanged ones are skipped, ones gone from the Library move to _removed. */
export async function backupScope(d: Drive, rootId: string, s: Scope, items: Local[], store: Store, t: Tally, signal?: AbortSignal): Promise<void> {
  const m = await openScope(d, rootId, s, store.load(s.key))
  const save = () => store.save(m)
  save()
  const seen = new Set<string>()
  for (const it of items) {
    if (signal?.aborted) return
    seen.add(it.id)
    const old = m.items[it.id]
    let bytes: Buffer | undefined, meta: Buffer | undefined
    try {
      bytes = it.read()
      if (!bytes) throw new Error('Local copy is missing or unreadable')
      meta = it.meta?.read()
    } catch (e) { fail(t, s.name, it.path, e); continue }
    const hash = sha256(bytes), metaHash = meta && sha256(meta)
    const same = old && old.hash === hash && old.path === it.path
    const metaSame = !it.meta || (old?.meta && old.meta.hash === metaHash && old.meta.path === it.meta.path)
    if (same && metaSame) {
      if (old.modified !== it.modified || old.title !== it.title) { m.items[it.id] = { ...old, modified: it.modified, title: it.title }; m.dirty = true; save() }
      t.skipped++
      continue
    }
    try {
      const driveId = same ? old.driveId : await put(d, m, save, { path: it.path, mime: it.mime, ...(old?.hash === hash ? {} : { bytes }), driveId: old?.driveId, oldPath: old?.path, fresh: () => bytes! })
      // Saved now, before the sidecar: if the sidecar fails, the next run uploads only the sidecar.
      const base: Entry = { id: it.id, type: it.type, path: it.path, ...(it.libPath ? { libPath: it.libPath } : {}), title: it.title, ...(it.blob ? { blob: true } : {}), hash, size: bytes.length, modified: it.modified, driveId, ...(old?.meta ? { meta: old.meta } : {}) }
      m.items[it.id] = base; m.dirty = true; save()
      if (it.meta && meta && !metaSame) {
        const metaId = await put(d, m, save, { path: it.meta.path, mime: 'application/json', ...(old?.meta?.hash === metaHash ? {} : { bytes: meta }), driveId: old?.meta?.driveId, oldPath: old?.meta?.path, fresh: () => meta! })
        m.items[it.id] = { ...base, meta: { path: it.meta.path, hash: metaHash!, driveId: metaId } }; save()
      }
      t.uploaded++
    } catch (e) {
      if (fatal(e)) throw e
      fail(t, s.name, it.path, e)
    }
  }
  for (const [id, e] of Object.entries(m.items)) {
    if (seen.has(id) || signal?.aborted) continue
    try {
      const dest = await folderFor(d, m, REMOVED, save)
      for (const fid of [e.driveId, e.meta?.driveId]) {
        if (!fid) continue
        const cur = await d.get(fid)
        if (cur && !cur.trashed && !cur.parents?.includes(dest)) await d.update(fid, { addParent: dest, removeParents: cur.parents ?? [] })
      }
      delete m.items[id]
      m.removed = [...m.removed, { ...e, removedAt: Date.now() }].slice(-MAX_REMOVED)
      m.dirty = true; save()
      t.removed++
    } catch (err) {
      if (fatal(err)) throw err
      fail(t, s.name, e.path, err)
    }
  }
  if (!m.dirty || signal?.aborted) return
  try {
    const { dirty: _d, ...out } = { ...m, updatedAt: Date.now() }
    const body = Buffer.from(JSON.stringify(out, null, 1))
    let id = m.manifestId
    if (id) { try { await d.update(id, { bytes: body, mime: 'application/json' }) } catch (e) { if (!is404(e)) throw e; id = undefined } }
    // One PATCH replaces the whole file, so Drive never holds half a manifest. Tagged so a new install can find it.
    m.manifestId = id ?? (await d.create(MANIFEST, m.folderId, 'application/json', body, { [PROP.manifest]: '1' })).id
    m.dirty = false; m.updatedAt = out.updatedAt; save()
  } catch (e) {
    if (fatal(e)) throw e
    fail(t, s.name, MANIFEST, e) // stays dirty: the next run writes it again
  }
}

// ---- restore ----

export type Outcome = 'restored' | 'unchanged' | 'copy' | 'failed'
export interface RestoreResult { restored: number; unchanged: number; copies: number; failed: number; items: { path: string; outcome: Outcome; as?: string; error?: string }[] }

const suffixed = (rel: string) => rel.replace(/(\.[^./]+)?$/, ' (restored)$1')

async function writeBinary(ctx: Ctx, ref: OwnerRef, rel: string, bytes: Buffer): Promise<BotFile> {
  const staged = await stageBuffer(ctx.cfg.dataRoot, bytes)
  const ownerKind = ref.shared ? ('crew' as const) : undefined
  const folder = dirName(rel) || undefined, name = baseName(rel)
  try {
    return await serial(async () => isBotReadable(name)
      ? uploadFile(ctx, ref.id, await prepareStaged(ctx, ref.id, name, staged), ownerKind, folder ? { folder } : {})
      : storeLibraryUpload(ctx, ref.id, name, staged, ownerKind, folder))
  } finally { discardStaged(staged) }
}

/** A file back into the Library. A newer local edit is never overwritten: the backup lands beside it as "name (restored).ext". */
async function restoreFile(ctx: Ctx, ref: OwnerRef, e: Entry, bytes: Buffer): Promise<{ outcome: Outcome; as?: string }> {
  const rel = e.libPath ?? e.path
  const ownerKind = ref.shared ? ('crew' as const) : undefined
  const byId = files(ctx).get(e.id)
  const cur = byId && byId.agentId === ref.id && !!byId.ownerKind === ref.shared ? byId : files(ctx).byPath(ref, rel)
  if (cur) {
    const have = fileBytes(ctx, cur)
    if (have && sha256(have) === e.hash) return { outcome: 'unchanged' }
    if (!have || cur.updatedAt > e.modified || (!!cur.blobId !== !!e.blob)) {
      const prev = files(ctx).byPath(ref, suffixed(cur.path ?? cur.name)) // an earlier restore already put this copy here
      const prevBytes = prev && fileBytes(ctx, prev)
      if (prevBytes && sha256(prevBytes) === e.hash) return { outcome: 'unchanged' }
      const as = freePath(ctx, ref.id, suffixed(cur.path ?? cur.name), ownerKind)
      if (e.blob) await writeBinary(ctx, ref, as, bytes)
      else createFile(ctx, ref.id, as, bytes.toString('utf8'), 'owner', undefined, ownerKind)
      return { outcome: 'copy', as }
    }
    // The local copy is older than the backup: a new version, so the old one stays in its history.
    if (e.blob) await writeBinary(ctx, ref, cur.path ?? cur.name, bytes)
    else writeFile(ctx, { ...cur, text: bytes.toString('utf8') }, 'owner')
    return { outcome: 'restored' }
  }
  if (e.blob) { await writeBinary(ctx, ref, rel, bytes); return { outcome: 'restored' } }
  const idFree = !byId && !files(ctx).trash(ref).some((x) => x.id === e.id) // keeping the id keeps the next backup from re-uploading it
  createFile(ctx, ref.id, rel, bytes.toString('utf8'), 'owner', undefined, ownerKind, idFree ? { id: e.id } : {})
  return { outcome: 'restored' }
}

function restoreCanvas(ctx: Ctx, agentId: string, e: Entry, bytes: Buffer, side: Sidecar | undefined): { outcome: Outcome; as?: string } {
  const html = bytes.toString('utf8')
  const title = side?.title ?? e.title
  const format = side?.format ?? (e.path.endsWith('.tsx') ? 'tsx' : 'html')
  const states = ctx.store<{ id: string; agentId: string; state: Record<string, unknown> }>('canvas_state')
  const putState = (id: string) => { if (side && Object.keys(side.state ?? {}).length) states.put({ id, agentId: id, state: side.state }) }
  const cur = canvases(ctx).get(e.id)
  const now = Date.now()
  const fresh = (id: string, t: string) => writeVersion(ctx, { id, agentId, title: t, version: 0, html, format, createdAt: side?.createdAt ?? now, updatedAt: now, ...(side?.pinned ? { pinned: true } : {}) }, 'owner')
  if (!cur) { fresh(e.id, title); putState(e.id); return { outcome: 'restored' } }
  const sameState = JSON.stringify(canvasState(ctx, cur.id)) === JSON.stringify(side?.state ?? {})
  if (cur.agentId === agentId && cur.html === html && cur.title === title && (cur.format ?? 'html') === format && sameState) return { outcome: 'unchanged' }
  if (cur.agentId !== agentId || cur.updatedAt > e.modified) {
    const id = uid()
    const t = `${title} (restored)`
    fresh(id, t); putState(id)
    return { outcome: 'copy', as: t }
  }
  writeVersion(ctx, { ...cur, html, title, format }, 'owner', 'restore')
  putState(cur.id)
  return { outcome: 'restored' }
}

function restoreDoc(ctx: Ctx, e: Entry, bytes: Buffer): { outcome: Outcome; as?: string } {
  const docs = ctx.store<LibraryDocument>('documents')
  const content = bytes.toString('utf8'), format = e.path.endsWith('.html') ? 'html' as const : 'markdown' as const
  const cur = docs.get(e.id)
  if (cur?.content === content) return { outcome: 'unchanged' }
  const now = Date.now()
  if (cur) { const id = uid(); docs.put({ id, title: `${e.title} (restored)`, format, content, createdAt: now, updatedAt: now }); return { outcome: 'copy', as: `${e.title} (restored)` } }
  docs.put({ id: e.id, title: e.title, format, content, createdAt: now, updatedAt: now })
  return { outcome: 'restored' }
}

/** Restore `entries` of a scope into `into` (a Bot, or a crew for a crew scope). Each item is checked against its hash before anything is written. */
export async function restoreEntries(ctx: Ctx, d: Drive, kind: ScopeKind, into: string, entries: Entry[]): Promise<RestoreResult> {
  const r: RestoreResult = { restored: 0, unchanged: 0, copies: 0, failed: 0, items: [] }
  const ref: OwnerRef = { id: into, shared: kind === 'crew' }
  for (const e of entries) {
    try {
      const bytes = await d.download(e.driveId)
      if (sha256(bytes) !== e.hash) throw new Error('Backup copy does not match its recorded hash')
      let side: Sidecar | undefined
      if (e.type === 'canvas' && e.meta) {
        const raw = await d.download(e.meta.driveId)
        if (sha256(raw) !== e.meta.hash) throw new Error('Backup canvas details do not match their recorded hash')
        side = JSON.parse(raw.toString('utf8')) as Sidecar
      }
      const o = e.type === 'file' ? await restoreFile(ctx, ref, e, bytes) : e.type === 'canvas' ? restoreCanvas(ctx, into, e, bytes, side) : restoreDoc(ctx, e, bytes)
      r[o.outcome === 'copy' ? 'copies' : o.outcome === 'restored' ? 'restored' : 'unchanged']++
      r.items.push({ path: e.path, outcome: o.outcome, ...(o.as ? { as: o.as } : {}) })
    } catch (err) {
      if (err instanceof DriveError && err.fatal) throw err
      r.failed++
      r.items.push({ path: e.path, outcome: 'failed', error: (err as Error).message.slice(0, 300) })
    }
  }
  return r
}

/** Every scope in the Drive backup with its manifest (what a new install restores from). */
export async function remoteScopes(d: Drive, rootId: string): Promise<Manifest[]> {
  const out: Manifest[] = []
  for (const f of await d.children(rootId)) {
    const key = f.appProperties?.[PROP.scope]
    if (!key || !parseScope(key)) continue
    const m = await readRemoteManifest(d, f.id)
    if (m) out.push(m)
  }
  return out
}

export const MANIFEST_PROP = PROP.manifest
