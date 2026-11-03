import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { pageCsp } from '../main/remote'

const R = join(import.meta.dirname, '../renderer')
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [] })
// Email content (subjects, snippets, quoted text, names) must stay text: these are the files that show it.
const mail = ['src/components/composer', 'src/widgets/google', 'src/plugins/google', 'src/components/apps/GoogleAccounts.tsx'].flatMap((p) => (p.endsWith('.tsx') ? [join(R, p)] : walk(join(R, p))))
  .concat(join(R, 'src/components/entries/OutboxCard.tsx'), join(R, 'src/lib/composer.ts'))

test('email-showing files never inject HTML, frames or remote images', () => {
  assert.ok(mail.length > 8)
  for (const f of mail) {
    const src = readFileSync(f, 'utf8')
    for (const bad of [/dangerouslySetInnerHTML/, /\.innerHTML|\binnerHTML\s*=/, /insertAdjacentHTML/, /<iframe/i, /<webview/i, /<object/i, /<embed/i, /<link\b/i, /<script\b/i, /background-image|\burl\(/]) {
      assert.doesNotMatch(src, bad, `${f}: ${bad}`)
    }
    for (const m of src.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /src="[^"{]+"/, `${f}: <img> src must be a literal local asset`)
  }
})

test('the page CSP only loads images from itself, data: and blob:', () => {
  const imgs = /img-src ([^;]*);/.exec(pageCsp('https://h.ts.net'))![1]
  assert.equal(imgs, "'self' data: blob:")
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(readFileSync(join(R, 'index.html'), 'utf8'))![1]!
  assert.match(meta, /img-src 'self' data: blob:/)
  assert.doesNotMatch(meta, /img-src[^;]*(https?:|\*)/)
})

test('links only reach the main process through the Google-host allowlist', () => {
  for (const f of mail) {
    const src = readFileSync(f, 'utf8')
    assert.doesNotMatch(src, /<a\s/, `${f}: no raw anchors for email-derived links`)
    for (const m of src.matchAll(/openWidgetUrl\(([^)]*)\)/g)) assert.match(readFileSync(f, 'utf8'), /isWidgetUrl/, `${f}: openWidgetUrl(${m[1]}) needs the isWidgetUrl guard`)
  }
})
