import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { centerOf, elementCenter, FILE_NOTE, formatPageMap, pageMapText, type FrameCapture } from './pagemap.js'

type Spec = {
  tag: string
  ax?: { role: string; name?: string; value?: string; ignored?: boolean; hidden?: boolean }
  attrs?: [string, string][]
  box?: [number, number, number, number]
  click?: boolean
  style?: [string, string, string]
  paint?: number
  kids?: Spec[]
  /** Same-process iframe: a child snapshot document whose bounds are relative to this element's box. */
  frame?: Spec[]
}

/** CDP-shaped DOM.getDocument + DOMSnapshot + AX tree, the way Chromium returns them. */
function page(specs: Spec[], o: { origin?: { x: number; y: number }; scrollX?: number; scrollY?: number } = {}): FrameCapture {
  const strings: string[] = ['']
  const si = (s: string) => { let i = strings.indexOf(s); if (i < 0) { i = strings.length; strings.push(s) }; return i }
  type Flat = { spec: Spec; parent: number }
  const docs: { flat: Flat[]; hostDoc?: number; hostNode?: number }[] = []
  const addDoc = (list: Spec[], host?: { doc: number; node: number }) => {
    const di = docs.length
    const flat: Flat[] = []
    docs.push({ flat, hostDoc: host?.doc, hostNode: host?.node })
    const walk = (spec: Spec, parent: number) => {
      const i = flat.length
      flat.push({ spec, parent })
      for (const k of spec.kids ?? []) walk(k, i)
      if (spec.frame) addDoc(spec.frame, { doc: di, node: i })
    }
    if (host) for (const s of list) walk(s, -1)
    else walk({ tag: '#document', kids: list }, -1)
  }
  addDoc(specs)
  let nextId = 1
  const backendAt = docs.map((d) => d.flat.map(() => nextId++))
  const documents = docs.map((d, di) => {
    const parentIndex: number[] = []
    const nodeType: number[] = []
    const nodeName: number[] = []
    const nodeValue: number[] = []
    const attributes: number[][] = []
    const click: number[] = []
    const inputIdx: number[] = []
    const inputVal: number[] = []
    const contentIdx: number[] = []
    const contentVal: number[] = []
    const nodeIndex: number[] = []
    const bounds: number[][] = []
    const styles: number[][] = []
    const paintOrders: number[] = []
    const text: number[] = []
    d.flat.forEach((f, i) => {
      parentIndex.push(f.parent)
      nodeType.push(f.spec.tag === '#document' ? 9 : 1)
      nodeName.push(si(f.spec.tag))
      nodeValue.push(0)
      attributes.push((f.spec.attrs ?? []).flatMap(([k, v]) => [si(k), si(v)]))
      if (f.spec.click) click.push(i)
      if (f.spec.ax?.value) { inputIdx.push(i); inputVal.push(si(f.spec.ax.value)) }
      if (f.spec.frame) {
        const child = docs.findIndex((c) => c.hostDoc === di && c.hostNode === i)
        if (child >= 0) { contentIdx.push(i); contentVal.push(child) }
      }
      if (f.spec.box) {
        nodeIndex.push(i)
        bounds.push([...f.spec.box])
        const [ds, vis, op] = f.spec.style ?? ['block', 'visible', '1']
        styles.push([si(ds), si(vis), si(op)])
        paintOrders.push(f.spec.paint ?? nodeIndex.length)
        text.push(0)
      }
    })
    return {
      scrollOffsetX: o.scrollX ?? 0, scrollOffsetY: o.scrollY ?? 0,
      nodes: {
        parentIndex, nodeType, nodeName, nodeValue, backendNodeId: backendAt[di], attributes,
        ...(click.length ? { isClickable: { index: click } } : {}),
        ...(inputIdx.length ? { inputValue: { index: inputIdx, value: inputVal } } : {}),
        ...(contentIdx.length ? { contentDocumentIndex: { index: contentIdx, value: contentVal } } : {}),
      },
      layout: { nodeIndex, bounds, styles, paintOrders, text, stackingContexts: { index: [] } },
    }
  })
  const dom = (di: number, i: number): Record<string, unknown> => {
    const f = docs[di].flat[i]
    const kids = docs[di].flat.flatMap((k, ki) => k.parent === i ? [dom(di, ki)] : [])
    const link = documents[di].nodes.contentDocumentIndex
    const at = link?.index.indexOf(i) ?? -1
    return {
      nodeName: f.spec.tag, nodeType: f.spec.tag === '#document' ? 9 : 1, backendNodeId: backendAt[di][i],
      ...(f.spec.attrs ? { attributes: f.spec.attrs.flat() } : {}),
      ...(kids.length ? { children: kids } : {}),
      ...(at >= 0 ? { contentDocument: dom(link!.value[at], 0) } : {}),
    }
  }
  const ax = docs.flatMap((d, di) => d.flat.flatMap((f, i) => f.spec.ax ? [{
    role: { value: f.spec.ax.role },
    ...(f.spec.ax.name !== undefined ? { name: { value: f.spec.ax.name } } : {}),
    ...(f.spec.ax.value !== undefined ? { value: { value: f.spec.ax.value } } : {}),
    ...(f.spec.ax.ignored ? { ignored: true } : {}),
    ...(f.spec.ax.hidden ? { properties: [{ name: 'hidden', value: { value: true } }] } : {}),
    backendDOMNodeId: backendAt[di][i],
  }] : []))
  return { origin: o.origin ?? { x: 0, y: 0 }, document: { root: dom(0, 0) }, snapshot: { strings, documents }, ax: { nodes: ax } }
}

const btn = (name: string, box: [number, number, number, number], over: Partial<Spec> = {}): Spec =>
  ({ tag: 'BUTTON', ax: { role: 'button', name }, box, ...over })

test('serializer: role, name, value and bbox, in document order', () => {
  const { text } = formatPageMap([page([
    { tag: 'P', ax: { role: 'paragraph', name: 'Hello' }, box: [10, 0, 100, 16] },
    btn('Go', [10, 20, 80, 24]),
    { tag: 'INPUT', attrs: [['type', 'email']], ax: { role: 'textbox', name: 'Email', value: 'ada@x.com' }, box: [10, 60, 200, 24] },
    { tag: 'A', ax: { role: 'link', name: 'Docs' }, box: [10, 100, 40, 16] },
    { tag: 'DIV', ax: { role: 'generic', name: 'Card' }, box: [10, 140, 50, 30], click: true },
  ])])
  assert.equal(text, [
    '[1] button "Go" [10,20,80,24]',
    '[2] textbox "Email" "ada@x.com" [10,60,200,24]',
    '[3] link "Docs" [10,100,40,16]',
    '[4] generic "Card" [10,140,50,30]',
  ].join('\n'))
})

test('numbering: occluded, hidden and offscreen elements are skipped and numbers stay contiguous', () => {
  const { text, elements } = formatPageMap([page([
    btn('Covered', [10, 20, 80, 24], { paint: 1 }),
    { tag: 'DIV', box: [0, 0, 200, 100], paint: 5 },
    btn('Gone', [10, 200, 40, 20], { style: ['none', 'visible', '1'] }),
    btn('Hidden', [10, 230, 40, 20], { ax: { role: 'button', name: 'Hidden', hidden: true } }),
    btn('Ignored', [10, 260, 40, 20], { ax: { role: 'button', name: 'Ignored', ignored: true } }),
    btn('Off', [-100, -100, 10, 10]),
    { tag: 'DIV', box: [0, 280, 120, 40], style: ['none', 'visible', '1'], kids: [btn('Inside', [10, 300, 40, 20])] },
    btn('Stay', [300, 20, 40, 20], { paint: 2 }),
  ], { scrollY: 0 })])
  assert.equal(text, '[1] button "Stay" [300,20,40,20]')
  assert.deepEqual(elements.map((e) => e.n), [1])
  assert.deepEqual(centerOf(elements[0].bbox), [320, 30])
})

test('numbering: scroll and a same-process iframe shift the bbox; a parent overlay hides the framed control', () => {
  const scrolled = formatPageMap([page([btn('Go', [10, 100, 80, 24])], { scrollY: 40 })])
  assert.equal(scrolled.text, '[1] button "Go" [10,60,80,24]')
  const framed = formatPageMap([page([
    { tag: 'IFRAME', box: [100, 50, 300, 200], paint: 2, frame: [btn('In', [8, 10, 20, 16])] },
  ])])
  assert.equal(framed.text, '[1] button "In" [108,60,20,16]')
  assert.deepEqual(centerOf(framed.elements[0].bbox), [118, 68])
  const covered = formatPageMap([page([
    { tag: 'IFRAME', box: [100, 50, 300, 200], paint: 2, frame: [btn('In', [8, 10, 20, 16])] },
    { tag: 'DIV', box: [0, 0, 500, 400], paint: 9 },
    btn('Out', [600, 10, 20, 20], { paint: 3 }),
  ])])
  assert.equal(covered.text, '[1] button "Out" [600,10,20,20]')
})

test('redaction: password and card fields hide their value; other secrets use the existing redaction', () => {
  const secret = `sk-${'a'.repeat(24)}`
  const card = '4111111111111111'
  const { text } = formatPageMap([page([
    { tag: 'INPUT', attrs: [['type', 'password']], ax: { role: 'textbox', name: 'Password', value: 'hunter2' }, box: [10, 20, 200, 24] },
    { tag: 'INPUT', attrs: [['autocomplete', 'cc-number']], ax: { role: 'textbox', name: 'Card', value: card }, box: [10, 50, 200, 24] },
    { tag: 'INPUT', attrs: [['type', 'text']], ax: { role: 'textbox', name: 'Note', value: secret }, box: [10, 80, 200, 24] },
    { tag: 'INPUT', attrs: [['type', 'email']], ax: { role: 'textbox', name: 'Email', value: 'ada@x.com' }, box: [10, 110, 200, 24] },
  ])])
  assert.doesNotMatch(text, /hunter2/)
  assert.doesNotMatch(text, new RegExp(card))
  assert.doesNotMatch(text, new RegExp(secret))
  assert.match(text, /\[1\] textbox "Password" "\[secret hidden\]" \[10,20,200,24\]/)
  assert.match(text, /\[2\] textbox "Card" "\[secret hidden\]" \[10,50,200,24\]/)
  assert.match(text, /\[3\] textbox "Note" "\[secret hidden\]"/)
  assert.match(text, /\[4\] textbox "Email" "ada@x.com" \[10,110,200,24\]/)
})

test('serializer: the list stops near 8k tokens and keeps the numbers it started', () => {
  const nodes = Array.from({ length: 400 }, (_, i) => btn(`B${i} ${'x'.repeat(80)}`, [0, 0, 10, 10], { paint: 1 }))
  const { text, elements } = formatPageMap([page(nodes)])
  assert.ok(Math.ceil(text.length / 4) <= 8000, String(Math.ceil(text.length / 4)))
  assert.match(text, /^\[1\] button /)
  assert.match(text, /…\d+ more$/)
  assert.ok(elements.length < 400)
  assert.equal(elements[0].n, 1)
  assert.equal(elements[elements.length - 1].n, elements.length)
})

test('a file field anywhere in the page is reported, also a hidden one or one in a frame; other inputs are not', () => {
  const file: Spec = { tag: 'INPUT', attrs: [['type', 'FILE']] } // display:none behind a styled button: no layout box
  const has = (specs: Spec[]) => formatPageMap([page(specs)]).files
  assert.equal(has([btn('Attach', [10, 20, 80, 24]), { tag: 'DIV', kids: [file] }]), true)
  assert.equal(has([{ tag: 'IFRAME', box: [0, 0, 300, 200], frame: [file] }]), true)
  assert.equal(has([btn('Attach', [10, 20, 80, 24]), { tag: 'INPUT', attrs: [['type', 'text'], ['name', 'file']] }, { tag: 'INPUT', attrs: [['name', 'type'], ['file', '']] }]), false)
})

test('setting: an old saved webPages value is dropped, page maps are always on', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ webPages: 'screenshots' } as never, 'owner')
    assert.equal('webPages' in ctx.settings.get(), false)
  } finally { cleanup() }
})

test('readPageMap: each frame is asked for the document, the snapshot and the accessibility tree', async () => {
  const calls: { method: string; sessionId?: string; params?: object }[] = []
  const built = page([btn('Go', [10, 20, 80, 24])])
  const cdp = {
    close() {},
    async send(method: string, params?: object, sessionId?: string) {
      calls.push({ method, sessionId, params })
      if (method === 'Target.getTargets') return { targetInfos: [{ targetId: 't', type: 'page', title: 'Example' }] }
      if (method === 'Target.attachToTarget') return { sessionId: 's' }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f' }, childFrames: [{ frame: { id: 'c' } }] } }
      if (method === 'Browser.getWindowForTarget') return { bounds: { left: 0, top: 0, width: 1280, height: 800 } }
      if (method === 'Page.getLayoutMetrics') return { cssVisualViewport: { clientWidth: 1280, clientHeight: 720 } }
      if (method === 'DOM.getDocument') return built.document
      if (method === 'DOMSnapshot.captureSnapshot') return built.snapshot
      if (method === 'Accessibility.getFullAXTree') return built.ax
      return {}
    },
  }
  const text = await pageMapText('bot', 'chromium\nChromium\nExample - Chromium', cdp)
  for (const m of ['DOM.getDocument', 'DOMSnapshot.captureSnapshot', 'Accessibility.getFullAXTree']) {
    const got = calls.filter((c) => c.method === m)
    assert.equal(got.length, 2, m)
    assert.ok(got.every((c) => c.sessionId === 's'), m)
  }
  assert.equal(text, '[1] button "Go" [10,100,80,24]')
  assert.deepEqual(elementCenter('bot', 1), [50, 112])
  Object.assign(built, page([btn('Go', [10, 20, 80, 24]), { tag: 'INPUT', attrs: [['type', 'file']] }]))
  assert.equal(await pageMapText('bot', 'chromium\nChromium\nExample - Chromium', cdp), `[1] button "Go" [10,100,80,24]\n${FILE_NOTE}`)
})
