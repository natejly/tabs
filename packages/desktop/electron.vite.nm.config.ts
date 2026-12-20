import base from './electron.vite.config'
// In-memory repairs of origin/build 7bc2d5f89 build breaks (each is a no-op once the source is fixed): [file suffix, from, to]
const FIXES: [string, string, string][] = [
  ['plugins/pulls/PrDetail.tsx', "// a project's own method wins over a repository's.catch(() => {}) }, [load])", ".catch(() => {}) }, [load])"],
  ['components/ThreadFind.tsx', "import * as api from '../api'", "import { api } from '../api'"],
  ['components/NewTabCoding.tsx', "onSetup={() => navigate('settings:models')} />}", "onSetup={() => navigate('settings:models')} extras={extras} onExtra={(e: string, m: string) => setExtras((x) => toggleExtra(x, { engine: engine!.id, model: model! } as any, { engine: e, model: m } as any))} />}"], // props lost in a merge: the start page crashed
  ['plugins/claude-code/tab/reviewComments.ts', "if (cur.length) store.set(sid, cur)\n", "if (cur.length) store.set(sid, cur); else cur = NONE // an empty list was a new array on every read: useSyncExternalStore looped and the session tab crashed\n"],
]
const fix = { name: 'nm-fixes', enforce: 'pre' as const, transform(code: string, id: string) {
  let out = code
  for (const [f, a, b] of FIXES) if (id.endsWith(f)) out = out.replace(a, b)
  return out === code ? null : out
} }
// macOS (case-insensitive) resolves './SideChat' to sideChat.ts instead of SideChat.tsx
const side = { name: 'nm-sidechat', enforce: 'pre' as const, resolveId(src: string, importer?: string) {
  if (/(^|\/)SideChat$/.test(src) && importer) return new URL('./SideChat.tsx', 'file://' + importer.replace(/[^/]*$/, '') + (src.includes('/') ? src.replace(/[^/]*$/, '') : '')).pathname
  return null
} }
export default { ...base, renderer: { ...base.renderer, plugins: [side, fix, ...(base.renderer as any).plugins] } }
