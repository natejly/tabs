import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const build = (p: string) => new URL(`../../build/${p}`, import.meta.url)

test('NM-023: Tabs.icon is a layered Icon Composer bundle whose layers exist', () => {
  const j = JSON.parse(readFileSync(new URL('Tabs.icon/icon.json', build('')), 'utf8')) as { groups: { layers: { 'image-name': string }[] }[] }
  for (const g of j.groups) for (const l of g.layers) assert.ok(existsSync(new URL(`Tabs.icon/Assets/${l['image-name']}`, build(''))), l['image-name'])
  assert.doesNotMatch(readFileSync(new URL('Tabs.icon/Assets/glyph.svg', build('')), 'utf8'), /<rect|<filter/, 'the plate and shadow come from the system, not the layer')
})

test('NM-023: afterPack compiles the .icon with actool, naming the app icon Tabs, macOS 26 and later', async () => {
  const { actoolArgs, ICON_NAME } = (await import(build('afterPack.mjs').href)) as { actoolArgs: (a: string, b: string, c: string) => string[]; ICON_NAME: string }
  assert.equal(ICON_NAME, 'Tabs')
  const a = actoolArgs('/i/Tabs.icon', '/r', '/p.plist')
  assert.deepEqual(a.slice(0, 3), ['actool', '/i/Tabs.icon', '--compile'])
  assert.equal(a[a.indexOf('--app-icon') + 1], 'Tabs')
  assert.equal(a[a.indexOf('--minimum-deployment-target') + 1], '26.0')
  assert.equal(a[a.indexOf('--output-partial-info-plist') + 1], '/p.plist')
})

test('NM-023: the .icon compiles to Assets.car (compile check; the packaged app is untested)', async (t) => {
  try { execFileSync('xcrun', ['--find', 'actool'], { stdio: 'ignore' }) } catch { return void t.skip('Xcode actool not installed') }
  const { compileIcon } = (await import(build('afterPack.mjs').href)) as { compileIcon: (r: string) => Promise<boolean> }
  const out = mkdtempSync(join(tmpdir(), 'tabs-icon-test-'))
  assert.equal(await compileIcon(out), true)
  assert.ok(existsSync(join(out, 'Assets.car')))
})
