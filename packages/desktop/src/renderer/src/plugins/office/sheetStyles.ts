import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { parseCf, type CfBlock } from './sheetCond'
import { colorOf, DEFAULT_THEME, tint } from './sheetColor'
import { parseXml } from './xml'
import { sheetPaths } from './xlsxPatch'
import { BLACK } from '../../lib/artColors'

export type EdgeStyle = 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted' | 'double' | 'hair'
export interface Edge { style: EdgeStyle; color: string }
/** The slice of a cell format the grid draws. Everything else about a style is ignored (and kept untouched on an in-place save). Font family and size are only set when they differ from the workbook's default font. */
export interface Look {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean
  color?: string; fill?: string
  font?: string; size?: number
  align?: 'left' | 'center' | 'right'; valign?: 'top' | 'center' | 'bottom'; wrap?: boolean; indent?: number
  borders?: { l?: Edge; r?: Edge; t?: Edge; b?: Edge }
  /** Number format code (not the id) when it is not General; the big-sheet reader formats with it. */
  nf?: string
}

/** A conditional-format style (dxf): only what changes the look of a cell. */
export interface Dxf { color?: string; fill?: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean }

const kids = (e: Element | undefined | null, name: string): Element[] => (e ? Array.from(e.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).localName === name) : [])
const flag = (e: Element | undefined, name: string, off = '0'): boolean => { const k = kids(e, name)[0]; return !!k && k.getAttribute('val') !== off && k.getAttribute('val') !== 'false' }

/** The colour scheme of xl/theme/theme1.xml in theme="n" order. */
export function parseTheme(xml: string): string[] {
  const out = [...DEFAULT_THEME]
  try {
    const doc = parseXml(xml)
    const scheme = doc.getElementsByTagName('a:clrScheme')[0] ?? Array.from(doc.getElementsByTagName('*')).find((n) => n.localName === 'clrScheme')
    if (!scheme) return out
    const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
    for (const n of Array.from(scheme.childNodes)) {
      if (n.nodeType !== 1) continue
      const el = n as Element, i = order.indexOf(el.localName)
      const c = kids(el, 'srgbClr')[0]?.getAttribute('val') ?? kids(el, 'sysClr')[0]?.getAttribute('lastClr')
      if (i >= 0 && c && /^[0-9A-Fa-f]{6}$/.test(c)) out[i] = c.toUpperCase()
    }
  } catch { /* the default palette */ }
  return out
}

const EDGES: Record<string, EdgeStyle> = { thin: 'thin', hair: 'hair', medium: 'medium', thick: 'thick', dashed: 'dashed', dotted: 'dotted', double: 'double', mediumDashed: 'dashed', dashDot: 'dashed', mediumDashDot: 'dashed', dashDotDot: 'dotted', mediumDashDotDot: 'dotted', slantDashDot: 'dashed' }
const edge = (b: Element | undefined, name: string, theme: string[]): Edge | undefined => {
  const e = kids(b, name)[0]
  const st = e?.getAttribute('style')
  if (!e || !st || !EDGES[st]) return undefined
  return { style: EDGES[st]!, color: colorOf(kids(e, 'color')[0], theme) ?? BLACK }
}

const BUILTIN_NF: Record<number, string> = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'm/d/yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@' }

/** cellXfs index -> Look, from xl/styles.xml. */
export function parseStyles(xml: string, theme: string[] = DEFAULT_THEME): Look[] {
  const doc = parseXml(xml)
  const fontEls = kids(doc.getElementsByTagName('fonts')[0], 'font')
  const fontOf = (f: Element) => ({
    bold: flag(f, 'b'), italic: flag(f, 'i'), strike: flag(f, 'strike'),
    underline: kids(f, 'u').length > 0 && kids(f, 'u')[0]!.getAttribute('val') !== 'none',
    color: colorOf(kids(f, 'color')[0], theme),
    name: kids(f, 'name')[0]?.getAttribute('val') ?? undefined,
    size: Number(kids(f, 'sz')[0]?.getAttribute('val')) || undefined,
  })
  const fonts = fontEls.map(fontOf)
  const base = fonts[0] ?? {}
  const fills = kids(doc.getElementsByTagName('fills')[0], 'fill').map((f) => {
    const p = kids(f, 'patternFill')[0]
    return p?.getAttribute('patternType') === 'solid' ? colorOf(kids(p, 'fgColor')[0], theme) : undefined
  })
  const borders = kids(doc.getElementsByTagName('borders')[0], 'border').map((b) => {
    const l = edge(b, 'left', theme) ?? edge(b, 'start', theme), r = edge(b, 'right', theme) ?? edge(b, 'end', theme), t = edge(b, 'top', theme), bt = edge(b, 'bottom', theme)
    return l || r || t || bt ? { ...(l ? { l } : {}), ...(r ? { r } : {}), ...(t ? { t } : {}), ...(bt ? { b: bt } : {}) } : undefined
  })
  const nfs = new Map<number, string>()
  for (const n of Array.from(doc.getElementsByTagName('numFmt'))) nfs.set(Number(n.getAttribute('numFmtId')), n.getAttribute('formatCode') ?? '')
  return kids(doc.getElementsByTagName('cellXfs')[0], 'xf').map((x): Look => {
    const font = fonts[Number(x.getAttribute('fontId') ?? 0)] ?? {}
    const a = kids(x, 'alignment')[0]
    const h = a?.getAttribute('horizontal'), v = a?.getAttribute('vertical')
    const fill = fills[Number(x.getAttribute('fillId') ?? 0)]
    const bd = borders[Number(x.getAttribute('borderId') ?? 0)]
    const nid = Number(x.getAttribute('numFmtId') ?? 0)
    const nf = nid ? nfs.get(nid) ?? BUILTIN_NF[nid] : undefined
    const indent = Number(a?.getAttribute('indent') ?? 0)
    return {
      ...(font.bold ? { bold: true } : {}), ...(font.italic ? { italic: true } : {}), ...(font.underline ? { underline: true } : {}), ...(font.strike ? { strike: true } : {}), ...(font.color ? { color: font.color } : {}),
      ...(font.name && font.name !== base.name ? { font: font.name } : {}), ...(font.size && font.size !== base.size ? { size: font.size } : {}),
      ...(fill ? { fill } : {}),
      ...(h === 'center' || h === 'right' || h === 'left' ? { align: h } : {}),
      ...(v === 'top' || v === 'center' || v === 'bottom' ? { valign: v } : {}),
      ...(a?.getAttribute('wrapText') === '1' ? { wrap: true } : {}),
      ...(indent > 0 ? { indent } : {}),
      ...(bd ? { borders: bd } : {}),
      ...(nf && nf !== 'General' ? { nf } : {}),
    }
  })
}

/** The workbook's default font (cellXfs index 0 draws with it): the grid's base family and point size. */
export function parseBaseFont(xml: string): { name?: string; size?: number } {
  try {
    const f = kids(parseXml(xml).getElementsByTagName('fonts')[0], 'font')[0]
    return { name: kids(f, 'name')[0]?.getAttribute('val') ?? undefined, size: Number(kids(f, 'sz')[0]?.getAttribute('val')) || undefined }
  } catch { return {} }
}

/** The <dxfs> list, indexed by dxfId. */
export function parseDxfs(xml: string, theme: string[] = DEFAULT_THEME): Dxf[] {
  const doc = parseXml(xml)
  return kids(doc.getElementsByTagName('dxfs')[0], 'dxf').map((d): Dxf => {
    const f = kids(d, 'font')[0], p = kids(kids(d, 'fill')[0], 'patternFill')[0]
    const fill = p ? colorOf(kids(p, 'bgColor')[0], theme) ?? colorOf(kids(p, 'fgColor')[0], theme) : undefined
    const color = colorOf(kids(f, 'color')[0], theme)
    return { ...(color ? { color } : {}), ...(fill ? { fill } : {}), ...(f && flag(f, 'b') ? { bold: true } : {}), ...(f && flag(f, 'i') ? { italic: true } : {}), ...(f && kids(f, 'u').length ? { underline: true } : {}), ...(f && flag(f, 'strike') ? { strike: true } : {}) }
  })
}

export interface SheetExtras {
  styleOf: Map<string, number>
  frozen?: { rows: number; cols: number }
  /** Tab colour. */
  tab?: string
  /** Show gridlines (default true). */
  grid: boolean
  /** Default column width and row height in px, when the file says. */
  defaultW?: number; defaultH?: number
  /** Whole-column default styles (`<col style>`), by 0-based column. */
  colStyle: Map<number, number>
  cf: CfBlock[]
  /** Charts and images this sheet draws (not renderable in the grid). */
  drawings?: { charts: number; images: number }
}

/** Sheet-level facts that sit outside sheetData (head and tail of the part). `theme` resolves a tab colour. */
export function parseSheetFacts(xml: string, theme: string[] = DEFAULT_THEME): Omit<SheetExtras, 'styleOf' | 'drawings'> {
  let frozen: SheetExtras['frozen']
  const pane = /<pane\b([^>]*)\/?>/.exec(xml)
  if (pane && /\bstate="frozen"/.test(pane[1]!)) {
    const x = /\bxSplit="(\d+)"/.exec(pane[1]!), y = /\bySplit="(\d+)"/.exec(pane[1]!)
    if (x || y) frozen = { cols: Number(x?.[1] ?? 0), rows: Number(y?.[1] ?? 0) }
  }
  const sv = /<sheetView\b([^>]*)>/.exec(xml)
  const grid = !(sv && /\bshowGridLines="(0|false)"/.test(sv[1]!))
  const tc = /<tabColor\b([^>]*?)\/?>/.exec(xml)
  let tab: string | undefined
  if (tc) { const d = parseXml(`<tabColor ${tc[1]}/>`).documentElement; tab = colorOf(d, theme) }
  const fp = /<sheetFormatPr\b([^>]*?)\/?>/.exec(xml)?.[1] ?? ''
  const dw = /\bdefaultColWidth="([\d.]+)"/.exec(fp), dh = /\bdefaultRowHeight="([\d.]+)"/.exec(fp)
  const colStyle = new Map<number, number>()
  const cols = /<cols>([\s\S]*?)<\/cols>/.exec(xml)
  if (cols) for (const m of cols[1]!.matchAll(/<col\b([^>]*?)\/?>/g)) {
    const mn = /\bmin="(\d+)"/.exec(m[1]!), mx = /\bmax="(\d+)"/.exec(m[1]!), st = /\bstyle="(\d+)"/.exec(m[1]!)
    if (mn && mx && st && st[1] !== '0') for (let c = Number(mn[1]) - 1; c < Math.min(Number(mx[1]), Number(mn[1]) + 200); c++) colStyle.set(c, Number(st[1]))
  }
  return { frozen, tab, grid, defaultW: dw ? Math.round(Number(dw[1]) * 7) : undefined, defaultH: dh ? Math.round(Number(dh[1]) * 4 / 3) : undefined, colStyle, cf: parseCf(xml, theme) }
}

/** Cell style ids and sheet facts of one sheet part, read with a scan (a 50k-row sheet must not become a DOM). */
export function parseSheetExtras(xml: string, theme: string[] = DEFAULT_THEME): SheetExtras {
  const styleOf = new Map<string, number>()
  const re = /<c\b([^>]*?)\/?>/g
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const r = /\br="([A-Z]+\d+)"/.exec(m[1]!), s = /\bs="(\d+)"/.exec(m[1]!)
    if (r && s && s[1] !== '0') styleOf.set(r[1]!, Number(s[1]))
  }
  return { styleOf, ...parseSheetFacts(xml, theme) }
}

/** Charts and images drawn on a sheet: its drawing part's graphic frames and pictures. */
async function drawingsOf(zip: JSZip, sheetPart: string, xml: string): Promise<SheetExtras['drawings']> {
  const rid = /<drawing\b[^>]*\br:id="([^"]+)"/.exec(xml)?.[1]
  if (!rid) return undefined
  const dir = sheetPart.slice(0, sheetPart.lastIndexOf('/')), file = sheetPart.slice(sheetPart.lastIndexOf('/') + 1)
  const rels = await zip.file(`${dir}/_rels/${file}.rels`)?.async('string')
  const re = new RegExp(`<Relationship\\b[^>]*\\bId="${rid}"[^>]*>`)
  const rel = rels && re.exec(rels)?.[0]
  const target = rel && /\bTarget="([^"]+)"/.exec(rel)?.[1]
  if (!target) return { charts: 0, images: 0 }
  const part = target.startsWith('/') ? target.slice(1) : `${dir}/${target}`.split('/').reduce<string[]>((a, s) => { if (s === '..') a.pop(); else if (s !== '.') a.push(s); return a }, []).join('/')
  const d = await zip.file(part)?.async('string')
  if (!d) return { charts: 0, images: 0 }
  return { charts: (d.match(/<(?:\w+:)?chart\b/g) ?? []).length, images: (d.match(/<(?:\w+:)?pic[\s>]/g) ?? []).length }
}

export interface StyleParts { looks: Look[]; dxfs: Dxf[]; theme: string[]; base: { name?: string; size?: number } }

/** Styles, theme and dxfs of the package (any failure leaves a plain grid). */
export async function readGlobalParts(zip: JSZip): Promise<StyleParts> {
  const themeXml = await zip.file('xl/theme/theme1.xml')?.async('string')
  const theme = themeXml ? parseTheme(themeXml) : DEFAULT_THEME
  const styles = await zip.file('xl/styles.xml')?.async('string')
  let looks: Look[] = [], dxfs: Dxf[] = [], base = {}
  try { if (styles) { looks = parseStyles(styles, theme); dxfs = parseDxfs(styles, theme); base = parseBaseFont(styles) } } catch { /* unreadable styles: plain grid */ }
  return { looks, dxfs, theme, base }
}

/** Per-sheet extras for the sheets in `names` (the big ones are read by the streaming reader instead). */
export async function readStyleParts(zip: JSZip, skip: ReadonlySet<string> = new Set()): Promise<StyleParts & { extras: Map<string, SheetExtras> }> {
  const g = await readGlobalParts(zip)
  const extras = new Map<string, SheetExtras>()
  for (const [name, part] of await sheetPaths(zip)) {
    if (skip.has(name)) continue
    const xml = await zip.file(part)?.async('string')
    if (!xml) continue
    const ex = parseSheetExtras(xml, g.theme)
    ex.drawings = await drawingsOf(zip, part, xml).catch(() => undefined)
    extras.set(name, ex)
  }
  return { ...g, extras }
}

/** Convert width in px for an XLSX column entry. */
export const colPx = (i: XLSX.ColInfo | undefined, dflt: number): number | undefined => (i?.hidden ? 0 : i?.wpx ?? (i?.wch ? Math.round(i.wch * 7 + 5) : i?.width ? Math.round(i.width * 7) : undefined)) ?? dflt
export { drawingsOf, colorOf, DEFAULT_THEME, tint }
