import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPipelineEngine } from './engine'

test('pipeline speak and interrupt use the given speech functions, and the transcript is reported', async () => {
  const said: string[] = []
  let stops = 0
  const lines: string[] = []
  const engine = createPipelineEngine({
    say: async (text) => { said.push(text) },
    stop: () => { stops++ },
  })
  engine.onTranscript((text, who) => lines.push(`${who}:${text}`))
  engine.heard('hello there')
  await engine.speak('On it.')
  engine.interrupt()
  assert.deepEqual(said, ['On it.'])
  assert.equal(stops, 1)
  assert.deepEqual(lines, ['user:hello there'])
})
