import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectPreviewUrl, parseProjectFile, runCommand, serial } from './projectfile.js'

test('keeps valid actions, drops bad and duplicate ones', () => {
    const a = parseProjectFile(JSON.stringify({ actions: [{ id: 'setup', name: 'Setup', command: 'pnpm i', runOnWorktreeCreate: true }, { id: 'setup', name: 'Dup', command: 'x' }, { id: 'bad id', name: 'x', command: 'y' }, { name: 'no id' }] }))
    assert.deepEqual(a.map((x) => x.id), ['setup'])
    assert.deepEqual(parseProjectFile('not json'), [])
  })
test('finds the preview url a command printed', () => {
    assert.equal(detectPreviewUrl('ready on http://localhost:5173/app'), 'http://localhost:5173/app')
    assert.equal(detectPreviewUrl('listening 127.0.0.1:3000'), 'http://localhost:3000')
    assert.equal(detectPreviewUrl('nothing here'), undefined)
  })
test('runs a command with the TABS_ variables, and serialises per key', async () => {
    const r = await runCommand({ id: 'a', name: 'A', command: 'echo $TABS_BRANCH localhost:4321', autoOpenPreview: true }, process.cwd(), { TABS_BRANCH: 'b1' })
    assert.ok(r.ok); assert.ok(r.output.includes('b1')); assert.equal(r.previewUrl, 'http://localhost:4321')
    const order: number[] = []
    await Promise.all([serial('k', async () => { await new Promise((x) => setTimeout(x, 30)); order.push(1) }), serial('k', async () => { order.push(2) })])
    assert.deepEqual(order, [1, 2])
  })
test('a server action reports its URL while it keeps running, and can be stopped', async () => {
    let url = '', stop = () => {}
    const done = runCommand({ id: 'd', name: 'D', command: 'echo ready localhost:4555; sleep 30', autoOpenPreview: true }, process.cwd(), {}, 5000, { onSpawn: (f) => { stop = f }, onPreview: (u) => { url = u } })
    await new Promise((r) => setTimeout(r, 600))
    assert.equal(url, 'http://localhost:4555')
    stop()
    assert.equal((await done).ok, false)
  })
