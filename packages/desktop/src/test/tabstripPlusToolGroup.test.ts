import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
const src = (f: string) => readFileSync(new URL(`../renderer/src/components/${f}`, import.meta.url), 'utf8')

test('a tool group starts collapsed (running or not) and only the owner opens it', () => {
  const g = src('entries/ToolGroup.tsx')
  assert.match(g, /export function ToolGroup[\s\S]*?const \[open, setOpen\] = useState\(false\)/)
  assert.ok(!/useState\(true\)/.test(g), 'no auto-open state anywhere in the file')
})

test('the strip renders the + (New tab, with its shortcut) right after the tabs', () => {
  const rail = src('TopRail.tsx')
  assert.match(rail, /<BrowserStrip bots=\{bots\} end=\{<>\{openBtn\}<Button[^\n]*aria-label=\{t\('Search tabs'\)\}/)
  assert.match(rail, /aria-label=\{t\('New tab'\)\} tip="New tab" shortcut=\{`\$\{MOD\}T`\}[^\n]*emit\('new-tab'\)/)
  const strip = src('BrowserStrip.tsx')
  assert.match(strip, /\{end\}/)
})
