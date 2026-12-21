// NM-B2: selection and drag, motion, spinner and progress (NM-011, NM-014, NM-015). Reads the stylesheets as text; nothing runs.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_SETTINGS, SETTINGS_REGISTRY } from '@boathouse/protocol'

const SRC = new URL('../renderer/src/', import.meta.url).pathname
const read = (f: string) => readFileSync(join(SRC, f), 'utf8')
function walk(d: string): string[] { return readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p] }) }
const CSS = walk(SRC).filter((f) => f.endsWith('.css'))

test('NM-011: html is not selectable, pictures do not drag, content opts in', () => {
  const s = read('styles.css')
  assert.match(s, /^html \{[^}]*user-select: none/m)
  assert.match(s, /^img, a, svg \{ -webkit-user-drag: none; \}/m)
  assert.match(s, /\.transcript[^{]*\.md[^{]*\.bubble[^{]*\{[^}]*user-select: text/)
})

test('NM-014: --spring-bouncy is an alias of the snappy spring and is named only by the avatar sheet', () => {
  assert.match(read('motion.css'), /--spring-bouncy: var\(--spring-snappy\)/)
  const users = CSS.filter((f) => /var\(--spring-bouncy/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(SRC.length))
  assert.deepEqual(users, ['plugins/avatar/avatar.css'])
})

test('NM-014: idle character loops sit behind html[data-ambient] and the switch defaults off', () => {
  const s = read('styles.css')
  for (const sel of ['.pb .eyes', '.rower .eyes', '.rower.st-idle .boat', '.mow-bob > .bhm']) assert.ok(s.includes(`html[data-ambient] ${sel}`), sel)
  assert.equal(DEFAULT_SETTINGS.ambientMotion, false)
  const row = SETTINGS_REGISTRY.find((e) => e.id === 'appearance.character-motion')
  assert.equal(row?.key, 'ambientMotion')
})

test('NM-015: no border-ring spinner, no skeleton styles, one progress capsule', () => {
  for (const f of CSS) {
    const t = readFileSync(f, 'utf8')
    assert.ok(!/border-top-color[^;]*;[^}]*animation:\s*(spin|plan-spin|bs-rot)/.test(t), `${f} draws a ring spinner`)
    assert.ok(!/^\.skeleton|^\.gu-skel/m.test(t), `${f} styles a skeleton`)
  }
  const p = read('ui/primitives.css')
  assert.match(p, /\.spinner, \.ui-spin, \.plan-spin, \.bs-spin[^{]*\{[^}]*steps\(12\)/)
  assert.match(p, /\.ui-progress \{[^}]*height: 6px/)
})
