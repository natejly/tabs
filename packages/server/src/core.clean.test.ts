import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

// Core knows one generic hook (`PluginManifest.threads`, a conversation driver). Everything about crews and group chats lives in plugins/crew.
test('core files carry no crew or room specifics', () => {
  for (const f of ['loop.ts', 'snapshot.ts', 'toolpipeline.ts', 'agents.ts', 'transcript.ts', 'ctx.ts', 'http.ts', 'heartbeat.ts', 'approvals.ts', 'tasks.ts', 'scheduler.ts', 'tools/types.ts', 'plugins/types.ts', 'plugins/registry.ts']) {
    const src = fs.readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')
    const hit = /\broom(s|Turn)?\b|roomTurn|\bcrews?\b|group chat/i.exec(src)
    assert.equal(hit, null, `${f} mentions "${hit?.[0]}"`)
  }
})
