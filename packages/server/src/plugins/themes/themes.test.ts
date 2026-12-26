import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setCustomThemes, type CustomTheme } from '@boathouse/protocol'
import { listThemes, materialize, pickAll, readCurrent, writeCurrent, writeThemeFile, imageOf, sniffImage } from './envtheme.js'
import { afterRemoval, fetchExtension, installCollection, searchThemes, type Fetcher } from './openvsx.js'
import { restyleFile } from './index.js'

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'themes-'))
const minimal = JSON.stringify({ version: 1, name: 'Ocean', appearance: 'dark', canvas: '#102030', accent: '#44aaff' }) // the minimal file: no colors
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)])

test('themes folder: a minimal theme file lists, image is sniffed by bytes, a bad file shows its error', () => {
  const root = tmp()
  writeThemeFile(root, 'ocean', minimal, PNG)
  fs.mkdirSync(path.join(root, 'themes'), { recursive: true })
  fs.writeFileSync(path.join(root, 'themes', 'broken.json'), '{nope')
  fs.writeFileSync(path.join(root, 'themes', 'fake.png'), 'not an image at all')
  const l = listThemes(root)
  assert.deepEqual(l.map((t) => t.id), ['broken', 'ocean'])
  assert.equal(l[1]!.image, 'png')
  assert.match(l[0]!.error ?? '', /JSON/)
  assert.equal(imageOf(root, 'fake'), null)
  assert.equal(sniffImage(Buffer.from('GIF89a......')), null)
  assert.throws(() => writeThemeFile(root, 'x', minimal, Buffer.from('plain text bytes')), /JPEG, PNG or WebP/)
  assert.throws(() => writeThemeFile(root, '../evil', minimal), /theme id/)
  assert.equal(readCurrent(root), null)
  writeCurrent(root, 'ocean', 9)
  assert.deepEqual(readCurrent(root), { id: 'ocean', setAt: 9 })
})

test('set: the theme joins the custom list and is picked; a hand-edited copy is never overwritten; Duplicate carries no source', () => {
  const m = materialize([], 'ocean', minimal, { image: true, at: 5, follow: true })
  if ('error' in m) throw new Error(m.error)
  assert.equal(m.mine[0]!.id, 'custom-env-ocean')
  assert.deepEqual(m.mine[0]!.source, { kind: 'env', id: 'ocean', at: 5, image: true })
  const patch = pickAll({ theme: 'system', themeLight: 'light', themeDark: 'dark' }, m.list, m.mine)
  assert.equal(patch.theme, 'custom-env-ocean') // one theme: the mode switches to it
  assert.equal(patch.themeDark, 'custom-env-ocean')
  const again = materialize(m.list, 'ocean', minimal, { image: false, at: 6, follow: true })
  if ('error' in again) throw new Error(again.error)
  assert.equal(again.list.length, 1) // refreshed in place
  const edited: CustomTheme[] = [{ ...m.list[0]!, source: undefined }]
  const kept = materialize(edited, 'ocean', minimal, { image: false, at: 7, follow: true })
  if ('error' in kept) throw new Error(kept.error)
  assert.equal(kept.list.length, 2)
  assert.equal(kept.list[0]!.id, 'custom-env-ocean') // the owner's edit wins
  const dup = materialize([], 'ocean', minimal, { image: true, at: 1, follow: false })
  if ('error' in dup) throw new Error(dup.error)
  assert.equal(dup.mine[0]!.source, undefined)
  setCustomThemes([])
})

const json = (o: unknown): Response => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } })
const vs = (bg: string, extra: object = {}) => ({ type: 'dark', colors: { 'editor.background': bg, 'editor.foreground': '#dddddd', 'button.background': '#3377ff' }, tokenColors: [{ scope: 'keyword', settings: { foreground: '#ff5599' } }], ...extra })
const calls: string[] = []
const fake: Fetcher = async (url) => {
  calls.push(url)
  const u = new URL(url)
  if (u.hostname !== 'open-vsx.org') throw new Error('only open-vsx.org is called')
  if (u.pathname === '/api/-/search') return json({ totalSize: 2, extensions: [{ namespace: 'acme', name: 'night', displayName: 'Night', version: '1.2.0', downloadCount: 50, averageRating: 4.5, reviewCount: 3, timestamp: '2026-01-01T00:00:00Z', description: 'd', files: { icon: 'https://open-vsx.org/i.png' } }, { namespace: '../x', name: 'bad' }] })
  if (u.pathname === '/api/acme/night') return json({ version: '1.2.0', displayName: 'Night' })
  if (u.pathname.endsWith('/file/package.json')) return json({ contributes: { themes: [{ label: 'Night', uiTheme: 'vs-dark', path: './themes/night.json' }, { label: 'Night Soft', uiTheme: 'vs-dark', path: './themes/soft.json' }, { label: 'Evil', path: '../../etc/passwd' }] } })
  if (u.pathname.endsWith('/themes/night.json')) return new Response(JSON.stringify(vs('#101018')))
  if (u.pathname.endsWith('/themes/soft.json')) return new Response(`{ // comment\n "include": "./night.json", "colors": { "editor.background": "#202030" } }`)
  return new Response('no', { status: 404 })
}

test('Open VSX: search keeps only valid names; install reads every variant (include folded), skips unsafe paths, and updates in place', async () => {
  const s = await searchThemes(fake, { q: 'night', sort: 'rating' })
  assert.deepEqual(s.items.map((x) => x.ext), ['acme.night'])
  assert.match(calls[0]!, /category=Themes/)
  assert.match(calls[0]!, /sortBy=averageRating/)
  const got = await fetchExtension(fake, 'acme.night')
  assert.deepEqual(got.themes.map((t) => t.variant), ['Night', 'Night Soft'])
  assert.equal(got.themes[1]!.theme.t.bg, '#202030') // own colour wins over the included file
  assert.equal(got.themes[1]!.theme.t.synKeyword, '#ff5599') // inherited rule
  assert.match(got.skipped.join(), /Evil.*Unsafe/)
  const a = installCollection([], got)
  if ('error' in a) throw new Error(a.error)
  assert.equal(a.list.length, 2)
  const old = a.list.map((t) => t.id)
  const b = installCollection(a.list, { ...got, themes: got.themes.slice(0, 1) })
  if ('error' in b) throw new Error(b.error)
  assert.deepEqual(b.list.map((t) => t.id), [old[0]]) // the dropped variant is gone, the kept one keeps its id
  assert.deepEqual(afterRemoval({ theme: old[1]!, themeLight: 'light', themeDark: old[1]! }, new Set([old[1]!])), { themeDark: 'dark', theme: 'dark' })
  await assert.rejects(() => fetchExtension(fake, '../x.y'), /extension id/)
})

test('restyle tool: builds a theme file from few inputs and refuses external CSS', () => {
  const r = restyleFile({ name: 'Warm Dusk', appearance: 'dark', canvas: '#201a17', accent: 'rgb(250,160,110)', colors: { text: '#fff0e0' } })
  assert.equal(r.id, 'warm-dusk')
  assert.equal(JSON.parse(r.text).accent, '#faa06e')
  assert.throws(() => restyleFile({ name: 'x', appearance: 'dark', canvas: '#000', accent: '#fff', css: '@import "https://evil.example/x.css";' }), /@import/)
  assert.throws(() => restyleFile({ name: 'x', appearance: 'blue', canvas: '#000', accent: '#fff' }), /appearance/)
})
