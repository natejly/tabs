import fs from 'node:fs'
import type { Agent, BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { forgetItem } from '../core/ctxindex.js'
import { activeCrew, crews, crewsOf } from '../crew/store.js'
import { readRange, RANGE_PROPS, READ_LESS } from '../../tools/range.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { blobPath } from '../../uploads/blobs.js'
import { byExt, CODE_EXT, extOf, textKindOf } from '../../uploads/detect.js'
import { HttpError, uid } from '../../util.js'
import { searchHow } from '../../slots.js'
import { changeField, unavailable } from './change.js'
import { sweep, type Prepared } from './attach.js'
import { caps, diskFiles, MAX_TEXT, unread, type FileStore, type Seen } from './disk.js'
import { baseName, cleanRel, SHARED_PREFIX, type OwnerRef } from './paths.js'
import { searchFiles, searchHybrid, showHits } from './search.js'
import { dataTitle, MAX_OPS, versioned, type CollLike, type Op } from '../versioned.js'

export { MAX_TEXT }
const V = versioned<BotFile>({
  noun: 'file', items: 'files', vers: 'file_versions', body: 'text', title: 'name', titleOp: 'rename', idKey: 'fileId', maxBody: MAX_TEXT, readTool: 'file_read', extra: ['blobId', 'size', 'mediaType', 'pages', 'sheets'], onRemove: (ctx) => void sweep(ctx),
  beforeRestore: (ctx, id, version) => {
    const old = version === undefined ? undefined : versions(ctx).get(`${id}:${version}`) as { blobId?: string } | undefined, at = old?.blobId && blobPath(ctx.cfg.dataRoot, old.blobId)
    if (old?.blobId && !(at && fs.existsSync(at))) throw new HttpError(410, 'The original of that version is no longer stored, so it cannot be restored') // before the file that is there now makes way for it
    commitDraft(ctx, id)
  },
  derive: (f, from) => (f.blobId && (from?.kind || f.kind === 'other') ? { kind: from?.kind ?? byExt(f.name)?.fileKind ?? 'other' } : {}), // a saved original coming back, perhaps over a file that was too big to store
  // Files live in folders on disk (disk.ts), not in the Coll tables; those tables are what the migration reads.
  stores: { items: (ctx) => diskFiles(ctx) as unknown as CollLike<BotFile>, versions: (ctx) => diskFiles(ctx).versions as unknown as CollLike<object> },
})
export const files = (ctx: Ctx): FileStore => V.items(ctx) as unknown as FileStore
export const versions = V.versions, deleteFile = V.remove, fileRoutes = V.routes
/** Every write but an owner draft goes through here: an agent write first turns an uncommitted owner draft into its own version, so agent edits stay one version per write. */
export function writeFile(ctx: Ctx, f: BotFile, author: 'agent' | 'owner', label?: string): BotFile {
  if (author === 'agent' && f.version > 0) { const c = commitDraft(ctx, f.id); if (c) f = { ...f, version: c.version } }
  return V.write(ctx, f, author, label)
}
export const BAD_TYPE = 'Only text files (md, txt, csv, json) can be written here. Upload PDF, DOCX, XLSX or images from the Files panel.'
export const READ_ONLY = 'Binary files are read-only; create a text file instead.'
export const TOO_LONG = 'This file is too long to edit here. Open it from its folder in another app.'
export const TOO_LONG_TO_SAVE = 'This text is too long to save here (1 MB at most). Shorten it, or keep the rest in another file.'
export const refOf = (f: Pick<BotFile, 'agentId' | 'ownerKind'>): OwnerRef => ({ id: f.agentId, shared: !!f.ownerKind })

/** Delete for good: no trash, no history (a revoked source, a deleted Bot). */
export function purgeFile(ctx: Ctx, id: string): boolean {
  if (!diskFiles(ctx).purge(id)) return false
  sweep(ctx)
  ctx.hub.publish('canvas', { type: 'deleted', id })
  return true
}

export const FILES_GUIDE = `Files: real files in a folder of this Bot (md, txt, csv, json and source code), always yours to use.
- The "Files of this Bot" block lists them (path, size, version) and inlines the small ones; read others with file_read. Change one with file_edit and str_replace, not by recreating it. Also file_create, file_move, file_delete (restorable from Trash) and file_search.
- Files marked (crew) are shared with your crew: address them as "${SHARED_PREFIX}path" or by id. The rest are yours alone.
- Uploaded PDF, DOCX, XLSX and image files are read-only: file_read gives their extracted text (a spreadsheet as a markdown table of its first rows per sheet). For exact cell values or formulas, use code.
- Attachments the owner sent are stored with the chat: open them with attachment_read (image: true for diagrams, figures or scans) before asking for a re-upload.`

const kindOf = (name: string): BotFile['kind'] => textKindOf(name) ?? (CODE_EXT.has(extOf(name)) ? 'txt' : (() => { throw new Error(BAD_TYPE) })())
const textOk = (t: string) => {
  if (t.includes('\0')) throw new Error(BAD_TYPE)
  return t
}

/** Owner uploads and agent creates both land here. `name` may be a path ("notes/plan.md"). Throws Error with an owner-readable message. */
export function createFile(ctx: Ctx, agentId: string, name: string, text: string, author: 'agent' | 'owner', source?: string, ownerKind?: 'crew', extra: Partial<BotFile> = {}): BotFile {
  const rel = cleanRel(name)
  const kind = extra.kind ?? kindOf(baseName(rel))
  const store = files(ctx), ref = { id: agentId, shared: !!ownerKind }
  store.reconcile(ref, { author: author === 'agent' ? 'bot' : 'owner', ...(source ? { source } : {}) }) // a file already sitting at that path is adopted first, never overwritten
  if (store.count(ref) >= caps.files) throw new Error(`At most ${caps.files} files per ${ownerKind ? 'crew' : 'Bot'}`)
  if (store.byPath(ref, rel)) throw new Error(`"${rel}" already exists. Change it with file_edit, or pick another name.`)
  const now = Date.now()
  return writeFile(ctx, { id: uid(), agentId, name: baseName(rel), path: rel, kind, ...(ownerKind ? { ownerKind } : {}), version: 0, text: textOk(text), createdAt: now, updatedAt: now, ...(source ? { source } : {}), author: author === 'agent' ? 'bot' : 'owner', ...extra }, author)
}

/** `rel`, or `rel` with " (2)", " (3)"... before the extension when that path is taken: for callers that must not fail on a repeated title. */
export function freePath(ctx: Ctx, agentId: string, rel: string, ownerKind?: 'crew'): string {
  const ref = { id: agentId, shared: !!ownerKind }
  const clean = cleanRel(rel)
  for (let i = 2, p = clean; ; p = clean.replace(/(\.[^./]+)?$/, ` (${i++})$1`)) if (!files(ctx).byPath(ref, p)) return p
}

/** An upload landing on a Bot's Files. Text kinds go through versioned (a same-name upload is a new version); binary kinds bypass it: one row, no history. */
export function uploadFile(ctx: Ctx, agentId: string, p: Prepared, ownerKind?: 'crew', by: { author?: 'agent' | 'owner'; source?: string; delivered?: number; folder?: string; seen?: Seen } = {}): BotFile {
  const rel = cleanRel(by.folder ? `${by.folder}/${p.name}` : p.name)
  const ref = { id: agentId, shared: !!ownerKind }
  const old = files(ctx).byPath(ref, rel)
  const author = by.author ?? 'owner'
  const extra = { ...(by.source ? { source: by.source } : {}), ...(by.delivered ? { delivered: by.delivered } : {}) }
  if (old && (old.blobId || old.kind === 'other') && (p.d.kind === 'text' || p.d.kind === 'csv') && !p.blobId) files(ctx).del(old.id, by.source) // a text upload replaces a binary of the same name; to the Trash, as its copy in the folder may be the only one
  // Text too big for a text row arrives with its original in the blob store: it is kept like any binary (read-only, excerpt in `text`).
  if ((p.d.kind === 'text' || p.d.kind === 'csv') && !p.blobId) return old && !old.blobId && old.kind !== 'other' ? writeFile(ctx, { ...old, text: textOk(p.text), ...extra }, author) : createFile(ctx, agentId, rel, p.text, author, by.source, ownerKind, by.delivered ? { delivered: by.delivered } : {})
  if (!old && files(ctx).count(ref) >= caps.files) throw new Error(`At most ${caps.files} files per Bot`)
  const now = Date.now()
  const row = files(ctx).put({
    id: old?.id ?? uid(), agentId, name: baseName(rel), path: old?.path ?? rel, kind: p.d.fileKind, ...(ownerKind ? { ownerKind } : {}), version: (old?.version ?? 0) + 1, text: p.text, mediaType: p.d.mediaType,
    ...(p.blobId ? { blobId: p.blobId } : {}), size: p.size, ...(p.pages ? { pages: p.pages } : {}), ...(p.sheets ? { sheets: p.sheets } : {}),
    createdAt: old?.createdAt ?? now, updatedAt: now, author: old?.author ?? (author === 'agent' ? 'bot' : 'owner'), ...extra,
  }, by.seen)
  ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
  if (old) sweep(ctx)
  return row
}

const EDIT_KEY = (id: string) => `files.ownerEdit:${id}`
/** Bots whose next turn should hear that this file changed: its owner, or every member of a crew file. */
const readersOf = (ctx: Ctx, f: BotFile): string[] => (f.ownerKind ? crews(ctx).get(f.agentId)?.memberIds ?? [] : [f.agentId])

/** Drop cached context-index summaries and leave a one-line note for the next turn. */
export function noteOwnerEdit(ctx: Ctx, f: BotFile): void {
  const line = `The owner edited ${f.path ?? f.name} (now v${f.version}). Read it again before relying on an earlier copy.`
  for (const id of readersOf(ctx, f)) {
    forgetItem(ctx, id, 'file', f.id)
    let prev: { id: string; text: string }[] = []
    try { prev = JSON.parse(kvGet(ctx.db, EDIT_KEY(id)) ?? '[]') } catch { prev = [] }
    kvSet(ctx.db, EDIT_KEY(id), JSON.stringify([...prev.filter((x) => x.id !== f.id), { id: f.id, text: line }].slice(-12)))
  }
}

/** The pending owner-edit notes for this Bot, once. Empty after the first read. */
export function takeOwnerEdits(ctx: Ctx, agentId: string): string | undefined {
  const raw = kvGet(ctx.db, EDIT_KEY(agentId))
  if (!raw) return
  ctx.db.prepare('DELETE FROM settings WHERE key=?').run(EDIT_KEY(agentId))
  let rows: { text?: string }[] = []
  try { rows = JSON.parse(raw) } catch { return }
  const text = rows.map((r) => r.text).filter((t): t is string => !!t).join('\n')
  return text || undefined
}

/**
 * Owner save from the Viewer. Returns undefined when the base is stale.
 * A draft may also carry `baseRev` (the `updatedAt` the editor last saw): drafts don't bump the version, so a second device's draft shows up as a different `updatedAt`. Clients that omit it are not checked.
 * A draft rewrites the current text in place (same version, no version row); `commitDraft` later turns the session into one version.
 * The disk store records the hash and mtime of what it writes, so the folder watcher does not read a draft as an outside edit.
 */
export function saveFile(ctx: Ctx, f: BotFile, baseVersion: number, text: string, draft = false, baseRev?: number): BotFile | undefined {
  if (f.blobId || f.kind === 'other') throw new Error(READ_ONLY)
  files(ctx).reconcile(refOf(f)) // an edit made in an editor a moment ago counts: the base is stale then
  const cur = files(ctx).get(f.id)
  if (!cur || baseVersion !== cur.version) return undefined
  if (unread(cur)) throw new Error(TOO_LONG) // the editor was given no text, so what it saves is not the file
  if (draft && baseRev !== undefined && baseRev !== cur.updatedAt) return undefined
  if (draft && Buffer.byteLength(text) > MAX_TEXT) throw new Error(TOO_LONG_TO_SAVE) // a row that long reads as empty: every later save would be refused, a shorter one too
  if (draft) return cur.text === text ? cur : files(ctx).put({ ...cur, text: textOk(text), updatedAt: Math.max(Date.now(), cur.updatedAt + 1) })
  const next = writeFile(ctx, { ...cur, text: textOk(text) }, 'owner')
  noteOwnerEdit(ctx, next)
  return next
}

/** Make the owner's uncommitted draft its own owner version. Returns the new file, or undefined when the text matches the latest version. */
export function commitDraft(ctx: Ctx, id: string, label = 'manual'): BotFile | undefined {
  const cur = files(ctx).get(id)
  if (!cur || cur.blobId || cur.kind === 'other' || unread(cur)) return
  if (cur.version > 0 && versions(ctx).get(`${id}:${cur.version}`)?.text === cur.text) return
  const next = V.write(ctx, cur, 'owner', label)
  noteOwnerEdit(ctx, next)
  return next
}

/** Move a file to another Bot or crew (history comes along). `folder` is the destination folder, or '' for the top. */
export function transferFile(ctx: Ctx, id: string, to: OwnerRef, folder = ''): BotFile {
  const store = files(ctx)
  const f = store.get(id)
  if (!f) throw new Error('No such file')
  const name = baseName(f.path ?? f.name)
  const rel = cleanRel(folder ? `${folder.replace(/\/+$/, '')}/${name}` : name)
  const same = f.agentId === to.id && !!f.ownerKind === to.shared
  let next: BotFile
  if (same) {
    if ((f.path ?? f.name) === rel) return f
    next = store.move(id, rel)
  } else {
    if (store.count(to) >= caps.files) throw new Error(`At most ${caps.files} files per ${to.shared ? 'crew' : 'Bot'}`)
    if (store.taken(to, rel)) throw new Error(`"${rel}" already exists`) // said before it has left its owner
    const row: BotFile = { ...f, agentId: to.id }
    if (to.shared) row.ownerKind = 'crew'
    else delete row.ownerKind
    const moved = store.put(row)
    next = (moved.path ?? moved.name) === rel ? moved : store.move(moved.id, rel)
  }
  ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
  return next
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
export const bytes = (f: BotFile) => f.size ?? Buffer.byteLength(f.text)
export const fileMeta = ({ text, ...m }: BotFile) => ({ ...m, size: bytes({ ...m, text }) })
const what = (f: BotFile) => (f.blobId ? ` · ${f.kind}${f.pages ? `, ${f.pages} pages` : ''}${f.sheets?.length ? `, sheets: ${f.sheets.join(', ')}` : ''}` : f.kind === 'other' ? ' · binary' : '')
/** The path as listed; a crew file is marked "(crew)" and addressed with the @crew/ prefix (or its id). */
const shown = (f: BotFile) => f.path ?? f.name
const addressed = (f: BotFile) => `${f.ownerKind ? SHARED_PREFIX : ''}${shown(f)}`
const line = (f: BotFile) => `${f.id} · ${dataTitle(shown(f), 240)} · ${size(bytes(f))} · v${f.version}${what(f)}`

/** The files filesContext pastes in full: one shared budget (4 chars/token), the Bot's files first, then its crews', each smallest first. */
export function inlinedFiles(ctx: Ctx, agent: Agent, crewIds: string[] = []): BotFile[] {
  if (ctx.settings.contextFor(agent).contextIndex) return []
  let budget = ctx.settings.contextFor(agent).filesInlineTokens * 4
  return [files(ctx).list(agent.id), crewIds.flatMap((id) => files(ctx).list(id))].flatMap((fs) => fs.filter((f) => !f.source && f.kind !== 'image' && f.kind !== 'other').sort((a, b) => a.text.length - b.text.length).filter((f) => (budget -= f.text.length) >= 0))
}

/** One block: the list, then small clean files in full. Sourced files are listed but never inlined (reading them must taint). */
export function filesContext(ctx: Ctx, agent: Agent, crewIds: string[] = []): string | undefined {
  if (ctx.settings.contextFor(agent).contextIndex) return undefined // listed in the context index instead
  const own = files(ctx).meta(agent.id)
  const shared = crewIds.flatMap((id) => files(ctx).meta(id))
  if (!own.length && !shared.length) return undefined
  const inline = inlinedFiles(ctx, agent, crewIds)
  const shownIds = new Set(inline.map((f) => f.id))
  const all = [...own, ...shared]
  return [
    'Files of this Bot (id · path · size · version). Read with file_read, change with file_edit:',
    ...all.map((f) => `- ${line(f)}${f.ownerKind ? ' (crew)' : ''}${shownIds.has(f.id) ? '' : ' (not inlined)'}`),
    ...inline.map((f) => `\n=== ${dataTitle(shown(f), 240)} (${f.id}, v${f.version}${f.ownerKind ? ', crew' : ''}) ===\n${f.text}`),
  ].join('\n')
}

/** Files this turn may touch: the Bot's own plus those of every crew it is in. `active` is the crew new crew files go to (the thread's, else the Bot's home). */
export const scopeIds = (c: ToolCtx): { own: string; crews: string[]; active?: string } => ({ own: c.t.agent.id, crews: crewsOf(c.ctx, c.t.agent.id).map((x) => x.id), active: activeCrew(c.ctx, c.t.agent, c.t.tAgentId)?.id })
/** `agentId` holds a Bot id for Bot files and a crew id for crew files ('section' is the old spelling): match each only against its own kind of id. */
export const canTouch = (f: BotFile, s: { own: string; crews: string[] }) => (f.ownerKind ? s.crews.includes(f.agentId) : f.agentId === s.own)

/** The owner a tool path points into: `@crew/...` is the chat's crew (the one the thread belongs to, else your home crew; other crews' files by id), anything else the Bot. */
function ownerOf(c: ToolCtx, p: string): { ref: OwnerRef; rel: string } {
  const s = scopeIds(c)
  if (p.startsWith(SHARED_PREFIX)) {
    if (!s.active) throw new Error('This chat is not in a crew')
    return { ref: { id: s.active, shared: true }, rel: p.slice(SHARED_PREFIX.length) }
  }
  return { ref: { id: s.own, shared: false }, rel: p }
}
/** A file by `id` (as before) or by `path`. */
export const find = (c: ToolCtx, i: Record<string, unknown>): BotFile => {
  const s = scopeIds(c)
  // Whatever the Bot's shell wrote since the last look is the Bot's, with this turn's taint.
  const by = { author: 'bot' as const, ...([...c.turn.sources][0] ? { source: [...c.turn.sources][0] } : {}) }
  files(c.ctx).reconcile({ id: s.own, shared: false }, by)
  for (const id of s.crews) files(c.ctx).reconcile({ id, shared: true }, by)
  if (i.id !== undefined || i.path === undefined) {
    const f = files(c.ctx).get(str(i.id, 'id'))
    if (!f || !canTouch(f, scopeIds(c))) throw new Error(`No such file with id "${str(i.id, 'id')}". Ids from memory can be stale, or this may be a canvas: try canvas_read, or file_list to find the file.`)
    return f
  }
  const { ref, rel } = ownerOf(c, str(i.path, 'path'))
  const f = files(c.ctx).byPath(ref, rel)
  if (!f) throw new Error(`No such file "${i.path}"`)
  return f
}
export const card = (c: ToolCtx, f: BotFile) => c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'artifact', type: 'file', id: f.id, title: f.name, version: f.version }, c.t.author)
export const taint = (c: ToolCtx, source?: string) => { if (source) (c.turn.tainted = true, c.turn.sources.add(source)) }

/** Present-time lookup (no ToolCtx): a file by id or path among this Bot's and its crews' files. */
function peek(ctx: Ctx, agent: Agent, i: Record<string, unknown>, pathKey = 'path'): BotFile | undefined {
  const crews = crewsOf(ctx, agent.id).map((x) => x.id)
  if (typeof i.id === 'string') { const f = files(ctx).get(i.id); return f && canTouch(f, { own: agent.id, crews }) ? f : undefined }
  const p = String(i[pathKey] ?? '')
  try {
    if (p.startsWith(SHARED_PREFIX)) return crews.map((id) => files(ctx).byPath({ id, shared: true }, cleanRel(p.slice(SHARED_PREFIX.length)))).find(Boolean)
    return files(ctx).byPath({ id: agent.id, shared: false }, cleanRel(p))
  } catch { return undefined }
}
const nameOf = (i: Record<string, unknown>) => String(i.path ?? i.name ?? i.id ?? '')
/** The id (or path) names one of this Bot's canvases (models pass canvas ids to file tools): its id, else undefined. By collection name, so files does not import the canvas plugin. */
function canvasOf(ctx: Ctx, agentId: string, i: Record<string, unknown>): string | undefined {
  const id = typeof i.id === 'string' ? i.id : typeof i.path === 'string' ? i.path : undefined
  if (!id) return undefined
  try { return ctx.store<{ agentId: string }>('canvases').get(id)?.agentId === agentId ? id : undefined } catch { return undefined } // canvas plugin not loaded
}

export const fileTools: ToolDef[] = [
  {
    name: 'file_list',
    readOnly: true,
    description: 'List this Bot\'s files (and the crew\'s): id, path, size, version. Optional folder to list only what is inside it.',
    properties: { folder: S('Folder path, e.g. notes (default: everything)') },
    required: [],
    summary: () => 'List files',
    async run(i, c) {
      const s = scopeIds(c)
      const folder = typeof i.folder === 'string' && i.folder.trim() ? i.folder.trim().replace(/\/+$/, '') : undefined
      const rows = [...files(c.ctx).meta(s.own).filter((f) => !f.ownerKind), ...s.crews.flatMap((id) => files(c.ctx).meta(id).filter((f) => f.ownerKind))]
      const keep = folder ? rows.filter((f) => shown(f).toLowerCase().startsWith(`${folder.toLowerCase()}/`)) : rows
      const more = [{ id: s.own, shared: false }, ...s.crews.map((id) => ({ id, shared: true }))].reduce((n, r) => n + diskFiles(c.ctx).leftOut(r), 0)
      return [...(keep.length ? keep.map((f) => `${line(f)}${f.ownerKind ? ' (crew)' : ''}`) : ['No files.']), ...(more ? [`${more} more files are in the folder but not listed (at most ${caps.files}): use the shell for those, or delete some.`] : [])].join('\n')
    },
  },
  {
    name: 'file_read',
    readOnly: true,
    noCut: READ_LESS,
    description: 'Read a file by path or id: version number, then text. from/to (1-based lines) or heading read part.',
    properties: { path: S('Path, e.g. notes/plan.md (@crew/... if shared)'), id: S('Id (instead of path)'), ...RANGE_PROPS },
    required: [],
    summary: (i) => `Read file ${i.path ?? i.id}`,
    async run(i, c) {
      const f = find(c, i)
      taint(c, f.source)
      if (f.kind === 'image' || f.kind === 'other') return `version ${f.version}\n(${f.kind === 'image' ? 'image' : 'binary file'}: no text to read)`
      if (unread(f)) throw new Error(`"${f.path}" is ${f.size} bytes: over the ${MAX_TEXT / 1_048_576} MiB limit (or unreadable) for file_read, so it has no text here. Read it with python_run or the shell.`)
      const r = readRange(f.text, i)
      return `version ${f.version}${r.note ? ` (${r.note})` : ''}\n${r.body}`
    },
  },
  {
    name: 'file_create',
    description: 'Create a text file (md, txt, csv, json, code) in this Bot\'s files, or shared with its crew (scope "crew"). Path may include folders ("notes/plan.md"), made as needed. Returns its id.',
    properties: { path: S('File path with extension, e.g. notes/plan.md'), name: S('File name with extension (same as path)'), text: S('Full text'), scope: { type: 'string', enum: ['bot', 'crew'], description: 'bot (default) or crew (shared with the crew)' } },
    required: ['text'],
    summary: (i) => `Create file "${i.path ?? i.name}"`,
    async present(_ctx, i) {
      return { title: `Create ${nameOf(i)}?`, fields: [...(i.scope === 'crew' ? [{ label: 'Shared with', value: 'Your crew' }] : []), changeField('', String(i.text ?? ''))] }
    },
    async run(i, c) {
      const wanted = str(i.path ?? i.name, 'path')
      const crewPath = wanted.startsWith(SHARED_PREFIX)
      const shared = i.scope === 'crew' || i.scope === 'section' || crewPath // 'section' is the old name
      const sec = shared ? scopeIds(c).active : undefined
      if (shared && !sec) throw new Error('This chat is not in a crew')
      const f = createFile(c.ctx, sec ?? c.t.agent.id, crewPath ? wanted.slice(SHARED_PREFIX.length) : wanted, str(i.text, 'text'), 'agent', [...c.turn.sources][0], sec ? 'crew' : undefined)
      card(c, f)
      return `Created file ${f.id} (version 1)`
    },
  },
  {
    name: 'file_edit',
    description: `Edit a file, atomic, up to ${MAX_OPS} ops: {"op":"str_replace","old","new"}, {"op":"rename","name"}, {"op":"replace_all","text"}. Stale baseVersion: only unique str_replace.`,
    properties: {
      path: S('File path (@crew/... for a shared file)'),
      id: S('File id (instead of path)'),
      baseVersion: { type: 'number' },
      ops: V.opsParam(),
    },
    required: ['baseVersion', 'ops'],
    summary: (i) => `Edit file ${i.path ?? i.id}`,
    async present(ctx, i, o) {
      const f = peek(ctx, o.agent, i)
      if (!f) return unavailable('file', nameOf(i), 'no such file')
      try {
        const out = V.edit(f, i.baseVersion, i.ops as Op[])
        return { title: `Edit ${shown(f)}?`, fields: [...(out.title !== f.name ? [{ label: 'New name', value: out.title }] : []), changeField(f.text, out.body)] }
      } catch (e) { return unavailable('file', nameOf(i), e instanceof Error ? e.message : 'invalid edit') }
    },
    async run(i, c) {
      const f = find(c, i)
      if (f.blobId || f.kind === 'other') throw new Error(READ_ONLY)
      const out = V.edit(f, i.baseVersion, i.ops as Op[])
      const kind = out.title === f.name ? f.kind : kindOf(out.title)
      textOk(out.body)
      const source = [...c.turn.sources][0] ?? f.source
      const next = writeFile(c.ctx, { ...f, text: out.body, name: out.title, kind, ...(source ? { source } : {}) }, 'agent')
      card(c, next)
      return `Edited file ${next.id} (version ${next.version})`
    },
  },
  {
    name: 'file_move',
    description: 'Move or rename a file inside this Bot\'s files (or inside the crew\'s). `to` is the new path; folders are made as needed.',
    properties: { from: S('Current path'), to: S('New path') },
    required: ['from', 'to'],
    summary: (i) => `Move ${i.from} to ${i.to}`,
    async present(_ctx, i) {
      return { title: `Move ${String(i.from)}?`, fields: [{ label: 'From', value: String(i.from) }, { label: 'To', value: String(i.to) }] }
    },
    async run(i, c) {
      const f = find(c, { path: str(i.from, 'from') })
      const dest = str(i.to, 'to')
      if (dest.startsWith(SHARED_PREFIX) !== !!f.ownerKind) throw new Error('A file stays either in your files or in the crew\'s')
      const next = files(c.ctx).move(f.id, f.ownerKind ? dest.replace(SHARED_PREFIX, '') : dest)
      c.ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
      return `Moved to ${addressed(next)}`
    },
  },
  {
    name: 'file_delete',
    description: 'Delete a file. It goes to the Trash, where the owner can restore it for 30 days. For a canvas use canvas_delete.',
    properties: { path: S('File path'), id: S('File id (instead of path)') },
    required: [],
    summary: (i) => `Delete file ${i.path ?? i.id}`,
    async present(ctx, i, o) {
      const f = peek(ctx, o.agent, i)
      return { title: `Delete ${f ? shown(f) : nameOf(i)}?`, summary: 'It goes to the Trash for 30 days.', ...(f ? { fields: [{ label: 'Size', value: size(bytes(f)) }] } : { warning: canvasOf(ctx, o.agent.id, i) ? 'That is a canvas, not a file: the Bot should use canvas_delete.' : 'No file found with that name.' }) }
    },
    async run(i, c) {
      const cv = canvasOf(c.ctx, c.t.agent.id, i)
      if (cv && !files(c.ctx).get(cv)) throw new Error(`"${cv}" is a canvas, not a file. Delete it with canvas_delete {"id":"${cv}"}; it goes to the Trash for 30 days.`)
      const f = find(c, i)
      deleteFile(c.ctx, f.id)
      return `Deleted ${addressed(f)} (in the Trash for 30 days)`
    },
  },
  {
    name: 'file_search',
    readOnly: true,
    description: 'Search this Bot\'s files (and the crew\'s, and uploaded PDF/DOCX/XLSX text) by words. Returns `[n] path:line: snippet (id …)` citations. exact: true matches literally.',
    describe: (ctx) => `Search this Bot's files (and the crew's, and uploaded PDF/DOCX/XLSX text) ${searchHow(ctx)}. Returns \`[n] path:line: snippet (id …)\` citations. exact: true matches literally.`,
    properties: { q: S('What to find'), folder: S('Only search inside this folder'), exact: { type: 'boolean', description: 'true for a literal match, e.g. an id' } },
    required: ['q'],
    summary: (i) => `Search files for "${String(i.q ?? '').slice(0, 40)}"`,
    async present(_ctx, i) {
      return { title: `Search your files for "${String(i.q ?? '').slice(0, 60)}"?`, ...(i.folder ? { fields: [{ label: 'Folder', value: String(i.folder) }] } : {}) }
    },
    async run(i, c) {
      const s = scopeIds(c)
      const owners = [{ id: s.own, shared: false }, ...s.crews.map((id) => ({ id, shared: true }))], q = str(i.q, 'q'), folder = typeof i.folder === 'string' && i.folder.trim() ? i.folder : undefined
      const found = i.exact === true ? undefined : await searchHybrid(c.ctx, owners, q, folder)
      const hits = found?.length ? found : await searchFiles(c.ctx, owners, q, folder)
      for (const h of hits) taint(c, h.source)
      return showHits(hits)
    },
  },
]

/** Boot, once: Bots that existed before this plugin get it. */
export function migrateFiles(ctx: Ctx): void {
  if (kvGet(ctx.db, 'files.migrated')) return
  for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('files')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'files'] })
  kvSet(ctx.db, 'files.migrated', '1')
}
