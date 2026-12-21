import { app, BrowserWindow, globalShortcut, nativeImage, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SnapShotCapture, SnapShotResult, SnapShotSettings } from '@boathouse/protocol'
import { getSnapShot, setSnapShot } from './local-settings'
import { showPermissionHelper } from './permHelper'
import { listWindows, snapHelper } from './snapBin'
import { capText, createCaptureQueue, fitSize, pickWindow } from './snapShotLogic'
import { createQuickShortcut } from './shortcuts'
import { windowBg } from './window'

const SOUND_DIR = '/System/Library/Sounds'
const SHUTTER = '/System/Library/Components/CoreAudio.component/Contents/SharedSupport/SystemSounds/system/Screen Capture.aif'

const reducedMotion = () => { try { return systemPreferences.getAnimationSettings().prefersReducedMotion } catch { return false } }

function playSound(kind: SnapShotSettings['sound']): void {
  if (kind === 'off') return
  const file = kind === 'shutter' && existsSync(SHUTTER) ? SHUTTER : join(SOUND_DIR, 'Pop.aiff')
  execFile('/usr/bin/afplay', [file], () => {})
}

/** A sheet in the window colour over the captured window that fades out; never takes focus or clicks. */
function flashOver(b: { x: number; y: number; width: number; height: number }): void {
  const w = new BrowserWindow({ ...b, frame: false, show: false, focusable: false, hasShadow: false, skipTaskbar: true, resizable: false, backgroundColor: windowBg(), webPreferences: { sandbox: true } })
  w.setIgnoreMouseEvents(true)
  w.setAlwaysOnTop(true, 'screen-saver')
  w.setOpacity(0.7)
  w.showInactive()
  let o = 0.7
  const t = setInterval(() => {
    o -= 0.1
    if (o <= 0 || w.isDestroyed()) { clearInterval(t); if (!w.isDestroyed()) w.destroy() } else w.setOpacity(o)
  }, 25)
}

/** SnapShots: a global shortcut captures the frontmost window of another app into the active draft (macOS). */
export function installSnapShot(o: { handle: (channel: string, fn: (...a: any[]) => unknown) => void; getWindow: () => BrowserWindow | null; showMain: () => void }) {
  const mac = process.platform === 'darwin'
  const perms = () => ({ screen: !mac || systemPreferences.getMediaAccessStatus('screen') === 'granted', accessibility: !mac || systemPreferences.isTrustedAccessibilityClient(false) })

  async function capture(): Promise<SnapShotResult> {
    if (!mac) return { ok: false, error: 'SnapShots work on macOS.' }
    const s = getSnapShot()
    if (!s.enabled) return { ok: false, error: 'SnapShots are off. Turn them on in Settings first.' } // the shortcut, the queue and the IPC all end here
    if (!perms().screen) { showPermissionHelper('screen'); return { ok: false, error: 'Allow Screen Recording for Tabs, then try again.' } }
    const win = pickWindow(await listWindows(), new Set([process.pid]))
    if (!win) return { ok: false, error: 'No other app window is open.' }
    const dir = mkdtempSync(join(tmpdir(), 'tabs-snap-'))
    try {
      const file = join(dir, 'w.png')
      await new Promise<void>((res, rej) => execFile('/usr/sbin/screencapture', ['-x', '-o', '-t', 'png', `-l${win.id}`, file], { timeout: 8000 }, (e) => (e ? rej(e) : res())))
      let img = nativeImage.createFromBuffer(readFileSync(file))
      if (img.isEmpty()) return { ok: false, error: 'Could not capture that window.' }
      const sz = img.getSize(), fit = fitSize(sz.width, sz.height)
      if (fit.width !== sz.width) img = img.resize(fit)
      if (s.sound !== 'off') playSound(s.sound)
      if (s.flash && !reducedMotion()) flashOver({ x: Math.round(win.x), y: Math.round(win.y), width: Math.round(win.w), height: Math.round(win.h) })
      const out: SnapShotCapture = { image: { mediaType: 'image/jpeg', dataBase64: img.toJPEG(90).toString('base64') }, appName: win.app, windowTitle: win.title, animation: s.animation && !reducedMotion() }
      if (win.bundlePath) await app.getFileIcon(win.bundlePath, { size: 'normal' }).then((i) => { out.appIcon = i.toDataURL() }).catch(() => {})
      if (s.includeText) {
        if (!perms().accessibility) { out.textNote = 'Allow Accessibility for Tabs to include the window text.'; showPermissionHelper('accessibility') }
        else {
          const t = await snapHelper(['text', String(win.pid), String(win.id)], 6000)
          const text = capText(t.stdout)
          if (text) out.text = text; else out.textNote = 'That app exposes no text; the image was attached on its own.'
        }
      }
      const main = o.getWindow()
      if (!main || main.isDestroyed()) return { ok: false, error: 'Tabs has no open window.' }
      o.showMain() // brings Tabs to the front; the renderer picks the draft
      main.webContents.send('snapShot:captured', out)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Could not capture that window.' }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  // Shortcut presses that land while a capture runs are queued and drained afterwards.
  const queue = createCaptureQueue(async () => { const r = await capture(); if (!r.ok) o.getWindow()?.webContents.send('snapShot:error', r.error) })
  const shortcut = createQuickShortcut(globalShortcut, () => queue.trigger())
  const apply = (s: SnapShotSettings) => { if (!s.enabled) { shortcut.release(); return { ok: true } } return shortcut.register(s.shortcut) }

  const { handle } = o
  handle('snapShot:getSettings', () => getSnapShot())
  handle('snapShot:setSettings', (patch) => { const r = setSnapShot(patch, apply); return r.ok ? r : { ...r, settings: getSnapShot() } })
  handle('snapShot:capture', () => capture())
  handle('snapShot:permissions', () => perms())

  return {
    /** Registers the stored shortcut at app start; a conflict leaves it unbound until the owner picks another. */
    start: () => apply(getSnapShot()),
    release: () => shortcut.release(),
  }
}
