// Tab screen recording, main half (the encoder is the renderer's: lib/tabRecorder.ts runs a MediaRecorder over frames main captures here).
// The same path serves the owner's recording of a page and a Bot's recording_start / recording_stop on one of its own tabs.
import { webContents, type BrowserWindow, type WebContents } from 'electron'
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataFile } from './paths'
import { REC_MAX_BYTES, keyLabel, recExt } from '../shared/recording'
import type { IpcHandle } from './ipc'

const active = new Map<number, () => void>() // guest id -> stop watching input
const pending = new Map<string, { res(v: Rec): void; t: NodeJS.Timeout }>()
type Rec = { ok: true; path?: string; bytes?: number; secs?: number; truncated?: boolean } | { ok: false; error: string }
let seq = 0

/** A webview of the main window (the owner's page or a Bot's tab): the only things that can be recorded. */
const guestOf = (win: BrowserWindow | null, id: unknown): WebContents | null => {
  const wc = Number.isInteger(id) ? webContents.fromId(id as number) : undefined
  return win && !win.isDestroyed() && wc && !wc.isDestroyed() && wc.getType() === 'webview' && wc.hostWebContents?.id === win.webContents.id ? wc : null
}

export function registerRecording(deps: { handle: IpcHandle; getWindow(): BrowserWindow | null }): void {
  const { handle, getWindow } = deps
  const send = (ch: string, v: unknown) => { try { getWindow()?.webContents.send(ch, v) } catch { /* the window is closing */ } }
  handle('desktop:recBegin', async (guestId: unknown, input: unknown) => {
    const wc = guestOf(getWindow(), guestId)
    if (!wc) return null
    active.get(wc.id)?.()
    const id = wc.id
    const onInput = (_e: Electron.Event, i: Electron.InputEvent) => {
      if (i.type !== 'mouseDown') return
      const m = i as { x?: number; y?: number }
      const z = wc.getZoomFactor() || 1
      if (m.x !== undefined && m.y !== undefined) send('web:rec-input', { guestId: id, k: 'mouse', x: m.x / z, y: m.y / z })
    }
    const onKey = (_e: Electron.Event, i: Electron.Input) => {
      if (i.type !== 'keyDown' || i.isAutoRepeat) return
      const label = keyLabel(i.key, { meta: i.meta, control: i.control, alt: i.alt, shift: i.shift })
      if (!label) return
      // A password field never shows what is typed (checked when the key lands: focus may move).
      void wc.executeJavaScript(`(()=>{const a=document.activeElement;return !!a&&a.tagName==='INPUT'&&a.type==='password'})()`).then((pw) => { if (pw !== true) send('web:rec-input', { guestId: id, k: 'key', label }) }, () => {})
    }
    if (input === true) { wc.on('input-event', onInput as never); wc.on('before-input-event', onKey as never) }
    // A Bot's cursor target is pushed by botRelay (recPoint); the owner's mouse comes from input-event above.
    active.set(id, () => { try { wc.removeListener('input-event', onInput as never); wc.removeListener('before-input-event', onKey as never) } catch { /* destroyed */ } })
    wc.once('destroyed', () => active.delete(id))
    try { const [w, h] = await wc.executeJavaScript('[innerWidth, innerHeight]') as [number, number]; return { w, h } } catch { return { w: 1280, h: 800 } }
  })
  handle('desktop:recFrame', async (guestId: unknown, maxW: unknown) => {
    const wc = guestOf(getWindow(), guestId)
    if (!wc) return null
    try {
      let img = await wc.capturePage()
      if (img.isEmpty()) return null
      const w = Math.min(2560, Math.max(320, Number(maxW) || 1280))
      if (img.getSize().width > w) img = img.resize({ width: w, quality: 'good' })
      return new Uint8Array(img.toJPEG(75))
    } catch { return null }
  })
  handle('desktop:recEnd', (guestId: unknown) => { if (Number.isInteger(guestId)) { active.get(guestId as number)?.(); active.delete(guestId as number) } })
  handle('desktop:recSave', (bytes: unknown, ext: unknown, keepDays: unknown) => {
    const days = typeof keepDays === 'number' && keepDays >= 1 ? Math.min(365, keepDays) : 30 // the Settings retention of page captures, which recordings share
    const e = recExt(ext)
    if (!e || !(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > REC_MAX_BYTES) return null
    const dir = dataFile('browser-artifacts')
    mkdirSync(dir, { recursive: true })
    for (const f of readdirSync(dir)) { try { const p = join(dir, f); if (/\.(mp4|webm)$/.test(f) && Date.now() - statSync(p).mtimeMs > days * 864e5) unlinkSync(p) } catch { /* gone already */ } }
    const file = join(dir, `recording-${new Date().toISOString().replace(/[:.]/g, '-')}.${e}`)
    writeFileSync(file, bytes)
    return file
  })
  handle('desktop:recReply', (id: unknown, r: Rec) => { const p = typeof id === 'string' ? pending.get(id) : undefined; if (p) { clearTimeout(p.t); pending.delete(id as string); p.res(r) } })
}

/** A Bot's recording_start / recording_stop: the renderer runs the recorder and answers. */
export function botRecording(win: BrowserWindow, wc: WebContents, op: 'start' | 'stop'): Promise<Rec> {
  const id = `rec${++seq}`
  return new Promise<Rec>((res) => {
    const t = setTimeout(() => { pending.delete(id); res({ ok: false, error: 'The app did not answer the recording request' }) }, 20_000)
    pending.set(id, { res, t })
    try { win.webContents.send('web:rec-cmd', { id, op, guestId: wc.id }) } catch { clearTimeout(t); pending.delete(id); res({ ok: false, error: 'Tabs is not open' }) }
  })
}
/** The Bot's cursor goes here on the recording (CSS px), when this tab is being recorded. */
export function recPoint(win: BrowserWindow, wcId: number, x: number, y: number): void {
  try { if (!win.isDestroyed()) win.webContents.send('web:rec-input', { guestId: wcId, k: 'glide', x, y }) } catch { /* closing */ }
}
