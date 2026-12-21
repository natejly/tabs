// NM-052: the five source bugs that broke the macOS build or crashed the coding pages. Each assertion fails on the old source.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

const SRC = new URL('../renderer/src/', import.meta.url).pathname
const read = (f: string) => readFileSync(join(SRC, f), 'utf8')

test('reviewComments.load returns the same empty array on every read (useSyncExternalStore loop, React error 185)', async () => {
  const mem = new Map<string, string>()
  ;(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }
  const { loadReviews } = await import('../renderer/src/plugins/claude-code/tab/reviewComments')
  assert.equal(loadReviews('nm-none'), loadReviews('nm-none'))
  assert.equal(loadReviews('nm-none').length, 0)
})

test('PrDetail.tsx parses: a // comment must not swallow the rest of a line', () => {
  const sf = ts.createSourceFile('PrDetail.tsx', read('plugins/pulls/PrDetail.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  assert.deepEqual((sf as any).parseDiagnostics.map((d: ts.Diagnostic) => ts.flattenDiagnosticMessageText(d.messageText, ' ')), [])
})

test('ThreadFind imports the named api export, not a namespace of ../api', () => {
  const s = read('components/ThreadFind.tsx')
  assert.match(s, /import \{ api \} from '\.\.\/api'/)
  assert.doesNotMatch(s, /import \* as api/)
})

test('no two files in a folder differ only by case (macOS resolves ./SideChat to sideChat.ts)', () => {
  const clash: string[] = []
  const walk = (d: string) => {
    const seen = new Map<string, string>()
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { walk(join(d, e.name)); continue }
      const k = e.name.replace(/\.(tsx?|css)$/, '').toLowerCase() + (e.name.endsWith('.css') ? '.css' : '')
      const prev = seen.get(k)
      if (prev) clash.push(`${d}: ${prev} / ${e.name}`)
      seen.set(k, e.name)
    }
  }
  walk(SRC)
  assert.deepEqual(clash, [])
})

test('NewTabCoding hands the model picker its extras and onExtra', () => {
  const s = read('components/NewTabCoding.tsx')
  const use = s.match(/<EnginePicker [^\n]*/)?.[0] ?? ''
  assert.match(use, /extras=\{extras\}/)
  assert.match(use, /onExtra=\{/)
})

test('CodeSessionTab declares no hook after its early returns (React error 310 crashed every coding session tab)', () => {
  const s = read('plugins/claude-code/tab/CodeSessionTab.tsx')
  const body = s.slice(s.indexOf('export function CodeSessionTab'))
  const first = body.search(/\n  if \(gone\) return /)
  assert.ok(first > 0)
  const after = body.slice(first)
  assert.deepEqual(after.match(/\n\s*(?:const [^=\n]+= )?use(?:Effect|State|Ref|Memo|Callback|LayoutEffect)\(/g), null)
})
