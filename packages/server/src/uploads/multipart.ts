import { assertRoom, discardStaged, openSink, stageStream, type Staged } from './blobs.js'
import { HttpError } from '../util.js'

export interface Upload { fields: Record<string, string>; file?: { name: string; staged: Staged } }
const FIELD_MAX = 64 * 1024

const streamedUploadPaths = new Set<string>()
const streamedBodies = new Map<string, { method: string; path: RegExp }>()
/** A route that streams its body through `readUpload` registers its path, so the shared API body cap lets multipart through there only. */
export const allowStreamedUpload = (path: string): void => { streamedUploadPaths.add(path) }
/** The same for a route whose whole body is one file: it must read it with `readBody` (or `stageStream`) and never hold it. */
export const allowStreamedBody = (method: string, path: RegExp): void => { streamedBodies.set(`${method} ${path.source}`, { method, path }) }
/** Whether the body of this request goes to disk as it arrives, so the shared in-memory cap does not apply. */
export const isStreamedUpload = (method: string, path: string, contentType = ''): boolean =>
  (streamedUploadPaths.has(path) && /^multipart\/form-data/i.test(contentType)) || [...streamedBodies.values()].some((s) => s.method === method && s.path.test(path))

/** A request body that is one file, streamed to a temp file in the blob dir with the disk checked before and while it arrives. The caller must `discardStaged` it. `max`: for a route that can use only so much; it is refused there, whatever length the request claims. */
export async function readBody(req: Request, root: string, max?: { bytes: number; say: string }): Promise<Staged> {
  if (!req.body) throw new HttpError(400, 'No file in the request')
  const claimed = Number(req.headers.get('content-length')) || 0
  if (max && claimed > max.bytes) throw new HttpError(413, max.say)
  assertRoom(root, claimed)
  const body = req.body as unknown as AsyncIterable<Uint8Array>
  if (!max) return stageStream(root, body)
  return stageStream(root, (async function* () {
    let n = 0
    for await (const c of body) { if ((n += c.length) > max.bytes) throw new HttpError(413, max.say); yield c }
  })())
}

/**
 * Streaming multipart/form-data: the one `file` part goes straight to a temp file in the blob dir (hashed on the fly), so memory
 * stays at one chunk whatever the size. The only limit is the disk, checked while it arrives (`openSink`); `maxBytes` is for a caller
 * that wants a lower one. Other parts are small text fields. The temp file is removed on
 * any error (malformed body, aborted request, full disk). Hand-rolled because the body must never be buffered whole.
 */
export async function readUpload(body: AsyncIterable<Uint8Array> | null | undefined, contentType: string | undefined, root: string, maxBytes = Infinity): Promise<Upload> {
  const m = /^multipart\/form-data;.*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? '')
  if (!m || !body) throw new HttpError(400, 'No file in the upload')
  const delim = Buffer.from(`--${m[1] ?? m[2]}`)
  const mark = Buffer.from(`\r\n--${m[1] ?? m[2]}`)
  const out: Upload = { fields: {} }
  type Part = { name: string; filename?: string; sink?: Awaited<ReturnType<typeof openSink>>; field?: Buffer[]; fieldLen: number; skip: boolean }
  let state: 'start' | 'headers' | 'body' | 'done' = 'start'
  let part: Part | undefined
  let buf: Buffer = Buffer.alloc(0)
  let total = 0
  const write = async (c: Buffer) => {
    if (!part || !c.length) return
    if (part.sink) await part.sink.write(c)
    else if (part.field && (part.fieldLen += c.length) <= FIELD_MAX) part.field.push(c)
  }
  const end = async () => {
    const p = part!
    part = undefined
    if (p.sink) { const staged = await p.sink.finish().catch(async (e) => { await p.sink!.abort(); throw e }); out.file = { name: p.filename!, staged } } // a failed close must not leave the temp behind
    else if (p.field) out.fields[p.name] = Buffer.concat(p.field).toString('utf8')
  }
  try {
    for await (const chunk of body) {
      if ((total += chunk.length) > maxBytes) throw new HttpError(413, 'That upload is too large')
      const c = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.length) // no copy
      buf = buf.length ? Buffer.concat([buf, c]) : c
      for (;;) {
        if (state === 'start') {
          const i = buf.indexOf(delim)
          if (i < 0) { buf = buf.subarray(Math.max(0, buf.length - delim.length)); break }
          if (buf.length < i + delim.length + 2) { buf = buf.subarray(i); break }
          const tail = buf.toString('latin1', i + delim.length, i + delim.length + 2)
          buf = buf.subarray(i + delim.length + 2)
          if (tail === '--') { state = 'done'; break }
          state = 'headers'
        } else if (state === 'headers') {
          const i = buf.indexOf('\r\n\r\n')
          if (i < 0) { if (buf.length > 16 * 1024) throw new HttpError(400, 'Malformed upload'); break }
          const h = buf.toString('utf8', 0, i)
          buf = buf.subarray(i + 4)
          const name = /name="([^"]*)"/i.exec(h)?.[1] ?? ''
          const fn = /filename="([^"]*)"/i.exec(h)?.[1]
          // Only the first `file` part is kept; any other file part is read past and dropped.
          const keep = fn !== undefined && name === 'file' && !out.file
          part = { name, fieldLen: 0, skip: fn !== undefined && !keep, ...(keep ? { filename: fn, sink: await openSink(root) } : fn === undefined ? { field: [] } : {}) }
          state = 'body'
        } else if (state === 'body') {
          const i = buf.indexOf(mark)
          if (i >= 0) { await write(buf.subarray(0, i)); await end(); buf = buf.subarray(i + 2); state = 'start'; continue }
          const keep = Math.min(buf.length, mark.length - 1)
          await write(buf.subarray(0, buf.length - keep))
          buf = buf.subarray(buf.length - keep)
          break
        } else { buf = Buffer.alloc(0); break }
      }
    }
    if (state !== 'done') throw new HttpError(400, 'The upload was cut off')
    return out
  } catch (e) {
    await part?.sink?.abort()
    if (out.file) discardStaged(out.file.staged)
    throw e
  }
}
