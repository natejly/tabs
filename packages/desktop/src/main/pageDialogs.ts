import { app, BrowserWindow, dialog, shell, type WebContents } from 'electron'
import { join } from 'node:path'
import { externalAllowed, externalAppName, promptableScheme, withExternalAllowed, type ExternalAllow } from './external'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { siteOfUrl } from '../shared/webUrl'
import { authTitle } from '../shared/pageDialogs'
import { isBotSession, isWebSession } from './web'
import { activeDownloads } from './downloads'

/**
 * What Chrome asks the owner that Electron answers silently: "Leave site?" for a page with unsaved changes, the HTTP Basic sign-in sheet, and "Quit with downloads running?".
 * Owner tabs only: a Bot's tab always leaves, and a Bot's session never signs in (the default answer cancels the request).
 */
export const quitState = { quitting: false, signal: false }

const winOf = (wc: WebContents): BrowserWindow | null => { const h = wc.hostWebContents ?? wc; return BrowserWindow.fromWebContents(h) ?? BrowserWindow.getAllWindows()[0] ?? null }

/** beforeunload: Electron's default is to veto the unload without asking. Leave lets it go (preventDefault ignores the veto); Stay keeps the page. Called once per owner guest or popup. */
export function installLeavePrompt(wc: WebContents, bot: boolean): void {
  wc.on('will-prevent-unload', (e) => {
    if (bot || quitState.quitting) return e.preventDefault()
    const o = { type: 'question' as const, buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1, title: 'Leave site?', message: 'Leave site?', detail: 'Changes you made may not be saved.' }
    const w = winOf(wc)
    if ((w ? dialog.showMessageBoxSync(w, o) : dialog.showMessageBoxSync(o)) === 0) e.preventDefault()
  })
}

const allowFile = () => join(app.getPath('userData'), 'external-allow.json')
let allow: ExternalAllow | null = null
let asking = false
const allowed = (): ExternalAllow => allow ??= (() => { const o = readJsonObject<ExternalAllow>(allowFile()); return Object.fromEntries(Object.entries(o).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).filter((x): x is string => typeof x === 'string')])) })()

/**
 * A link to another app (mailto:, tel:, zoommtg:... see external.ts) an owner's page opened: "Open <app>?" with Open / Cancel and "Always allow <site> to open <app> links",
 * then handed to the OS. A scheme off that list never reaches the OS, and a page with no gesture never reaches here (popups.ts, web.ts).
 */
export function confirmExternal(wc: WebContents, url: string): void {
  const scheme = promptableScheme(url)
  if (!scheme) return
  const site = siteOfUrl(wc.getURL()), name = externalAppName(scheme)
  const go = () => void shell.openExternal(url)
  if (externalAllowed(allowed(), scheme, site)) return go()
  if (asking) return // one prompt at a time: a page looping on location= must not stack dialogs
  asking = true
  const o = { type: 'question' as const, buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Open link?', message: scheme === 'tel' ? 'Call this number?' : `Open ${name}?`, detail: url.slice(0, 200), ...(site ? { checkboxLabel: `Always allow ${site} to open ${name} links` } : {}) }
  const w = winOf(wc)
  void (w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o)).finally(() => { asking = false }).then((r) => {
    if (r.response !== 0) return
    if (r.checkboxChecked) { allow = withExternalAllowed(allowed(), scheme, site); try { writeFileAtomic(allowFile(), JSON.stringify(allow)) } catch (e) { console.warn('[desktop] external allow list not saved', (e as Error).message) } }
    go()
  })
}

/** Quit while a download is running: ask once. True means go ahead. Not asked on a signal (the process must end) or with nothing running. */
export function confirmQuit(): boolean {
  const n = activeDownloads()
  if (!n || quitState.signal) return true
  const w = BrowserWindow.getAllWindows()[0]
  const o = { type: 'question' as const, buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Quit Tabs?', message: n === 1 ? 'A download is in progress' : `${n} downloads are in progress`, detail: 'If you quit now, the download will be cancelled.' }
  return (w ? dialog.showMessageBoxSync(w, o) : dialog.showMessageBoxSync(o)) === 0
}

const SHEET = (title: string): string => `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>body{font:13px -apple-system,system-ui,sans-serif;margin:16px;color:CanvasText;background:Canvas;color-scheme:light dark}h1{font-size:13px;font-weight:600;margin:0 0 12px}
label{display:block;margin:8px 0 2px}input{width:100%;box-sizing:border-box;padding:5px 7px;font:inherit}.row{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}button{font:inherit;padding:4px 14px}</style>
<h1 id=t></h1><form id=f><label>Username<input id=u autofocus autocomplete=off></label><label>Password<input id=p type=password autocomplete=off></label>
<div class=row><button type=button id=c>Cancel</button><button type=submit id=s>Sign in</button></div></form>
<script>t.textContent=${JSON.stringify(title)};f.onsubmit=e=>{e.preventDefault();document.title='SUBMIT'};c.onclick=()=>{document.title='CANCEL'}</script>`

/** HTTP Basic/Digest and proxy sign-in on the owner's Browser tabs: a small modal sheet, nothing typed goes anywhere but the callback. Anything else keeps Electron's default (cancel). */
export function installAuthPrompt(): void {
  // Client-certificate pages: a Bot's session never presents one; the owner picks (or cancels) from the list.
  app.on('select-client-certificate', (e, wc, _url, list, cb) => {
    if (!wc || !isWebSession(wc.session)) return
    e.preventDefault()
    if (isBotSession(wc.session) || !list.length) return cb()
    const shown = list.slice(0, 4)
    const o = { type: 'question' as const, buttons: [...shown.map((c) => c.subjectName.slice(0, 60)), 'Cancel'], defaultId: shown.length, cancelId: shown.length, title: 'Select a certificate', message: 'This site asks for a certificate', detail: 'Choose the one to sign in with.' }
    const w = winOf(wc)
    void (w ? dialog.showMessageBox(w, o) : dialog.showMessageBox(o)).then((r) => { const c = shown[r.response]; if (c) cb(c); else cb() }, () => cb())
  })
  app.on('login', (e, wc, details, info, cb) => {
    if (!wc || !isWebSession(wc.session) || isBotSession(wc.session)) return
    e.preventDefault()
    const parent = winOf(wc)
    const win = new BrowserWindow({ width: 380, height: 230, resizable: false, minimizable: false, maximizable: false, modal: !!parent, ...(parent ? { parent } : {}), title: 'Sign in', show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, javascript: true } })
    let done = false
    const finish = (u?: string, p?: string): void => { if (done) return; done = true; if (u === undefined) cb(); else cb(u, p ?? ''); if (!win.isDestroyed()) win.destroy() }
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (ev) => ev.preventDefault())
    win.once('ready-to-show', () => win.show())
    win.on('closed', () => finish())
    win.webContents.on('page-title-updated', (_ev, title) => {
      if (title === 'CANCEL') return finish()
      if (title !== 'SUBMIT') return
      void win.webContents.executeJavaScript('[u.value,p.value]').then((v: unknown) => { const [u, p] = v as [string, string]; finish(String(u), String(p)) }, () => finish())
    })
    void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(SHEET(authTitle({ host: info.host + (info.port ? `:${info.port}` : ''), isProxy: info.isProxy, realm: info.realm }))))
    void details
  })
}
