import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { boxPath, COPY_CALL_MAX, COPY_FILE_MAX, PrivatePathError } from './docker.js'
import { parseScan } from './detect.js'
import { assertRoomFor } from '../../uploads/blobs.js'
import { cleanName } from '../../uploads/detect.js'
import { zipBuilder } from '../../uploads/zip.js'
import type { TurnState, ToolDef } from '../../tools/types.js'
import { S, str } from '../../tools/types.js'
import { adoptDelivered, deliveredFile, postDelivered, storeDelivered, unreadNote } from '../files/deliver.js'
import { BOX_FILES } from '../files/paths.js'
import type { DeliveredData } from '../files/widgets.js'

export const MAX_PATHS = 50, MAX_FOLDER_FILES = 2000, LOOSE_FOLDER_FILES = 10
/** Characters of listing to keep: 2,000 files with long paths pass the 100,000 kept of ordinary output, and a cut listing loses files without a word. */
const LISTING_CHARS = 10_000_000

/** Box paths delivered during a turn, so the end-of-turn scan does not offer them again. */
const done = new WeakMap<TurnState, Set<string>>()
export const deliveredIn = (turn: TurnState): Set<string> => done.get(turn) ?? new Set()

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
/**
 * Per requested path: F<file>, M<missing>, L<symlink> records, folders expanded (without .git and node_modules), X<folder> when find could not read all of one.
 * Every record ends in NUL and one NUL comes first, so what a login shell's profile prints is not taken for a part of the first record.
 */
export const expandScript = (paths: string[]): string =>
  `printf '\\0'; for p in ${paths.map(sq).join(' ')}; do if [ -L "$p" ]; then printf 'L%s\\0' "$p"; elif [ -d "$p" ]; then { find -P "$p" \\( -name node_modules -o -name .git \\) -prune -o -type f -printf 'F%p\\0' || printf 'X%s\\0' "$p"; } 2>/dev/null | head -z -n ${MAX_FOLDER_FILES + 1}; elif [ -f "$p" ]; then printf 'F%s\\0' "$p"; else printf 'M%s\\0' "$p"; fi; done`

/** Size and path of those over COPY_FILE_MAX, too big to pass through this server's memory (read with parseScan). */
export const bigScript = (paths: string[]): string => `printf '\\0'; find -P ${paths.map(sq).join(' ')} -maxdepth 0 -type f -size +${COPY_FILE_MAX}c -printf '%s\\t%p\\0' 2>/dev/null; true`
/** Copy one of them inside the box into ~/files, which is the Bot's folder on this computer. Whole or not at all, and never through a link. */
export const placeScript = (from: string, name: string, size: number): string => {
  const to = `${BOX_FILES}/${name}`, tmp = `${BOX_FILES}/.${randomUUID()}.part`
  return `p=${sq(from)}; t=${sq(tmp)}; trap 'rm -f -- "$t"' EXIT; [ "$(readlink -f -- "$p")" = "$p" ] && [ -f "$p" ] || { echo 'it is a symlink or sits behind one'; exit 3; }; cp -- "$p" "$t" && { [ "$(stat -c %s -- "$t")" = ${size} ] || { echo 'it changed while it was copied'; exit 4; }; } && mv -Tf -- "$t" ${sq(to)}`
}

const GARBLED = 'Those files could not be listed (something else in your computer printed into the list, or ended the shell), so nothing was delivered. Check ~/.profile, then try again'
export interface Expanded { files: string[]; folders: boolean }
/** Turn the expand script's records into the files to copy; throws an owner-readable Error for a missing path, a symlink, a folder not read whole, or text that is no record (a file name may be lost in it). */
export function readExpanded(output: string, requested: string[]): Expanded {
  const files: string[] = []
  const recs = output.split('\0')
  for (const rec of recs.slice(1, -1)) { // before the first NUL: the login shell; after the last: the rebuild notice
    if (rec[0] === 'M') throw new Error(`${rec.slice(1)} does not exist in your computer`)
    if (rec[0] === 'L') throw new Error(`${rec.slice(1)} is a symlink; symlinks are not delivered. Copy the real file first`)
    if (rec[0] === 'X') throw new Error(`Part of ${rec.slice(1)} cannot be read (its permissions, or it changed meanwhile), so nothing was delivered. Put that right and try again, or deliver the files you need by path`)
    if (rec[0] !== 'F') throw new Error(GARBLED)
    files.push(rec.slice(1))
  }
  if (recs.length < 2) throw new Error(GARBLED)
  if (files.length > MAX_FOLDER_FILES) throw new Error(`Too many files (over ${MAX_FOLDER_FILES}); deliver a smaller folder`)
  return { files: [...new Set(files)], folders: files.length !== requested.length || files.some((f) => !requested.includes(f)) }
}

/** `a.pdf`, then `a (2).pdf` ... */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((n) => {
    const k = seen.get(n) ?? 0
    seen.set(n, k + 1)
    if (!k) return n
    const ext = path.posix.extname(n)
    return `${n.slice(0, n.length - ext.length)} (${k + 1})${ext}`
  })
}

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)

/** Approval card: each path with its size (du in the box); sizes are skipped, never the paths, when the box does not answer. */
const presentDeliver: NonNullable<ToolDef['present']> = async (ctx, i, o) => {
  const paths = (Array.isArray(i.paths) ? i.paths : []).map(String).slice(0, 20)
  const sizes = new Map<string, number>()
  try {
    const r = await ctx.slots.get('sandbox', { agent: o.agent }).exec(o.agent.id, `for p in ${paths.map((p) => sq(boxPath(p))).join(' ')}; do du -sb "$p" 2>/dev/null; done`, { timeoutSec: 2 })
    for (const l of r.output.split('\n')) { const m = /^(\d+)\t(.+)$/.exec(l); if (m) sizes.set(m[2], Number(m[1])) }
  } catch { /* names only */ }
  return {
    title: `Send you ${paths.length === 1 ? path.posix.basename(paths[0]) : `${paths.length} files`}?`,
    ...(i.note ? { summary: String(i.note) } : {}),
    items: paths.map((p) => { let n: number | undefined; try { n = sizes.get(boxPath(p)) } catch { /* invalid path: shown as typed */ } return { icon: 'file', primary: p, ...(n !== undefined ? { meta: kb(n) } : {}) } }),
    ...(i.zip === true ? { fields: [{ label: 'Packed as', value: `${String(i.name || 'one zip')}` }] } : {}),
  }
}

export const deliverTool: ToolDef = {
  name: 'deliver',
  description:
    'Hand files from your computer to the owner, who cannot see them there and gets a card with Open, Save as and Reveal. Text files become Bot files (versioned); anything else is copied as it is.',
  properties: {
    paths: { type: 'array', items: { type: 'string' }, description: `Files or folders in /home/box or /tmp (absolute, or relative to /home/box), at most ${MAX_PATHS}` },
    note: S('One line shown on the card'),
    zip: { type: 'boolean', description: 'Pack everything into one zip (for folders and many files)' },
    name: S('Name of the zip (default: the folder name, or delivery.zip)'),
  },
  required: ['paths'],
  parentOnly: true,
  present: presentDeliver,
  summary: (i) => `Deliver ${(Array.isArray(i.paths) ? i.paths : []).slice(0, 3).join(', ')}`,
  async run(i, c) {
    const { ctx, t } = c
    if (!ctx.plugins.idsFor(t.agent).includes('files')) throw new Error('Delivering needs the Files plugin (it holds delivered files). Ask the owner to turn it on.')
    if (!Array.isArray(i.paths) || !i.paths.length || i.paths.length > MAX_PATHS) throw new Error(`"paths" must list 1-${MAX_PATHS} paths`)
    const inBox = (p: unknown): string => {
      try { return boxPath(str(p, 'paths')) } catch (e) {
        if (e instanceof PrivatePathError) ctx.audit.log('chrome_exfil_blocked', t.agent.id, { agentId: t.agent.id, tool: 'deliver', path: String(p) }) // tool and path only
        throw e
      }
    }
    const requested = i.paths.map(inBox)
    // An owner click on a card may carry the taint of the turn that made the files; the model cannot set it.
    const source = c.authorizedBy === 'owner' && typeof i._source === 'string' && i._source ? i._source : [...c.turn.sources][0]
    const zip = i.zip === true

    const sb = ctx.slots.get('sandbox', { agent: t.agent })
    const listing = await sb.exec(t.agent.id, expandScript(requested), { timeoutSec: 30, signal: c.signal, maxOutput: LISTING_CHARS })
    if (listing.cut) throw new Error(`Too many files (over ${MAX_FOLDER_FILES}); deliver a smaller folder`)
    if (listing.exitCode !== 0) throw new Error(`Those files could not be listed (exit code ${listing.exitCode ?? 'unknown'}), so nothing was delivered. Try again, or deliver fewer paths`)
    const { files, folders } = readExpanded(listing.output, requested)
    if (!files.length) throw new Error('Nothing to deliver: those folders have no files')
    if (!zip && folders && files.length > LOOSE_FOLDER_FILES) throw new Error(`That is ${files.length} files. Pass zip=true to deliver them as one zip`)

    // One file in memory at a time when delivering loose files; a zip keeps its deflated entries only, never the originals.
    const stored: DeliveredData['files'] = [], problems: string[] = [], notes: string[] = []
    const keep = async (name: string, data: Buffer, from: string[]) => {
      try {
        const row = await storeDelivered(ctx, t.agent.id, name, data, { source })
        stored.push(deliveredFile(row, data.length))
        const seen = done.get(c.turn) ?? new Set<string>()
        from.forEach((p) => seen.add(p))
        done.set(c.turn, seen)
      } catch (e) {
        problems.push(`${name}: ${(e as Error).message}`)
      }
    }
    /** A file already under ~/files is in the Bot's folder on disk (the mount): register it there, copy nothing. */
    const adopt = async (p: string) => {
      try {
        const row = await adoptDelivered(ctx, t.agent.id, p.slice(BOX_FILES.length + 1), { source })
        stored.push(deliveredFile(row, row.size ?? 0))
        const big = unreadNote(row)
        if (big) notes.push(big)
        const seen = done.get(c.turn) ?? new Set<string>()
        seen.add(p)
        done.set(c.turn, seen)
      } catch (e) {
        problems.push(`${path.posix.basename(p)}: ${(e as Error).message}`)
      }
    }
    if (!sb.copyOut) throw new Error('This sandbox cannot copy files out')
    const copyOut = (p: string) => sb.copyOut!(t.agent.id, p, { signal: c.signal })
    if (zip) {
      let total = 0
      const base = (p: string) => path.posix.dirname(requested.find((r) => p === r || p.startsWith(`${r}/`)) ?? p)
      const names = uniqueNames(files.map((p) => path.posix.relative(base(p), p)))
      const first = path.posix.basename(requested[0]!)
      const zipName = typeof i.name === 'string' && i.name.trim() ? i.name.trim().replace(/(\.zip)?$/i, '.zip') : requested.length === 1 && folders ? `${first}.zip` : 'delivery.zip'
      const z = zipBuilder()
      for (const [k, p] of files.entries()) {
        const data = await copyOut(p)
        total += data.length
        if (total > COPY_CALL_MAX) throw new Error(`Over ${COPY_CALL_MAX / 1_048_576} MB in one zip. Deliver the big files without zip, or zip them in your computer first and deliver that`)
        z.add(names[k]!, data)
      }
      await keep(zipName, z.finish(), files)
    } else {
      const names = uniqueNames(files.map((p) => path.posix.basename(p)))
      const there = (p: string) => p.startsWith(`${BOX_FILES}/`), away = files.filter((p) => !there(p)).map(inBox)
      const big = new Map(away.length ? parseScan((await sb.exec(t.agent.id, bigScript(away), { timeoutSec: 30, signal: c.signal, maxOutput: LISTING_CHARS })).output).map((f) => [f.path, f.size]) : [])
      /** Over COPY_FILE_MAX: it never passes through memory. The box puts it in ~/files itself and it is registered there. */
      const place = async (p: string, name: string, size: number) => {
        const placed = cleanName(name)
        assertRoomFor(ctx.cfg.dataRoot, size)
        const r = await sb.exec(t.agent.id, placeScript(p, placed, size), { timeoutSec: 3600, signal: c.signal })
        if (r.exitCode !== 0) throw new Error(`it could not be copied (${r.output.split('\n').filter((l) => l.trim() && !l.startsWith('[notice')).at(-1)?.slice(0, 200) ?? `exit code ${r.exitCode}`})`)
        await adopt(`${BOX_FILES}/${placed}`)
        done.get(c.turn)?.add(p)
      }
      for (const [k, p] of files.entries()) {
        if (there(p)) { await adopt(p); continue }
        try {
          const size = big.get(p)
          if (size) await place(p, names[k]!, size)
          else await keep(names[k]!, await copyOut(p), [p])
        } catch (e) { // the other files still go
          if (c.signal.aborted || e instanceof PrivatePathError) throw e
          problems.push(`${path.posix.basename(p)}: ${(e as Error).message}`)
        }
      }
    }
    if (!stored.length) throw new Error(`Could not deliver: ${problems.join('; ')}`)
    ctx.audit.log('deliver', t.agent.id, { files: stored.map((f) => ({ name: f.name, size: f.size })), ...(source ? { source } : {}) })
    const note = typeof i.note === 'string' ? i.note.slice(0, 500) : undefined
    postDelivered(c, stored, { ...(zip ? { zipped: true } : {}), ...(note ? { note } : {}) })
    return [`Delivered to the owner: ${stored.map((f) => `${f.name} (${kb(f.size)})`).join(', ')}. They are in your Bot files.`, ...notes, ...problems.map((p) => `Not delivered: ${p}`)].join('\n')
  },
}
