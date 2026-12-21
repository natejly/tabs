import type { Detected } from '../../uploads/detect.js'
import { preExtract } from '../../uploads/read.js'
import { epubChapter, inspectKind, INSPECT_MAX, listArchive, sqlitePage } from './inspect.js'
import { protectionOf } from './unlock.js'

const WORD: Record<string, string> = { pdf: 'PDF', office: 'Office file', odf: 'OpenDocument file', zip: 'zip archive' }

/**
 * What the Bot is told about an original it cannot read as text: a password-protected file says so (its contents stay hidden until the owner unlocks it in the viewer),
 * and an archive, database or book gets a short table of contents. Never throws: a file that will not open is described by its name and size.
 */
export async function describeOriginal(name: string, d: Detected, bytes: Buffer): Promise<string | undefined> {
  const prot = await protectionOf(bytes, name).catch(() => undefined)
  if (prot) return `[${name} is a password-protected ${WORD[prot]}: its contents are hidden until the owner unlocks it in the viewer]`
  if (d.kind !== 'other') return undefined
  const head = `${name}: ${d.ext} file, ${bytes.length.toLocaleString('en-US')} bytes. The original is attached; the owner can open it in the viewer.`
  const kind = inspectKind(name)
  if (bytes.length > INSPECT_MAX || !kind) return head
  try {
    if (kind === 'archive') { const l = await listArchive(bytes, name); return `${head}\nContents (${l.entries.length}${l.truncated ? '+' : ''} entries):\n${l.entries.slice(0, 100).map((e) => `- ${e.name}${e.dir ? '/' : ''}`).join('\n')}` }
    if (kind === 'sqlite') { const p = sqlitePage(bytes); return `${head}\nTables: ${p.tables.join(', ') || '(none)'}` }
    if (kind === 'epub') { const e = await epubChapter(bytes); return `${head}\nChapters: ${e.chapters.slice(0, 100).map((c) => c.title).join('; ')}` }
  } catch { /* described by name and size only */ }
  return head
}
preExtract.fn = describeOriginal
