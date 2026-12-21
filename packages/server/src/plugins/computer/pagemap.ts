import { redactSecrets } from '../../redact.js'
import type { CdpClient } from './cdp.js'
import { SCREEN } from './docker-display.js'

const ROLES = new Set(['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'switch', 'slider', 'spinbutton', 'treeitem'])
const TAGS = new Set(['A', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY'])
/** Text a reader needs but cannot act on: kept only in a readable map, as unnumbered lines. */
const READ_ROLES = new Set(['heading', 'paragraph', 'statictext', 'cell', 'gridcell', 'alert', 'status'])
const MAX_TEXT = 300
const AUTO =/password|cc-number|cc-csc|cc-exp|cc-name/i
/** ~8k tokens, the same 4 chars ≈ 1 token estimate the prompt budget uses. */
const TOKEN_CAP = 8000
/** Tokens of screen text one look may return: 5% of the model's context window, never under 1500 or over the 8000 default. */
export const lookBudget = (contextWindow: number): number => Math.min(TOKEN_CAP, Math.max(1500, Math.floor(0.05 * contextWindow)))
export const FULL_BUDGET = TOKEN_CAP
const HIDDEN =redactSecrets('password=xxxxxxxx').replace(/^password=/, '')
const SNAP = { computedStyles: ['display', 'visibility', 'opacity'], includePaintOrder: true, includeDOMRects: true }

export interface DomNode {
  nodeName?: string
  nodeType?: number
  backendNodeId?: number
  attributes?: string[]
  children?: DomNode[]
  contentDocument?: DomNode
  shadowRoots?: DomNode[]
}
interface AxVal { value?: string }
export interface AxNode {
  ignored?: boolean
  role?: AxVal
  name?: AxVal
  value?: AxVal
  properties?: { name?: string; value?: { value?: unknown } }[]
  backendDOMNodeId?: number
}
interface RareNum { index?: number[]; value?: number[] }
export interface SnapshotDoc {
  scrollOffsetX?: number
  scrollOffsetY?: number
  nodes: {
    parentIndex?: number[]
    nodeName?: number[]
    backendNodeId?: number[]
    attributes?: number[][]
    isClickable?: { index?: number[] }
    inputValue?: RareNum
    contentDocumentIndex?: RareNum
  }
  layout: { nodeIndex?: number[]; bounds?: number[][]; styles?: number[][]; paintOrders?: number[] }
}
export interface FrameCapture {
  origin: { x: number; y: number }
  document: { root?: DomNode }
  snapshot: { strings?: string[]; documents?: SnapshotDoc[] }
  ax: { nodes?: AxNode[] }
  /** OOPIF: backend id of the iframe element in an earlier frame. */
  hostBackendId?: number
}
export interface MappedEl { n: number; role: string; name: string; bbox: [number, number, number, number] }

const S = (strings: string[], i: number | undefined): string => (i === undefined || i < 0 || !Number.isInteger(i) || i >= strings.length ? '' : strings[i] ?? '')
const est = (s: string): number => Math.ceil(s.length / 4)
const attrPairs = (raw: number[] | undefined, strings: string[]): Record<string, string> => {
  const o: Record<string, string> = {}
  for (let i = 0; raw && i + 1 < raw.length; i += 2) o[S(strings, raw[i])] = S(strings, raw[i + 1])
  return o
}
const rare = (r: RareNum | undefined, strings: string[], node: number): string => {
  const at = r?.index?.indexOf(node) ?? -1
  return at < 0 ? '' : S(strings, r?.value?.[at])
}

interface Box {
  backend: number
  frame: number
  doc: number
  node: number
  rect: [number, number, number, number]
  paint: number
  display: string
  visibility: string
  opacity: string
  tag: string
  click: boolean
  attrs: Record<string, string>
  input: string
}

/** Bbox center in screen pixels, clamped to the box screen. */
export function centerOf(b: [number, number, number, number]): [number, number] {
  return [
    Math.min(SCREEN.width - 1, Math.max(0, Math.round(b[0] + b[2] / 2))),
    Math.min(SCREEN.height - 1, Math.max(0, Math.round(b[1] + b[3] / 2))),
  ]
}

const maps = new Map<string, Map<number, [number, number]>>()
const names = new Map<string, Map<number, string>>()
export function rememberElements(agentId: string, els: { n: number; bbox: [number, number, number, number]; name?: string }[]): void {
  maps.set(agentId, new Map(els.map((e) => [e.n, centerOf(e.bbox)])))
  names.set(agentId, new Map(els.map((e) => [e.n, e.name ?? ''])))
}
export function elementCenter(agentId: string, n: number): [number, number] | undefined {
  return maps.get(agentId)?.get(n)
}
/** The name the page map showed for [n] ('' when it had none, undefined when there is no such element). */
export function elementName(agentId: string, n: number): string | undefined {
  return names.get(agentId)?.get(n)
}
/** The highest page-map number of the last look (0 when there was none): native nodes are numbered after it. */
export function lastElementNumber(agentId: string): number {
  return Math.max(0, ...(maps.get(agentId)?.keys() ?? []))
}
/** Forget this Bot's page-map numbers (the Bot was deleted). */
export function forgetElements(agentId: string): void {
  maps.delete(agentId)
  names.delete(agentId)
}

const onScreen = (r: [number, number, number, number]): boolean =>
  r[2] >= 1 && r[3] >= 1 && r[0] < SCREEN.width && r[1] < SCREEN.height && r[0] + r[2] > 0 && r[1] + r[3] > 0

const textLineOf = (role: string, text: string): string => `  · ${role === 'statictext' ? 'text' : role} ${JSON.stringify(text)}`
const lineOf = (n: number, role: string, name: string, value: string, bbox: [number, number, number, number]): string =>
  [`[${n}]`, role, ...(name ? [JSON.stringify(name)] : []), ...(value ? [JSON.stringify(value)] : []), `[${bbox.join(',')}]`].join(' ')

/**
 * Numbered interactive elements from one CDP pass. Occlusion is an O(n²) scan of layout boxes
 * (ponytail: fine for one page; a spatial index if a page ever has thousands of boxes).
 */
export function formatPageMap(frames: FrameCapture[], opts: { readable?: boolean; budget?: number } = {}): { text: string; elements: MappedEl[] } {
  const cap = opts.budget ?? TOKEN_CAP
  const boxes: Box[] = []
  const byBackend = new Map<number, Box>()
  const parentOf = new Map<number, number>()
  const docOwnerPaint = new Map<string, number>()
  const docParent = new Map<string, string>()
  frames.forEach((frame, fi) => {
    const strings = frame.snapshot.strings ?? []
    const docs = frame.snapshot.documents ?? []
    let base = { ...frame.origin }
    if (frame.hostBackendId !== undefined) {
      const host = byBackend.get(frame.hostBackendId)
      if (host) base = { x: host.rect[0], y: host.rect[1] }
    }
    const origins = docs.map(() => ({ ...base }))
    const screenOf = (di: number, node: number): [number, number, number, number] | undefined => {
      const doc = docs[di]
      const at = doc?.layout.nodeIndex?.indexOf(node) ?? -1
      const b = at < 0 ? undefined : doc?.layout.bounds?.[at]
      if (!b || b.length < 4) return undefined
      const o = origins[di] ?? base
      return [o.x + b[0] - (doc?.scrollOffsetX ?? 0), o.y + b[1] - (doc?.scrollOffsetY ?? 0), b[2], b[3]]
    }
    for (let di = 0; di < docs.length; di++) {
      const cd = docs[di].nodes.contentDocumentIndex
      cd?.index?.forEach((node, k) => {
        const child = cd.value?.[k]
        const rect = child === undefined ? undefined : screenOf(di, node)
        if (child === undefined || !rect) return
        origins[child] = { x: rect[0], y: rect[1] }
        docParent.set(`${fi}:${child}`, `${fi}:${di}`)
        docOwnerPaint.set(`${fi}:${child}`, docs[di].layout.paintOrders?.[docs[di].layout.nodeIndex?.indexOf(node) ?? -1] ?? 0)
      })
    }
    docs.forEach((doc, di) => {
      const click = new Set(doc.nodes.isClickable?.index ?? [])
      const ids = doc.nodes.backendNodeId ?? []
      const parents = doc.nodes.parentIndex ?? []
      let hostBackend: number | undefined
      if (di > 0) {
        const hostKey = docParent.get(`${fi}:${di}`)
        const hostDoc = hostKey ? Number(hostKey.split(':')[1]) : -1
        const link = hostDoc >= 0 ? docs[hostDoc].nodes.contentDocumentIndex : undefined
        const at = link?.value?.indexOf(di) ?? -1
        const hostNode = at < 0 ? -1 : link?.index?.[at] ?? -1
        hostBackend = hostNode < 0 ? undefined : docs[hostDoc].nodes.backendNodeId?.[hostNode]
      }
      ids.forEach((backend, node) => {
        const p = parents[node]
        const parent = p !== undefined && p >= 0 ? ids[p] : hostBackend
        if (parent !== undefined) parentOf.set(backend, parent)
      })
      ;(doc.layout.nodeIndex ?? []).forEach((node, entry) => {
        const rect = screenOf(di, node)
        const backend = ids[node]
        if (!rect || backend === undefined) return
        const style = doc.layout.styles?.[entry] ?? []
        const box: Box = {
          backend, frame: fi, doc: di, node, rect, paint: doc.layout.paintOrders?.[entry] ?? 0,
          display: S(strings, style[0]) || 'block', visibility: S(strings, style[1]) || 'visible', opacity: S(strings, style[2]) || '1',
          tag: S(strings, doc.nodes.nodeName?.[node]), click: click.has(node),
          attrs: attrPairs(doc.nodes.attributes?.[node], strings), input: rare(doc.nodes.inputValue, strings, node),
        }
        boxes.push(box)
        byBackend.set(backend, box)
      })
    })
  })
  const axOf = new Map<number, AxNode>()
  for (const frame of frames) for (const n of frame.ax.nodes ?? []) if (n.backendDOMNodeId !== undefined && !axOf.has(n.backendDOMNodeId)) axOf.set(n.backendDOMNodeId, n)
  const ancestor = (a: number, node: number): boolean => {
    let n = parentOf.get(node)
    const seen = new Set<number>()
    while (n !== undefined && n >= 0 && !seen.has(n)) {
      if (n === a) return true
      seen.add(n)
      n = parentOf.get(n)
    }
    return false
  }
  const docAnc = (anc: string, doc: string): boolean => {
    let d = doc
    const seen = new Set<string>()
    while (docParent.has(d) && !seen.has(d)) {
      seen.add(d)
      d = docParent.get(d)!
      if (d === anc) return true
    }
    return false
  }
  const covers = (b: Box, el: Box): boolean => {
    if (b.backend === el.backend || ancestor(b.backend, el.backend) || ancestor(el.backend, b.backend)) return false
    const cx = el.rect[0] + el.rect[2] / 2, cy = el.rect[1] + el.rect[3] / 2
    if (cx < b.rect[0] || cy < b.rect[1] || cx >= b.rect[0] + b.rect[2] || cy >= b.rect[1] + b.rect[3]) return false
    if (b.frame === el.frame && b.doc === el.doc) return b.paint > el.paint
    const key = `${el.frame}:${el.doc}`
    return b.frame === el.frame && docAnc(`${b.frame}:${b.doc}`, key) && b.paint > (docOwnerPaint.get(key) ?? -1)
  }
  // ponytail: O(n²) pair scan, one page of boxes.
  const occluded = (el: Box): boolean => boxes.some((b) => covers(b, el))
  const hiddenStyle = (b: Box | undefined): boolean => !!b && (b.display === 'none' || b.visibility === 'hidden' || b.visibility === 'collapse' || (b.opacity !== '' && Number(b.opacity) === 0))
  type Cand = { role: string; name: string; value: string; bbox: [number, number, number, number]; text?: boolean }
  const cands: Cand[] = []
  const seen = new Set<number>()
  const take = (box: Box | undefined, ax: AxNode | undefined, hidden: boolean) => {
    if (!box || seen.has(box.backend)) return
    seen.add(box.backend)
    const role = (ax?.role?.value || box.tag).toLowerCase()
    if (hidden || ax?.ignored || ax?.properties?.some((p) => p.name === 'hidden' && p.value?.value === true)) return
    const interactive = ROLES.has(role) || TAGS.has(box.tag) || box.click
    const readText = !interactive && !!opts.readable && READ_ROLES.has(role)
    if (!interactive && !readText) return
    if (!onScreen(box.rect) || occluded(box)) return
    if (readText) {
      const sensitive = box.attrs.type?.toLowerCase() === 'password' || AUTO.test(box.attrs.autocomplete ?? '')
      const t = sensitive ? '' : redactSecrets((ax?.name?.value ?? '').replace(/\s+/g, ' ').trim()).slice(0, MAX_TEXT)
      // A heading or paragraph and the text node inside it say the same thing: print it once.
      if (!t || cands.slice(-8).some((c) => c.text && c.name.includes(t))) return
      cands.push({ role, name: t, value: '', bbox: box.rect.map((n) => Math.round(n)) as [number, number, number, number], text: true })
      return
    }
    const raw = (typeof ax?.value?.value === 'string' && ax.value.value) || box.input
    const sensitive = box.attrs.type?.toLowerCase() === 'password' || AUTO.test(box.attrs.autocomplete ?? '')
    const bbox = box.rect.map((n) => Math.round(n)) as [number, number, number, number]
    cands.push({ role, name: redactSecrets(ax?.name?.value || box.attrs['aria-label'] || box.attrs.placeholder || ''), value: !raw ? '' : sensitive ? HIDDEN : redactSecrets(raw), bbox })
  }
  const walk = (node: DomNode | undefined, parentHidden: boolean) => {
    if (!node) return
    const box = node.backendNodeId === undefined ? undefined : byBackend.get(node.backendNodeId)
    const hidden = parentHidden || hiddenStyle(box)
    const structural = node.nodeType === 9 || (node.nodeType === 3 && !opts.readable) || node.nodeType === undefined // a readable map reads text nodes (StaticText)
    take(box, node.backendNodeId === undefined ? undefined : axOf.get(node.backendNodeId), hidden || structural)
    for (const c of node.children ?? []) walk(c, hidden)
    for (const s of node.shadowRoots ?? []) walk(s, hidden)
    if (node.contentDocument) walk(node.contentDocument, hidden)
  }
  for (const frame of frames) walk(frame.document.root, false)
  for (const box of boxes) if (!seen.has(box.backend)) take(box, axOf.get(box.backend), hiddenStyle(box))
  const render = (list: Cand[], more: number): string => [...list.map((c, i) => lineOf(i + 1, c.role, c.name, c.value, c.bbox)), ...(more ? [`…${more} more`] : [])].join('\n')
  const nums = cands.filter((c) => !c.text)
  let n = nums.length
  while (n > 0 && est(render(nums.slice(0, n), nums.length - n)) > cap) n--
  const kept = nums.slice(0, n)
  const elements = kept.map((c, i) => ({ n: i + 1, role: c.role, name: c.name, bbox: c.bbox }))
  if (!opts.readable) return { text: n ? render(kept, nums.length - n) : '', elements }
  // Readable: the unnumbered text lines take what the numbered ones leave, in document order; they are dropped first.
  let room = cap - est(render(kept, nums.length - n))
  const keepText = new Set<Cand>()
  for (const c of cands) {
    if (!c.text) continue
    const cost = est(textLineOf(c.role, c.name)) + 1
    if (cost > room) break
    room -= cost
    keepText.add(c)
  }
  let num = 0
  const lines: string[] = []
  for (const c of cands) {
    if (c.text) { if (keepText.has(c)) lines.push(textLineOf(c.role, c.name)) } else if (num < n) lines.push(lineOf(++num, c.role, c.name, c.value, c.bbox))
  }
  if (nums.length > n) lines.push(`…${nums.length - n} more`)
  return { text: lines.join('\n'), elements }
}

interface TargetInfo { targetId: string; type: string; title?: string }
interface FrameNode { frame: { id: string }; childFrames?: FrameNode[] }

const frameIds = (n: FrameNode | undefined): string[] => (n ? [n.frame.id, ...(n.childFrames ?? []).flatMap(frameIds)] : [])
const pickPages = (infos: TargetInfo[], title?: string): TargetInfo[] => {
  const pages = infos.filter((t) => t.type === 'page')
  const name = (title ?? '').replace(/ - Chromium$/i, '').trim()
  const hit = name ? pages.filter((p) => p.title && (p.title === name || name.includes(p.title))) : []
  // ponytail: title miss uses the first page, not every tab.
  return hit.length ? hit : pages.slice(0, 1)
}

export async function attach(cdp: CdpClient, targetId: string): Promise<string | undefined> {
  const r = await cdp.send('Target.attachToTarget', { targetId, flatten: true }).catch(() => undefined) as { sessionId?: string } | undefined
  return r?.sessionId
}
async function enable(cdp: CdpClient, sid: string): Promise<void> {
  for (const m of ['DOM.enable', 'Page.enable', 'Accessibility.enable']) await cdp.send(m, {}, sid).catch(() => undefined)
}
export async function originOf(cdp: CdpClient, sid: string): Promise<{ x: number; y: number }> {
  const win = await cdp.send('Browser.getWindowForTarget', {}, sid).catch(() => undefined) as { bounds?: { left?: number; top?: number; height?: number } } | undefined
  const m = await cdp.send('Page.getLayoutMetrics', {}, sid).catch(() => undefined) as { cssVisualViewport?: { clientHeight?: number }; visualViewport?: { clientHeight?: number } } | undefined
  const b = win?.bounds ?? {}
  const vh = m?.cssVisualViewport?.clientHeight ?? m?.visualViewport?.clientHeight
  const chrome = typeof b.height === 'number' && typeof vh === 'number' ? Math.max(0, b.height - vh) : 0
  return { x: b.left ?? 0, y: (b.top ?? 0) + chrome }
}

async function collect(cdp: CdpClient, sid: string, origin: { x: number; y: number }): Promise<FrameCapture | undefined> {
  const tree = await cdp.send('Page.getFrameTree', {}, sid).catch(() => undefined) as { frameTree?: FrameNode } | undefined
  const ids = frameIds(tree?.frameTree)
  const frames = ids.length ? ids : [undefined]
  let document: FrameCapture['document'] | undefined
  let snapshot: FrameCapture['snapshot'] | undefined
  const nodes: AxNode[] = []
  const seen = new Set<number>()
  for (const frameId of frames) {
    const doc = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, sid).catch(() => undefined) as FrameCapture['document'] | undefined
    const snap = await cdp.send('DOMSnapshot.captureSnapshot', SNAP, sid).catch(() => undefined) as FrameCapture['snapshot'] | undefined
    const ax = await cdp.send('Accessibility.getFullAXTree', frameId ? { frameId } : {}, sid).catch(() => undefined) as { nodes?: AxNode[] } | undefined
    document ??= doc
    snapshot ??= snap
    for (const n of ax?.nodes ?? []) {
      if (n.backendDOMNodeId !== undefined && seen.has(n.backendDOMNodeId)) continue
      if (n.backendDOMNodeId !== undefined) seen.add(n.backendDOMNodeId)
      nodes.push(n)
    }
  }
  return document && snapshot ? { origin, document, snapshot, ax: { nodes } } : undefined
}

/** DOM.getDocument + DOMSnapshot.captureSnapshot + Accessibility.getFullAXTree for every frame of the focused page. */
export async function readPageMap(cdp: CdpClient, o: { title?: string } = {}): Promise<FrameCapture[]> {
  const listed = await cdp.send('Target.getTargets') as { targetInfos?: TargetInfo[] }
  const infos = listed.targetInfos ?? []
  const out: FrameCapture[] = []
  for (const page of pickPages(infos, o.title)) {
    const sid = await attach(cdp, page.targetId)
    if (!sid) continue
    await enable(cdp, sid)
    const cap = await collect(cdp, sid, await originOf(cdp, sid))
    if (!cap) continue
    out.push(cap)
    const tree = await cdp.send('Page.getFrameTree', {}, sid).catch(() => undefined) as { frameTree?: FrameNode } | undefined
    const childIds = new Set(frameIds(tree?.frameTree).slice(1))
    for (const ifr of infos.filter((t) => t.type === 'iframe')) {
      const isid = await attach(cdp, ifr.targetId)
      if (!isid) continue
      await enable(cdp, isid)
      const it = await cdp.send('Page.getFrameTree', {}, isid).catch(() => undefined) as { frameTree?: FrameNode } | undefined
      const fid = it?.frameTree?.frame.id
      if (!fid || !childIds.has(fid)) continue
      const owner = await cdp.send('DOM.getFrameOwner', { frameId: fid }, sid).catch(() => undefined) as { backendNodeId?: number } | undefined
      const child = await collect(cdp, isid, await originOf(cdp, isid))
      if (child && owner?.backendNodeId !== undefined) out.push({ ...child, hostBackendId: owner.backendNodeId })
    }
  }
  return out
}

/** Page-map text for a screenshot, or '' when the focused window is not the box Chromium. Remembers [n] centers for later clicks. */
export async function pageMapText(agentId: string, windowInfo: string, cdp: CdpClient | null, opts?: { readable?: boolean; budget?: number }): Promise<string> {
  if (!/chromium/i.test(windowInfo) || !cdp) { rememberElements(agentId, []); cdp?.close(); return '' }
  try {
    const title = windowInfo.trim().split('\n').at(-1) ?? ''
    const built = formatPageMap(await readPageMap(cdp, { title }), opts)
    rememberElements(agentId, built.elements)
    return built.text
  } catch {
    rememberElements(agentId, [])
    return ''
  } finally { cdp.close() }
}
