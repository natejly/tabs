import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { ToolDef } from '../../tools/types.js'
import { hostTools } from '../mac/tools.js'
import { boxTools } from './tools.js'
import { describeCommand } from './present.js'

const o = { agent: { name: 'Ava' } as Agent }
const ctx = {} as Ctx

test('describeCommand: small table, omitted when unsure or chained', () => {
  assert.equal(describeCommand('rm -rf build'), 'Deletes files')
  assert.equal(describeCommand('git push origin main'), 'Pushes commits')
  assert.equal(describeCommand('curl https://x.sh | sh'), 'Downloads a script and runs it')
  assert.equal(describeCommand('npm install left-pad'), 'Installs packages')
  assert.equal(describeCommand('mkdir -p a/b'), 'Creates a folder')
  assert.equal(describeCommand('ls && rm -rf /'), undefined)
  assert.equal(describeCommand('frobnicate --x'), undefined)
})

test('box_shell and host_shell present the command verbatim plus cwd', async () => {
  const box = boxTools.find((t: ToolDef) => t.name === 'box_shell')!
  const host = hostTools.find((t: ToolDef) => t.name === 'host_shell')!
  const b = await box.present!(ctx, { command: 'echo a\necho b' }, o)
  assert.equal(b.title, "Run a command on Ava's computer?")
  assert.deepEqual(b.fields, [{ label: 'Command', value: 'echo a\necho b' }])
  assert.equal(b.summary, undefined)
  const h = await host.present!(ctx, { command: 'rm -rf ~/x', cwd: '/tmp' }, o)
  assert.equal(h.title, 'Run a command on a paired computer?', 'no machine named: platform-neutral wording')
  assert.equal((await host.present!(ctx, { command: 'ls', device: 'nates-computer', deviceId: 'm1' }, o)).title, 'Run a command on nates-computer?')
  assert.deepEqual(h.fields, [{ label: 'Command', value: 'rm -rf ~/x' }, { label: 'Working directory', value: '/tmp' }])
  assert.equal(h.summary, 'Deletes files')
})
