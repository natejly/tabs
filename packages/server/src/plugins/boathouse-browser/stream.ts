import { mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { BrowserClientMsg, BrowserServerMsg } from '@boathouse/protocol'
import type { CdpEvent, Session } from './session.js'

/**
 * What a streamed tab needs besides the picture (P77, browser-preview-50): a JS dialog the page is blocked on, the options of a native select (headless Chromium draws no popup),
 * a file chooser, and "the page copied text". All of it is page data on its way to the viewer; answers only come from a viewer that holds the browser (view.ts checks).
 */
const BINDING = 'tabsCopied'
const MAX_COPY = 10_000
const MAX_OPTIONS = 200
/** A page's own copy event reports the selection; a copy button (clipboard.writeText) is wrapped the same way. Guarded: the binding is gone once the last viewer leaves. */
export const COPY_SCRIPT = `(()=>{if(window.__tabsCopy)return;window.__tabsCopy=1;const t=(s)=>{try{if(typeof ${BINDING}==='function'&&s)${BINDING}(String(s).slice(0,${MAX_COPY}))}catch(e){}};
document.addEventListener('copy',()=>t(String(getSelection())),true);
try{const w=navigator.clipboard.writeText.bind(navigator.clipboard);navigator.clipboard.writeText=(s)=>{t(s);return w(s)}}catch(e){}})()`
const SELECT_AT = `(()=>{const e=document.elementFromPoint(%X%,%Y%),s=e&&e.closest&&e.closest('select');if(!s||s.disabled)return null;window.__tabsSel=s;
return {multiple:s.multiple,options:[...s.options].slice(0,${MAX_OPTIONS}).map((o)=>({label:o.textContent.trim().slice(0,120),selected:o.selected,disabled:o.disabled}))}})()`
const PICK_SEL = `((idx)=>{const s=window.__tabsSel;if(!s)return false;[...s.options].forEach((o,i)=>{if(s.multiple)o.selected=idx.includes(i);else if(idx[0]===i&&!o.disabled)s.selectedIndex=i});
s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));window.__tabsSel=null;return true})(%IDX%)`

type Send = (m: BrowserServerMsg) => void
export const safeName = (n: string): string => n.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file'

export class StreamExtras {
  private dialog?: Extract<BrowserServerMsg, { t: 'dialog' }>
  private chooser?: { backend: number; multiple: boolean; files: string[] }
  private sel = false
  constructor(private s: Session, private sid: string, private send: Send, private dir: string) {}

  /** Turns on the page-side hooks. Called when a viewer starts a screencast of this tab. */
  async start(): Promise<void> {
    const c = (m: string, p: Record<string, unknown> = {}) => this.s.cdp.send(m, p, this.sid).catch(() => undefined)
    await Promise.all([c('Page.setInterceptFileChooserDialog', { enabled: true }), c('Runtime.enable'), c('Runtime.addBinding', { name: BINDING }), c('Page.addScriptToEvaluateOnNewDocument', { source: COPY_SCRIPT }), c('Runtime.evaluate', { expression: COPY_SCRIPT })])
  }
  async stop(): Promise<void> {
    const c = (m: string, p: Record<string, unknown> = {}) => this.s.cdp.send(m, p, this.sid).catch(() => undefined)
    await Promise.all([c('Page.setInterceptFileChooserDialog', { enabled: false }), c('Runtime.removeBinding', { name: BINDING })])
  }
  /** Replays what a viewer who joined late missed. */
  current(): BrowserServerMsg[] { return [...(this.dialog ? [this.dialog] : []), ...(this.chooser ? [{ t: 'chooser' as const, open: true, multiple: this.chooser.multiple }] : [])] }

  event(e: CdpEvent): void {
    if (e.sessionId !== this.sid) return
    const p = (e.params ?? {}) as Record<string, unknown>
    if (e.method === 'Page.javascriptDialogOpening') {
      const kind = (['alert', 'confirm', 'prompt', 'beforeunload'] as const).find((k) => k === p.type) ?? 'alert'
      this.dialog = { t: 'dialog', open: true, kind, message: String(p.message ?? '').slice(0, 1000), ...(kind === 'prompt' ? { prompt: String(p.defaultPrompt ?? '').slice(0, 1000) } : {}) }
      this.send(this.dialog)
    } else if (e.method === 'Page.javascriptDialogClosed') {
      if (this.dialog) { this.dialog = undefined; this.send({ t: 'dialog', open: false }) }
    } else if (e.method === 'Page.fileChooserOpened') {
      if (typeof p.backendNodeId !== 'number') return
      this.chooser = { backend: p.backendNodeId, multiple: p.mode === 'selectMultiple', files: [] }
      this.send({ t: 'chooser', open: true, multiple: this.chooser.multiple })
    } else if (e.method === 'Runtime.bindingCalled' && p.name === BINDING && typeof p.payload === 'string' && p.payload) this.send({ t: 'copied', text: p.payload.slice(0, MAX_COPY) })
  }

  /** A mouse press while the viewer holds the browser: if it landed on a native select, send its options. */
  async clicked(x: number, y: number): Promise<void> {
    const r = await this.s.cdp.send('Runtime.evaluate', { expression: SELECT_AT.replace('%X%', String(Math.round(x))).replace('%Y%', String(Math.round(y))), returnByValue: true }, this.sid).catch(() => undefined) as { result?: { value?: { multiple: boolean; options: { label: string; selected: boolean; disabled: boolean }[] } | null } } | undefined
    const v = r?.result?.value
    this.sel = !!v
    if (v) this.send({ t: 'select', multiple: v.multiple, options: v.options })
  }

  async answer(m: BrowserClientMsg): Promise<void> {
    if (m.t === 'dialog' && this.dialog) {
      await this.s.cdp.send('Page.handleJavaScriptDialog', { accept: m.accept === true, ...(typeof m.text === 'string' ? { promptText: m.text.slice(0, 1000) } : {}) }, this.sid).catch(() => undefined)
    } else if (m.t === 'pick' && this.sel) {
      const idx = Array.isArray(m.index) ? m.index.filter((n) => Number.isInteger(n) && n >= 0 && n < MAX_OPTIONS).slice(0, MAX_OPTIONS) : []
      this.sel = false
      await this.s.cdp.send('Runtime.evaluate', { expression: PICK_SEL.replace('%IDX%', JSON.stringify(idx)) }, this.sid).catch(() => undefined)
    } else if (m.t === 'chooser-cancel' && this.chooser) {
      const backend = this.chooser.backend
      this.chooser = undefined
      await this.s.cdp.send('DOM.setFileInputFiles', { files: [], backendNodeId: backend }, this.sid).catch(() => undefined)
      this.send({ t: 'chooser', open: false })
    }
  }

  /** The open chooser, when it takes one more file. */
  expectsFile(): NonNullable<StreamExtras['chooser']> {
    const c = this.chooser
    if (!c) throw new Error('No file chooser is open')
    if (!c.multiple && c.files.length) throw new Error('This field takes one file')
    return c
  }
  /** One file for the open chooser. `staged` (a temp file of this server's own, already written whole) moves to a private folder under a safe name, never to a path the viewer names; `last` hands them all to the input. Returns how many are staged. */
  async stage(name: string, staged: string, last: boolean): Promise<number> {
    const c = this.expectsFile()
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dir = join(this.dir, randomBytes(8).toString('hex'))
    mkdirSync(dir, { mode: 0o700 })
    const file = join(dir, safeName(name))
    renameSync(staged, file) // both are in the data folder
    c.files.push(file)
    if (last) {
      await this.s.cdp.send('DOM.setFileInputFiles', { files: c.files, backendNodeId: c.backend }, this.sid)
      this.chooser = undefined
      this.send({ t: 'chooser', open: false })
    }
    return c.files.length
  }
}
