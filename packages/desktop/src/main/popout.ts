import { BrowserWindow, screen, type WebContents } from 'electron'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { dataFile } from './paths'
import { clampBounds, POP_MIN, savedBounds, withBounds } from './popoutLogic'
import { baseWindowOptions, followLook, secureWindow, viewerWindowOptions } from './window'
import { isAppPop, parsePopItem, popHash, popKey, type PopItem } from '../renderer/src/lib/popout'

const SAVE_MS = 400
export const POPOUT_FILE = 'popout-windows.json'

/** Pop-out windows: one per doc/canvas/file/chat/session/tab, same sandbox and session as the main window, bounds remembered per item. */
export function createPopOuts(deps: { onDock(item: PopItem): void }) {
  const wins = new Map<string, BrowserWindow>()
  const apps = new Set<number>() // webContents ids of chat, session and tab windows: they run the whole app

  function save(key: string, w: BrowserWindow): void {
    try {
      const file = dataFile(POPOUT_FILE)
      writeFileAtomic(file, JSON.stringify(withBounds(readJsonObject<Record<string, unknown>>(file), key, w.getNormalBounds())))
    } catch (e) { console.error('[desktop] pop-out bounds not saved:', (e as Error).message) }
  }

  /** Opens (or focuses) the item's window. False for an invalid item. */
  function open(raw: unknown): boolean {
    const item = parsePopItem(raw)
    if (!item) return false
    const key = popKey(item)
    const have = wins.get(key)
    if (have && !have.isDestroyed()) {
      if (have.isMinimized()) have.restore()
      have.show(); have.focus()
      return true
    }
    const b = clampBounds(savedBounds(readJsonObject<Record<string, unknown>>(dataFile(POPOUT_FILE)), key), screen.getAllDisplays().map((d) => d.workArea))
    const app = isAppPop(item)
    // A chat, session or tab window runs the whole app, so it wears the main window's chrome (material, theme background, traffic lights); a viewer keeps the system title bar (NM-021).
    const w = new BrowserWindow({ ...b, minWidth: POP_MIN.width, minHeight: POP_MIN.height, title: item.title, ...(app ? baseWindowOptions() : viewerWindowOptions()) })
    followLook(w, app)
    w.once('ready-to-show', () => { if (process.env.BOATHOUSE_NO_FOCUS) w.showInactive(); else w.show() })
    w.on('page-title-updated', (e) => e.preventDefault()) // keep the item's title, not the app's
    let t: ReturnType<typeof setTimeout> | undefined
    const later = () => { clearTimeout(t); t = setTimeout(() => { if (!w.isDestroyed()) save(key, w) }, SAVE_MS) }
    w.on('move', later); w.on('resize', later)
    w.on('close', () => { clearTimeout(t); save(key, w) })
    w.on('closed', () => { if (wins.get(key) === w) wins.delete(key) })
    if (app) { const id = w.webContents.id; apps.add(id); w.on('closed', () => apps.delete(id)) }
    secureWindow(w, popHash(item), app) // no microphone for a viewer; a chat window has the composer's
    wins.set(key, w)
    return true
  }

  return {
    open,
    /** Closes the item's window and asks the main window to show it. False for an invalid item. */
    dock(raw: unknown): boolean {
      const item = parsePopItem(raw)
      if (!item) return false
      const w = wins.get(popKey(item))
      if (w && !w.isDestroyed()) w.close()
      deps.onDock(item)
      return true
    },
    /** A window that runs the whole app (chat, session, tab), not one viewer. */
    isApp: (wc: WebContents) => apps.has(wc.id),
    owns: (wc: WebContents) => [...wins.values()].some((w) => !w.isDestroyed() && w.webContents === wc),
  }
}
export type PopOuts = ReturnType<typeof createPopOuts>
