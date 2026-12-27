import { createHash } from 'node:crypto'
import { CHUNKED_TRANSFER, MAX_FILE_BYTES, TRANSFER_CHUNK_BYTES, type AuthorizedBy, type RequestFrame, type ResponseFrame } from '@boathouse/protocol'
import { HELPER_RESTARTED, MachineOfflineError, OFFLINE_MESSAGE, type Bridge } from './bridge.js'
import { uid } from './util.js'

/**
 * Whole-file read/upload over the bridge. A daemon that said `chunked-transfer-v1` in hello gets <= 1 MiB chunks, one in flight, each its own
 * request; the daemon's own `nextOffset` decides where to continue, so a dropped link or restarted daemon resumes from what it holds, never from 0.
 * Progress-based: a chunk has its own timeout, the transfer has none. After `maxStalls` consecutive attempts with no new bytes it fails visibly.
 * An older daemon (no flag) gets the single-frame `read` / `upload` it always did.
 */
export interface TransferOpts {
  signal?: AbortSignal
  /** Raw bytes per chunk (<= 1 MiB; tests use less). */
  chunkBytes?: number
  /** One chunk's answer must arrive within this (default 60 s). */
  chunkTimeoutMs?: number
  /** How long to wait for an offline computer to come back before that counts as a stalled attempt (default 30 s). */
  offlineWaitMs?: number
  /** Consecutive attempts without progress before giving up (default 5). */
  maxStalls?: number
  onChunk?: (c: { dir: 'up' | 'down'; offset: number; length: number }) => void
}

/** What to upload: bytes, or a file read a piece at a time (any size), whose content must stay the same until the upload ends. */
export type UploadSource = Buffer | { size: number; read(offset: number, length: number): Promise<Buffer> }

const SINGLE_TIMEOUT_MS = 60_000
class Stall extends Error {}
const failure = (f: ResponseFrame): string | undefined => (f.type === 'refused' ? `The computer refused: ${f.reason}` : f.type === 'file_error' ? f.message : undefined)

function chunked(bridge: Bridge, machineId: string | undefined): string | undefined {
  const m = bridge.connectedMachine(machineId)
  return m && (!machineId || m.machineId === machineId) && m.caps?.includes(CHUNKED_TRANSFER) ? m.machineId : undefined
}

/** One request; link trouble (offline, timeout, the daemon said hello again, its helper restarted) becomes a Stall. */
async function attempt(bridge: Bridge, machineId: string, frame: RequestFrame, o: TransferOpts): Promise<ResponseFrame> {
  const ac = new AbortController()
  let reconnected = false
  const onUser = () => ac.abort()
  o.signal?.addEventListener('abort', onUser, { once: true })
  const off = bridge.onOnline(machineId, () => { reconnected = true; ac.abort() }) // the daemon is back: stop waiting on an answer that may be lost
  try {
    const f = await bridge.request(frame, { machineId, timeoutMs: o.chunkTimeoutMs ?? SINGLE_TIMEOUT_MS, signal: ac.signal })
    if (f.type === 'refused' && f.reason === HELPER_RESTARTED) throw new Stall(f.reason)
    return f
  } catch (e) {
    if (e instanceof Stall) throw e
    if (reconnected && !o.signal?.aborted) throw new Stall('reconnected')
    if (e instanceof MachineOfflineError || (e as Error).message === OFFLINE_MESSAGE) throw new Stall(OFFLINE_MESSAGE)
    throw e
  } finally { off(); o.signal?.removeEventListener('abort', onUser) }
}

const waitOnline = (bridge: Bridge, machineId: string, o: TransferOpts) => new Promise<void>((res) => {
  if (bridge.isOnline(machineId)) return void setTimeout(res, 300) // link may be half-dead: give its hello a moment
  const t = setTimeout(() => { off(); res() }, o.offlineWaitMs ?? 30_000)
  const off = bridge.onOnline(machineId, () => { clearTimeout(t); res() })
})

export async function readFileVia(bridge: Bridge, machineId: string | undefined, path: string, authorizedBy: AuthorizedBy, o: TransferOpts): Promise<Buffer> {
  const mid = chunked(bridge, machineId)
  if (!mid) {
    const f = await bridge.request({ type: 'read', requestId: uid(), path, authorizedBy }, { timeoutMs: SINGLE_TIMEOUT_MS, machineId, signal: o.signal })
    const bad = failure(f)
    if (bad) throw new Error(bad)
    if (f.type !== 'file' || f.contentBase64 === undefined) throw new Error('Unexpected response from the computer')
    return Buffer.from(f.contentBase64, 'base64')
  }
  const size = Math.min(o.chunkBytes ?? TRANSFER_CHUNK_BYTES, TRANSFER_CHUNK_BYTES)
  const max = o.maxStalls ?? 5
  let parts: Buffer[] = [], got = 0, total = -1, stalls = 0, refetched = false
  for (;;) {
    if (o.signal?.aborted) throw new Error('Cancelled')
    o.onChunk?.({ dir: 'down', offset: got, length: size })
    let f: ResponseFrame
    try { f = await attempt(bridge, mid, { type: 'read_chunk', requestId: uid(), path, offset: got, length: size, authorizedBy }, o) } catch (e) {
      if (!(e instanceof Stall)) throw e
      if (++stalls >= max) throw new Error(OFFLINE_MESSAGE)
      await waitOnline(bridge, mid, o)
      continue // re-request from what is assembled
    }
    const bad = failure(f)
    if (bad) throw new Error(bad)
    if (f.type !== 'file_chunk') throw new Error('Unexpected response from the computer')
    if ((total >= 0 && f.total !== total) || f.offset !== got) { // the file changed under us
      if (refetched) throw new Error('The file kept changing while it was being read')
      refetched = true; parts = []; got = 0; total = -1; continue
    }
    total = f.total
    const b = Buffer.from(f.contentBase64, 'base64')
    parts.push(b); got += b.length; stalls = 0
    if (f.eof) {
      const all = Buffer.concat(parts)
      if (all.length === total && (!f.sha256 || createHash('sha256').update(all).digest('hex') === f.sha256)) return all
      if (refetched) throw new Error('The file did not arrive intact (checksum mismatch)')
      refetched = true; parts = []; got = 0; total = -1
    } else if (!b.length) throw new Error('Unexpected empty chunk from the computer')
  }
}

export async function uploadFileVia(bridge: Bridge, machineId: string | undefined, path: string, content: UploadSource, authorizedBy: AuthorizedBy, o: TransferOpts): Promise<ResponseFrame> {
  const total = Buffer.isBuffer(content) ? content.length : content.size
  const read = async (at: number, end: number): Promise<Buffer> => {
    if (Buffer.isBuffer(content)) return content.subarray(at, end)
    const b = await content.read(at, end - at)
    if (b.length !== end - at) throw new Error('The file changed while it was being sent')
    return b
  }
  const size = Math.min(o.chunkBytes ?? TRANSFER_CHUNK_BYTES, TRANSFER_CHUNK_BYTES)
  const mid = total > size ? chunked(bridge, machineId) : undefined // one frame is fine when it fits a chunk
  if (!mid) {
    if (total > MAX_FILE_BYTES) throw new Error(`The Tabs helper on that computer is too old to take a file over ${MAX_FILE_BYTES / 1_048_576} MB. Update Tabs there, then try again.`)
    const f = await bridge.request({ type: 'upload', requestId: uid(), path, contentBase64: (await read(0, total)).toString('base64'), authorizedBy }, { timeoutMs: SINGLE_TIMEOUT_MS, machineId, signal: o.signal })
    const bad = failure(f)
    if (bad) throw new Error(bad)
    return f
  }
  const hash = createHash('sha256')
  for (let at = 0; at < total; at += TRANSFER_CHUNK_BYTES) {
    if (o.signal?.aborted) throw new Error('Cancelled')
    hash.update(await read(at, Math.min(total, at + TRANSFER_CHUNK_BYTES)))
  }
  const sha256 = hash.digest('hex')
  const transferId = uid()
  const max = o.maxStalls ?? 5
  let offset = 0, best = 0, stalls = 0, sync = false, finished = false
  const status = (abort = false): RequestFrame => ({ type: 'transfer_status', requestId: uid(), transferId, path, ...(abort ? { abort: true } : {}), authorizedBy })
  try {
    for (;;) {
      if (o.signal?.aborted) throw new Error('Cancelled')
      const end = Math.min(total, offset + size)
      let frame: RequestFrame
      if (sync) frame = status()
      else {
        o.onChunk?.({ dir: 'up', offset, length: end - offset })
        frame = { type: 'upload_chunk', requestId: uid(), transferId, path, offset, total, contentBase64: (await read(offset, end)).toString('base64'), ...(end === total ? { sha256 } : {}), authorizedBy }
      }
      let f: ResponseFrame
      try { f = await attempt(bridge, mid, frame, o) } catch (e) {
        if (!(e instanceof Stall)) throw e
        if (++stalls >= max) throw new Error(OFFLINE_MESSAGE)
        await waitOnline(bridge, mid, o)
        sync = true // ask the daemon what it holds before sending more
        continue
      }
      const bad = failure(f)
      if (bad) throw new Error(bad)
      if (f.type === 'file') { finished = true; return f }
      if (f.type !== 'chunk_ack') throw new Error('Unexpected response from the computer')
      const wasSync = sync
      sync = false
      if (f.nextOffset > best) { best = f.nextOffset; stalls = 0 } else if (!wasSync && ++stalls >= max) throw new Error('The computer kept refusing the upload chunks')
      offset = Math.min(total, f.nextOffset)
    }
  } finally {
    if (!finished) void bridge.request(status(true), { machineId: mid, timeoutMs: 10_000 }).catch(() => {}) // best effort: drop the half-written file
  }
}
