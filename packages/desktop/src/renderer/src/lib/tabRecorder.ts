import { REC_MAX_BYTES, glide, recMime } from '../../../shared/recording'
import { REC_CURSOR, WHITE } from './artColors'

/**
 * Screen recording of one page tab (the owner's, or a Bot's own). Main hands over JPEG frames of the page (main/webRecording.ts); they are drawn on a canvas
 * with the cursor and key chips, and a MediaRecorder encodes the canvas (MP4 where Chromium writes H.264, else WebM). The file is saved by main under browser-artifacts.
 * ponytail: frames come from capturePage in a loop, so a heavy page records below the chosen rate; a native screencast would need a second capture path.
 */
export interface RecOpts { fps: 30 | 60; /** Settings > Backup & storage > Keep page captures and recordings for. */ keepDays?: number; /** Draw pressed keys and mouse presses (the owner's option; main never sends keys typed in a password field). */ overlays: boolean; /** A Bot recording: always draw its gliding cursor. */ bot?: boolean }
export interface RecResult { ok: true; path: string; bytes: number; secs: number; truncated: boolean; /** What ended one that stopped by itself. */ why?: 'size' | 'disk'; /** The recording as a file, to attach to a chat. */ file: File }
interface Run { guest: number; stop(): Promise<RecResult | { ok: false; error: string }>; point(x: number, y: number, press: boolean): void; key(label: string): void; done: Promise<RecResult | { ok: false; error: string }> }
const runs = new Map<number, Run>()
/** Recordings that stopped by themselves (size, disk), until somebody asks for the file: only then can they be told why. */
const ended = new Map<number, Run['done']>()
export const isRecording = (guest: number): boolean => runs.has(guest) || ended.has(guest)
const MAX_W = 1280

export async function startRecording(guest: number, o: RecOpts): Promise<{ ok: true } | { ok: false; error: string }> {
  const d = window.desktop.web
  if (!d) return { ok: false, error: 'Recording needs the Tabs app' }
  if (runs.has(guest)) return { ok: false, error: 'This tab is already being recorded' }
  const fmt = recMime((m) => MediaRecorder.isTypeSupported(m))
  if (!fmt) return { ok: false, error: 'This computer cannot record video' }
  const size = await d.recBegin(guest, o.overlays && !o.bot)
  if (!size) return { ok: false, error: 'This tab cannot be recorded' }
  const scale = Math.min(1, MAX_W / size.w)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(size.w * scale); canvas.height = Math.round(size.h * scale)
  const g = canvas.getContext('2d')!
  const chunks: Blob[] = []
  let bytes = 0, truncated = false, live = true
  const mr = new MediaRecorder(canvas.captureStream(o.fps), { mimeType: fmt.mime, videoBitsPerSecond: 4_000_000 })
  const t0 = Date.now()
  let finish!: (r: RecResult | { ok: false; error: string }) => void
  const done = new Promise<RecResult | { ok: false; error: string }>((r) => { finish = r })
  let writing = Promise.resolve(), refused = false // pieces go to main's file in order; once one is refused the rest would leave a hole
  const halt = () => { if (mr.state === 'recording') { truncated = true; live = false; ended.set(guest, done); mr.stop() } }
  mr.ondataavailable = (e) => {
    const piece = e.data
    if (piece.size) {
      writing = writing.then(async () => {
        if (refused) return
        if (await d.recWrite(guest, new Uint8Array(await piece.arrayBuffer()), fmt.ext).catch(() => false)) { chunks.push(piece); bytes += piece.size } else { refused = true; halt() }
      })
    }
    if (bytes >= REC_MAX_BYTES * 0.95) halt()
  }
  mr.onstop = () => {
    live = false; runs.delete(guest)
    const secs = Math.round((Date.now() - t0) / 1000)
    void (async () => {
      await writing
      void d.recEnd(guest)
      const path = await d.recSave(guest, o.keepDays).catch(() => null)
      // The File wraps the pieces the browser already keeps (on disk when they are big): nothing is copied.
      finish(path ? { ok: true, path, bytes, secs, truncated: truncated || refused, ...(refused ? { why: 'disk' as const } : truncated ? { why: 'size' as const } : {}), file: new File(chunks, path.split('/').pop() ?? `recording.${fmt.ext}`, { type: fmt.mime.split(';')[0] }) } : { ok: false, error: refused ? 'The recording could not be saved: the disk is nearly full' : 'The recording could not be saved' })
    })()
  }
  // Cursor (glides to each press), ripple on a press, key chips.
  let cur = { x: size.w / 2, y: size.h / 2 }, from = cur, to = cur, moveAt = 0
  let ripple: { x: number; y: number; at: number } | null = null
  let keys: { label: string; at: number }[] = []
  const showCursor = o.bot === true || o.overlays
  const draw = (img: ImageBitmap | null) => {
    if (img) { g.drawImage(img, 0, 0, canvas.width, canvas.height); img.close() }
    const now = Date.now()
    cur = glide(from, to, (now - moveAt) / 350)
    if (!showCursor) return
    g.save(); g.scale(scale, scale)
    if (ripple && now - ripple.at < 500) { const k = (now - ripple.at) / 500; g.strokeStyle = `rgba(255,255,255,${1 - k})`; g.lineWidth = 3; g.beginPath(); g.arc(ripple.x, ripple.y, 8 + 22 * k, 0, 7); g.stroke(); g.strokeStyle = `rgba(30,110,255,${1 - k})`; g.lineWidth = 1.5; g.stroke() }
    if (o.bot || ripple) { g.translate(cur.x, cur.y); g.fillStyle = REC_CURSOR; g.strokeStyle = WHITE; g.lineWidth = 1.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 15); g.lineTo(4, 11.5); g.lineTo(7, 18.5); g.lineTo(9.6, 17.4); g.lineTo(6.6, 10.6); g.lineTo(12, 10.4); g.closePath(); g.fill(); g.stroke() }
    g.restore()
    keys = keys.filter((k) => now - k.at < 1600).slice(-5)
    if (keys.length) {
      g.save(); g.font = '600 15px -apple-system, system-ui, sans-serif'; g.textBaseline = 'middle'
      const ws = keys.map((k) => g.measureText(k.label).width + 20), total = ws.reduce((a, b) => a + b + 6, -6)
      let x = (canvas.width - total) / 2
      keys.forEach((k, i) => { g.fillStyle = 'rgba(20,20,24,.82)'; g.beginPath(); g.roundRect(x, canvas.height - 52, ws[i]!, 30, 8); g.fill(); g.fillStyle = WHITE; g.fillText(k.label, x + 10, canvas.height - 37); x += ws[i]! + 6 })
      g.restore()
    }
  }
  const loop = async () => {
    const gap = 1000 / o.fps
    let misses = 0
    while (live) {
      const at = Date.now()
      const jpeg = await d.recFrame(guest, MAX_W).catch(() => null)
      if (jpeg) misses = 0; else if (++misses > 60 && mr.state === 'recording') { live = false; mr.stop(); break } // the page is gone: save what there is
      let img: ImageBitmap | null = null
      if (jpeg) img = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' })).catch(() => null)
      if (!live) { img?.close(); break }
      draw(img)
      await new Promise((r) => setTimeout(r, Math.max(0, gap - (Date.now() - at))))
    }
  }
  const run: Run = {
    guest, done,
    point: (x, y, press) => { from = cur; to = { x, y }; moveAt = Date.now(); if (press) ripple = { x, y, at: Date.now() + (o.bot ? 350 : 0) } },
    key: (label) => { if (o.overlays) keys.push({ label, at: Date.now() }) },
    stop: async () => { if (mr.state === 'recording') { live = false; mr.stop() } return done },
  }
  runs.set(guest, run); ended.delete(guest)
  draw(null)
  mr.start(1000)
  void loop()
  return { ok: true }
}

/** Stops the recording of this tab and resolves when its file is saved. */
export const stopRecording = (guest: number): Run['done'] => {
  const r = runs.get(guest)?.stop() ?? ended.get(guest)
  ended.delete(guest)
  return r ?? Promise.resolve({ ok: false, error: 'This tab is not being recorded' })
}

/** One subscription for the whole window: input main reports on a recorded tab, and a Bot's start/stop requests. `prefs` is read at each start. */
export function listenRecording(prefs: () => { fps: 30 | 60; overlays: boolean; keepDays?: number }): () => void {
  const d = window.desktop.web
  if (!d) return () => {}
  const off1 = d.onRecInput((e) => { const r = runs.get(e.guestId); if (!r) return; if (e.k === 'key') r.key(e.label); else r.point(e.x, e.y, true) })
  const off2 = d.onRecCmd((c) => {
    void (async () => {
      let out: Parameters<typeof d.recReply>[1]
      if (c.op === 'start') { const s = await startRecording(c.guestId, { ...prefs(), bot: true }); out = s.ok ? { ok: true } : s }
      else { const r = await stopRecording(c.guestId); out = r.ok ? { ok: true, path: r.path, bytes: r.bytes, secs: r.secs, truncated: r.truncated, ...(r.why ? { why: r.why } : {}) } : r }
      await d.recReply(c.id, out)
    })()
  })
  return () => { off1(); off2() }
}
