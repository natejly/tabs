import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const R = path.join(import.meta.dirname, '../renderer/src')
const read = (p: string) => fs.readFileSync(path.join(R, p), 'utf8')

// Phase 3A: docs/canvas/genui/deck desktop code lives in plugins/<id>/, old shim paths are deleted (Phase 6).
const MOVED: Record<string, string[]> = {
  canvas: ['entries/CanvasCard.tsx'],
  docs: ['entries/DocCard.tsx', ...['DiffLines', 'DocCanvasView', 'DocxView', 'FileBody', 'FileEditor', 'FileViewer', 'FindBar', 'ImageView', 'LiveDoc', 'PdfView', 'SheetView'].map((n) => `viewers/${n}.tsx`), 'viewers/cm.ts'],
  deck: ['viewers/SlidesView.tsx'],
  genui: ['viewers/UiView.tsx', ...['GenUi', 'GenUiHost', 'UiCard', 'data', 'safe', 'register'].map((n) => `genui/${n}.tsx`), 'genui/logic.ts', 'genui/genui.css'],
}

test('every moved file exists in plugins/<id>/ and its old path is gone', () => {
  for (const [id, olds] of Object.entries(MOVED)) for (const o of olds) {
    const base = path.basename(o)
    assert.ok(fs.existsSync(path.join(R, 'plugins', id, base)), `${id}/${base}`)
    assert.ok(!fs.existsSync(path.join(R, 'components', o)), `${o} is gone`)
  }
})

test('default-exporting viewers keep their default at the plugin path', () => {
  for (const [id, n] of [['docs', 'FileViewer'], ['docs', 'DocxView'], ['docs', 'ImageView'], ['docs', 'PdfView'], ['docs', 'SheetView'], ['deck', 'SlidesView']]) assert.match(read(`plugins/${id}/${n}.tsx`), /export default |export \{[^}]*as default/, n)
})

test('new plugin modules export values', async () => {
  for (const n of ['plugins/canvas/CanvasCard', 'plugins/docs/DocCard', 'plugins/genui/logic', 'plugins/genui/GenUi']) assert.ok(Object.keys((await import(`../renderer/src/${n}`)) as object).length > 0, n)
})

test('the genui css and live-tool registration load from main.tsx at the plugin paths', () => {
  const m = read('main.tsx')
  assert.match(m, /plugins\/genui\/genui\.css/)
  assert.match(m, /plugins\/genui\/register/)
})
