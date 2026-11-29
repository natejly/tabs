import type { FileTree } from '@boathouse/protocol'
import { scoped } from './workspace'

/** Recent file trees (a Bot's or crew's), same stale-while-revalidate idea as chatCache: show this at once, refetch behind it. */
const MAX_TREES = 12
const PERSIST_BYTES = 600_000
const KEY = 'boathouse.fileTrees'

let mem = new Map<string, FileTree>()
let hydrated = false
let timer: ReturnType<typeof setTimeout> | undefined

export const treeKey = (ownerId: string, ownerKind?: 'crew') => scoped(`${ownerKind ?? 'bot'}:${ownerId}`)

function hydrate() {
  if (hydrated) return
  hydrated = true
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, FileTree>
    const live = mem
    mem = new Map(Object.entries(raw).filter(([, t]) => Array.isArray(t?.files) && Array.isArray(t.folders)))
    for (const [k, v] of live) mem.set(k, v)
  } catch { /* no storage or bad JSON: start empty */ }
}

function persist() {
  timer = undefined
  try {
    const out = Object.fromEntries(mem)
    let s = JSON.stringify(out)
    for (const k of Object.keys(out)) { if (s.length <= PERSIST_BYTES) break; delete out[k]; s = JSON.stringify(out) } // oldest first
    localStorage.setItem(KEY, s)
  } catch { /* quota or private mode */ }
}

export function getTree(key: string): FileTree | undefined {
  hydrate()
  const t = mem.get(key)
  if (t) { mem.delete(key); mem.set(key, t) } // LRU touch
  return t
}

export function putTree(key: string, tree: FileTree) {
  hydrate()
  mem.delete(key)
  mem.set(key, tree)
  while (mem.size > MAX_TREES) mem.delete(mem.keys().next().value!)
  if (!timer) timer = setTimeout(persist, 800)
}

/** Test hooks. */
export function resetTreeCache() { mem = new Map(); hydrated = false; if (timer) clearTimeout(timer); timer = undefined }
export const flushTreeCache = () => { if (timer) clearTimeout(timer); persist() }
