import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { centerOf, elementCenter, formatPageMap, lookBudget, pageMapText, type FrameCapture } from './pagemap.js'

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
})

const reading = (): Spec[] => [
  { tag: 'H1', ax: { role: 'heading', name: 'Order placed' }, box: [10, 0, 200, 30] },
  { tag: 'P', ax: { role: 'paragraph', name: 'Thanks. Your key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }, box: [10, 40, 300, 16] },
  btn('Go', [10, 70, 80, 24]),
  { tag: 'SPAN', ax: { role: 'StaticText', name: 'Total 12.50' }, box: [10, 100, 100, 16] },
  { tag: 'TD', ax: { role: 'cell', name: 'Row one' }, box: [10, 120, 100, 16] },
  { tag: 'DIV', ax: { role: 'alert', name: 'Saved' }, box: [10, 140, 100, 16] },
  { tag: 'DIV', ax: { role: 'status', name: 'Ready' }, box: [10, 160, 100, 16] },
  { tag: 'P', ax: { role: 'paragraph', name: 'Hidden text' }, box: [10, 180, 100, 16], style: ['none', 'visible', '1'] },
  { tag: 'P', ax: { role: 'paragraph', name: 'Covered text' }, box: [10, 200, 100, 16], paint: 1 },
  { tag: 'DIV', box: [0, 195, 300, 30], paint: 9 },
]

test('readable: headings, paragraphs, text and cells are unnumbered lines in document order, redacted; hidden and covered ones are dropped', () => {
  const { text, elements } = formatPageMap([page(reading())], { readable: true })
  const lines = text.split('\n')
  assert.equal(lines.length, 7)
  assert.deepEqual(lines.map((l) => /^( {2}· \w+|\[1\] button)/.exec(l)?.[0]), ['  · heading', '  · paragraph', '[1] button', '  · text', '  · cell', '  · alert', '  · status'])
  assert.equal(lines[0], '  · heading "Order placed"')
  assert.equal(lines[3], '  · text "Total 12.50"')
  assert.ok(lines.includes('[1] button "Go" [10,70,80,24]'))
  assert.ok(!text.includes('sk-ant-api03-abcdefghijklmnopqrstuvwxyz'), text)
  assert.ok(!text.includes('Hidden text') && !text.includes('Covered text'))
  assert.deepEqual(elements.map((e) => e.n), [1]) // text lines take no number
})

test('readable off: the same page prints exactly the numbered elements (default output unchanged)', () => {
  const { text } = formatPageMap([page(reading())])
  assert.equal(text, '[1] button "Go" [10,70,80,24]')
})

test('readable: a text node shown by its heading is printed once; a password field never prints text', () => {
  const { text } = formatPageMap([page([
    { tag: 'H1', ax: { role: 'heading', name: 'Welcome back' }, box: [0, 0, 100, 20], kids: [{ tag: 'SPAN', ax: { role: 'StaticText', name: 'Welcome back' }, box: [0, 0, 100, 20] }] },
    { tag: 'DIV', attrs: [['type', 'password']], ax: { role: 'paragraph', name: 'hunter2hunter2' }, box: [0, 30, 100, 20] },
  ])], { readable: true })
  assert.equal(text, '  · heading "Welcome back"')
})

test('readable budget: text lines are dropped before numbered elements, which keep their numbers', () => {
  const nodes: Spec[] = []
  for (let i = 0; i < 40; i++) { nodes.push({ tag: 'P', ax: { role: 'paragraph', name: `Paragraph ${i} ${'w'.repeat(100)}` }, box: [0, i * 20, 300, 16] }); nodes.push(btn(`B${i}`, [400, i * 20, 40, 16])) }
  const small = formatPageMap([page(nodes)], { readable: true, budget: 400 })
  assert.ok(Math.ceil(small.text.length / 4) <= 400)
  assert.equal(small.elements.length, 40) // every button survives
  assert.match(small.text, /\[40\] button "B39"/)
  const none = formatPageMap([page(nodes)], { readable: true, budget: 300 })
  assert.ok(none.elements.length < 40) // then the numbered ones are cut, with a count
  assert.match(none.text, /…\d+ more$/)
})

test('lookBudget: 5% of the window, between 1500 and 8000 tokens', () => {
  assert.equal(lookBudget(32768), 1638)
  assert.equal(lookBudget(1_000_000), 8000)
  assert.equal(lookBudget(4096), 1500)
  assert.equal(lookBudget(128_000), 6400)
})
