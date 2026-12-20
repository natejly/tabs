import fs from 'node:fs'
import { readRange, type Staged } from './blobs.js'
import { cleanName, detectKind, type Detected } from './detect.js'
import { extract, ExtractError } from './extract.js'
import { MAX_EXTRACT_CHARS, MB, partialNote, EXTRACT_READ_MAX, UNPARSED } from './limits.js'
import { HttpError } from '../util.js'

/** Set by the files plugin: text standing in for extraction when a file is password-protected or is an original the viewers open (archive, database, book). Undefined = extract as usual. */
export const preExtract: { fn?: (name: string, d: Detected, bytes: Buffer) => Promise<string | undefined> } = {}

/** The detect + extract half of `prepareStaged`, with nothing stored: also what Gmail and Drive attachments are read with. `keep`: the original belongs in the blob store. */
export async function readStaged(rawName: string, st: Staged): Promise<{ name: string; d: Detected; keep: boolean; text: string; pages?: number; sheets?: string[] }> {
  const name = cleanName(rawName)
  const whole = st.size <= EXTRACT_READ_MAX
  let d: Detected, bytes: Buffer
  try {
    bytes = whole ? fs.readFileSync(st.path) : readRange(st.path, 0, 64 * 1024)
    d = detectKind(name, bytes, !whole)
  } catch (e) {
    throw new HttpError(400, (e as Error).message)
  }
  const textual = d.kind === 'text' || d.kind === 'csv'
  const big = textual && st.size > MAX_EXTRACT_CHARS
  // Plain text keeps no blob unless it is too big for the text row; everything else always keeps its original.
  const keep = !textual || big
  let x: { text: string; pages?: number; sheets?: string[] }, x0: string | undefined
  if (big) {
    const head = whole ? bytes.subarray(0, MAX_EXTRACT_CHARS) : readRange(st.path, 0, MAX_EXTRACT_CHARS)
    const cut = head.subarray(0, Math.max(head.lastIndexOf(10), 1))
    const rows = d.kind === 'csv' ? cut.toString('utf8').split('\n').length : 0
    x = { text: `${cut.toString('utf8')}\n${partialNote(d.kind === 'csv' ? `the first ${rows.toLocaleString('en-US')} rows` : `the first ${cut.length.toLocaleString('en-US')} characters of ${Math.round(st.size / MB)} MB`)}` }
  } else if (whole && (x0 = await preExtract.fn?.(name, d, bytes)) !== undefined) {
    x = { text: x0 }
  } else if (!whole && !textual && d.kind !== 'image') {
    x = { text: partialNote(UNPARSED) }
  } else {
    try {
      x = await extract(d.kind, whole ? bytes : Buffer.alloc(0))
    } catch (e) {
      if (!(e instanceof ExtractError) || (e.code !== 'timeout' && e.code !== 'limit')) throw new HttpError(400, e instanceof ExtractError ? e.message : "Couldn't read that file")
      x = { text: partialNote('no text: this file is too big or slow to read here') }
    }
  }
  return { name, d, keep, text: x.text, ...(x.pages ? { pages: x.pages } : {}), ...(x.sheets ? { sheets: x.sheets } : {}) }
}

