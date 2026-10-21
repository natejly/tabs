import type { Agent, BotFile } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { sectionFor } from '../sections/store.js'
import { readRange, RANGE_PROPS } from '../../tools/range.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { CODE_EXT, extOf, textKindOf } from '../../uploads/detect.js'
import { uid } from '../../util.js'
import { sweep, type Prepared } from './attach.js'
import { caps, diskFiles, MAX_TEXT, type FileStore } from './disk.js'
import { baseName, cleanRel, SHARED_PREFIX, type OwnerRef } from './paths.js'
import { searchFiles, showHits } from './search.js'
import { dataTitle, MAX_OPS, versioned, type CollLike, type Op } from '../versioned.js'

export { MAX_TEXT }
const V = versioned<BotFile>({
  noun: 'file', items: 'files', vers: 'file_versions', body: 'text', title: 'name', titleOp: 'rename', idKey: 'fileId', maxBody: MAX_TEXT, readTool: 'file_read', onRemove: (ctx) => void sweep(ctx),
  // Files live in folders on disk (disk.ts), not in the Coll tables; those tables are what the migration reads.
  stores: { items: (ctx) => diskFiles(ctx) as unknown as CollLike<BotFile>, versions: (ctx) => diskFiles(ctx).versions as unknown as CollLike<object> },
})
export const files = (ctx: Ctx): FileStore => V.items(ctx) as unknown as FileStore
export const versions = V.versions, deleteFile = V.remove, writeFile = V.write, fileRoutes = V.routes
export const BAD_TYPE = 'Only text files (md, txt, csv, json) can be written here. Upload PDF, DOCX, XLSX or images from the Files panel.'
export const READ_ONLY = 'Binary files are read-only; create a text file instead.'
export const refOf = (f: Pick<BotFile, 'agentId' | 'ownerKind'>): OwnerRef => ({ id: f.agentId, shared: f.ownerKind === 'section' })

/** Delete for good: no trash, no history (a revoked source, a deleted Bot). */
export function purgeFile(ctx: Ctx, id: string): boolean {
  if (!diskFiles(ctx).purge(id)) return false
  sweep(ctx)
  ctx.hub.publish('canvas', { type: 'deleted', id })
  return true
}

export const FILES_GUIDE = `Files: real files in a folder of this Bot (md, txt, csv, json and source code), always yours to use. The same folder is /home/box/files (~/files in file paths) in your computer, so shell and code see what the file tools see.
- The "Files of this Bot" block lists them (path, size, version) and inlines the small ones. Read others with file_read {path, from?, to?} (line numbers).
- Change a file with file_edit and str_replace, not by recreating it. Make new ones with file_create {path, text}; folders are made as needed ("notes/plan.md"). Move with file_move {from, to}, remove with file_delete {path} (the owner can restore it from Trash). Find text with file_search {q, folder?}.
- Files marked (section) are shared with your crew: address them as "${SHARED_PREFIX}path" or by id. Everything else is yours alone. Section files are not in your computer: use the file tools for them.
- PDF, DOCX, XLSX and image files the owner uploaded are read-only: file_read gives their extracted text (a spreadsheet as a markdown table of its first rows per sheet). For exact cell values or formulas, use code on the file in your box.`

const kindOf = (name: string): BotFile['kind'] => textKindOf(name) ?? (CODE_EXT.has(extOf(name)) ? 'txt' : (() => { throw new Error(BAD_TYPE) })())
const textOk = (t: string) => {
  if (t.includes('\0')) throw new Error(BAD_TYPE)
  return t
}

/** Owner uploads and agent creates both land here. `name` may be a path ("notes/plan.md"). Throws Error with an owner-readable message. */
export function createFile(ctx: Ctx, agentId: string, name: string, text: string, author: 'agent' | 'owner', source?: string, ownerKind?: 'section', extra: Partial<BotFile> = {}): BotFile {
  const rel = cleanRel(name)
  const kind = extra.kind ?? kindOf(baseName(rel))
  const store = files(ctx), ref = { id: agentId, shared: !!ownerKind }
  store.reconcile(ref, { author: author === 'agent' ? 'bot' : 'owner', ...(source ? { source } : {}) }) // a file already sitting at that path is adopted first, never overwritten
  if (store.count(ref) >= caps.files) throw new Error(`At most ${caps.files} files per ${ownerKind ? 'section' : 'Bot'}`)
  if (store.byPath(ref, rel)) throw new Error(`"${rel}" already exists. Change it with file_edit, or pick another name.`)
  const now = Date.now()
  return writeFile(ctx, { id: uid(), agentId, name: baseName(rel), path: rel, kind, ...(ownerKind ? { ownerKind } : {}), version: 0, text: textOk(text), createdAt: now, updatedAt: now, ...(source ? { source } : {}), author: author === 'agent' ? 'bot' : 'owner', ...extra }, author)
}

/** `rel`, or `rel` with " (2)", " (3)"... before the extension when that path is taken: for callers that must not fail on a repeated title. */
export function freePath(ctx: Ctx, agentId: string, rel: string, ownerKind?: 'section'): string {
  const ref = { id: agentId, shared: !!ownerKind }
  const clean = cleanRel(rel)
  for (let i = 2, p = clean; ; p = clean.replace(/(\.[^./]+)?$/, ` (${i++})$1`)) if (!files(ctx).byPath(ref, p)) return p
}

/** An upload landing on a Bot's Files. Text kinds go through versioned (a same-name upload is a new version); binary kinds bypass it: one row, no history. */
export function uploadFile(ctx: Ctx, agentId: string, p: Prepared, ownerKind?: 'section', by: { author?: 'agent' | 'owner'; source?: string; delivered?: number; folder?: string } = {}): BotFile {
  const rel = cleanRel(by.folder ? `${by.folder}/${p.name}` : p.name)
  const ref = { id: agentId, shared: !!ownerKind }
  const old = files(ctx).byPath(ref, rel)
  const author = by.author ?? 'owner'
  const extra = { ...(by.source ? { source: by.source } : {}), ...(by.delivered ? { delivered: by.delivered } : {}) }
  if (old && (old.blobId || old.kind === 'other') && (p.d.kind === 'text' || p.d.kind === 'csv')) files(ctx).purge(old.id) // a text upload replaces a binary of the same name
  if (p.d.kind === 'text' || p.d.kind === 'csv') return old && !old.blobId && old.kind !== 'other' ? writeFile(ctx, { ...old, text: textOk(p.text), ...extra }, author) : createFile(ctx, agentId, rel, p.text, author, by.source, ownerKind, by.delivered ? { delivered: by.delivered } : {})
  if (!old && files(ctx).count(ref) >= caps.files) throw new Error(`At most ${caps.files} files per Bot`)
  const now = Date.now()
  const row = files(ctx).put({
    id: old?.id ?? uid(), agentId, name: baseName(rel), path: old?.path ?? rel, kind: p.d.fileKind, ...(ownerKind ? { ownerKind } : {}), version: (old?.version ?? 0) + 1, text: p.text, mediaType: p.d.mediaType,
    ...(p.blobId ? { blobId: p.blobId } : {}), size: p.size, ...(p.pages ? { pages: p.pages } : {}), ...(p.sheets ? { sheets: p.sheets } : {}),
    createdAt: old?.createdAt ?? now, updatedAt: now, author: old?.author ?? (author === 'agent' ? 'bot' : 'owner'), ...extra,
  })
  ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
  if (old) sweep(ctx)
  return row
}

/** Owner save from the Viewer. Returns undefined when the base is stale. */
export function saveFile(ctx: Ctx, f: BotFile, baseVersion: number, text: string): BotFile | undefined {
  if (f.blobId || f.kind === 'other') throw new Error(READ_ONLY)
  files(ctx).reconcile(refOf(f)) // an edit made in an editor a moment ago counts: the base is stale then
  const cur = files(ctx).get(f.id)
  if (!cur || baseVersion !== cur.version) return undefined
  return writeFile(ctx, { ...cur, text: textOk(text) }, 'owner')
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
export const bytes = (f: BotFile) => f.size ?? Buffer.byteLength(f.text)
export const fileMeta = ({ text, ...m }: BotFile) => ({ ...m, size: bytes({ ...m, text }) })
const what = (f: BotFile) => (f.blobId ? ` · ${f.kind}${f.pages ? `, ${f.pages} pages` : ''}${f.sheets?.length ? `, sheets: ${f.sheets.join(', ')}` : ''}` : f.kind === 'other' ? ' · binary' : '')
/** The path as listed; a crew file is marked "(section)" and addressed with the @crew/ prefix (or its id). */
const shown = (f: BotFile) => f.path ?? f.name
const addressed = (f: BotFile) => `${f.ownerKind ? SHARED_PREFIX : ''}${shown(f)}`
const line = (f: BotFile) => `${f.id} · ${dataTitle(shown(f), 240)} · ${size(bytes(f))} · v${f.version}${what(f)}`

/** The files filesContext pastes in full: one shared budget (4 chars/token), the Bot's files first, then its section's, each smallest first. */
export function inlinedFiles(ctx: Ctx, agent: Agent, sectionId?: string): BotFile[] {
  if (ctx.settings.contextFor(agent).contextIndex) return []
  let budget = ctx.settings.contextFor(agent).filesInlineTokens * 4
  return [files(ctx).list(agent.id), sectionId ? files(ctx).list(sectionId) : []].flatMap((fs) => fs.filter((f) => !f.source && f.kind !== 'image' && f.kind !== 'other').sort((a, b) => a.text.length - b.text.length).filter((f) => (budget -= f.text.length) >= 0))
}

/** One block: the list, then small clean files in full. Sourced files are listed but never inlined (reading them must taint). */
export function filesContext(ctx: Ctx, agent: Agent, sectionId?: string): string | undefined {
  if (ctx.settings.contextFor(agent).contextIndex) return undefined // listed in the context index instead
  const own = files(ctx).meta(agent.id)
  const shared = sectionId ? files(ctx).meta(sectionId) : []
  if (!own.length && !shared.length) return undefined
  const inline = inlinedFiles(ctx, agent, sectionId)
  const shownIds = new Set(inline.map((f) => f.id))
  const all = [...own, ...shared]
  return [
    'Files of this Bot (id · path · size · version). Read with file_read, change with file_edit:',
    ...all.map((f) => `- ${line(f)}${f.ownerKind ? ' (section)' : ''}${shownIds.has(f.id) ? '' : ' (not inlined)'}`),
    ...inline.map((f) => `\n=== ${dataTitle(shown(f), 240)} (${f.id}, v${f.version}${f.ownerKind ? ', section' : ''}) ===\n${f.text}`),
  ].join('\n')
}

/** Files this turn may touch: the Bot's own plus the section of the conversation (a group chat's, else the Bot's). */
const scopeIds = (c: ToolCtx): { own: string; section?: string } => ({ own: c.t.agent.id, section: sectionFor(c.ctx, c.t.agent, c.ctx.agents.get(c.t.tAgentId))?.id })
/** `agentId` holds a Bot id for Bot files and a section id for section files: match each only against its own kind of id. */
export const canTouch = (f: BotFile, s: { own: string; section?: string }) => (f.ownerKind === 'section' ? !!s.section && f.agentId === s.section : f.agentId === s.own)

/** The owner a tool path points into: `@crew/...` is the chat's section, anything else the Bot. */
function ownerOf(c: ToolCtx, p: string): { ref: OwnerRef; rel: string } {
  const s = scopeIds(c)
  if (p.startsWith(SHARED_PREFIX)) {
    if (!s.section) throw new Error('This chat is not in a section')
    return { ref: { id: s.section, shared: true }, rel: p.slice(SHARED_PREFIX.length) }
  }
  return { ref: { id: s.own, shared: false }, rel: p }
}
/** A file by `id` (as before) or by `path`. */
const find = (c: ToolCtx, i: Record<string, unknown>): BotFile => {
  const s = scopeIds(c)
  // Whatever the Bot's shell wrote since the last look is the Bot's, with this turn's taint.
  const by = { author: 'bot' as const, ...([...c.turn.sources][0] ? { source: [...c.turn.sources][0] } : {}) }
  files(c.ctx).reconcile({ id: s.own, shared: false }, by)
  if (s.section) files(c.ctx).reconcile({ id: s.section, shared: true }, by)
  if (i.id !== undefined || i.path === undefined) {
    const f = files(c.ctx).get(str(i.id, 'id'))
    if (!f || !canTouch(f, scopeIds(c))) throw new Error('No such file')
    return f
  }
  const { ref, rel } = ownerOf(c, str(i.path, 'path'))
  const f = files(c.ctx).byPath(ref, rel)
  if (!f) throw new Error(`No such file "${i.path}"`)
  return f
}
const card = (c: ToolCtx, f: BotFile) => c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'artifact', type: 'file', id: f.id, title: f.name, version: f.version }, c.t.author)
const taint = (c: ToolCtx, source?: string) => { if (source) (c.turn.tainted = true, c.turn.sources.add(source)) }

export const fileTools: ToolDef[] = [
  {
    name: 'file_list',
    description: 'List this Bot\'s files (and the crew\'s): id, path, size, version. Optional folder to list only what is inside it.',
    properties: { folder: S('Folder path, e.g. notes (default: everything)') },
    required: [],
    summary: () => 'List files',
    async run(i, c) {
      const s = scopeIds(c)
      const folder = typeof i.folder === 'string' && i.folder.trim() ? i.folder.trim().replace(/\/+$/, '') : undefined
      const rows = [...files(c.ctx).meta(s.own).filter((f) => !f.ownerKind), ...(s.section ? files(c.ctx).meta(s.section).filter((f) => f.ownerKind) : [])]
      const keep = folder ? rows.filter((f) => shown(f).toLowerCase().startsWith(`${folder.toLowerCase()}/`)) : rows
      return keep.map((f) => `${line(f)}${f.ownerKind ? ' (section)' : ''}`).join('\n') || 'No files.'
    },
  },
  {
    name: 'file_read',
    description: 'Read a file by path (or id): current version number, then its text. Optional from/to (1-based inclusive lines) or heading read just that part.',
    properties: { path: S('File path, e.g. notes/plan.md (@crew/... for a shared file)'), id: S('File id (instead of path)'), ...RANGE_PROPS },
    required: [],
    summary: (i) => `Read file ${i.path ?? i.id}`,
    async run(i, c) {
      const f = find(c, i)
      taint(c, f.source)
      if (f.kind === 'image' || f.kind === 'other') return `version ${f.version}\n(${f.kind === 'image' ? 'image' : 'binary file'}: no text to read)`
      const r = readRange(f.text, i)
      return `version ${f.version}${r.note ? ` (${r.note})` : ''}\n${r.body}`
    },
  },
  {
    name: 'file_create',
    description: 'Create a text file (md, txt, csv, json or source code) in this Bot\'s files, or shared with its crew (scope "section"). The path may include folders ("notes/plan.md"); they are made as needed. Returns its id.',
    properties: { path: S('File path with extension, e.g. notes/plan.md'), name: S('File name with extension (same as path)'), text: S('Full text'), scope: { type: 'string', enum: ['bot', 'section'], description: 'bot (default), or section: every Bot and group chat in this section sees it' } },
    required: ['text'],
    summary: (i) => `Create file "${i.path ?? i.name}"`,
    async run(i, c) {
      const wanted = str(i.path ?? i.name, 'path')
      const crewPath = wanted.startsWith(SHARED_PREFIX)
      const sec = i.scope === 'section' || crewPath ? scopeIds(c).section : undefined
      if ((i.scope === 'section' || crewPath) && !sec) throw new Error('This chat is not in a section')
      const f = createFile(c.ctx, sec ?? c.t.agent.id, crewPath ? wanted.slice(SHARED_PREFIX.length) : wanted, str(i.text, 'text'), 'agent', [...c.turn.sources][0], sec ? 'section' : undefined)
      card(c, f)
      return `Created file ${f.id} (version 1)`
    },
  },
  {
    name: 'file_edit',
    description: `Edit a file in place with up to ${MAX_OPS} ops, applied all-or-nothing: str_replace {old,new} (old must match exactly once), rename {name}, replace_all {text}. baseVersion is the version you last saw; if it is stale, unique str_replace ops still apply.`,
    properties: {
      path: S('File path (@crew/... for a shared file)'),
      id: S('File id (instead of path)'),
      baseVersion: { type: 'number', description: 'Version you based the edit on' },
      ops: { type: 'array', description: 'Ops in order', items: { type: 'object' } },
    },
    required: ['baseVersion', 'ops'],
    summary: (i) => `Edit file ${i.path ?? i.id}`,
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
    description: 'Delete a file. It goes to the Trash, where the owner can restore it for 30 days.',
    properties: { path: S('File path'), id: S('File id (instead of path)') },
    required: [],
    summary: (i) => `Delete file ${i.path ?? i.id}`,
    async run(i, c) {
      const f = find(c, i)
      deleteFile(c.ctx, f.id)
      return `Deleted ${addressed(f)} (in the Trash for 30 days)`
    },
  },
  {
    name: 'file_search',
    description: 'Search the text of this Bot\'s files (and the crew\'s, and the text of uploaded PDF/DOCX/XLSX) for a string, any case. Returns matching lines with a [n] citation, the path and the id.',
    properties: { q: S('Text to find'), folder: S('Only search inside this folder') },
    required: ['q'],
    summary: (i) => `Search files for "${String(i.q ?? '').slice(0, 40)}"`,
    async run(i, c) {
      const s = scopeIds(c)
      const hits = await searchFiles(c.ctx, [{ id: s.own, shared: false }, ...(s.section ? [{ id: s.section, shared: true }] : [])], str(i.q, 'q'), typeof i.folder === 'string' && i.folder.trim() ? i.folder : undefined)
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
