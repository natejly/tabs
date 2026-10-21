import type { BotFile } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { sectionFor } from '../sections/store.js'
import { S, str, optNum, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'
import { MAX_OPS, versioned, type Op } from '../versioned.js'

export const MAX_TEXT = 1_048_576, MAX_FILES = 50, INLINE_TOKENS = 20_000
const V = versioned<BotFile>({ noun: 'file', items: 'files', vers: 'file_versions', body: 'text', title: 'name', titleOp: 'rename', idKey: 'fileId', maxBody: MAX_TEXT, readTool: 'file_read' })
export const files = V.items, versions = V.versions, deleteFile = V.remove, writeFile = V.write, fileRoutes = V.routes
export const BAD_TYPE = 'Only text files (md, txt, csv, json) for now.'

export const FILES_GUIDE = `Files: versioned text files (md, txt, csv, json) attached to this Bot, always yours to use.
- The "Files of this Bot" block lists them and inlines the small ones. Read others with file_read {id, from?, to?} (line numbers).
- Change a file with file_edit and str_replace, not by recreating it. Make new ones with file_create.`

const kindOf = (name: string): BotFile['kind'] => {
  const k = /\.(md|txt|csv|json)$/i.exec(name)?.[1]?.toLowerCase()
  if (!k) throw new Error(BAD_TYPE)
  return k as BotFile['kind']
}
const textOk = (t: string) => {
  if (t.includes('\0')) throw new Error(BAD_TYPE)
  return t
}

/** Owner uploads and agent creates both land here. Throws Error with an owner-readable message. */
export function createFile(ctx: Ctx, agentId: string, name: string, text: string, author: 'agent' | 'owner', source?: string, ownerKind?: 'section'): BotFile {
  const kind = kindOf(name)
  if (files(ctx).list(agentId).length >= MAX_FILES) throw new Error(`At most ${MAX_FILES} files per ${ownerKind ? 'section' : 'Bot'}`)
  const now = Date.now()
  return writeFile(ctx, { id: uid(), agentId, name, kind, ...(ownerKind ? { ownerKind } : {}), version: 0, text: textOk(text), createdAt: now, updatedAt: now, ...(source ? { source } : {}) }, author)
}

/** Owner save from the Viewer. Returns undefined when the base is stale. */
export function saveFile(ctx: Ctx, f: BotFile, baseVersion: number, text: string): BotFile | undefined {
  if (baseVersion !== f.version) return undefined
  return writeFile(ctx, { ...f, text: textOk(text) }, 'owner')
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
export const bytes = (f: BotFile) => Buffer.byteLength(f.text)
const line = (f: BotFile) => `${f.id} · ${f.name} · ${size(bytes(f))} · v${f.version}`

/**
 * One block: the list, then small clean files in full (4 chars/token, one shared budget: the Bot's files first, then its
 * section's, each smallest first). Sourced files are listed but never inlined (reading them must taint).
 */
export function filesContext(ctx: Ctx, agentId: string, sectionId?: string): string | undefined {
  const own = files(ctx).list(agentId)
  const shared = sectionId ? files(ctx).list(sectionId) : []
  if (!own.length && !shared.length) return undefined
  let budget = INLINE_TOKENS * 4
  const inline = [own, shared].flatMap((fs) => fs.filter((f) => !f.source).sort((a, b) => a.text.length - b.text.length).filter((f) => (budget -= f.text.length) >= 0))
  const shown = new Set(inline.map((f) => f.id))
  const all = [...own, ...shared]
  return [
    'Files of this Bot (id · name · size · version). Read with file_read, change with file_edit:',
    ...all.map((f) => `- ${line(f)}${f.ownerKind ? ' (section)' : ''}${shown.has(f.id) ? '' : ' (not inlined)'}`),
    ...inline.map((f) => `\n=== ${f.name} (${f.id}, v${f.version}${f.ownerKind ? ', section' : ''}) ===\n${f.text}`),
  ].join('\n')
}

/** Files this turn may touch: the Bot's own plus the section of the conversation (a group chat's, else the Bot's). */
const scopeIds = (c: ToolCtx): { own: string; section?: string } => ({ own: c.t.agent.id, section: sectionFor(c.ctx, c.t.agent, c.ctx.agents.get(c.t.tAgentId))?.id })
export const canTouch = (f: BotFile, s: { own: string; section?: string }) => f.agentId === s.own || (f.ownerKind === 'section' && f.agentId === s.section)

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
      return [...files(c.ctx).list(s.own).map(line), ...(s.section ? files(c.ctx).list(s.section).map((f) => `${line(f)} (section)`) : [])].join('\n') || 'No files.'
    },
  },
  {
    name: 'file_read',
    description: 'Read a file (current version number, then its text). Optional from/to are 1-based inclusive line numbers.',
    properties: { id: S('File id'), from: { type: 'number', description: 'First line' }, to: { type: 'number', description: 'Last line' } },
    required: ['id'],
    summary: (i) => `Read file ${i.id}`,
    async run(i, c) {
      const f = find(c, i.id)
      if (f.source) (c.turn.tainted = true, c.turn.sources.add(f.source))
      const from = optNum(i.from), to = optNum(i.to)
      if (from === undefined && to === undefined) return `version ${f.version}\n${f.text}`
      const ls = f.text.split('\n')
      const a = Math.max(1, Math.floor(from ?? 1)), b = Math.min(ls.length, Math.floor(to ?? ls.length))
      return `version ${f.version} (lines ${a}-${b} of ${ls.length})\n${ls.slice(a - 1, Math.max(a - 1, b)).join('\n')}`
    },
  },
  {
    name: 'file_create',
    description: 'Create a text file (name ends in .md, .txt, .csv or .json) attached to this Bot, or shared with its section (scope "section"). Returns its id.',
    properties: { name: S('File name with extension'), text: S('Full text'), scope: { type: 'string', enum: ['bot', 'section'], description: 'bot (default), or section: every Bot and group chat in this section sees it' } },
    required: ['name', 'text'],
    summary: (i) => `Create file "${i.name}"`,
    async run(i, c) {
      const sec = i.scope === 'section' ? scopeIds(c).section : undefined
      if (i.scope === 'section' && !sec) throw new Error('This chat is not in a section')
      const f = createFile(c.ctx, sec ?? c.t.agent.id, str(i.name, 'name'), str(i.text, 'text'), 'agent', [...c.turn.sources][0], sec ? 'section' : undefined)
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
