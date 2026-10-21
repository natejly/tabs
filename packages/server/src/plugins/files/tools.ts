import type { Agent, BotFile } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { activeCrew, crewsOf } from '../crew/store.js'
import { readRange, RANGE_PROPS } from '../../tools/range.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { textKindOf } from '../../uploads/detect.js'
import { uid } from '../../util.js'
import { sweep, type Prepared } from './attach.js'
import { dataTitle, MAX_OPS, versioned, type Op } from '../versioned.js'

export const MAX_TEXT = 1_048_576, MAX_FILES = 50
const V = versioned<BotFile>({ noun: 'file', items: 'files', vers: 'file_versions', body: 'text', title: 'name', titleOp: 'rename', idKey: 'fileId', maxBody: MAX_TEXT, readTool: 'file_read', onRemove: (ctx) => void sweep(ctx) })
export const files = V.items, versions = V.versions, deleteFile = V.remove, writeFile = V.write, fileRoutes = V.routes
export const BAD_TYPE = 'Only text files (md, txt, csv, json) can be written here. Upload PDF, DOCX, XLSX or images from the Files panel.'
export const READ_ONLY = 'Binary files are read-only; create a text file instead.'

export const FILES_GUIDE = `Files: versioned text files (md, txt, csv, json) attached to this Bot, always yours to use.
- The "Files of this Bot" block lists them and inlines the small ones. Read others with file_read {id, from?, to?} (line numbers).
- Change a file with file_edit and str_replace, not by recreating it. Make new ones with file_create.
- PDF, DOCX, XLSX and image files the owner uploaded are read-only: file_read gives their extracted text (a spreadsheet as a markdown table of its first rows per sheet). For exact cell values or formulas, use code on the file in your box.`

const kindOf = (name: string): BotFile['kind'] => textKindOf(name) ?? (() => { throw new Error(BAD_TYPE) })()
const textOk = (t: string) => {
  if (t.includes('\0')) throw new Error(BAD_TYPE)
  return t
}

/** Owner uploads and agent creates both land here. Throws Error with an owner-readable message. */
export function createFile(ctx: Ctx, agentId: string, name: string, text: string, author: 'agent' | 'owner', source?: string, ownerKind?: 'crew', extra: Partial<BotFile> = {}): BotFile {
  const kind = extra.kind ?? kindOf(name)
  if (files(ctx).list(agentId).length >= MAX_FILES) throw new Error(`At most ${MAX_FILES} files per ${ownerKind ? 'crew' : 'Bot'}`)
  const now = Date.now()
  return writeFile(ctx, { id: uid(), agentId, name, kind, ...(ownerKind ? { ownerKind } : {}), version: 0, text: textOk(text), createdAt: now, updatedAt: now, ...(source ? { source } : {}), author: author === 'agent' ? 'bot' : 'owner', ...extra }, author)
}

/** An upload landing on a Bot's Files. Text kinds go through versioned (a same-name upload is a new version); binary kinds bypass it: one row, no history. */
export function uploadFile(ctx: Ctx, agentId: string, p: Prepared, ownerKind?: 'crew', by: { author?: 'agent' | 'owner'; source?: string; delivered?: number } = {}): BotFile {
  const old = files(ctx).list(agentId).find((f) => f.name === p.name)
  const author = by.author ?? 'owner'
  const extra = { ...(by.source ? { source: by.source } : {}), ...(by.delivered ? { delivered: by.delivered } : {}) }
  if (p.d.kind === 'text' || p.d.kind === 'csv') return old ? writeFile(ctx, { ...old, text: textOk(p.text), ...extra }, author) : createFile(ctx, agentId, p.name, p.text, author, by.source, ownerKind, by.delivered ? { delivered: by.delivered } : {})
  if (!old && files(ctx).list(agentId).length >= MAX_FILES) throw new Error(`At most ${MAX_FILES} files per Bot`)
  const now = Date.now()
  const row = files(ctx).put({
    id: old?.id ?? uid(), agentId, name: p.name, kind: p.d.fileKind, ...(ownerKind ? { ownerKind } : {}), version: (old?.version ?? 0) + 1, text: p.text, mediaType: p.d.mediaType,
    ...(p.blobId ? { blobId: p.blobId } : {}), size: p.size, ...(p.pages ? { pages: p.pages } : {}), ...(p.sheets ? { sheets: p.sheets } : {}),
    createdAt: old?.createdAt ?? now, updatedAt: now, author: old?.author ?? (author === 'agent' ? 'bot' : 'owner'), ...extra,
  })
  ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
  if (old) sweep(ctx)
  return row
}

/** Owner save from the Viewer. Returns undefined when the base is stale. */
export function saveFile(ctx: Ctx, f: BotFile, baseVersion: number, text: string): BotFile | undefined {
  if (f.blobId) throw new Error(READ_ONLY)
  if (baseVersion !== f.version) return undefined
  return writeFile(ctx, { ...f, text: textOk(text) }, 'owner')
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
export const bytes = (f: BotFile) => (f.blobId ? f.size ?? 0 : Buffer.byteLength(f.text))
export const fileMeta = ({ text, ...m }: BotFile) => ({ ...m, size: bytes({ ...m, text }) })
const what = (f: BotFile) => (f.blobId ? ` · ${f.kind}${f.pages ? `, ${f.pages} pages` : ''}${f.sheets?.length ? `, sheets: ${f.sheets.join(', ')}` : ''}` : '')
const line = (f: BotFile) => `${f.id} · ${dataTitle(f.name, 120)} · ${size(bytes(f))} · v${f.version}${what(f)}`

/** The files filesContext pastes in full: one shared budget (4 chars/token), the Bot's files first, then its crews', each smallest first. */
export function inlinedFiles(ctx: Ctx, agent: Agent, crewIds: string[] = []): BotFile[] {
  if (ctx.settings.contextFor(agent).contextIndex) return []
  let budget = ctx.settings.contextFor(agent).filesInlineTokens * 4
  return [files(ctx).list(agent.id), crewIds.flatMap((id) => files(ctx).list(id))].flatMap((fs) => fs.filter((f) => !f.source && f.kind !== 'image' && f.kind !== 'other').sort((a, b) => a.text.length - b.text.length).filter((f) => (budget -= f.text.length) >= 0))
}

/** One block: the list, then small clean files in full. Sourced files are listed but never inlined (reading them must taint). */
export function filesContext(ctx: Ctx, agent: Agent, crewIds: string[] = []): string | undefined {
  if (ctx.settings.contextFor(agent).contextIndex) return undefined // listed in the context index instead
  const own = files(ctx).list(agent.id)
  const shared = crewIds.flatMap((id) => files(ctx).list(id))
  if (!own.length && !shared.length) return undefined
  const inline = inlinedFiles(ctx, agent, crewIds)
  const shown = new Set(inline.map((f) => f.id))
  const all = [...own, ...shared]
  return [
    'Files of this Bot (id · name · size · version). Read with file_read, change with file_edit:',
    ...all.map((f) => `- ${line(f)}${f.ownerKind ? ' (crew)' : ''}${shown.has(f.id) ? '' : ' (not inlined)'}`),
    ...inline.map((f) => `\n=== ${dataTitle(f.name, 120)} (${f.id}, v${f.version}${f.ownerKind ? ', crew' : ''}) ===\n${f.text}`),
  ].join('\n')
}

/** Files this turn may touch: the Bot's own plus those of every crew it is in. `active` is the crew new crew files go to (the thread's, else the Bot's home). */
const scopeIds = (c: ToolCtx): { own: string; crews: string[]; active?: string } => ({ own: c.t.agent.id, crews: crewsOf(c.ctx, c.t.agent.id).map((x) => x.id), active: activeCrew(c.ctx, c.t.agent, c.t.tAgentId)?.id })
/** `agentId` holds a Bot id for Bot files and a crew id for crew files ('section' is the old spelling): match each only against its own kind of id. */
export const canTouch = (f: BotFile, s: { own: string; crews: string[] }) => (f.ownerKind ? s.crews.includes(f.agentId) : f.agentId === s.own)

const find = (c: ToolCtx, id: unknown): BotFile => {
  const f = files(c.ctx).get(str(id, 'id'))
  if (!f || !canTouch(f, scopeIds(c))) throw new Error('No such file')
  return f
}
const card = (c: ToolCtx, f: BotFile) => c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'artifact', type: 'file', id: f.id, title: f.name, version: f.version }, c.t.author)

export const fileTools: ToolDef[] = [
  {
    name: 'file_list',
    description: 'List this Bot\'s files: id, name, size, version.',
    properties: {},
    required: [],
    summary: () => 'List files',
    async run(_i, c) {
      const s = scopeIds(c)
      return [...files(c.ctx).list(s.own).map(line), ...s.crews.flatMap((id) => files(c.ctx).list(id).map((f) => `${line(f)} (crew)`))].join('\n') || 'No files.'
    },
  },
  {
    name: 'file_read',
    description: 'Read a file (current version number, then its text). Optional from/to (1-based inclusive lines) or heading read just that part.',
    properties: { id: S('File id'), ...RANGE_PROPS },
    required: ['id'],
    summary: (i) => `Read file ${i.id}`,
    async run(i, c) {
      const f = find(c, i.id)
      if (f.source) (c.turn.tainted = true, c.turn.sources.add(f.source))
      if (f.kind === 'image' || f.kind === 'other') return `version ${f.version}\n(${f.kind === 'image' ? 'image' : 'binary file'}: no text to read)`
      const r = readRange(f.text, i)
      return `version ${f.version}${r.note ? ` (${r.note})` : ''}\n${r.body}`
    },
  },
  {
    name: 'file_create',
    description: 'Create a text file (name ends in .md, .txt, .csv or .json) attached to this Bot, or shared with its crew (scope "crew"). Returns its id.',
    properties: { name: S('File name with extension'), text: S('Full text'), scope: { type: 'string', enum: ['bot', 'crew'], description: 'bot (default), or crew: every member of this crew sees it' } },
    required: ['name', 'text'],
    summary: (i) => `Create file "${i.name}"`,
    async run(i, c) {
      const shared = i.scope === 'crew' || i.scope === 'section' // 'section' is the old name
      const sec = shared ? scopeIds(c).active : undefined
      if (shared && !sec) throw new Error('This chat is not in a crew')
      const f = createFile(c.ctx, sec ?? c.t.agent.id, str(i.name, 'name'), str(i.text, 'text'), 'agent', [...c.turn.sources][0], sec ? 'crew' : undefined)
      card(c, f)
      return `Created file ${f.id} (version 1)`
    },
  },
  {
    name: 'file_edit',
    description: `Edit a file in place with up to ${MAX_OPS} ops, applied all-or-nothing: str_replace {old,new} (old must match exactly once), rename {name}, replace_all {text}. baseVersion is the version you last saw; if it is stale, unique str_replace ops still apply.`,
    properties: {
      id: S('File id'),
      baseVersion: { type: 'number', description: 'Version you based the edit on' },
      ops: { type: 'array', description: 'Ops in order', items: { type: 'object' } },
    },
    required: ['id', 'baseVersion', 'ops'],
    summary: (i) => `Edit file ${i.id}`,
    async run(i, c) {
      const f = find(c, i.id)
      if (f.blobId) throw new Error(READ_ONLY)
      const out = V.edit(f, i.baseVersion, i.ops as Op[])
      const kind = kindOf(out.title)
      textOk(out.body)
      const source = [...c.turn.sources][0] ?? f.source
      const next = writeFile(c.ctx, { ...f, text: out.body, name: out.title, kind, ...(source ? { source } : {}) }, 'agent')
      card(c, next)
      return `Edited file ${next.id} (version ${next.version})`
    },
  },
]

/** Boot, once: Bots that existed before this plugin get it. */
export function migrateFiles(ctx: Ctx): void {
  if (kvGet(ctx.db, 'files.migrated')) return
  for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('files')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'files'] })
  kvSet(ctx.db, 'files.migrated', '1')
}
