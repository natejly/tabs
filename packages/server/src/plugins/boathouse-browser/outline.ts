/**
 * The page outline: what read_page lists, what a ref means, and what an action changed.
 * A ref is a number given to one DOM node of one document and never given again, so it can go missing but never move to another element.
 * Everything here that carries page text is redacted here; the caller wraps it in guard() like read_page.
 */
import { redactSecrets } from '../../redact.js'
import * as B from './session.js'

export interface Item extends B.El { backend: number; frame?: string; where?: string; doc: string }
export interface Page { targetId: string; title: string; url: string; doc: string; items: Item[]; texts: string[]; frames: Map<number, string>; parents: Map<string, string | undefined>; unread: number }
export interface Ids { next: number; map: Map<string, { n: number; role: string; name: string; url?: string; secret?: boolean }> }

const MAX_FILES = 5
const MASKED = /^[•●*]+$/
const FILE_FACTS = `function(){const l=this.labels&&this.labels[0];return {name:String(this.getAttribute('aria-label')||(l&&l.innerText)||this.getAttribute('title')||this.name||this.id||'').replace(/\\s+/g,' ').trim().slice(0,120),disabled:!!this.disabled,file:this.type==='file'}}`

/** File inputs the accessibility tree leaves out (display:none behind a styled button): without a ref, upload has no way to them. Top document only. */
async function hiddenFiles(s: B.Session, sid: string, listed: Set<number>): Promise<{ backend: number; name: string; disabled: boolean }[]> {
  const all = `document.querySelectorAll('input[type=file]')`
  const n = ((await s.cdp.send('Runtime.evaluate', { expression: `${all}.length`, returnByValue: true }, sid).catch(() => undefined)) as { result?: { value?: unknown } } | undefined)?.result?.value
  const out: { backend: number; name: string; disabled: boolean }[] = []
  for (let i = 0; typeof n === 'number' && i < Math.min(n, MAX_FILES); i++) {
    const objectId = ((await s.cdp.send('Runtime.evaluate', { expression: `${all}[${i}]` }, sid).catch(() => undefined)) as { result?: { objectId?: string } } | undefined)?.result?.objectId
    if (!objectId) continue
    const backend = ((await s.cdp.send('DOM.describeNode', { objectId }, sid).catch(() => undefined)) as { node?: { backendNodeId?: number } } | undefined)?.node?.backendNodeId
    if (backend === undefined || listed.has(backend)) continue
    const f = ((await s.cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: FILE_FACTS, returnByValue: true }, sid).catch(() => undefined)) as { result?: { value?: { name: string; disabled: boolean; file: boolean } } } | undefined)?.result?.value
    if (f?.file) out.push({ backend, name: redactSecrets(f.name), disabled: f.disabled })
  }
  return out
}

/** Reads the tab: interactive elements of every frame, numbered, and the visible text runs (only a diff prints those). */
export async function readPage(s: B.Session, targetId: string, query?: string): Promise<Page> {
  const info = (await B.pages(s)).find((p) => p.targetId === targetId)
  const sid = await B.sidOf(s, targetId)
  await s.cdp.send('Accessibility.enable', {}, sid).catch(() => undefined)
  const { doc, frames: list } = await B.frameList(s, sid)
  const page: Page = { targetId, title: info?.title ?? '', url: info?.url ?? '', doc, items: [], texts: [], frames: new Map(), parents: new Map(), unread: 0 }
  const take = (nodes: B.AxNode[], d: string, frame?: string, where?: string) => {
    for (const e of B.elementsOf(nodes, query) as Item[]) { e.doc = d; if (frame) { e.frame = frame; e.where = where; page.frames.set(e.backend, frame) } page.items.push(e) }
    for (const n of nodes) {
      const t = !n.ignored && n.role?.value === 'StaticText' ? String(n.name?.value ?? '').replace(/\s+/g, ' ').trim() : ''
      if (t) page.texts.push(redactSecrets(t).slice(0, 160))
    }
  }
  const top = await s.cdp.send('Accessibility.getFullAXTree', {}, sid) as { nodes?: B.AxNode[] }
  take(top.nodes ?? [], doc)
  // getFullAXTree answers for the top document only: an iframe (a payment or sign-in form, a picker, a help widget) is one empty node in it. Each frame has to be asked for itself.
  for (const f of list) {
    page.parents.set(f.id, f.parentId)
    const ft = await s.cdp.send('Accessibility.getFullAXTree', { frameId: f.id }, sid).catch(() => undefined) as { nodes?: B.AxNode[] } | undefined
    if (!ft) page.unread++
    take(ft?.nodes ?? [], f.doc, f.id, f.where)
  }
  if (!info?.owner && !info?.preview) { // upload is refused on those, so there is nothing to list for
    const q = query?.toLowerCase()
    for (const f of await hiddenFiles(s, sid, new Set(page.items.map((e) => e.backend)))) {
      if (!q || `file input ${f.name}`.toLowerCase().includes(q)) page.items.push({ ref: '', role: 'file input', name: f.name, backend: f.backend, doc, ...(f.disabled ? { disabled: true } : {}) })
    }
  }
  number(s, page)
  return page
}

/** The same node keeps its number while it still reads the same; a node that now says something else gets a new one, so the old ref cannot act on it. */
function number(s: B.Session, page: Page): void {
  const ids = (s.ids ??= new Map()).get(page.targetId) ?? s.ids.set(page.targetId, { next: 1, map: new Map() }).get(page.targetId)!
  if (ids.map.size > 5000) ids.map.clear() // numbers go on counting, so none is reused
  const secrets = new Set<string>()
  for (const e of page.items) {
    const key = `${e.doc}:${e.backend}`
    let have = ids.map.get(key)
    if (!have || have.role !== e.role || have.name !== e.name || have.url !== e.url) ids.map.set(key, have = { n: ids.next++, role: e.role, name: e.name, url: e.url, ...(have?.secret ? { secret: true } : {}) })
    e.ref = `e${have.n}`
    // A field that was masked once stays masked, so a "show password" button does not put the password in a result.
    if (e.value && MASKED.test(e.value)) have.secret = true
    else if (e.value && have.secret) { secrets.add(e.value); e.value = '••••' }
  }
  if (secrets.size) page.texts = page.texts.filter((t) => !secrets.has(t))
}

export const lineOf = (e: Item, url: string): string => [`[${e.ref}]`, e.role, JSON.stringify(e.name), ...(e.value ? [`value=${JSON.stringify(e.value)}`] : []), ...(e.checked ? ['checked'] : []), ...(e.disabled ? ['disabled'] : []), ...(e.url ? [B.shortHref(e.url, url)] : []), ...(e.where ? [`(in iframe ${e.where})`] : [])].join(' ')

/** Records the shown refs. The snapshotId stays while the tab shows the same document and the owner has not used it, so earlier refs keep working. */
export function remember(s: B.Session, epoch: number, page: Page, shown: Item[]): string {
  const prev = s.snap
  const snap: B.Snap = prev && prev.targetId === page.targetId && prev.epoch === epoch && prev.doc === page.doc ? prev
    : { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, targetId: page.targetId, epoch, doc: page.doc, refs: new Map(), frames: new Map(), parents: new Map() }
  // `only`: nothing else on the page read the same, so a re-rendered copy of it can be told apart from a neighbour.
  const same = new Map<string, number>()
  for (const e of page.items) same.set(sameKey(e), (same.get(sameKey(e)) ?? 0) + 1)
  for (const e of shown) snap.refs.set(e.ref, { backend: e.backend, role: e.role, name: e.name, doc: e.doc, url: e.url, ...(e.name && same.get(sameKey(e)) === 1 ? { only: true } : {}) })
  for (const [k, v] of page.frames) snap.frames!.set(k, v)
  for (const [k, v] of page.parents) snap.parents!.set(k, v)
  s.snap = snap
  return snap.id
}

const sameKey = (e: { doc?: string; role: string; name: string; url?: string }): string => JSON.stringify([e.doc, e.role, e.name, e.url])
type Held = { targetId: string; backend: number; role: string; name: string; doc?: string; url?: string; only?: boolean }
/**
 * Refuses a ref whose element left the page or now reads differently. A ref with no document was not made by a snapshot here.
 * A page that redraws itself replaces the node: when the element was the only one reading like that and there is still exactly one
 * in the same document, the ref follows it (`r` and the snapshot are updated). A new label or a second look-alike still refuses.
 */
export async function assertLive(s: B.Session, r: Held, ref: unknown, page?: Page): Promise<void> {
  if (r.doc === undefined) return
  const items = (page ?? await readPage(s, r.targetId)).items
  let now = items.find((e) => e.backend === r.backend && e.doc === r.doc)
  if (!now && r.only) {
    const alike = items.filter((e) => sameKey(e) === sameKey(r))
    if (alike.length === 1) {
      now = alike[0]!
      r.backend = now.backend
      const kept = typeof ref === 'string' ? s.snap?.refs.get(ref) : undefined
      if (kept) kept.backend = now.backend
    }
  }
  if (!now) throw new Error(`Element ${String(ref)} is gone (removed, hidden or on a page that was replaced), so nothing was done. Call read_page again.`)
  if (now.role !== r.role || now.name !== r.name || now.url !== r.url) throw new Error(`Element ${String(ref)} changed: it was ${r.role} ${JSON.stringify(r.name)} and is now ${now.role} ${JSON.stringify(now.name)}, so nothing was done. Call read_page again.`)
}

// ---- after an action: wait for the page, then say what changed ----

/**
 * Runs in the page. Notes when the DOM last moved, uncaught errors and 4xx/5xx answers since `reset`. Also allowed on the owner's handed tab,
 * so it must not name page storage (botRelay ownerTabDenied refuses such a script).
 */
export const PROBE = (reset: boolean): string => `(()=>{const K=Symbol.for('tabs.watch');let w=window[K];
if(w&&${reset}){w.stop();w=undefined}
if(!w){w=window[K]={last:performance.now(),errors:[],fails:[],leaving:0};
const touch=()=>{w.last=performance.now()},say=(m)=>{if(w.errors.length<5)w.errors.push(String(m).slice(0,200))};
const mo=new MutationObserver(touch);mo.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
const er=(e)=>{if(e.message)say(e.message)},rj=(e)=>say('Unhandled rejection: '+((e.reason&&e.reason.message)||e.reason));
const nav=(e)=>{if(!e.destination.sameDocument&&e.downloadRequest===null)w.leaving=performance.now()};
addEventListener('error',er);addEventListener('unhandledrejection',rj);addEventListener('input',touch,true);
if(window.navigation)navigation.addEventListener('navigate',nav);
let po;try{po=new PerformanceObserver((l)=>{for(const e of l.getEntries())if(e.responseStatus>=400&&w.fails.length<5)w.fails.push(e.responseStatus+' '+e.name.split(/[?#]/)[0].slice(0,160))});po.observe({type:'resource'})}catch(e){}
w.stop=()=>{mo.disconnect();po&&po.disconnect();removeEventListener('error',er);removeEventListener('unhandledrejection',rj);removeEventListener('input',touch,true);window.navigation&&navigation.removeEventListener('navigate',nav)}}
const n=performance.now();return {ready:document.readyState,quiet:n-w.last,leaving:!!w.leaving&&n-w.leaving<5000,errors:w.errors,fails:w.fails}})()`
interface Probe { ready: string; quiet: number; leaving: boolean; errors: string[]; fails: string[] }

/** `blind`: the least wait when requests in flight cannot be seen (a handed tab), so a slow answer is not missed. */
export const SETTLE = { min: 350, blind: 1500, quiet: 300, max: 4000, loading: 8000 }
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** A page stopped on a dialog never answers, and must not hold the call with it. */
export const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> => new Promise((ok) => { const t = setTimeout(() => ok(undefined), ms); void p.then((v) => { clearTimeout(t); ok(v) }, () => { clearTimeout(t); ok(undefined) }) })
/** A request older than this is a long poll or a stream: not something the action is waiting for. */
const YOUNG_MS = 3000
const WAITED = new Set(['Document', 'XHR', 'Fetch', 'Script', 'Stylesheet'])
const clean = (t: string): string => redactSecrets(t.replace(/(https?:\/\/[^\s?#'")]+)[?#][^\s'")]*/g, '$1')).replace(/\s+/g, ' ').slice(0, 200)

/** Requests since now: still in flight, and failed. The hidden browser reports them over CDP, the Bot's own desktop tabs through main; a handed tab has neither. */
async function network(s: B.Session, targetId: string): Promise<{ /** Requests in flight cannot be seen here. */ blind?: boolean; busy(): Promise<boolean>; fails(): Promise<string[]>; stop(): void }> {
  if (s.l.desktop) {
    type E = { seq: number; entries: string[]; busy: boolean }
    const ask = (since?: number) => within(s.cdp.send('Boathouse.errors', { targetId, ...(since === undefined ? {} : { since }) }) as Promise<E>, 1500) // an older app, or the owner's tab: refused
    const at = (await ask())?.seq
    return {
      blind: at === undefined,
      busy: async () => at !== undefined && !!(await ask(at))?.busy,
      fails: async () => (at === undefined ? [] : (await ask(at))?.entries ?? []),
      stop() {},
    }
  }
  const pending = new Map<string, { at: number; what: string }>(), failed: string[] = []
  const sid = await B.sidOf(s, targetId)
  const off = s.l.onEvent?.((e) => {
    if (e.sessionId !== sid) return
    const p = (e.params ?? {}) as { requestId?: string; type?: string; request?: { method: string; url: string }; response?: { status: number }; errorText?: string; canceled?: boolean }
    const id = p.requestId ?? ''
    if (e.method === 'Network.requestWillBeSent' && WAITED.has(p.type ?? '')) pending.set(id, { at: Date.now(), what: `${p.request?.method} ${String(p.request?.url).split(/[?#]/)[0]}` })
    const req = pending.get(id)
    if (!req) return
    if (e.method === 'Network.responseReceived' && (p.response?.status ?? 0) >= 400) failed.push(`${req.what} returned ${p.response!.status}`)
    if (e.method === 'Network.loadingFailed' && !p.canceled && p.errorText !== 'net::ERR_ABORTED') failed.push(`${req.what} failed: ${p.errorText}`)
    if (e.method === 'Network.loadingFinished' || e.method === 'Network.loadingFailed') pending.delete(id)
  })
  if (off) await s.cdp.send('Network.enable', {}, sid).catch(() => undefined)
  return {
    busy: async () => [...pending.values()].some((r) => Date.now() - r.at < YOUNG_MS),
    fails: async () => failed,
    stop() { if (off) { off(); void s.cdp.send('Network.disable', {}, sid).catch(() => undefined) } },
  }
}

export type Typed = { ref: string; text: string } | { ref: string; text: string }[]
export interface Watch {
  /** The page before the action, for the diff and the ref check. Undefined when it could not be read (a dialog). */
  before?: Page
  /** Waits until the page is quiet. `dialog` when one stopped it. */
  settle(): Promise<{ dialog: boolean }>
  /** What the action changed, ready to wrap in guard(). `typed`: the field just typed into, whose text is not repeated back. */
  report(epoch: number, typed?: Typed): Promise<string>
  stop(): void
}

export async function watch(s: B.Session, targetId: string): Promise<Watch> {
  const dialogOpen = async () => !!s.l.desktop && !!(await within(B.pageState(s, targetId), 1500))?.dialog
  const blocked = await dialogOpen()
  const net = await network(s, targetId)
  const probe = async (reset: boolean): Promise<Probe | 'none' | undefined> => {
    const r = await within(B.evalIn<unknown>(s, targetId, PROBE(reset)), 1500)
    return r === undefined ? undefined : r && typeof r === 'object' && 'ready' in r ? r as Probe : 'none'
  }
  if (!blocked) await probe(true)
  const before = blocked ? undefined : await within(readPage(s, targetId), 5000)
  let last: Probe | undefined, dialog = false
  return {
    before,
    async settle() {
      const start = Date.now()
      await sleep(60)
      for (;;) {
        if (await dialogOpen()) { dialog = true; break }
        const p = await probe(false), ms = Date.now() - start
        if (p === 'none') { await sleep(Math.max(0, SETTLE.min - ms)); break } // nothing to watch with
        if (p) last = { ...p, errors: p.errors.length ? p.errors : last?.errors ?? [], fails: p.fails.length ? p.fails : last?.fails ?? [] }
        if (p && p.ready === 'complete' && !p.leaving && p.quiet >= SETTLE.quiet && ms >= (net.blind ? SETTLE.blind : SETTLE.min) && !(await net.busy())) break
        if (ms >= (p?.ready === 'complete' && !p.leaving ? SETTLE.max : SETTLE.loading)) break
        await sleep(100)
      }
      return { dialog }
    },
    async report(epoch, typed) {
      if (dialog || blocked) return 'A dialog is open: call status to read it, then dialog.'
      const errors = (last?.errors ?? []).map((e) => `Page error: ${clean(e)}`)
      const seen = await net.fails()
      const fails = (seen.length ? seen : last?.fails ?? []).slice(-5).map((f) => `Request failed: ${clean(f)}`)
      await s.beforeRead?.(targetId).catch(() => undefined) // as read_page: a sign-in form the Bot is about to see is filled first
      const after = await within(readPage(s, targetId), 5000)
      const tail = [...errors, ...fails].join('\n')
      if (!after || !before) return `The page could not be read back: call read_page.${tail ? `\n${tail}` : ''}`
      const { text, shown } = diff(before, after, typed)
      const id = remember(s, epoch, after, shown)
      return `${text.replace('{id}', id)}${tail ? `\n${tail}` : ''}`
    },
    stop() { net.stop() },
  }
}

const DIFF_CHARS = 3000
/** Compares two reads. `{id}` in the text is for the snapshotId. */
export function diff(a: Page, b: Page, typed?: Typed): { text: string; shown: Item[] } {
  const all = typed ? [typed].flat() : []
  const line = (e: Item, url: string) => lineOf(all.some((x) => x.ref === e.ref) ? { ...e, value: undefined } : e, url)
  const fresh = a.doc !== b.doc
  const was = new Map(fresh ? [] : a.items.map((e) => [e.ref, line(e, a.url)]))
  const now = new Set(b.items.map((e) => e.ref))
  // Text a field holds shows up as page text too: what was just typed is left out.
  const sent = all.map((x) => x.text.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const mine = (t: string) => sent.some((w) => t === w || (t.length >= 4 && w.includes(t)) || (w.length >= 4 && t.includes(w)))
  const old = new Map<string, number>()
  if (!fresh) for (const t of a.texts) old.set(t, (old.get(t) ?? 0) + 1)
  const added: string[] = []
  for (const t of b.texts) { const n = old.get(t); if (n) old.set(t, n - 1); else if (!mine(t)) added.push(t) }
  const rows: { s: string; e?: Item }[] = []
  for (const e of b.items) {
    const l = line(e, b.url), prev = was.get(e.ref)
    if (prev !== l) rows.push({ s: fresh ? l : `${prev === undefined ? '+' : '~'} ${l}`, e })
  }
  if (!fresh) for (const e of a.items) if (!now.has(e.ref)) rows.push({ s: `- ${line(e, a.url)}` })
  const texts = [...added.map((t) => ({ s: `${fresh ? 'text' : '+ text'} ${JSON.stringify(t)}` })), ...[...old].filter(([t, n]) => n > 0 && !mine(t)).map(([t]) => ({ s: `- text ${JSON.stringify(t)}` }))]
  const moved = fresh || a.url !== b.url
  if (!moved && !rows.length && !texts.length) return { text: 'Nothing changed on the page. snapshotId: {id}', shown: [] }
  // What the page now says is often the answer ("Saved", an error): it must not be pushed out by a long list of controls.
  const out: string[] = [], shown: Item[] = []
  let size = 0, left = 0
  const put = (list: { s: string; e?: Item }[], upTo: number) => { for (const r of list) { if (size + r.s.length > upTo) { left++; continue } size += r.s.length + 1; out.push(r.s); if (r.e) shown.push(r.e) } }
  put(texts, DIFF_CHARS / 3)
  put(rows, DIFF_CHARS)
  const head = moved ? `Navigated to ${JSON.stringify(b.title)} ${redactSecrets(b.url)}` : 'The page changed.'
  return { text: `${head}\nsnapshotId: {id}\n${out.join('\n')}${left ? `\n(${left} more lines; call read_page)` : ''}`.trim(), shown }
}
