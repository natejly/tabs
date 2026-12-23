import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handlers, req, rig, T } from './rig.js'

// The Bot chat's model reaches the real `claude` process as `--model <id>`: the picked id verbatim, listed or newer than the list.
for (const id of ['claude-opus-5-6', 'claude-opus-5-9']) {
  test(`a Bot chat on claude-cli:${id} spawns the CLI with --model ${id}`, async () => {
    const r = rig({ turns: [[T('ok')]] })
    try {
      await r.client.stream(req({ model: `claude-cli:${id}` }), handlers().h)
      const argv: string[] = r.of('start')[0]!.argv
      assert.equal(argv[argv.indexOf('--model') + 1], id)
      assert.equal(argv.filter((a) => a === '--model').length, 1)
    } finally { r.cleanup() }
  })
}
