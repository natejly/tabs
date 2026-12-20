import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cliInstall, cliStatus, cliUninstall, installOnFirstLaunch, launcherArgv, type CliDeps } from '../main/cliCommand'

const deps = (over: Partial<CliDeps> = {}): CliDeps => {
  const root = mkdtempSync(join(tmpdir(), 'cli-'))
  mkdirSync(join(root, 'res', 'tabs'), { recursive: true }); writeFileSync(join(root, 'res', 'tabs', 'tabs.mjs'), '')
  return { packaged: true, resources: join(root, 'res'), repoRoot: root, home: join(root, 'home'), pathEnv: '', shell: '/bin/zsh', platform: 'darwin', hasNode: () => true, ...over }
}

test('packaged launcher runs the bundle on the system node; a checkout runs bin/tabs', () => {
  assert.deepEqual(launcherArgv({ packaged: true, resources: '/R', repoRoot: '/x' }), ['node', '/R/tabs/tabs.mjs'])
  assert.deepEqual(launcherArgv({ packaged: false, resources: '/R', repoRoot: '/x' }), ['/x/bin/tabs'])
})

test('install, status and uninstall; a missing bundle installs nothing', () => {
  const d = deps()
  assert.equal(cliStatus(d).installed, false)
  const r = cliInstall(d)
  assert.equal(r.ok, true)
  assert.deepEqual([cliStatus(d).installed, cliStatus(d).current, cliStatus(d).available], [true, true, true])
  assert.equal(cliUninstall(d).ok, true)
  const none = deps({ resources: '/nowhere' })
  assert.equal(cliInstall(none).ok, false)
  assert.equal(cliStatus(deps({ hasNode: () => false })).needsNode, true)
})

test('first launch installs once; uninstalling afterwards sticks', () => {
  const d = deps(), marker = join(d.home, 'marker')
  mkdirSync(d.home, { recursive: true })
  installOnFirstLaunch(d, marker)
  assert.equal(cliStatus(d).installed, true)
  cliUninstall(d)
  installOnFirstLaunch(d, marker)
  assert.equal(cliStatus(d).installed, false)
  assert.equal(existsSync(marker) && readFileSync(marker, 'utf8').length > 0, true)
})
