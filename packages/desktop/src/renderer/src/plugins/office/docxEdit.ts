import JSZip from 'jszip'
import { parseXml, serializeXml } from './xml'

// In-place docx text edits. Only word/document.xml changes, and only inside the paragraph being edited: styles, tables, images, headers, footers,
// numbering and every other part keep their content. Paragraphs this can't edit without guessing (fields, tracked changes, links, pictures,
// content controls, math, text boxes) are reported read-only instead of being flattened.

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export interface DocPara {
  index: number
  text: string
  /** Paragraph style id, if any. */
  style?: string
  heading?: 1 | 2 | 3 | 4 | 5 | 6
  bold: boolean
  italic: boolean
  inTable: boolean
  /** Why this paragraph can't be edited here (shown as a 'locked' hint). */
  readOnly?: string
}
export type Flag = 'b' | 'i'
export type StyleChoice = 'h1' | 'h2' | 'normal'

const kids = (el: Element, name: string): Element[] => Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).nodeName === name)
const has = (el: Element, name: string) => el.getElementsByTagName(name).length > 0
const ancestor = (el: Element, name: string): boolean => { for (let p = el.parentNode as Element | null; p && p.nodeType === 1; p = p.parentNode as Element | null) if (p.nodeName === name) return true; return false }
const attr = (el: Element, name: string) => el.getAttribute(name) ?? undefined

const LOCKS: [string, string][] = [
  ['w:fldChar', 'contains a field'], ['w:fldSimple', 'contains a field'], ['w:instrText', 'contains a field'],
  ['w:ins', 'has tracked changes'], ['w:del', 'has tracked changes'], ['w:moveFrom', 'has tracked changes'], ['w:moveTo', 'has tracked changes'],
  ['w:hyperlink', 'contains a link'], ['w:sdt', 'is a content control'], ['m:oMath', 'contains an equation'], ['m:oMathPara', 'contains an equation'],
  ['w:drawing', 'contains a picture or shape'], ['w:pict', 'contains a picture or shape'], ['w:object', 'contains an embedded object'],
  ['w:footnoteReference', 'has a footnote'], ['w:endnoteReference', 'has a footnote'], ['w:commentRangeStart', 'has a comment'],
]
const lockOf = (p: Element): string | undefined => {
  if (ancestor(p, 'w:txbxContent')) return 'is inside a text box'
  if (ancestor(p, 'w:sdt')) return 'is in a content control'
  for (const [tag, why] of LOCKS) if (has(p, tag)) return why
  for (const br of Array.from(p.getElementsByTagName('w:br'))) if (br.getAttribute('w:type') === 'page' || br.getAttribute('w:type') === 'column') return 'has a page break'
  if (has(p, 'w:sectPr')) return 'ends a section'
  return undefined
}

const isTextRun = (r: Element) => r.nodeName === 'w:r' && (has(r, 'w:t') || has(r, 'w:tab') || has(r, 'w:br'))
const textRuns = (p: Element) => kids(p, 'w:r').filter(isTextRun)
const runText = (r: Element): string => Array.from(r.childNodes).map((c) => {
  const n = (c as Element).nodeName
  return n === 'w:t' ? c.textContent ?? '' : n === 'w:tab' ? '\t' : n === 'w:br' ? '\n' : ''
}).join('')

// Child order inside w:rPr per the schema, for the two flags we write.
const RPR_ORDER = ['w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs']
function setRunFlag(doc: Document, run: Element, flag: Flag, on: boolean): void {
  const tag = `w:${flag}`
  let rPr = kids(run, 'w:rPr')[0]
  const cur = rPr && kids(rPr, tag)[0]
  if (!on) { if (cur) rPr!.removeChild(cur); return }
  if (cur) { cur.removeAttribute('w:val'); return } // an explicit w:val="0" becomes plain on
  if (!rPr) { rPr = doc.createElementNS(W, 'w:rPr'); run.insertBefore(rPr, run.firstChild) }
  const el = doc.createElementNS(W, tag)
  const at = RPR_ORDER.indexOf(tag)
  const before = Array.from(rPr.childNodes).find((c) => { const i = RPR_ORDER.indexOf((c as Element).nodeName); return i < 0 ? c.nodeType === 1 : i > at }) ?? null
  rPr.insertBefore(el, before)
}
const flagOn = (r: Element, flag: Flag): boolean => {
  const rPr = kids(r, 'w:rPr')[0]
  const f = rPr && kids(rPr, `w:${flag}`)[0]
  return !!f && !['0', 'false', 'off'].includes(f.getAttribute('w:val') ?? '')
}

export class DocxDoc {
  private changed = false
  private constructor(private zip: JSZip, private doc: Document, private styles: Document | null, private partName: string) {}

  static async open(bytes: Uint8Array | ArrayBuffer): Promise<DocxDoc> {
    const zip = await JSZip.loadAsync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    const part = 'word/document.xml'
    const f = zip.file(part)
    if (!f) throw new Error('This is not a Word document (no word/document.xml)')
    const st = zip.file('word/styles.xml')
    return new DocxDoc(zip, parseXml(await f.async('string')), st ? parseXml(await st.async('string')) : null, part)
  }

  private get all(): Element[] { return Array.from(this.doc.getElementsByTagName('w:p')) }
  private para(i: number): Element { const p = this.all[i]; if (!p) throw new Error(`No paragraph ${i}`); return p }

  /** Paragraph style ids this document defines for the toolbar's Heading 1, Heading 2 and Normal. */
  styleIds(): { h1?: string; h2?: string; normal?: string } {
    const out: { h1?: string; h2?: string; normal?: string } = {}
    if (!this.styles) return out
    for (const s of Array.from(this.styles.getElementsByTagName('w:style'))) {
      if (s.getAttribute('w:type') !== 'paragraph') continue
      const id = attr(s, 'w:styleId') ?? '', name = (kids(s, 'w:name')[0]?.getAttribute('w:val') ?? '').toLowerCase()
      if (/^heading ?1$/.test(name) || id === 'Heading1') out.h1 ??= id
      else if (/^heading ?2$/.test(name) || id === 'Heading2') out.h2 ??= id
      if (s.getAttribute('w:default') === '1') out.normal = id
    }
    return out
  }

  paragraphs(): DocPara[] {
    return this.all.map((p, index) => {
      const pPr = kids(p, 'w:pPr')[0]
      const style = pPr && kids(pPr, 'w:pStyle')[0]?.getAttribute('w:val') || undefined
      const runs = textRuns(p)
      const shown = Array.from(p.getElementsByTagName('w:r')).filter(isTextRun) // runs inside links count for display
      const hm = style && /^heading ?([1-6])$/i.exec(style)
      const readOnly = lockOf(p)
      return {
        index, text: shown.map(runText).join(''), ...(style ? { style } : {}), ...(hm ? { heading: Number(hm[1]) as DocPara['heading'] } : {}),
        bold: runs.length > 0 && runs.every((r) => flagOn(r, 'b')), italic: runs.length > 0 && runs.every((r) => flagOn(r, 'i')),
        inTable: ancestor(p, 'w:tc'), ...(readOnly ? { readOnly } : {}),
      }
    })
  }

  private guard(p: Element, i: number) { const why = lockOf(p); if (why) throw new Error(`Paragraph ${i + 1} ${why}; it is read-only here`) }

  /** Replace a paragraph's text. The first text run keeps its formatting; the paragraph's other text runs go; nothing outside the paragraph moves. */
  setText(i: number, text: string): void {
    const p = this.para(i); this.guard(p, i)
    const runs = textRuns(p)
    if (runs.map(runText).join('') === text) return
    let first = runs[0]
    if (!first) { first = this.doc.createElementNS(W, 'w:r'); p.appendChild(first) }
    for (const r of runs.slice(1)) r.parentNode!.removeChild(r)
    for (const c of Array.from(first.childNodes)) if ((c as Element).nodeName !== 'w:rPr') first.removeChild(c)
    text.split('\n').forEach((line, n) => {
      if (n) first!.appendChild(this.doc.createElementNS(W, 'w:br'))
      line.split('\t').forEach((seg, k) => {
        if (k) first!.appendChild(this.doc.createElementNS(W, 'w:tab'))
        if (seg) { const t = this.doc.createElementNS(W, 'w:t'); t.setAttribute('xml:space', 'preserve'); t.appendChild(this.doc.createTextNode(seg)); first!.appendChild(t) }
      })
    })
    this.changed = true
  }

  /** Bold or italic on every text run of the paragraph. */
  setFlag(i: number, flag: Flag, on: boolean): void {
    const p = this.para(i); this.guard(p, i)
    for (const r of textRuns(p)) setRunFlag(this.doc, r, flag, on)
    this.changed = true
  }

  /** Heading 1, Heading 2 or Normal, by the style ids the document defines. False when the document has no such style (nothing changes). */
  setStyle(i: number, choice: StyleChoice): boolean {
    const p = this.para(i); this.guard(p, i)
    const ids = this.styleIds()
    const id = choice === 'h1' ? ids.h1 : choice === 'h2' ? ids.h2 : undefined
    if (choice !== 'normal' && !id) return false
    let pPr = kids(p, 'w:pPr')[0]
    const cur = pPr && kids(pPr, 'w:pStyle')[0]
    if (choice === 'normal') { if (cur) pPr!.removeChild(cur) }
    else if (cur) cur.setAttribute('w:val', id!)
    else {
      if (!pPr) { pPr = this.doc.createElementNS(W, 'w:pPr'); p.insertBefore(pPr, p.firstChild) }
      const el = this.doc.createElementNS(W, 'w:pStyle'); el.setAttribute('w:val', id!)
      pPr.insertBefore(el, pPr.firstChild)
    }
    this.changed = true
    return true
  }

  get dirty(): boolean { return this.changed }

  async toBytes(): Promise<Uint8Array> {
    if (this.changed) this.zip.file(this.partName, serializeXml(this.doc))
    return this.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  }
}
