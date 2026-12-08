export interface Heading { level: number; text: string; line: number }

/** ATX headings of a markdown document (fenced code skipped), for the viewer's outline rail. */
export function extractOutline(md: string): Heading[] {
  const out: Heading[] = []
  let fence: string | null = null
  md.split('\n').forEach((raw, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)
    if (f) { if (!fence) fence = f[1]![0]!; else if (f[1]![0] === fence) fence = null; return }
    if (fence) return
    const m = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(raw)
    if (m) out.push({ level: m[1]!.length, text: m[2]!.replace(/[*_`]|\[([^\]]*)\]\([^)]*\)/g, (_s, t) => t ?? '').trim(), line: i + 1 })
  })
  return out
}

/** The rail appears on its own from this many headings. */
export const OUTLINE_MIN = 4
