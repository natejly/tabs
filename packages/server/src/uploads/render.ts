import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** JXA body; paths and numbers arrive as argv, never in the source. Prints {width,height,pages} or {pages, error:'range'}. */
const JXA = `ObjC.import('PDFKit'); ObjC.import('AppKit')
function run(a) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0]))
  if (!doc || doc.isNil()) throw new Error('Not a readable PDF')
  const n = Number(doc.pageCount), i = Number(a[1]) - 1, max = Number(a[3])
  if (i < 0 || i >= n) return JSON.stringify({ pages: n, error: 'range' })
  const pg = doc.pageAtIndex(i), b = pg.boundsForBox(0), rot = Number(pg.rotation) % 180 !== 0
  const w = rot ? b.size.height : b.size.width, h = rot ? b.size.width : b.size.height, k = max / Math.max(w, h)
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k))
  const img = pg.thumbnailOfSizeForBox({ width: W, height: H }, 0)
  const rep = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation)
  const data = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}))
  if (!data.writeToFileAtomically(a[2], true)) throw new Error('Could not write the image')
  return JSON.stringify({ width: Number(rep.pixelsWide), height: Number(rep.pixelsHigh), pages: n })
}`

/** Render one 1-based PDF page to a PNG (long side `maxPx`) with macOS PDFKit; no other tool is needed. */
export async function renderPdfPage(pdf: string, page: number, out: string, maxPx = 1568): Promise<{ width: number; height: number; pages: number }> {
  if (process.platform !== 'darwin') throw new Error('Rendering PDF pages needs macOS')
  const { stdout } = await run('osascript', ['-l', 'JavaScript', '-e', JXA, pdf, String(Math.trunc(page)), out, String(maxPx)], { timeout: 30_000 }).catch((e) => { throw new Error(`Could not render the page: ${String(e.stderr || e.message).trim().slice(0, 200)}`) })
  const r = JSON.parse(stdout) as { width: number; height: number; pages: number; error?: string }
  if (r.error) throw new Error(`This PDF has ${r.pages} page${r.pages === 1 ? '' : 's'}`)
  return { width: r.width, height: r.height, pages: r.pages }
}
