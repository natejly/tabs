export type DiffLineKind = 'add' | 'del' | 'hunk' | 'ctx' | 'meta'
export interface DiffLine { kind: DiffLineKind; text: string; /** Line number in the file shown beside it: the new file's for added and context lines, the old file's for removed ones. */ no?: number
  /** Context lines only: the old file's number, for the split view's left side. */
  old?: number }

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
    else { out.push({ kind: 'ctx', text: l.slice(1), no: newNo++, old: oldNo++ }) }
  }
  return { lines: out.slice(0, max), add, del, cut: out.length > max }
}

const STATUS: Record<string, string> = { A: 'added', M: 'modified', D: 'deleted', '?': 'new' }
export const statusWord = (s: string): string => STATUS[s] ?? s

/** One split-view row: `span` is a full-width row (hunk header, "no newline" note); otherwise a left (old) and right (new) cell, either may be empty. */
export interface SplitRow { span?: DiffLine; left?: DiffLine; right?: DiffLine }

/** Lines to side-by-side rows: a run of removals is paired with the run of additions right after it. */
export function toSplit(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  for (let i = 0; i < lines.length;) {
    const l = lines[i]!
    if (l.kind === 'hunk' || l.kind === 'meta') { rows.push({ span: l }); i++; continue }
    if (l.kind === 'ctx') { rows.push({ left: { ...l, no: l.old }, right: l }); i++; continue }
    const dels: DiffLine[] = []
    const adds: DiffLine[] = []
    while (lines[i]?.kind === 'del') dels.push(lines[i++]!)
    while (lines[i]?.kind === 'add') adds.push(lines[i++]!)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] })
  }
  return rows
}

export interface TreeNode { name: string; path: string; dir: boolean; children: TreeNode[] }

/** Changed paths to a folder tree: folders first, then A-Z, and a folder holding only one folder joins it ("src/a/b"). */
export function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', dir: true, children: [] }
  for (const p of paths) {
    let cur = root
    const parts = p.split('/')
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join('/')
      let n = cur.children.find((c) => c.path === path)
      if (!n) { n = { name, path, dir: i < parts.length - 1, children: [] }; cur.children.push(n) }
      cur = n
    })
  }
  const tidy = (n: TreeNode): TreeNode => {
    n.children = n.children.map(tidy).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    const only = n.children[0]
    return n.dir && n.name && n.children.length === 1 && only?.dir ? { ...only, name: `${n.name}/${only.name}` } : n
  }
  return tidy(root).children
}

/** The Diff header's one line: "3 files · +10 −2". */
export const diffSummary = (files: number, add: number, del: number): string => `${files} ${files === 1 ? 'file' : 'files'} · +${add} −${del}`

/** Test and spec files, by the usual names: *.test.*, *.spec.*, *_test.*, test_*.py, and files under test(s)/__tests__/spec(s). */
export const isTestFile = (path: string): boolean => /(^|\/)(__tests__|tests?|specs?)\//.test(path) || /(\.(test|spec)\.[^/]+|_test\.[^/]+|(^|\/)test_[^/]+\.py)$/.test(path)

/** A short fingerprint of a patch (FNV-1a), so a "viewed" tick can tell when the file changed again. */
export function patchHash(patch: string | undefined): string {
  let h = 2166136261
  const s = patch ?? ''
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return `${s.length}:${(h >>> 0).toString(36)}`
}

/** Indexes of lines whose text holds `q` (case-insensitive). Empty query = none. */
export const matchLines = (lines: { text: string }[], q: string): number[] => {
  const n = q.toLowerCase()
  return n ? lines.flatMap((l, i) => (l.text.toLowerCase().includes(n) ? [i] : [])) : []
}

/** Where the editor should open: the first added line, if the patch has one. */
export const firstChangedLine = (lines: DiffLine[]): { line: number } | undefined => { const n = lines.find((l) => l.kind === 'add' && l.no)?.no; return n ? { line: n } : undefined }

/** Multi-repository turn diffs: the files' repositories in first-seen order, and the files stably ordered by them. Null when fewer than two repositories are involved (the plain list). */
export function groupRepos<T extends { path: string; repo?: string }>(files: T[]): { repos: string[]; files: T[] } | null {
  const repos = [...new Set(files.flatMap((f) => (f.repo ? [f.repo] : [])))]
  return repos.length < 2 ? null : { repos, files: [...files].sort((a, b) => repos.indexOf(a.repo ?? repos[0]!) - repos.indexOf(b.repo ?? repos[0]!)) }
}
/** The tree for those groups: one top folder per repository, its changed files below. */
export const REPO_NODE = '\0repo:'
export const repoTree = (g: { repos: string[]; files: { path: string; repo?: string }[] }): TreeNode[] =>
  g.repos.map((r) => ({ name: r, path: `${REPO_NODE}${r}`, dir: true, children: buildTree(g.files.filter((f) => (f.repo ?? g.repos[0]) === r).map((f) => f.path)) }))
