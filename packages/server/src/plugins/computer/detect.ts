import path from 'node:path'
import { COPY_FILE_MAX } from './docker.js'

/** What the end-of-turn scan looks under, and the types that always earn a card. */
export const SCAN_ROOTS = ['/home/box', '/tmp/outputs']
export const MEDIA_EXT = new Set(['pdf', 'docx', 'xlsx', 'csv', 'md', 'png', 'jpg', 'jpeg', 'svg', 'html', 'zip', 'pptx'])
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', 'site-packages'])
export const MAX_OFFER = 50

export interface Found { path: string; size: number }

/** True for a file the owner might want: under a scan root, no dotfile or cache directory on the way, not empty, within the copy cap. */
export function keep(f: Found): boolean {
  const root = SCAN_ROOTS.find((r) => f.path.startsWith(`${r}/`))
  if (!root || f.size <= 0 || f.size > COPY_FILE_MAX || f.path.length > 600) return false
  return !f.path.slice(root.length + 1).split('/').some((s) => s.startsWith('.') || SKIP_DIRS.has(s))
}
export const isMedia = (p: string): boolean => MEDIA_EXT.has(path.posix.extname(p).slice(1).toLowerCase())

const MADE = /\b(saved|wrote|written|created|generated|exported|produced|made|built|finished|ready|done|attached|here(?:'s| is| are))\b/i
const THING = /\b(files?|reports?|charts?|documents?|spreadsheets?|csv|pdf|image|plot|graph|archive|zip|script|output)\b|\/home\/box|\/tmp\/|~\//i
/** Does the Bot's closing message talk like it made something to hand over? */
export const impliesDeliverable = (text: string): boolean => MADE.test(text) && THING.test(text)

/**
 * The files to offer after a turn. Anything the Bot already delivered is out. Document and media types always qualify; other
 * files (code, data dumps) only when the closing message sounds like a hand-over. Newest first, capped.
 */
export function offer(found: Found[], finalText: string, delivered: ReadonlySet<string> = new Set()): Found[] {
  const fresh = found.filter((f) => keep(f) && !delivered.has(f.path))
  const media = fresh.filter((f) => isMedia(f.path))
  return (media.length ? media : impliesDeliverable(finalText) ? fresh : []).slice(0, MAX_OFFER)
}

/**
 * One exec, no daemon: files newer than this turn's start. The turn's age is measured on the host and turned into an
 * epoch with the box's own clock, so host/VM clock drift cannot hide or invent files. Output: `size\tpath\0` records, with one NUL
 * before the first, so what a login shell's profile prints does not become a part of it (as in expandScript).
 */
export const scanScript = (turnSeconds: number): string =>
  `printf '\\0'; since=$(( $(date +%s) - ${Math.max(1, Math.ceil(turnSeconds))} - 2 )); find ${SCAN_ROOTS.join(' ')} \\( -name '.*' -o -name node_modules -o -name __pycache__ \\) -prune -o -type f -size -${COPY_FILE_MAX + 1}c -size +0c -newermt "@$since" -printf '%s\\t%p\\0' 2>/dev/null | head -z -n 400; true`

export function parseScan(output: string): Found[] {
  const out: Found[] = []
  for (const rec of output.split('\0')) {
    const m = /^(\d+)\t(\/.+)$/.exec(rec.trim())
    if (m) out.push({ size: Number(m[1]), path: m[2]! })
  }
  return out
}
