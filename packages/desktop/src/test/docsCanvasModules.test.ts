import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

// Phase 3A: docs/canvas/genui/deck desktop code lives in plugins/<id>/, old paths are re-export shims.
const MOVED: Record<string, string[]> = {
  canvas: ['entries/CanvasCard.tsx'],
  docs: ['entries/DocCard.tsx', ...['DiffLines', 'DocCanvasView', 'DocxView', 'FileBody', 'FileEditor', 'FileViewer', 'FindBar', 'ImageView', 'LiveDoc', 'PdfView', 'SheetView'].map((n) => `viewers/${n}.tsx`), 'viewers/cm.ts'],
  deck: ['viewers/SlidesView.tsx'],
  genui: ['viewers/UiView.tsx', ...['GenUi', 'GenUiHost', 'UiCard', 'data', 'safe', 'register'].map((n) => `genui/${n}.tsx`), 'genui/logic.ts', 'genui/genui.css'],
}

test('every moved file exists in plugins/<id>/ and its old path is a shim to it', () => {
  for (const [id, olds] of Object.entries(MOVED)) for (const o of olds) {
    const base = path.basename(o)
    assert.ok(fs.existsSync(path.join(R, 'plugins', id, base)), `${id}/${base}`)
    const shim = read(`components/${o}`)
    if (base.endsWith('.css')) assert.match(shim, new RegExp(`@import '../../plugins/${id}/${base}'`))
    else assert.match(shim, new RegExp(`export \\* from '../../plugins/${id}/${base.replace(/\.tsx?$/, '')}'`), o)
    assert.ok(shim.length < 200, `${o} is only a shim`)
  }
})

test('default-exporting viewers keep their default through the shim', () => {
  for (const n of ['FileViewer', 'DocxView', 'ImageView', 'PdfView', 'SheetView']) assert.match(read(`components/viewers/${n}.tsx`), /export \{ default \} from/, n)
  assert.match(read('components/viewers/SlidesView.tsx'), /export \{ default \} from '..\/..\/plugins\/deck\/SlidesView'/)
})

test('old and new exports are the same objects', async () => {
  const pairs: [string, string][] = [['components/entries/CanvasCard', 'plugins/canvas/CanvasCard'], ['components/entries/DocCard', 'plugins/docs/DocCard'], ['components/genui/logic', 'plugins/genui/logic'], ['components/genui/GenUi', 'plugins/genui/GenUi']]
  for (const [o, n] of pairs) {
    const a = (await import(`../renderer/src/${o}`)) as Record<string, unknown>
    const b = (await import(`../renderer/src/${n}`)) as Record<string, unknown>
    const keys = Object.keys(b)
    assert.ok(keys.length > 0, n)
    for (const k of keys) assert.equal(a[k], b[k], `${o}.${k}`)
  }
})

test('the genui css and live-tool registration still load from main.tsx through the shims', () => {
  const m = read('main.tsx')
  assert.match(m, /components\/genui\/genui\.css/)
  assert.match(m, /components\/genui\/register/)
})
