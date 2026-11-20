import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bubbleTone, BLADE_COLORS } from './botid.js'

// The side panel keeps a plain-JS copy of bubbleTone (no build step there); this pins it to the TS original.
test('browser-extension bubbleTone matches botid.ts over many colors', async () => {
  const web = (await import(new URL('../../../clients/browser-extension/panel-core.js', import.meta.url).href)) as { bubbleTone(h: unknown, dark: boolean): { bg: string; fg: string } | null }
  const colors: string[] = [...Object.values(BLADE_COLORS), '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080']
  for (let i = 0; i < 1500; i++) colors.push('#' + ((Math.imul(i + 1, 2654435761) >>> 8) & 0xffffff).toString(16).padStart(6, '0'))
  for (const c of colors) for (const dark of [true, false]) assert.deepEqual(web.bubbleTone(c, dark), bubbleTone(c, dark), `${c} dark=${dark}`)
  for (const bad of ['', '#fff', 'red', '#12345', '#1234567', '#gggggg']) assert.equal(web.bubbleTone(bad, true), bubbleTone(bad, true))
})
