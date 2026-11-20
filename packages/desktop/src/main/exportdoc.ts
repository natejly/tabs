// Pure side of `desktop:exportDoc` (no electron import: tests load this directly).
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { redactSecrets } from '@boathouse/protocol/redact'

const FORMATS = { md: 'Markdown', html: 'HTML', pdf: 'PDF' } as const
export type ExportFormat = keyof typeof FORMATS

/** The renderer's arguments, checked: a safe file name (no path), an allow-listed format, a text payload. */
export function parseExport(name: unknown, format: unknown, payload: unknown): { file: string; ext: ExportFormat; label: string; payload: string } {
  if (typeof name !== 'string' || typeof format !== 'string' || typeof payload !== 'string' || !Object.hasOwn(FORMATS, format)) throw new Error('Bad export')
  if (payload.length > 64_000_000) throw new Error('Document too large to export')
  const stem = (name.split(/[\\/]/).pop() ?? '').replace(/[:*?"<>|\u0000-\u001f]/g, '_').trim().replace(/^\.+/, '').slice(0, 100) || 'document'
  const ext = format as ExportFormat
  return { file: `${stem}.${ext}`, ext, label: FORMATS[ext], payload: redactSecrets(payload) } // secret shapes only: `redact` would rewrite /Users paths in the user's document
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i
/** Images that go beside an exported .md: relative paths only (no `..`, no drive or leading `/`, no dot-leading segment such as `.ssh`), an image extension, bytes as given. Anything else is dropped. */
export function parseAssets(a: unknown): { path: string; data: Buffer }[] {
  if (!Array.isArray(a)) return []
  return a.flatMap((x) => {
    const p = typeof x?.path === 'string' ? x.path.replace(/^(\.\/)+/, '') : ''
    const ok = p && !p.startsWith('/') && !/^[a-z]:/i.test(p) && !p.includes('\\') && !p.includes('\0') && !p.split('/').some((s: string) => s.startsWith('.') || !s) && IMAGE_EXT.test(p)
    return ok && (x.data instanceof ArrayBuffer || ArrayBuffer.isView(x.data)) ? [{ path: p as string, data: Buffer.from(x.data as ArrayBuffer) }] : []
  })
}

/** US Letter where the owner is (US, Canada, Mexico locales), else A4. */
export const pdfPageSize = (locale: string): 'Letter' | 'A4' => (/^[a-z]{2,3}[-_](US|CA|MX)\b/i.test(locale) ? 'Letter' : 'A4')

/**
 * Writes the export's images beside the .md. Nothing is written through a symlink (every folder under `dir` and the file itself are checked with lstat) and a file that already exists stays
 * (exclusive create, which also refuses a dangling link). Returns how many were written.
 */
export function writeAssets(dir: string, assets: { path: string; data: Buffer }[]): number {
  let n = 0
  for (const a of assets) {
    const to = path.join(dir, a.path)
    if (!to.startsWith(dir + path.sep)) continue
    try {
      let cur = dir
      for (const seg of a.path.split('/').slice(0, -1)) {
        cur = path.join(cur, seg)
        let st: ReturnType<typeof lstatSync> | undefined
        try { st = lstatSync(cur) } catch { /* missing: made below */ }
        if (!st) mkdirSync(cur)
        else if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('not a plain folder')
      }
      writeFileSync(to, a.data, { flag: 'wx' }) // O_EXCL|O_CREAT: never follows a link, never overwrites
      n++
    } catch { /* one that cannot be written safely is skipped */ }
  }
  return n
}
