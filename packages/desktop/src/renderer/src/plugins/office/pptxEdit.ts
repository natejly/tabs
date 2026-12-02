import JSZip from 'jszip'
import { parseXml, serializeXml } from './xml'

// In-place pptx edits: shape text, and slide reorder / duplicate / delete. Layout, pictures, charts and tables are never touched.

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const RELNS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const SLIDE_REL = /\/slide$/, NOTES_REL = /\/notesSlide$/
export interface Shape { index: number; name: string; text: string; placeholder?: string }
export interface SlideInfo { index: number; path: string; shapes: Shape[] }

const kids = (el: Element, name: string): Element[] => Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).nodeName === name)
const norm = (base: string, t: string) => (t.startsWith('/') ? t.slice(1) : `${base}/${t}`).split('/').reduce<string[]>((a, s) => (s === '..' ? (a.pop(), a) : s === '.' || !s ? a : (a.push(s), a)), []).join('/')
const dirOf = (p: string) => p.replace(/\/[^/]*$/, '')
const relsPath = (part: string) => `${dirOf(part)}/_rels/${part.split('/').pop()}.rels`

const paraText = (p: Element) => Array.from(p.childNodes).map((c) => {
  const n = (c as Element).nodeName
  return n === 'a:br' ? '\n' : n === 'a:r' || n === 'a:fld' ? kids(c as Element, 'a:t').map((t) => t.textContent ?? '').join('') : ''
}).join('')

export class PptxDoc {
  private parts = new Map<string, Document>()
  private constructor(private zip: JSZip, private presPath: string) {}

  static async open(bytes: Uint8Array | ArrayBuffer): Promise<PptxDoc> {
    const zip = await JSZip.loadAsync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    const root = zip.file('_rels/.rels')
    if (!root) throw new Error('This is not a PowerPoint file')
    const rels = parseXml(await root.async('string'))
    const r = Array.from(rels.getElementsByTagName('Relationship')).find((x) => /officeDocument$/.test(x.getAttribute('Type') ?? ''))
    const pres = r && norm('', r.getAttribute('Target') ?? '')
    if (!pres || !zip.file(pres)) throw new Error('This presentation has no main part')
    return new PptxDoc(zip, pres)
  }

  private async xml(path: string): Promise<Document> {
    let d = this.parts.get(path)
    if (!d) { const f = this.zip.file(path); if (!f) throw new Error(`Missing part ${path}`); d = parseXml(await f.async('string')); this.parts.set(path, d) }
    return d
  }
  private get presRels() { return relsPath(this.presPath) }
  private ids(pres: Document) { return Array.from(pres.getElementsByTagName('p:sldId')) }

  private async slidePaths(): Promise<string[]> {
    const pres = await this.xml(this.presPath), rels = await this.xml(this.presRels)
    const target = new Map(Array.from(rels.getElementsByTagName('Relationship')).map((r) => [r.getAttribute('Id')!, r.getAttribute('Target')!]))
    return this.ids(pres).map((s) => norm(dirOf(this.presPath), target.get(s.getAttribute('r:id') ?? '') ?? ''))
  }

  async slides(): Promise<SlideInfo[]> {
    const out: SlideInfo[] = []
    for (const [index, path] of (await this.slidePaths()).entries()) {
      const d = await this.xml(path)
      const shapes: Shape[] = []
      for (const [i, sp] of Array.from(d.getElementsByTagName('p:sp')).entries()) {
        const tx = kids(sp, 'p:txBody')[0]
        if (!tx) continue
        const name = kids(sp, 'p:nvSpPr')[0] && Array.from(sp.getElementsByTagName('p:cNvPr'))[0]?.getAttribute('name') || `Text ${i + 1}`
        const ph = Array.from(sp.getElementsByTagName('p:ph'))[0]?.getAttribute('type') ?? undefined
        shapes.push({ index: i, name, text: kids(tx, 'a:p').map(paraText).join('\n'), ...(ph ? { placeholder: ph } : {}) })
      }
      out.push({ index, path, shapes })
    }
    return out
  }

  /** Replace one text box's text. Its first run's properties (font, size, colour) and first paragraph's properties carry over to every line. */
  async setShapeText(slide: number, shape: number, text: string): Promise<void> {
    const path = (await this.slidePaths())[slide]
    if (!path) throw new Error(`No slide ${slide + 1}`)
    const d = await this.xml(path)
    const sp = d.getElementsByTagName('p:sp')[shape]
    const tx = sp && kids(sp, 'p:txBody')[0]
    if (!tx) throw new Error('That shape has no text')
    const paras = kids(tx, 'a:p')
    if (paras.map(paraText).join('\n') === text) return
    const tpl = paras[0]
    const run = tpl && kids(tpl, 'a:r')[0]
    const rPr = run && kids(run, 'a:rPr')[0]
    const pPr = tpl && kids(tpl, 'a:pPr')[0]
    const end = tpl && kids(tpl, 'a:endParaRPr')[0]
    for (const p of paras) tx.removeChild(p)
    for (const line of text.split('\n')) {
      const p = d.createElementNS(A, 'a:p')
      if (pPr) p.appendChild(pPr.cloneNode(true))
      if (line) {
        const r = d.createElementNS(A, 'a:r')
        if (rPr) r.appendChild(rPr.cloneNode(true))
        const t = d.createElementNS(A, 'a:t'); t.appendChild(d.createTextNode(line)); r.appendChild(t); p.appendChild(r)
      }
      if (end) p.appendChild(end.cloneNode(true))
      tx.appendChild(p)
    }
  }

  async move(slide: number, to: number): Promise<void> {
    const pres = await this.xml(this.presPath)
    const ids = this.ids(pres)
    if (slide < 0 || slide >= ids.length || to < 0 || to >= ids.length || slide === to) return
    const el = ids[slide]!, list = el.parentNode!
    list.removeChild(el)
    const rest = this.ids(pres)
    list.insertBefore(el, rest[to] ?? null)
  }

  /** Sections (p14:sectionLst) name slides by id; a slide that isn't there is an invalid file in PowerPoint. */
  private sectionIds(pres: Document, id: string): Element[] {
    return Array.from(pres.getElementsByTagName('*')).filter((e) => /:sldId$/.test(e.nodeName) && e.nodeName !== 'p:sldId' && e.getAttribute('id') === id)
  }

  async duplicate(slide: number): Promise<void> {
    const pres = await this.xml(this.presPath), rels = await this.xml(this.presRels)
    const ids = this.ids(pres), src = ids[slide]
    if (!src) throw new Error(`No slide ${slide + 1}`)
    const paths = await this.slidePaths()
    const from = paths[slide]!
    const n = 1 + Math.max(0, ...Object.keys(this.zip.files).map((f) => Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(f)?.[1] ?? 0)))
    const to = `${dirOf(from)}/slide${n}.xml`
    this.zip.file(to, serializeXml(await this.xml(from)))
    const fromRels = this.zip.file(relsPath(from))
    if (fromRels) {
      const rd = parseXml(await fromRels.async('string'))
      for (const r of Array.from(rd.getElementsByTagName('Relationship'))) if (NOTES_REL.test(r.getAttribute('Type') ?? '')) r.parentNode!.removeChild(r) // notes belong to one slide
      this.zip.file(relsPath(to), serializeXml(rd))
    }
    const ct = await this.xml('[Content_Types].xml')
    const o = ct.createElement('Override'); o.setAttribute('PartName', `/${to}`); o.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml')
    ct.documentElement.appendChild(o)
    const used = new Set(Array.from(rels.getElementsByTagName('Relationship')).map((r) => r.getAttribute('Id')))
    let k = 1
    while (used.has(`rId${k}`)) k++
    const rel = rels.createElementNS(RELNS, 'Relationship')
    rel.setAttribute('Id', `rId${k}`); rel.setAttribute('Type', Array.from(rels.getElementsByTagName('Relationship')).find((r) => r.getAttribute('Id') === src.getAttribute('r:id'))!.getAttribute('Type')!)
    rel.setAttribute('Target', to.slice(dirOf(this.presPath).length + 1))
    rels.documentElement.appendChild(rel)
    const nid = String(Math.max(255, ...ids.map((s) => Number(s.getAttribute('id')))) + 1)
    const el = src.cloneNode(false) as Element
    el.setAttribute('id', nid); el.setAttribute('r:id', `rId${k}`)
    src.parentNode!.insertBefore(el, src.nextSibling)
    for (const s of this.sectionIds(pres, src.getAttribute('id')!)) { const c = s.cloneNode(false) as Element; c.setAttribute('id', nid); s.parentNode!.insertBefore(c, s.nextSibling) }
  }

  async remove(slide: number): Promise<void> {
    const pres = await this.xml(this.presPath), rels = await this.xml(this.presRels)
    const ids = this.ids(pres), el = ids[slide]
    if (!el) throw new Error(`No slide ${slide + 1}`)
    if (ids.length === 1) throw new Error('A presentation needs at least one slide')
    const from = (await this.slidePaths())[slide]!
    const rid = el.getAttribute('r:id')
    el.parentNode!.removeChild(el)
    for (const s of this.sectionIds(pres, el.getAttribute('id')!)) s.parentNode!.removeChild(s)
    for (const r of Array.from(rels.getElementsByTagName('Relationship'))) if (r.getAttribute('Id') === rid) r.parentNode!.removeChild(r)
    const ct = await this.xml('[Content_Types].xml')
    const drop = (part: string) => {
      this.zip.remove(part); this.zip.remove(relsPath(part)); this.parts.delete(part)
      for (const o of Array.from(ct.getElementsByTagName('Override'))) if (o.getAttribute('PartName') === `/${part}`) o.parentNode!.removeChild(o)
    }
    const rf = this.zip.file(relsPath(from))
    if (rf) for (const r of Array.from(parseXml(await rf.async('string')).getElementsByTagName('Relationship'))) if (NOTES_REL.test(r.getAttribute('Type') ?? '')) drop(norm(dirOf(from), r.getAttribute('Target') ?? ''))
    drop(from)
  }

  async toBytes(): Promise<Uint8Array> {
    for (const [p, d] of this.parts) if (this.zip.file(p)) this.zip.file(p, serializeXml(d))
    return this.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  }
}
