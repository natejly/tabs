import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../../testutil.js' // loads the plugin graph in the order the other coding tests rely on
import './fakesdk.js'
import { linkMachineTool, linkMachineWidget } from './linkmachine.js'

test('the link-a-machine card: parse cuts and rebuilds, Link is owner-only, a Bot has no way to press it', () => {
  const d = linkMachineWidget.parse({ machineId: 'm1', label: 'Studio', platform: 'darwin', reason: 'x'.repeat(900), state: 'linked', extra: 1 }) as Record<string, unknown>
  assert.deepEqual(Object.keys(d).sort(), ['label', 'machineId', 'platform', 'reason', 'state'])
  assert.equal((d.reason as string).length, 300)
  assert.equal(d.state, 'asked') // a state the server does not know is the start state
  assert.throws(() => linkMachineWidget.parse({ label: 'Studio' }))
  assert.equal(linkMachineWidget.actions.link!.ownerOnly, true)
  assert.equal(linkMachineWidget.actions.link!.tool, undefined) // no tool route: the Bot's own call path cannot reach it
})

test('request_link_machine only raises a card: it is read-only and parent-only', () => {
  assert.equal(linkMachineTool.readOnly, true)
  assert.equal(linkMachineTool.parentOnly, true)
})
