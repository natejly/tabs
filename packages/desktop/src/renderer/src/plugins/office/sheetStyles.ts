import JSZip from 'jszip'
import { parseXml } from './xml'
import { sheetPaths } from './xlsxPatch'

/** The slice of a cell format the grid draws. Everything else about a style is ignored (and kept untouched on an in-place save). */
export interface Look { bold?: boolean; italic?: boolean; underline?: boolean; color?: string; fill?: string; align?: 'left' | 'center' | 'right'; wrap?: boolean }

const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF']
const rgb = (e: Element | undefined): string | undefined => {
  if (!e) return undefined
  const v = e.getAttribute('rgb')
  if (v && /^[0-9A-Fa-f]{6,8}$/.test(v)) return `#${v.slice(-6)}`
  const i = e.getAttribute('indexed')
  if (i && INDEXED[Number(i)]) return `#${INDEXED[Number(i)]}`
  return undefined // theme colours need the theme part; the grid keeps its own ink for those
}
const kids = (e: Element | undefined, name: string): Element[] => (e ? Array.from(e.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).localName === name) : [])

/** cellXfs index -> Look, from xl/styles.xml. */
export function parseStyles(xml: string): Look[] {
  const doc = parseXml(xml)
  const fonts = kids(doc.getElementsByTagName('fonts')[0], 'font').map((f): Look => ({
    bold: kids(f, 'b').length > 0 && kids(f, 'b')[0]!.getAttribute('val') !== '0',
    italic: kids(f, 'i').length > 0 && kids(f, 'i')[0]!.getAttribute('val') !== '0',
    underline: kids(f, 'u').length > 0 && kids(f, 'u')[0]!.getAttribute('val') !== 'none',
    color: rgb(kids(f, 'color')[0]),
  }))
  const fills = kids(doc.getElementsByTagName('fills')[0], 'fill').map((f) => {
    const p = kids(f, 'patternFill')[0]
    return p?.getAttribute('patternType') === 'solid' ? rgb(kids(p, 'fgColor')[0]) : undefined
  })
  return kids(doc.getElementsByTagName('cellXfs')[0], 'xf').map((x): Look => {
    const font = fonts[Number(x.getAttribute('fontId') ?? 0)] ?? {}
    const a = kids(x, 'alignment')[0]
    const h = a?.getAttribute('horizontal')
    return {
      ...(font.bold ? { bold: true } : {}), ...(font.italic ? { italic: true } : {}), ...(font.underline ? { underline: true } : {}), ...(font.color ? { color: font.color } : {}),
      ...(fills[Number(x.getAttribute('fillId') ?? 0)] ? { fill: fills[Number(x.getAttribute('fillId') ?? 0)] } : {}),
      ...(h === 'center' || h === 'right' || h === 'left' ? { align: h } : {}),
      ...(a?.getAttribute('wrapText') === '1' ? { wrap: true } : {}),
    }
  })
}

export interface SheetExtras { styleOf: Map<string, number>; frozen?: { rows: number; cols: number } }

/** Cell style ids and the frozen pane of one sheet part, read with a scan (a 50k-row sheet must not become a DOM). */
export function parseSheetExtras(xml: string): SheetExtras {
  const styleOf = new Map<string, number>()
  const re = /<c\b([^>]*?)\/?>/g
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const r = /\br="([A-Z]+\d+)"/.exec(m[1]!), s = /\bs="(\d+)"/.exec(m[1]!)
    if (r && s && s[1] !== '0') styleOf.set(r[1]!, Number(s[1]))
  }
  let frozen: SheetExtras['frozen']
  const pane = /<pane\b([^>]*)\/?>/.exec(xml)
  if (pane && /\bstate="frozen"/.test(pane[1]!)) {
    const x = /\bxSplit="(\d+)"/.exec(pane[1]!), y = /\bySplit="(\d+)"/.exec(pane[1]!)
    if (x || y) frozen = { cols: Number(x?.[1] ?? 0), rows: Number(y?.[1] ?? 0) }
  }
  return { styleOf, frozen }
}

export async function readStyleParts(zip: JSZip): Promise<{ looks: Look[]; extras: Map<string, SheetExtras> }> {
  const styles = await zip.file('xl/styles.xml')?.async('string')
  let looks: Look[] = []
  try { looks = styles ? parseStyles(styles) : [] } catch { /* unreadable styles: plain grid */ }
  const extras = new Map<string, SheetExtras>()
  for (const [name, part] of await sheetPaths(zip)) {
    const xml = await zip.file(part)?.async('string')
    if (xml) extras.set(name, parseSheetExtras(xml))
  }
  return { looks, extras }
}
