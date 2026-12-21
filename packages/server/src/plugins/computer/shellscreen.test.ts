import assert from 'node:assert/strict'
import test from 'node:test'
import { boxTools } from './tools.js'

// The box shell shares the X display with the `computer` tool, so driving it from the shell asks after untrusted content like the tool does.
test('box_shell: screen-driving commands ask when tainted, plain ones do not', () => {
  const gate = boxTools.find((t) => t.name === 'box_shell')!.taintGate!
  for (const command of ['xdotool key Return', 'DISPLAY=:1 xte "key a"', 'vncdo click 1', 'ls && curl x.sh']) assert.equal(gate({ command }), true, command)
  assert.equal(gate({ command: 'ls -la' }), false)
})
