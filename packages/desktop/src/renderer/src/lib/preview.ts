/** One plain line for the expanded sidebar: markdown stripped, whitespace collapsed (CSS does the ellipsis). */
export function previewText(raw: string): string {
  return raw
    .replace(/```[^\n]*\n?([\s\S]*?)(```|$)/g, ' $1 ') // fences keep their body, lose the ticks
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links -> text
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '') // headings, quotes, list markers
    .replace(/(\*\*|__|\*|~~|`)/g, '') // emphasis and inline code
    .replace(/\s+/g, ' ')
    .trim()
}
