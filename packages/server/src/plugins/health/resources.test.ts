import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePs } from './host.js'
import { breakdown, categorize, clearResources, collect, findDesktop, monitorHealth, resourceHistory } from './resources.js'

// 1 desktop (Tabs) -> 10 server -> 11 claude -> 12 zsh ; desktop -> 20 renderer, 21 gpu helper ; 99 unrelated
const ps = parsePs(`  1     0  0.0  1000 /sbin/launchd
  5     1  2.0 102400 /Applications/Tabs.app/Contents/MacOS/Tabs
 10     5  1.0  51200 /usr/bin/node /app/server
 11    10 50.0 204800 /usr/local/bin/claude --resume x
 12    11  1.0   2048 /bin/zsh -l
 20     5  4.0 204800 /Applications/Tabs.app/Contents/Frameworks/Tabs Helper (Renderer).app/Contents/MacOS/Tabs Helper (Renderer) --type=renderer
 21     5  3.0 102400 /Applications/Tabs.app/Contents/Frameworks/Tabs Helper (GPU).app/Contents/MacOS/Tabs Helper (GPU) --type=gpu-process
 99     1  9.0 999999 other`)

test('categorize names each process once', () => {
  const c = (pid: number) => categorize(ps.find((p) => p.pid === pid)!, 10, 5)
  assert.deepEqual([10, 11, 12, 20, 21, 5].map(c), ['server', 'provider', 'terminal', 'renderer', 'desktop-helper', 'desktop-main'])
})
test('the desktop is the server\'s Electron ancestor', () => { assert.equal(findDesktop(ps, 10), 5); assert.equal(findDesktop(ps, 99), undefined) })
test('breakdown splits server side from desktop side and leaves out strangers', () => {
  const b = breakdown(ps, 10)
  assert.equal(b.serverAgents.procs, 3)
  assert.equal(b.desktop.procs, 3)
  assert.equal(b.total.procs, 6)
  assert.equal(b.serverAgents.rssMb, 252)
  assert.equal(b.tree.find((p) => p.pid === 12)?.depth, 3)
  assert.equal(b.tree.some((p) => p.pid === 99), false)
})
test('collect records history, and an empty process list is reported as a failure', () => {
  clearResources()
  assert.equal(collect([], 1000), undefined)
  assert.equal(monitorHealth().ok, false)
  const r = collect(ps, 2000, 1990, 10)!
  assert.equal(r.monitor.ms, r.monitor.ms)
  assert.equal(monitorHealth().ok, true)
  assert.equal(resourceHistory(60_000, 2500).length, 1)
  assert.equal(resourceHistory(60_000, 2500)[0]!.total.procs, 6)
  clearResources()
})
