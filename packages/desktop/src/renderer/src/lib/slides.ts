export type SlideBlock = { p: string } | { table: string[][] }

/** Body lines to blocks: consecutive tab-separated lines (the server joins table cells with tabs) become one table, the rest paragraphs. */
export function slideBlocks(lines: string[]): SlideBlock[] {
  const out: SlideBlock[] = []
  for (const l of lines) {
    if (!l.includes('\t')) { out.push({ p: l }); continue }
    const last = out[out.length - 1]
    const row = l.split('\t')
    if (last && 'table' in last) last.table.push(row)
    else out.push({ table: [row] })
  }
  return out
}
