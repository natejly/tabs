import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { projectDefaultsRoutes } from './routes.projectdefaults.js'
import { config, saveConfig } from './store.js'

test('the view reports what all projects set themselves, and what "Automatic" means here', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = new Hono()
    app.use('*', async (c, next) => { c.set('principal' as never, { kind: 'owner' } as never); await next() })
    projectDefaultsRoutes(app, ctx)
    const view = async () => (await (await app.request('/api/claude-code/project-defaults')).json()) as { own: { model: string; workspace: string }; automaticWorkspace: string }
    assert.deepEqual((await view()).own, { model: '', workspace: '' })
    saveConfig(ctx, { ...config(ctx), interactive: false })
    assert.equal((await view()).automaticWorkspace, 'current')
    saveConfig(ctx, { ...config(ctx), interactive: true, workspace: 'current' })
    const v = await view()
    assert.equal(v.automaticWorkspace, 'new')
    assert.equal(v.own.workspace, 'current')
  } finally { cleanup() }
})
