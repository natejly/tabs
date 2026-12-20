import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deprioritize, dropIn, dropInPath, protect, protectTargets } from './memprotect.js'

test('deprioritize writes a raised oom score on Linux only', () => {
  const w: string[] = []
  const push = (f: string, v = '') => { w.push(v ? `${f}=${v}` : f) }
  deprioritize(2, 'darwin', push); assert.deepEqual(w, [])
  deprioritize(2 ** 22, 'linux', push); assert.deepEqual(w, ['/proc/4194304/oom_score_adj=500'])
})

test('protect writes then removes the drop-ins through sudo', () => {
  const calls: string[] = []
  const r = protect({ ssh: true }, 'linux', (a) => calls.push(a.join(' ')))
  assert.ok(r.ok && calls.some((c) => c.includes(dropInPath('ssh.service'))) && calls.at(-1) === 'systemctl daemon-reload')
  assert.equal(protectTargets({}).length, 1)
  assert.match(dropIn(-900), /OOMScoreAdjust=-900/)
  calls.length = 0
  protect({ undo: true }, 'linux', (a) => calls.push(a.join(' ')))
  assert.ok(calls[0]!.startsWith('rm -f /etc/systemd/system/user@'))
  assert.equal(protect({}, 'darwin').ok, false)
})
