import { app, ipcMain, type WebContents } from 'electron'
import { forwardsKey } from './webGuard'

/**
 * Keys typed inside an <iframe> of an app window (canvas, html preview, file viewer) never reach the app's keydown listeners, and every such frame is sandboxed, so nothing in the
 * page can listen from inside. The renderer tells main when focus is in a frame (`desktop:frameFocus`); until it leaves, the app's own shortcuts (shared/appChords.ts) are taken
 * here and sent back as `web:key`, which the renderer replays (lib/forwardedKeys.ts). Same list and same replay as web pages (main/web.ts).
 */
export function installAppKeys(): void {
  const inFrame = new WeakSet<WebContents>()
  ipcMain.on('desktop:frameFocus', (e, on) => { if (on === true) inFrame.add(e.sender); else inFrame.delete(e.sender) })
  app.on('web-contents-created', (_e, wc) => {
    if (wc.getType() !== 'window') return // the main window and pop-outs; a webview guest is main/web.ts
    wc.on('before-input-event', (e, input) => {
      if (!inFrame.has(wc) || !forwardsKey(input, process.platform === 'darwin')) return
      if (wc.getURL().includes('#/pop/') && input.key.toLowerCase() !== 'w') return // a pop-out binds only ⌘W (components/PopOut.tsx)
      e.preventDefault()
      wc.send('web:key', { key: input.key, code: input.code, shift: input.shift, meta: input.meta, control: input.control, alt: input.alt })
    })
  })
}
