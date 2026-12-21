import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// LGT-4 guard, by construction (round 5): with Liquid Glass off, tabs render as before because the glass skin cannot reach them.
//   (a) every selector in liquid-tabs.css is scoped under html.glass, so removing the class removes every rule of the file;
//   (b) liquid-tabs.css is imported exactly once, so it is not also pulled in by an unscoped path;
//   (c) this package changes no tab rule in toprail.css, browserstrip.css, primitives.css or styles.css: checked once in review, it is not a standing test
//       (a hash of those rules would fail every later package that changes a tab rule there on purpose).
const SRC = new URL('../renderer/src/', import.meta.url)
const css = (f: string) => readFileSync(new URL(f, SRC), 'utf8')

/** The selectors of every style rule in a stylesheet, including rules nested in @media and @supports; @keyframes and @font-face bodies are skipped. */
export function selectorsOf(source: string): string[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  const walk = (s: string): void => {
    let i = 0
    while (i < s.length) {
      const open = s.indexOf('{', i)
      if (open < 0) return
      let depth = 1, j = open + 1
      while (j < s.length && depth > 0) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++ }
      const head = s.slice(i, open).replace(/^[\s;}]+/, '').trim()
      const body = s.slice(open + 1, j - 1)
      if (head.startsWith('@')) { if (/^@(media|supports|layer|container)\b/.test(head)) walk(body) }
      else if (head) out.push(head)
      i = j
    }
  }
  walk(text)
  return out.flatMap((head) => {
    const parts: string[] = []
    let depth = 0, cur = ''
    for (const ch of head) {
      if (ch === '(' || ch === '[') depth++
      if (ch === ')' || ch === ']') depth--
      if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = '' } else cur += ch
    }
    parts.push(cur.trim())
    return parts.filter(Boolean)
  })
}
/** The selectors that do not start with html.glass. */
export const unscoped = (source: string): string[] => selectorsOf(source).filter((s) => !/^html\.glass(?![\w-])/.test(s))

test('(a) every selector in liquid-tabs.css is scoped under html.glass', () => {
  const all = selectorsOf(css('liquid-tabs.css'))
  assert.ok(all.length > 40, `the parser found the file's rules (${all.length})`)
  assert.deepEqual(unscoped(css('liquid-tabs.css')), [], 'a rule outside html.glass would change tabs with Liquid Glass off')
})

test('(a) the checker catches an unscoped rule, also inside @media', () => {
  assert.deepEqual(unscoped('html.glass .bs-tab.on { color: red }'), [])
  assert.deepEqual(unscoped('.bs-tab.on { color: red }'), ['.bs-tab.on'])
  assert.deepEqual(unscoped('html.glass .a, .b { color: red }'), ['.b'])
  assert.deepEqual(unscoped('@media (prefers-contrast: more) { html.glass .a { x: y } .top-rail .bs-tab { x: y } }'), ['.top-rail .bs-tab'])
  assert.deepEqual(unscoped('html.glassy .a { x: y }'), ['html.glassy .a'])
  assert.deepEqual(unscoped(':where(html.glass) .a { x: y }'), [':where(html.glass) .a'], 'only a plain html.glass prefix counts')
})

test('(b) liquid-tabs.css is imported exactly once', () => {
  const hits: string[] = []
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) { walk(p); continue }
      if (!/\.(tsx?|css)$/.test(name) || name === 'liquid-tabs.css') continue
      for (const line of readFileSync(p, 'utf8').split('\n')) if (/^\s*(import\b|@import\b)/.test(line) && /liquid-tabs\.css/.test(line)) hits.push(p.slice(SRC.pathname.length))
    }
  }
  walk(SRC.pathname)
  assert.deepEqual(hits, ['main.tsx'])
})
