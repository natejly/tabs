import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tunnelMoves } from '../renderer/src/lib/previewTunnel'

const peers = [{ id: 'a', name: 'Studio', ports: [{ port: 5173 }] }, { id: 'b', name: 'Lab', ports: [], any: true }, { id: 'c', name: 'Off', ports: [] }]
test('a local page can move to a linked server that lists or allows its port', () => {
  const m = tunnelMoves('http://localhost:5173/x?y=1', peers, [])
  assert.deepEqual(m.map((x) => x.label), ['Move to Studio', 'Move to Lab'])
  assert.deepEqual(m[0]!.forward, { peer: 'a', port: 5173 })
})
test('a forwarded page can move back to this computer on the far port', () => {
  const m = tunnelMoves('http://localhost:49152/x', peers, [{ peer: 'a', peerName: 'Studio', remotePort: 5173, localPort: 49152 }])
  assert.deepEqual(m, [{ label: 'Move to this computer', url: 'http://localhost:5173/x' }])
})
test('other addresses have no tunnel moves', () => {
  assert.deepEqual(tunnelMoves('https://example.com:5173/', peers, []), [])
  assert.deepEqual(tunnelMoves('http://localhost/', peers, []), [])
})
