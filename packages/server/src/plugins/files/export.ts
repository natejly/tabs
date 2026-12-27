import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { blobPath } from '../../uploads/blobs.js'
import { opener, readAt, saveOpen } from '../../uploads/filestream.js'
import { S, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { secretDest } from '../claude-code/secretpaths.js'
import { diskFiles, READ_MAX } from './disk.js'
import { baseName, openFileSafe } from './paths.js'
import { canTouch, files, find, scopeIds, taint } from './tools.js'

/** One call copies at most this many files, of any size. */
export const MAX_EXPORT_FILES = 20

/** The current version, opened: the blob (or the file on disk when it was rewritten since), else the disk file, else the text. Only ever reads through the Library's own store, never a path from the model. Close `fd`. */
export function openLibrary(ctx: Ctx, f: BotFile): { fd: number; size: number } | Buffer {
  const d = diskFiles(ctx)
  if (f.blobId) {
    const fresh = d.freshFile(f.id), blob = blobPath(ctx.cfg.dataRoot, f.blobId)
    const o = (fresh ? openFileSafe(fresh) : undefined) ?? (blob ? opener(blob)() : undefined)
    if (!o) throw new Error(`"${f.path ?? f.name}" has no stored original to copy`)
    return o
  }
  const at = d.locate(f.id)?.file, o = at ? openFileSafe(at) : undefined
  if (!o && !f.text && f.size) throw new Error(`"${f.path ?? f.name}" could not be read from its folder`) // its row has no text to fall back on: an empty copy would pass for the file
  return o ?? Buffer.from(f.text, 'utf8')
}

/** The same as bytes, for a caller that needs them all at once. */
export function libraryBytes(ctx: Ctx, f: BotFile, max = READ_MAX): Buffer {
  const o = openLibrary(ctx, f)
  if (Buffer.isBuffer(o)) return o
  try {
    if (o.size > max) throw new Error(`"${f.path ?? f.name}" is ${kb(o.size)}, over the ${kb(max)} that can be used here`)
    return fs.readFileSync(o.fd)
  } finally { fs.closeSync(o.fd) }
}

/** A file the Bot may use, by id, by path (@crew/... for a shared one), or by its name alone when that is unambiguous. */
export function resolveLibraryFile(c: ToolCtx, ref: string): BotFile {
  const s = scopeIds(c)
  for (const key of ['id', 'path'] as const) {
    try { const f = find(c, { [key]: ref }); if (canTouch(f, s)) return f } catch { /* try the next spelling */ }
  }
  const want = ref.trim().toLowerCase()
  const rows = [...files(c.ctx).meta(s.own).filter((f) => !f.ownerKind), ...s.crews.flatMap((id) => files(c.ctx).meta(id).filter((f) => f.ownerKind))].filter((f) => baseName(f.path ?? f.name).toLowerCase() === want)
  if (rows.length === 1) return rows[0]!
  if (rows.length > 1) throw new Error(`"${ref}" matches ${rows.length} Library files (${rows.map((f) => f.path ?? f.name).join(', ')}). Use the id or the full path.`)
  throw new Error(`No Library file "${ref}" that you can use. file_list shows your files.`)
}

const safeName = (f: BotFile): string => baseName(f.path ?? f.name).replace(/[\\/\u0000-\u001f]/g, '_').replace(/^\.+$/, '_') || 'file'
const unique = (name: string, taken: Set<string>): string => {
  let n = name
  for (let i = 2; taken.has(n.toLowerCase()); i++) n = name.replace(/(\.[^./]+)?$/, ` (${i})$1`)
  taken.add(n.toLowerCase())
  return n
}
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
const list = (i: Record<string, unknown>): string[] => (Array.isArray(i.files) ? i.files : typeof i.files === 'string' ? [i.files] : []).map((x) => String(x).trim()).filter(Boolean)

/** Picks the computer before the owner approves (the model's `machine`, else where host_shell would run); `device`/`deviceId` are set here, never by the model. No computer connected: this server's own temp folder. */
const prepare: NonNullable<ToolDef['prepare']> = async (raw, c) => {
  const { device: _d, deviceId: _id, machine: ref, ...input } = raw
  const { ctx } = c
  const explicit = typeof ref === 'string' && ref.trim() ? ctx.bridge.named(ref).machineId : undefined
  const needsLocal = typeof input.dir === 'string' && /^\/Users\//.test(input.dir) ? 'a /Users path exists only on a Mac' : undefined
  const box = ctx.bridge.resolveBox(c.t.agent, ctx.settings.get(), { interactive: c.turn.source === 'user', explicit, needsLocal })
  if (!box) return { ...input, device: 'the Tabs server' }
  ctx.audit.log('host_machine_chosen', c.t.agent.id, { machineId: box.machine.machineId, machine: box.machine.label, why: box.why })
  return { ...input, device: box.machine.label, deviceId: box.machine.machineId }
}

/** Where on the target the copies go: the owner's folder when `dir` is given, else a fresh random folder. A computer's daemon only writes under its own root, so a remote default lives there rather than in $TMPDIR. */
function destination(c: ToolCtx, i: Record<string, unknown>, machineId: string | undefined): { dir: string; fresh: boolean } {
  const tag = `tabs-export-${crypto.randomBytes(4).toString('hex')}`
  const custom = typeof i.dir === 'string' && i.dir.trim() ? i.dir.trim().replace(/\/+$/, '') || '/' : undefined
  if (custom !== undefined && !path.posix.isAbsolute(custom)) throw new Error('dir must be an absolute path (leave it out for a fresh temp folder)')
  if (custom !== undefined && custom.split('/').includes('..')) throw new Error('dir may not contain ..')
  if (!machineId) {
    if (custom === undefined) return { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-export-')), fresh: true }
    const hit = secretDest(c.ctx.cfg.dataRoot, path.resolve(custom))
    if (hit) throw new Error(`Tabs never writes to that location (${hit}). Leave dir out to use a temp folder.`)
    return { dir: path.resolve(custom), fresh: false }
  }
  if (custom !== undefined) return { dir: custom, fresh: false } // the daemon applies its own denied-path and root checks to every write
  const root = c.ctx.bridge.machines.get(machineId)?.localRoot || '/tmp'
  return { dir: path.posix.join(root, 'tabs-tmp', tag), fresh: true }
}

async function taken(c: ToolCtx, machineId: string | undefined, dir: string): Promise<Set<string>> {
  if (!machineId) return new Set(fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => n.toLowerCase()) : [])
  try {
    const f = await c.ctx.bridge.request({ type: 'ls', requestId: crypto.randomUUID(), path: dir, authorizedBy: c.authorizedBy }, { machineId, timeoutMs: 30_000, signal: c.signal })
    return new Set(f.type === 'file' ? (f.entries ?? []).map((e) => e.name.toLowerCase()) : [])
  } catch { return new Set() } // a folder that is not there yet has nothing to clash with
}

export const libraryExport: ToolDef = {
  name: 'library_export',
  description: 'Use this when a command needs a Library file on disk (convert, analyze): copies Library files to a temp folder and returns their real paths; shell commands cannot read the Tabs data folder directly.',
  properties: {
    files: { type: 'array', items: { type: 'string' }, description: `Library file ids, paths or names, up to ${MAX_EXPORT_FILES}` },
    machine: S('Computer to put them on: its name from "Your computers" (default: where host_shell runs)'),
    dir: S('Absolute folder to copy into instead of a fresh temp folder (never a protected location)'),
    overwrite: { type: 'boolean', description: 'Replace same-named files already in dir (default: no)' },
  },
  required: ['files'],
  surface: () => 'host_write', // a write to a computer, carded like host_write_file; a function surface because this plugin runs no host shell
  gateWhenTainted: true,
  ownerMac: true,
  prepare,
  summary: (i) => `Export ${list(i).length} Library file${list(i).length === 1 ? '' : 's'}`,
  detail: (i) => `files: ${list(i).join(', ')}${i.dir ? `\ndir: ${String(i.dir)}` : ''}${i.device ? `\nmachine: ${String(i.device)}` : ''}`,
  async present(_ctx, i) {
    const names = list(i)
    return { title: `Copy ${names.length} Library file${names.length === 1 ? '' : 's'} to ${typeof i.device === 'string' ? i.device : 'a computer'}?`, fields: [{ label: 'Files', value: names.join('\n').slice(0, 1000) }, { label: 'Into', value: typeof i.dir === 'string' && i.dir ? i.dir : 'A new temp folder' }] }
  },
  async run(i, c) {
    const refs = list(i)
    if (!refs.length) throw new Error('files is empty: name the Library files to copy')
    if (refs.length > MAX_EXPORT_FILES) throw new Error(`At most ${MAX_EXPORT_FILES} files per call`)
    const rows: BotFile[] = []
    for (const r of refs) { const f = resolveLibraryFile(c, r); if (!rows.some((x) => x.id === f.id)) rows.push(f) }
    for (const f of rows) taint(c, f.source) // a file from outside content is still outside content once it is on disk
    const machineId = typeof i.deviceId === 'string' ? i.deviceId : undefined
    const machine = machineId ? c.ctx.bridge.machines.get(machineId)?.label ?? machineId : 'the Tabs server'
    const { dir, fresh } = destination(c, i, machineId)
    const clash = fresh ? new Set<string>() : await taken(c, machineId, dir)
    const used = new Set<string>(i.overwrite === true ? [] : clash)
    const out: { id: string; name: string; to: string; size: number }[] = []
    if (!machineId) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    for (const f of rows) {
      const name = i.overwrite === true ? safeName(f) : unique(safeName(f), used)
      const to = machineId ? path.posix.join(dir, name) : path.join(dir, name)
      const src = openLibrary(c.ctx, f)
      try {
        if (machineId) await c.ctx.bridge.uploadFile(machineId, to, Buffer.isBuffer(src) ? src : { size: src.size, read: (at, n) => readAt(src.fd, at, n) }, c.authorizedBy, { signal: c.signal })
        else if (Buffer.isBuffer(src)) fs.writeFileSync(to, src, { mode: 0o600, flag: i.overwrite === true ? 'w' : 'wx' })
        else await saveOpen(src, to, { mode: 0o600, replace: i.overwrite === true })
      } finally { if (!(Buffer.isBuffer(src))) fs.closeSync(src.fd) }
      out.push({ id: f.id, name: f.path ?? f.name, to, size: Buffer.isBuffer(src) ? src.length : src.size })
    }
    c.ctx.audit.log('library_export', c.t.agent.id, { machine, machineId, dir, files: out.map((o) => ({ id: o.id, name: o.name, bytes: o.size })), bytes: out.reduce((n, o) => n + o.size, 0), authorizedBy: c.authorizedBy })
    return [`Copied ${out.length} Library file${out.length === 1 ? '' : 's'} to ${dir} on ${machine} (copies: changing them does not change the Library).`, ...out.map((o) => `${o.to} (${kb(o.size)}, from "${o.name}")`), machineId ? `Run commands on those paths with host_shell on "${machine}"; quote them.` : 'Run commands on those paths; quote them.'].join('\n')
  },
}
