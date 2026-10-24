/** The Bot's files as a folder tree: pure helpers, so the component only draws. */
export interface TreeFile { id: string; name: string; path?: string }
export type TreeNode<F extends TreeFile> =
  | { type: 'folder'; path: string; name: string; children: TreeNode<F>[]; count: number }
  | { type: 'file'; path: string; name: string; file: F }

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
export const pathOf = (f: TreeFile) => f.path ?? f.name
export const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
export const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
export const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

/** Folders first, then files, each A to Z. `folders` adds the empty ones (they exist on disk but hold no file). */
export function buildTree<F extends TreeFile>(files: F[], folders: string[] = []): TreeNode<F>[] {
  const root: TreeNode<F>[] = []
  const dirs = new Map<string, Extract<TreeNode<F>, { type: 'folder' }>>()
  const folder = (p: string): TreeNode<F>[] => {
    if (!p) return root
    let f = dirs.get(p)
    if (!f) {
      f = { type: 'folder', path: p, name: baseOf(p), children: [], count: 0 }
      dirs.set(p, f)
      folder(dirOf(p)).push(f)
    }
    return f.children
  }
  for (const p of folders) folder(p)
  for (const file of files) {
    const p = pathOf(file)
    folder(dirOf(p)).push({ type: 'file', path: p, name: baseOf(p), file })
    for (let d = dirOf(p); d; d = dirOf(d)) dirs.get(d)!.count++
  }
  const sort = (ns: TreeNode<F>[]) => {
    ns.sort((a, b) => (a.type === b.type ? byName(a, b) : a.type === 'folder' ? -1 : 1))
    for (const n of ns) if (n.type === 'folder') sort(n.children)
  }
  sort(root)
  return root
}

/** The rows to draw: a folder's children only when it is open. */
export function visible<F extends TreeFile>(nodes: TreeNode<F>[], open: Set<string>, depth = 0): { node: TreeNode<F>; depth: number }[] {
  return nodes.flatMap((n) => [{ node: n, depth }, ...(n.type === 'folder' && open.has(n.path) ? visible(n.children, open, depth + 1) : [])])
}

/** Every folder path (with parents), for a "Move to" select. '' is the top level. */
export const folderChoices = (files: TreeFile[], folders: string[]): string[] => {
  const all = new Set<string>([''])
  for (const p of [...folders, ...files.map((f) => dirOf(pathOf(f)))]) for (let d = p; d; d = dirOf(d)) all.add(d)
  return [...all].sort((a, b) => a.localeCompare(b))
}

/** Where a drop lands: the folder of a drop target, a file's own folder, or the top. */
export const dropFolder = (target?: { type: 'folder' | 'file'; path: string }): string => (!target ? '' : target.type === 'folder' ? target.path : dirOf(target.path))

/** Drag payload for a Bot or crew file. Chat reads it to attach; another folder reads it to move. */
export const FILE_MIME = 'application/x-boathouse-file'
export interface FileDrag { id: string; agentId: string; ownerKind?: 'crew' }
export const packDrag = (f: FileDrag): string => JSON.stringify({ id: f.id, agentId: f.agentId, ...(f.ownerKind ? { ownerKind: f.ownerKind } : {}) })
/** Accepts the JSON payload and the older raw-id payload. */
export function unpackDrag(raw: string): FileDrag | null {
  if (!raw) return null
  if (raw.startsWith('{')) {
    try {
      const j = JSON.parse(raw) as Partial<FileDrag>
      if (typeof j.id !== 'string') return null
      return { id: j.id, agentId: typeof j.agentId === 'string' ? j.agentId : '', ...(j.ownerKind === 'crew' ? { ownerKind: 'crew' as const } : {}) }
    } catch { return null }
  }
  return { id: raw, agentId: '' }
}
