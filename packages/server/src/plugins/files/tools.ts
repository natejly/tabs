import type { Agent, BotFile } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { S, str, optNum, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'
import { MAX_OPS, versioned, type Op } from '../versioned.js'

export const MAX_TEXT = 1_048_576, MAX_FILES = 50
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
export function createFile(ctx: Ctx, agentId: string, name: string, text: string, author: 'agent' | 'owner', source?: string): BotFile {
  const kind = kindOf(name)
  if (files(ctx).list(agentId).length >= MAX_FILES) throw new Error(`At most ${MAX_FILES} files per Bot`)
  const now = Date.now()
  return writeFile(ctx, { id: uid(), agentId, name, kind, version: 0, text: textOk(text), createdAt: now, updatedAt: now, ...(source ? { source } : {}) }, author)
}

/** Owner save from the Viewer. Returns undefined when the base is stale. */
export function saveFile(ctx: Ctx, f: BotFile, baseVersion: number, text: string): BotFile | undefined {
  if (baseVersion !== f.version) return undefined
  return writeFile(ctx, { ...f, text: textOk(text) }, 'owner')
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
export const bytes = (f: BotFile) => Buffer.byteLength(f.text)
const line = (f: BotFile) => `${f.id} · ${f.name} · ${size(bytes(f))} · v${f.version}`

/** One block: the list, then small clean files in full (smallest first, 4 chars/token). Sourced files are listed but never inlined (reading them must taint). */
export function filesContext(ctx: Ctx, agent: Agent): string | undefined {
  const fs = files(ctx).list(agent.id)
  if (!fs.length) return undefined
  let budget = ctx.settings.contextFor(agent).filesInlineTokens * 4
  const inline = fs.filter((f) => !f.source).sort((a, b) => a.text.length - b.text.length).filter((f) => (budget -= f.text.length) >= 0 && (budget += 0, true))
  const shown = new Set(inline.map((f) => f.id))
  return [
    'Files of this Bot (id · name · size · version). Read with file_read, change with file_edit:',
    ...fs.map((f) => `- ${line(f)}${shown.has(f.id) ? '' : ' (not inlined)'}`),
    ...fs.filter((f) => shown.has(f.id)).map((f) => `\n=== ${f.name} (${f.id}, v${f.version}) ===\n${f.text}`),
  ].join('\n')
}

const find = (c: ToolCtx, id: unknown): BotFile => {
  const f = files(c.ctx).get(str(id, 'id'))
  if (!f || f.agentId !== c.t.agent.id) throw new Error('No such file')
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
      return files(c.ctx).list(c.t.agent.id).map(line).join('\n') || 'No files.'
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
    description: 'Create a text file (name ends in .md, .txt, .csv or .json) attached to this Bot. Returns its id.',
    properties: { name: S('File name with extension'), text: S('Full text') },
    required: ['name', 'text'],
    summary: (i) => `Create file "${i.name}"`,
    async run(i, c) {
      const f = createFile(c.ctx, c.t.agent.id, str(i.name, 'name'), str(i.text, 'text'), 'agent', [...c.turn.sources][0])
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
