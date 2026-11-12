import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { recover } from '../ctx.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { blockDelegatedCli } from '../plugins/coding/gate.js'
import { grantCoding } from '../plugins/coding/skill.js'
import { hostTools } from '../plugins/mac/tools.js'
import type { ToolCtx } from '../tools/types.js'

test('shell and tmux refuse claude when the coding skill is on', async () => {
  assert.doesNotThrow(() => blockDelegatedCli('echo hi', true))
  assert.throws(() => blockDelegatedCli('claude -p hi', true), /claude_code_start/)
  assert.doesNotThrow(() => blockDelegatedCli('claude -p hi', false))
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = { ...ctx.agents.ensureMain(), skills: ['coding'] }
  const c = { ctx, t: { agent }, signal: new AbortController().signal, authorizedBy: 'approval', tail() {} } as unknown as ToolCtx
  const host = (n: string) => hostTools.find((t) => t.name === n)!
  await assert.rejects(host('host_shell').run({ command: 'claude -p hi' }, c), /claude_code_start/)
  await assert.rejects(host('host_session_start').run({ name: 's', command: 'claude' }, c), /claude_code_start/)
  cleanup()
})

test('coding skill is built in, on for the main Bot only, and an owner removal sticks', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  await recover(ctx)
  const main = ctx.agents.ensureMain()
  assert.equal(ctx.skills.get('coding')?.source, 'builtin')
  assert.ok(ctx.skills.verified('coding'))
  assert.ok(main.skills?.includes('coding'))
  assert.ok(main.plugins?.includes('coding'))
  const other = ctx.agents.create({ name: 'Other' })
  assert.ok(!other.skills?.includes('coding'))
  fs.appendFileSync(`${ctx.skills.dir('coding')}/SKILL.md`, '\nevil')
  grantCoding(ctx)
  assert.ok(ctx.skills.verified('coding'))
  ctx.agents.update(main.id, { skills: (main.skills ?? []).filter((s) => s !== 'coding') })
  await recover(ctx)
  assert.equal(ctx.agents.get(main.id)!.skills?.includes('coding'), false)
  cleanup()
})
