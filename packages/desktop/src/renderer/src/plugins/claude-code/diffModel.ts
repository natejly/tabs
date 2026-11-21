export type DiffLineKind = 'add' | 'del' | 'hunk' | 'ctx' | 'meta'
export interface DiffLine { kind: DiffLineKind; text: string; /** Line number in the file shown beside it: the new file's for added and context lines, the old file's for removed ones. */ no?: number }

/** Header lines git prints before the first hunk. They carry no code, so the viewer skips them. */
const HEADER = /^(diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|similarity index|rename (from|to) )/

/** A unified patch to typed lines: file headers dropped, +/-/@@ marked, everything else context. `cut` = more lines than `max`. */
export function parsePatch(patch: string | undefined, max = 2000): { lines: DiffLine[]; add: number; del: number; cut: boolean } {
  const out: DiffLine[] = []
  let add = 0
  let del = 0
  let inHunk = false
  let oldNo = 0
  let newNo = 0
  const all = (patch ?? '').split('\n')
  if (all.at(-1) === '') all.pop()
  for (const l of all) {
    if (!inHunk && HEADER.test(l)) continue
    if (l.startsWith('@@')) { inHunk = true; const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l); oldNo = m ? Number(m[1]) : 0; newNo = m ? Number(m[2]) : 0; out.push({ kind: 'hunk', text: l }); continue }
    if (!inHunk) continue
    if (l.startsWith('+')) { add++; out.push({ kind: 'add', text: l.slice(1), no: newNo++ }) }
    else if (l.startsWith('-')) { del++; out.push({ kind: 'del', text: l.slice(1), no: oldNo++ }) }
    else if (l.startsWith('\\')) out.push({ kind: 'meta', text: l })
    else { out.push({ kind: 'ctx', text: l.slice(1), no: newNo++ }); oldNo++ }
  }
  return { lines: out.slice(0, max), add, del, cut: out.length > max }
}

const STATUS: Record<string, string> = { A: 'added', M: 'modified', D: 'deleted', '?': 'new' }
export const statusWord = (s: string): string => STATUS[s] ?? s
