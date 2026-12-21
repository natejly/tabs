import { app, BrowserWindow, nativeImage, screen, shell, systemPreferences } from 'electron'
import { dirname, join } from 'node:path'
import { filesState } from './permsProbe'
import { listWindows } from './snapBin'
import { helperAction, helperBounds } from './snapShotLogic'
import { windowBg } from './window'

export type HelperKind = 'files' | 'screen' | 'accessibility'
const POLL_MS = 700
const TITLE: Record<HelperKind, string> = { files: 'Full Disk Access', screen: 'Screen Recording', accessibility: 'Accessibility' }
const held = (k: HelperKind): boolean => process.platform !== 'darwin' || (k === 'screen' ? systemPreferences.getMediaAccessStatus('screen') === 'granted' : k === 'accessibility' ? systemPreferences.isTrustedAccessibilityClient(false) : filesState('darwin', app.getPath('home')) === 'granted')
/** The .app the owner has to add to the list (the running bundle; a dev run is stock Electron). */
const bundle = (): string => { let p = app.getPath('exe'); while (p !== '/' && !p.endsWith('.app')) p = dirname(p); return p === '/' ? app.getPath('exe') : p }
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

let win: BrowserWindow | null = null
let timer: ReturnType<typeof setInterval> | null = null

function close(): void {
  if (timer) clearInterval(timer)
  timer = null
  if (win && !win.isDestroyed()) win.destroy()
  win = null
}

/**
 * A small floating helper under the System Settings window ("Drag Tabs into the list above"; click reveals the app in Finder).
 * It follows the Settings window and closes by itself once the permission is held. No script runs in it: the drag icon and the
 * link navigate to two pseudo-URLs that main handles (will-navigate) and cancels. The only script is the static one below.
 */
export function showPermissionHelper(kind: HelperKind | null): void {
  if (!kind || process.platform !== 'darwin' || held(kind)) return
  close()
  const name = app.getName()
  const w = new BrowserWindow({
    width: 340, height: 92, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false, alwaysOnTop: true, hasShadow: true, roundedCorners: true, backgroundColor: windowBg(),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win = w
  w.setAlwaysOnTop(true, 'floating')
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  const icon = nativeImage.createFromPath(join(__dirname, '../../build/icon.png')).resize({ width: 40 })
  // Pressing the icon navigates to tabs-helper://drag; main cancels that and starts a native file drag of the app (unverified on a real Settings window).
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:13px system-ui;color-scheme:light dark;background:Canvas;color:CanvasText;display:flex;align-items:center;gap:12px;padding:0 14px;height:92px;-webkit-user-select:none}a{display:block;line-height:0}img{width:40px;height:40px}p{margin:0}small{color:GrayText}</style><a id="d" href="tabs-helper://drag" draggable="false"><img draggable="false" src="${icon.toDataURL()}" alt=""></a><p><b>Drag ${esc(name)} into the list above</b><br><small>to allow ${TITLE[kind]}. <a style="display:inline;color:LinkText" href="tabs-helper://reveal">Show in Finder</a></small></p><script>document.getElementById('d').onmousedown=function(){location.href='tabs-helper://drag'}</script>`
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  const act = (url: string): boolean => {
    const a = helperAction(url)
    if (a === 'reveal') shell.showItemInFolder(bundle())
    else if (a === 'drag') w.webContents.startDrag({ file: bundle(), icon })
    return a !== null
  }
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e, url) => { e.preventDefault(); act(url) })
  w.webContents.on('will-prevent-unload', (e) => e.preventDefault())
  w.on('closed', () => { if (win === w) win = null })
  const place = async () => {
    if (w.isDestroyed()) return
    const sw = (await listWindows().catch(() => [])).find((x) => x.app === 'System Settings')
    const work = screen.getDisplayNearestPoint(sw ? { x: sw.x, y: sw.y } : screen.getCursorScreenPoint()).workArea
    if (!w.isDestroyed()) w.setBounds(helperBounds(sw ? { x: sw.x, y: sw.y, width: sw.w, height: sw.h } : null, work))
  }
  void place().then(() => { if (!w.isDestroyed()) w.showInactive() })
  timer = setInterval(() => { if (held(kind)) close(); else void place() }, POLL_MS)
}
