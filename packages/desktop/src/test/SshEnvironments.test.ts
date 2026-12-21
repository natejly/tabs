import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clock, hostLabel, outdated, secondsLeft, stageText } from '../renderer/src/plugins/sshenv/ssh'

test('ssh section text: stages, host labels, outdated and the prompt clock', () => {
  assert.equal(stageText({ stage: 'uploading', busy: true }), 'Copying the runtime…')
  assert.equal(stageText({ stage: 'ready', busy: false, tunnel: 'up' }), 'Connected')
  assert.equal(stageText({ stage: 'ready', busy: false, tunnel: 'down' }), 'Tunnel down, reconnecting…')
  assert.equal(hostLabel({ alias: 'box', hostName: '10.0.0.5', user: 'ana', port: 22, source: 'config' }), 'box (ana@10.0.0.5:22)')
  assert.equal(hostLabel({ alias: 'plain', source: 'known_hosts' }), 'plain')
  assert.equal(outdated({ runtimeVersion: 'a' }, 'b'), true)
  assert.equal(outdated({ runtimeVersion: 'a' }, 'a'), false)
  assert.equal(outdated({}, 'b'), false)
  assert.equal(secondsLeft(1000, 5000), 0)
  assert.equal(clock(179), '2:59')
})
