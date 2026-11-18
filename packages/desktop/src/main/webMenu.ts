import { BrowserWindow, clipboard, Menu, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { searchUrl } from '../shared/webUrl'
import { serverToken, serverUrl } from './server'
import { isDevToolsKey, webMenuItems, type MenuItem } from './webMenuLogic'

/** The engine the Open box uses (Settings, Browser); Google when the server cannot be asked. */
const engine = async (): Promise<string | undefined> => {
  try { return ((await (await fetch(`${serverUrl()}/api/settings`, { headers: { authorization: `Bearer ${serverToken()}` }, signal: AbortSignal.timeout(3000) })).json()) as { searchEngine?: string }).searchEngine } catch { return undefined }
}
/** Detached DevTools. On a Bot tab (the relay's debugger attached) the first openDevTools() call leaves them half-open (no window, isDevToolsOpened() false); asking again opens them, and asking an open one is a no-op, so one retry. */
const showDevTools = (wc: WebContents): void => {
  wc.openDevTools({ mode: 'detach' })
  setTimeout(() => { if (!wc.isDestroyed() && !wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' }) }, 700)
}
export const toggleDevTools = (wc: WebContents): void => { if (wc.isDevToolsOpened()) wc.closeDevTools(); else showDevTools(wc) }

/** Right-click menu and the DevTools shortcut for one Browser-tab guest (owner or Bot). Called once per guest from web.ts. */
export function installWebMenu(wc: WebContents, bot: boolean): void {
  wc.on('context-menu', (_e, p) => {
    const host = wc.hostWebContents, win = host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : null
    if (!win) return
    const items = webMenuItems(p, { bot, canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() })
    const open = (url: string) => { if (!host!.isDestroyed()) host!.send('web:open', { guestId: wc.id, url }) }
    const run: Record<string, () => void> = {
      'open-link': () => open(p.linkURL), 'copy-link': () => clipboard.writeText(p.linkURL),
      'open-image': () => open(p.srcURL), 'copy-image': () => wc.copyImageAt(p.x, p.y), 'copy-image-url': () => clipboard.writeText(p.srcURL),
      copy: () => wc.copy(), cut: () => wc.cut(), paste: () => wc.paste(), 'paste-plain': () => wc.pasteAndMatchStyle(), undo: () => wc.undo(), redo: () => wc.redo(), 'select-all': () => wc.selectAll(),
      search: () => { void engine().then((e) => open(searchUrl(p.selectionText.trim(), e as never))) },
      back: () => wc.navigationHistory.goBack(), forward: () => wc.navigationHistory.goForward(), reload: () => wc.reload(),
      print: () => wc.print(), inspect: () => { showDevTools(wc); wc.inspectElement(p.x, p.y) },
    }
    const tpl = (i: MenuItem): MenuItemConstructorOptions => i.separator ? { type: 'separator' } : { label: i.label, enabled: i.enabled !== false, click: () => (i.id.startsWith('spell:') ? wc.replaceMisspelling(p.dictionarySuggestions[Number(i.id.slice(6))]!) : run[i.id]?.()) }
    Menu.buildFromTemplate(items.map(tpl)).popup({ window: win })
  })
  wc.on('before-input-event', (e, input) => { if (isDevToolsKey(input, process.platform === 'darwin')) { e.preventDefault(); toggleDevTools(wc) } })
}
