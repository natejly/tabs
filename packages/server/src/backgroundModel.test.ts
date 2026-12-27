import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { REVIEWER_MODEL } from '@boathouse/protocol'
import { kvGet, kvSet } from './db.js'
import { askMarkdown } from './plugins/meetings/model.js'
import { ack } from './plugins/steerack/ack.js'
import { FakeClaude, makeCtx } from './testutil.js'

const rawPut = (ctx: ReturnType<typeof makeCtx>['ctx'], extra: Record<string, unknown>) => kvSet(ctx.db, 'settings', JSON.stringify({ ...JSON.parse(kvGet(ctx.db, 'settings') ?? '{}'), ...extra }))

test('steer ack and meeting notes run on the Background model', async () => {
  const claude = new FakeClaude([], () => ({ ack: 'Got it', markdown: '# Notes' }))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ reviewerModel: 'openai:gpt-6-luna' }, 'owner')
    ctx.agents.setStatus(a.id, 'working')
    await ack(ctx, { agentId: a.id, sessionId: a.currentSessionId, since: 0, text: 'also add tests' })
    assert.equal(claude.reviews.at(-1)!.source, 'steer_ack')
    assert.equal(claude.reviews.at(-1)!.model, 'openai:gpt-6-luna')
    await askMarkdown(ctx, a.id, 'sys', 'user')
    assert.equal(claude.reviews.at(-1)!.model, 'openai:gpt-6-luna')
  } finally { cleanup() }
})

test('no job resolves its own model: the removed settings and the FAST table are gone from the source', () => {
  const root = path.resolve(import.meta.dirname)
  const hits: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name)
      if (e.isDirectory()) { if (e.name !== 'eval' && e.name !== 'node_modules') walk(f); continue }
      if (!/\.ts$/.test(e.name) || /\.test\.ts$/.test(e.name) || e.name === 'settings.ts') continue // settings.ts reads the legacy keys on purpose
      const t = fs.readFileSync(f, 'utf8')
      for (const bad of [/\bFAST\[/, /\bpickModel\b/, /\bnotesModel\b/, /\bassistModel\b/, /quickChecks\b/, /activity\.model/, /quickOpenAiModel/, /(?<![A-Z_])DECISIONS_MODEL/, /llamaChoice/]) if (bad.test(t)) hits.push(`${path.relative(root, f)}: ${bad}`)
    }
  }
  walk(root)
  assert.deepEqual(hits, [])
  for (const f of ['plugins/activity/index.ts', 'plugins/steerack/ack.ts', 'plugins/memory/facts.ts', 'plugins/core/ctxindex.ts', 'plugins/optmem/optmem.ts', 'plugins/agents/botid.ts', 'plugins/crew/route.ts', 'plugins/meetings/assist.ts', 'plugins/meetings/model.ts', 'tools/task.ts', 'automode.ts', 'decisions.ts', 'approvals.ts']) // loop.ts is not listed: 2fce0cb89 (mid-turn messages) removed its only lowModel use
    assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /lowModel\(/, f)
})

