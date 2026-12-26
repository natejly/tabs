import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { CLI_VIA, type Principal, type WorkflowRun, type WorkflowRunView } from '@boathouse/protocol'
import { Hono } from 'hono'
import { cliMayCall } from '../../auth.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { HttpError } from '../../util.js'
import plugin from './index.js'

const until = async (f: () => Promise<boolean>): Promise<void> => { for (let i = 0; i < 200 && !(await f()); i++) await new Promise((r) => setTimeout(r, 25)) }

test('only the owner in the app starts a run, and one key is one run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-start-'))
  fs.writeFileSync(path.join(dir, 'echo.js'), "export default { name: 'echo', async run(w, input) { return input } }\n")
  const before = process.env.BOATHOUSE_WORKFLOWS
  process.env.BOATHOUSE_WORKFLOWS = dir
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.settings.put({ workflowsEnabled: true }, 'owner')
  const stop = plugin.start!(ctx) as () => void
  let who: Principal = { kind: 'owner' } as Principal
  const app = new Hono()
  app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', who); await next() })
  app.onError((e, c) => c.json({ error: e.message }, (e instanceof HttpError ? e.status : 500) as 400))
  plugin.routes!(app, ctx)
  const post = (body: unknown) => app.request('/api/workflows/runs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  try {
    await until(async () => ((await (await app.request('/api/workflows')).json()) as { definitions: unknown[] }).definitions.length === 1)
    for (const no of [{ kind: 'owner', via: CLI_VIA }, { kind: 'device', platform: 'ios' }] as unknown as Principal[]) {
      who = no
      assert.equal((await post({ workflow: 'echo' })).status, 403)
    }
    assert.equal(cliMayCall('POST', '/api/workflows/runs'), false)
    who = { kind: 'owner' } as Principal
    const a = (await (await post({ workflow: 'echo', input: { n: 1 }, key: 'k' })).json()) as WorkflowRun
    const b = (await (await post({ workflow: 'echo', input: { n: 2 }, key: 'k' })).json()) as WorkflowRun
    assert.equal(a.id, b.id)
    await until(async () => ((await (await app.request(`/api/workflows/runs/${a.id}`)).json()) as WorkflowRunView).status === 'done')
    assert.deepEqual(((await (await app.request(`/api/workflows/runs/${a.id}`)).json()) as WorkflowRunView).output, { n: 1 })
    assert.equal((await post({ workflow: 'nope' })).status, 404)
  } finally {
    stop(); cleanup(); fs.rmSync(dir, { recursive: true, force: true })
    if (before === undefined) delete process.env.BOATHOUSE_WORKFLOWS; else process.env.BOATHOUSE_WORKFLOWS = before
  }
})
