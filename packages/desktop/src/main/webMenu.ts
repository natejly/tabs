import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, clipboard, dialog, Menu, shell, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { searchUrl, setSearchTemplate } from '../shared/webUrl'
import { serverToken, serverUrl } from './server'
import { devKeyAction, isPrintKey, webMenuItems, type MenuItem } from './webMenuLogic'
import { hostOf, tabOf } from './popups'

/** The engine the Open box uses (Settings, Browser); Google when the server cannot be asked. */
const engine = async (): Promise<string | undefined> => {
  try {
    const s = (await (await fetch(`${serverUrl()}/api/settings`, { headers: { authorization: `Bearer ${serverToken()}` }, signal: AbortSignal.timeout(3000) })).json()) as { searchEngine?: string; searchTemplate?: string }
    setSearchTemplate(s.searchTemplate)
    return s.searchEngine
  } catch { return undefined }
}
/** Detached DevTools. On a Bot tab (the relay's debugger attached) the first openDevTools() call leaves them half-open (no window, isDevToolsOpened() false); asking again opens them, and asking an open one is a no-op, so one retry. */
const showDevTools = (wc: WebContents): void => {
  wc.openDevTools({ mode: 'detach' })
  setTimeout(() => { if (!wc.isDestroyed() && !wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' }) }, 700)
}
/** View source: the page's own HTML (refetched, so not the live DOM) saved to a temp .txt and opened in the default editor; Tabs tabs only load http(s), so there is no view-source: tab. */
export async function viewSource(wc: WebContents): Promise<void> {
  if (wc.isDestroyed() || !/^https?:/.test(wc.getURL())) return
  const text = await wc.executeJavaScript('fetch(location.href).then((r)=>r.text())', true).catch(() => null) as string | null
  if (text === null) return
  const dir = join(tmpdir(), 'tabs-view-source')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${new URL(wc.getURL()).hostname.replace(/[^\w.-]/g, '_')}-${Date.now()}.txt`)
  writeFileSync(file, text)
  void shell.openPath(file)
}
/** F12 / ⌥⌘I toggle, ⌥⌘J opens (and focuses) the console, ⌥⌘U view source. */
export const devKey = (wc: WebContents, k: 'toggle' | 'console' | 'source'): void => {
  if (k === 'toggle') toggleDevTools(wc)
  else if (k === 'source') void viewSource(wc)
  else { if (!wc.isDevToolsOpened()) showDevTools(wc); setTimeout(() => { if (!wc.isDestroyed() && wc.devToolsWebContents) void wc.devToolsWebContents.executeJavaScript('DevToolsAPI.showPanel("console")', true).catch(() => undefined) }, 800) }
}
export const toggleDevTools = (wc: WebContents): void => { if (wc.isDevToolsOpened()) wc.closeDevTools(); else showDevTools(wc) }

/** A Bot drives its tab over CDP (right-click, keys), which must never pop a menu or DevTools on the owner's screen. isFocused() cannot tell (Bot focus emulation makes guest and window report focused), so a Bot tab's wc.debugger.sendCommand (the relay's only way in) stamps every Input.*, and menus and the DevTools key are ignored for a moment after. The Bot is held while the owner has taken over, so the owner's own input never follows a stamp. */
const driven = new WeakMap<WebContents, number>()
const ownerHere = (wc: WebContents, bot: boolean): boolean => !bot || Date.now() - (driven.get(wc) ?? 0) > 1500

/** Runs `body` (with `e` the media element under the pointer) in the page; a user gesture, since picture in picture needs one. */
const media = (wc: WebContents, p: { x: number; y: number }, body: string): void => { void wc.executeJavaScript(`(()=>{const e=document.elementFromPoint(${p.x | 0},${p.y | 0});if(e&&e.tagName&&/^(VIDEO|AUDIO)$/.test(e.tagName))return ${body}})()`, true).catch(() => undefined) }

/** The app's own windows (chat composer, Settings fields): spelling suggestions and Cut/Copy/Paste on an editable field or a selection, nothing on blank space. Reuses the page menu with the Bot rules (no tabs, no search) and no Inspect. */
export function installAppTextMenu(wc: WebContents): void {
  wc.on('context-menu', (_e, p) => {
    const win = BrowserWindow.fromWebContents(wc)
    if (!win || (!p.isEditable && !p.selectionText.trim())) return
    const items = webMenuItems(p, { bot: true, canGoBack: false, canGoForward: false }).filter((i) => !['inspect', 'print', 'save-page'].includes(i.id))
    const tail = items.length && items[items.length - 1]!.separator ? items.slice(0, -1) : items
    const act: Record<string, () => void> = { copy: () => wc.copy(), cut: () => wc.cut(), paste: () => wc.paste(), 'paste-plain': () => wc.pasteAndMatchStyle(), undo: () => wc.undo(), redo: () => wc.redo(), 'select-all': () => wc.selectAll(), 'add-dict': () => { wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) } }
    Menu.buildFromTemplate(tail.map((i): MenuItemConstructorOptions => i.separator ? { type: 'separator' } : { label: i.id === 'paste-plain' ? 'Paste as text' : i.label, enabled: i.enabled !== false, click: () => (i.id.startsWith('spell:') ? wc.replaceMisspelling(p.dictionarySuggestions[Number(i.id.slice(6))]!) : act[i.id]?.()) })).popup({ window: win })
  })
}

/** Right-click menu and the DevTools shortcut for one Browser-tab guest (owner or Bot). Called once per guest from web.ts. */
export function installWebMenu(wc: WebContents, bot: boolean): void {
  if (bot) {
    const send = wc.debugger.sendCommand.bind(wc.debugger)
    wc.debugger.sendCommand = ((method: string, ...a: unknown[]) => { if (method.startsWith('Input.')) driven.set(wc, Date.now()); return (send as (m: string, ...r: unknown[]) => Promise<unknown>)(method, ...a) }) as typeof wc.debugger.sendCommand
  }
  wc.on('context-menu', (_e, p) => {
    const host = hostOf(wc), win = host ? BrowserWindow.fromWebContents(host) : null // a popup's menu goes to the app window behind the tab that opened it
    if (!win || !ownerHere(wc, bot)) return
    const items = webMenuItems(p, { bot, canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() })
    const open = (url: string, background = false) => { if (!host!.isDestroyed()) host!.send('web:open', { guestId: (tabOf(wc) ?? wc).id, url, ...(background ? { background: true } : {}) }) }
    const run: Record<string, () => void> = {
      'open-link': () => open(p.linkURL, true), // Chrome: "Open link in new tab" opens behind the current one
      'copy-link': () => clipboard.writeText(p.linkURL), 'save-link': () => wc.downloadURL(p.linkURL), 'save-image': () => wc.downloadURL(p.srcURL), 'save-media': () => wc.downloadURL(p.srcURL),
      'copy-media-url': () => clipboard.writeText(p.srcURL), 'open-media': () => open(p.srcURL, true), 'go-url': () => open(p.selectionText.trim()), 'add-dict': () => { wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) },
      loop: () => media(wc, p, 'e.loop=!e.loop'), controls: () => media(wc, p, 'e.controls=!e.controls'), pip: () => media(wc, p, 'document.pictureInPictureElement?document.exitPictureInPicture():e.requestPictureInPicture()'),
      'save-page': () => { void dialog.showSaveDialog(win, { defaultPath: `${(wc.getTitle() || 'page').replace(/[\\/:*?"<>|]/g, '_')}.html` }).then((r) => { if (!r.canceled && r.filePath) void wc.savePage(r.filePath, 'HTMLComplete').catch(() => undefined) }) },
      'open-image': () => open(p.srcURL, true), 'copy-image': () => wc.copyImageAt(p.x, p.y), 'copy-image-url': () => clipboard.writeText(p.srcURL),
      copy: () => wc.copy(), cut: () => wc.cut(), paste: () => wc.paste(), 'paste-plain': () => wc.pasteAndMatchStyle(), undo: () => wc.undo(), redo: () => wc.redo(), 'select-all': () => wc.selectAll(),
      search: () => { void engine().then((e) => open(searchUrl(p.selectionText.trim(), e as never))) },
      back: () => wc.navigationHistory.goBack(), forward: () => wc.navigationHistory.goForward(), reload: () => wc.reload(),
      print: () => wc.print(), inspect: () => { showDevTools(wc); wc.inspectElement(p.x, p.y) },
    }
    const tpl = (i: MenuItem): MenuItemConstructorOptions => i.separator ? { type: 'separator' } : { label: i.label, enabled: i.enabled !== false, ...(i.checked !== undefined ? { type: 'checkbox' as const, checked: i.checked } : {}), click: () => (i.id.startsWith('spell:') ? wc.replaceMisspelling(p.dictionarySuggestions[Number(i.id.slice(6))]!) : run[i.id]?.()) }
    Menu.buildFromTemplate(items.map(tpl)).popup({ window: win })
  })
  wc.on('before-input-event', (e, input) => {
    const mac = process.platform === 'darwin', k = devKeyAction(input, mac)
    if (k && ownerHere(wc, bot)) { e.preventDefault(); devKey(wc, k) }
    else if (!bot && isPrintKey(input, mac)) { e.preventDefault(); wc.print() }
  })
}
