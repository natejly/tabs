import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, Menu, nativeImage, shell, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { t } from '../shared/i18n'
import { searchUrl, setSearchTemplate } from '../shared/webUrl'
import { serverToken, serverUrl } from './server'
import { fetchMedia, isFetchableMedia } from './mediaFetch'
import { appTextItems, transformText, devKeyAction, fileNameOf, highlightUrl, isPrintKey, webMenuItems, type MenuItem, type WebDev } from './webMenuLogic'
import { hostOf, tabOf } from './popups'
import { DEFAULT_PROFILE, PRIVATE_PROFILE, isNamedProfileId } from '../shared/webProfiles'
import { getProfiles, profileKnown, profileOfSession } from './webProfiles'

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
/** Save Page As (complete HTML) and Save as PDF (the page as printed, background graphics on), each through a save dialog on the app window. */
export async function savePage(wc: WebContents, kind: 'html' | 'pdf'): Promise<void> {
  const host = hostOf(wc), win = host ? BrowserWindow.fromWebContents(host) : null
  if (!win || wc.isDestroyed() || !/^https?:/.test(wc.getURL())) return
  const r = await dialog.showSaveDialog(win, { defaultPath: fileNameOf(wc.getTitle(), kind === 'pdf' ? 'pdf' : 'html') })
  if (r.canceled || !r.filePath) return
  if (kind === 'html') await wc.savePage(r.filePath, 'HTMLComplete').catch(() => undefined)
  else { const data = await wc.printToPDF({ printBackground: true }).catch(() => null); if (data) writeFileSync(r.filePath, data) }
}
/** F12 / ⌥⌘I toggle, ⌥⌘J opens (and focuses) the console, ⌥⌘C starts the element picker, ⌥⌘U view source; the menus add Save Page As and Save as PDF. */
export const devKey = (wc: WebContents, k: WebDev): void => {
  if (k === 'toggle') toggleDevTools(wc)
  else if (k === 'source') void viewSource(wc)
  else if (k === 'save-page' || k === 'save-pdf') void savePage(wc, k === 'save-pdf' ? 'pdf' : 'html')
  else if (k === 'inspect') { if (!wc.isDevToolsOpened()) showDevTools(wc); setTimeout(() => { if (!wc.isDestroyed() && wc.devToolsWebContents) void wc.devToolsWebContents.executeJavaScript('DevToolsAPI.enterInspectElementMode()', true).catch(() => undefined) }, 800) } // unverified live: the front end's own entry point for the picker
  else { if (!wc.isDevToolsOpened()) showDevTools(wc); setTimeout(() => { if (!wc.isDestroyed() && wc.devToolsWebContents) void wc.devToolsWebContents.executeJavaScript('DevToolsAPI.showPanel("console")', true).catch(() => undefined) }, 800) }
}
export const toggleDevTools = (wc: WebContents): void => { if (wc.isDevToolsOpened()) wc.closeDevTools(); else showDevTools(wc) }

/** A Bot drives its tab over CDP (right-click, keys), which must never pop a menu or DevTools on the owner's screen. isFocused() cannot tell (Bot focus emulation makes guest and window report focused), so a Bot tab's wc.debugger.sendCommand (the relay's only way in) stamps every Input.*, and menus and the DevTools key are ignored for a moment after. The Bot is held while the owner has taken over, so the owner's own input never follows a stamp. */
const driven = new WeakMap<WebContents, number>()
const ownerHere = (wc: WebContents, bot: boolean): boolean => !bot || Date.now() - (driven.get(wc) ?? 0) > 1500

/** Runs `body` (with `e` the media element under the pointer) in the page; a user gesture, since picture in picture needs one. */
const media = (wc: WebContents, p: { x: number; y: number }, body: string): void => { void wc.executeJavaScript(`(()=>{const e=document.elementFromPoint(${p.x | 0},${p.y | 0});if(e&&e.tagName&&/^(VIDEO|AUDIO)$/.test(e.tagName))return ${body}})()`, true).catch(() => undefined) }

/** Copies an image through the main process (cross-origin images the renderer cannot read): written as PNG, even while the window is unfocused. Falls back to copyImageAt. */
async function copyImage(wc: WebContents, p: { srcURL: string; x: number; y: number }): Promise<void> {
  const m = isFetchableMedia(p.srcURL) ? await fetchMedia(wc.session, p.srcURL) : null
  const img = m ? nativeImage.createFromBuffer(m.data) : null
  if (img && !img.isEmpty()) await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })])
  else if (!wc.isDestroyed()) wc.copyImageAt(p.x, p.y)
}
/** Save image as... through the main process: fetched with the session's cookies, written where the save dialog says. */
async function saveImage(wc: WebContents, win: BrowserWindow, url: string): Promise<void> {
  const m = await fetchMedia(wc.session, url)
  if (!m) return
  const ext = /image\/(\w+)/.exec(m.mimeType)?.[1] ?? 'png'
  const r = await dialog.showSaveDialog(win, { defaultPath: `${decodeURIComponent(new URL(url).pathname.split('/').pop() || 'image').replace(/[\\/:*?"<>|]/g, '_')}${/\.\w{2,5}$/.test(url.split('?')[0]!) ? '' : '.' + ext}` })
  if (!r.canceled && r.filePath) writeFileSync(r.filePath, m.data)
}

/** Template for a described menu: system roles (Services, Share, Substitutions, Speech) stay roles, the rest are labelled items. `act` runs an item's id. */
function toTemplate(items: MenuItem[], act: (i: MenuItem) => void): MenuItemConstructorOptions[] {
  return items.map((i): MenuItemConstructorOptions => i.separator ? { type: 'separator' }
    : i.role === 'shareMenu' ? { role: 'shareMenu', label: i.label, sharingItem: { texts: [i.share ?? ''] } }
    : i.role ? { role: i.role as MenuItemConstructorOptions['role'], ...(i.label ? { label: i.label } : {}) }
    : i.submenu ? { label: i.label, submenu: toTemplate(i.submenu, act) }
    : { label: i.label, enabled: i.enabled !== false, ...(i.checked !== undefined ? { type: 'checkbox' as const, checked: i.checked } : {}), click: () => act(i) })
}

/** The app's own windows (chat composer, Settings fields, chat images and links): NSTextView's menu (Messages, Notes), Title Case: spelling, Look Up, Cut Copy Paste, Spelling, Substitutions, Speech, Services, Share; Copy Link / Copy Email Address / Copy and Save Image on those; nothing on blank space. The frame goes to popup so Writing Tools work. */
export function installAppTextMenu(wc: WebContents): void {
  wc.on('context-menu', (_e, p) => {
    const win = BrowserWindow.fromWebContents(wc)
    const img = p.mediaType === 'image' && !!p.srcURL
    if (!win || (!p.isEditable && !p.selectionText.trim() && !p.linkURL && !img)) return
    const items = appTextItems(p, { spellEnabled: wc.session.spellCheckerEnabled })
    if (img && isFetchableMedia(p.srcURL)) { const at = items.findIndex((i) => i.id === 'copy-image'); items.splice(at + 1, 0, { id: 'save-image', label: t('Save image as…') }) }
    const act: Record<string, () => void> = { copy: () => wc.copy(), cut: () => wc.cut(), paste: () => wc.paste(), 'paste-plain': () => wc.pasteAndMatchStyle(), 'select-all': () => wc.selectAll(), 'tx:upper': () => { void wc.insertText(transformText('upper', p.selectionText)) }, 'tx:lower': () => { void wc.insertText(transformText('lower', p.selectionText)) }, 'tx:capitalize': () => { void wc.insertText(transformText('capitalize', p.selectionText)) }, 'add-dict': () => { wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, 'spell-toggle': () => { wc.session.spellCheckerEnabled = !wc.session.spellCheckerEnabled }, lookup: () => wc.showDefinitionForSelection(), 'copy-link': () => clipboard.writeText(p.linkURL), 'copy-email': () => clipboard.writeText(decodeURIComponent(p.linkURL.slice(7).split('?')[0]!)), 'copy-image': () => { void copyImage(wc, p) }, 'save-image': () => { void saveImage(wc, win, p.srcURL) }, 'copy-image-url': () => clipboard.writeText(p.srcURL) }
    Menu.buildFromTemplate(toTemplate(items, (i) => (i.id.startsWith('spell:') ? wc.replaceMisspelling(p.dictionarySuggestions[Number(i.id.slice(6))]!) : act[i.id]?.()))).popup({ window: win, frame: p.frame ?? undefined })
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
    const here = bot ? null : profileOfSession(wc.session), pl = getProfiles().list
    const items = webMenuItems(p, { bot, incognito: here !== null && here !== PRIVATE_PROFILE, profiles: here === null || here === PRIVATE_PROFILE ? [] : [{ id: DEFAULT_PROFILE, name: 'Default' }, ...pl].filter((q) => q.id !== here), canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward(), spell: { enabled: wc.session.spellCheckerEnabled, active: wc.session.getSpellCheckerLanguages(), available: wc.session.availableSpellCheckerLanguages }, emoji: process.platform !== 'linux', mac: process.platform === 'darwin' })
    const open = (url: string, background = false, window = false, profile?: string) => { if (!host!.isDestroyed()) host!.send('web:open', { guestId: (tabOf(wc) ?? wc).id, url, ...(background ? { background: true } : {}), ...(window ? { window: true } : {}), ...(profile ? { profile } : {}) }) }
    const run: Record<string, () => void> = {
      'open-link': () => open(p.linkURL, true), // Chrome: "Open link in new tab" opens behind the current one
      'copy-link': () => clipboard.writeText(p.linkURL), 'save-link': () => wc.downloadURL(p.linkURL), 'save-image': () => wc.downloadURL(p.srcURL), 'save-media': () => wc.downloadURL(p.srcURL),
      'copy-media-url': () => clipboard.writeText(p.srcURL), 'open-media': () => open(p.srcURL, true), 'go-url': () => open(p.selectionText.trim()), 'add-dict': () => { wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) },
      loop: () => media(wc, p, 'e.loop=!e.loop'), controls: () => media(wc, p, 'e.controls=!e.controls'), pip: () => media(wc, p, 'document.pictureInPictureElement?document.exitPictureInPicture():e.requestPictureInPicture()'),
      'save-page': () => { void savePage(wc, 'html') },
      'open-link-window': () => open(p.linkURL, false, true), 'open-link-private': () => open(p.linkURL, false, true, PRIVATE_PROFILE), 'copy-email': () => clipboard.writeText(decodeURIComponent(p.linkURL.slice(7).split('?')[0]!)),
      'copy-highlight': () => { const u = highlightUrl(wc.getURL(), p.selectionText); if (u) clipboard.writeText(u) },
      lens: () => open(`https://lens.google.com/uploadbyurl?url=${encodeURIComponent(p.srcURL)}`), translate: () => open(`https://translate.google.com/translate?sl=auto&u=${encodeURIComponent(wc.getURL())}`), 'translate-sel': () => open(`https://translate.google.com/?op=translate&text=${encodeURIComponent(p.selectionText.trim().slice(0, 5000))}`),
      'view-source': () => { void viewSource(wc) }, 'spell-toggle': () => { wc.session.spellCheckerEnabled = !wc.session.spellCheckerEnabled }, emoji: () => app.showEmojiPanel(),
      'open-image': () => open(p.srcURL, true), 'copy-image': () => wc.copyImageAt(p.x, p.y), 'copy-image-url': () => clipboard.writeText(p.srcURL),
      copy: () => wc.copy(), cut: () => wc.cut(), paste: () => wc.paste(), 'paste-plain': () => wc.pasteAndMatchStyle(), undo: () => wc.undo(), redo: () => wc.redo(), 'select-all': () => wc.selectAll(),
      search: () => { void engine().then((e) => open(searchUrl(p.selectionText.trim(), e as never))) },
      back: () => wc.navigationHistory.goBack(), forward: () => wc.navigationHistory.goForward(), reload: () => wc.reload(),
      print: () => wc.print(), inspect: () => { showDevTools(wc); wc.inspectElement(p.x, p.y) },
    }
    const tpl = (list: MenuItem[]): MenuItemConstructorOptions[] => toTemplate(list, (i) => {
      if (i.id.startsWith('spell:')) wc.replaceMisspelling(p.dictionarySuggestions[Number(i.id.slice(6))]!)
      else if (i.id.startsWith('lang:')) { const c = i.id.slice(5), cur = wc.session.getSpellCheckerLanguages(); wc.session.setSpellCheckerLanguages(cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]) }
      else if (i.id.startsWith('open-link-as:')) { const id = i.id.slice(13); if (id === DEFAULT_PROFILE || (isNamedProfileId(id) && profileKnown(id))) open(p.linkURL, false, true, id) }
      else if (i.id.startsWith('dir:')) void wc.executeJavaScript(`(()=>{const e=document.activeElement;if(e){const d=${JSON.stringify(i.id.slice(4))};d==='auto'?e.removeAttribute('dir'):e.dir=d}})()`, true).catch(() => undefined)
      else if (i.id === 'lookup') wc.showDefinitionForSelection()
      else run[i.id]?.()
    })
    Menu.buildFromTemplate(tpl(items)).popup({ window: win, frame: p.frame ?? undefined })
  })
  wc.on('before-input-event', (e, input) => {
    const mac = process.platform === 'darwin', k = devKeyAction(input, mac)
    if (k && ownerHere(wc, bot)) { e.preventDefault(); devKey(wc, k) }
    else if (!bot && isPrintKey(input, mac)) { e.preventDefault(); wc.print() }
  })
}
