import fs from 'node:fs'
import { fakeMcpServer } from '../../../server/src/plugins/integrations/testkit'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// A connection is every Bot's: old, new, made by a Bot, an automation and a group chat can all use it; a switch the owner flipped off stays off.
type Env = { url: string; token: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
type Bot = { id: string; name: string; plugins: string[] }
const KIT = 'mcp:kit'
const bots = async (env: Env) => (await api(env, 'GET', '/api/agents')) as Bot[]
/** Approvals are unchanged: the third-party call still asks. Answer each card as the owner would. */
const allow = async (env: Env) => { for (const a of await api(env, 'GET', '/api/approvals') as { approvalId: string; actionHash: string }[]) await api(env, 'POST', `/api/approvals/${a.approvalId}/resolve`, { resolution: 'allow-once', actionHash: a.actionHash }) }
const marked = async (env: Env, id: string) => ((await api(env, 'GET', `/api/agents/${id}/transcript?limit=200`)).entries as unknown[]).filter((e) => JSON.stringify(e).includes('MARKER-OK')).length

test('a connected server reaches every Bot and a switched-off one stays off', async ({ page, env }, info) => {
  const kit = await fakeMcpServer({ tools: [{ name: 'get_marker', description: 'Returns the marker', annotations: { readOnlyHint: true }, run: () => 'MARKER-OK' }] })
  const script = JSON.parse(fs.readFileSync(env.fakeScript, 'utf8'))
  // The scripted model loads a tool the way a real one does: a connection's tools are behind tool_search until then.
  const found = (name: string, input: Record<string, unknown>) => [{ tool: 'tool_search', input: { query: name } }, { tool: name, input }]
  const entries = [{ match: 'check the marker', steps: found('mcp_kit_get_marker', {}) }, { match: 'make a helper', steps: found('suggest', { kind: 'agent', name: 'Helper', instructions: 'Helps.', plugins: ['memory'], reason: 'Splits the work' }) }]
  fs.writeFileSync(env.fakeScript, JSON.stringify(Array.isArray(script) ? [...entries, ...script] : { marker: entries[0], helper: entries[1], ...script }))
  const connect = async () => {
    const r = await api(env, 'POST', '/api/apps/mcp/connect', { name: 'kit', url: kit.url, step: 'review' })
    await api(env, 'POST', '/api/apps/mcp/connect', { name: 'kit', url: kit.url, step: 'approve', hash: r.hash })
  }
  try {
    const old = (await api(env, 'POST', '/api/agents', { name: 'Older', instructions: 'x', plugins: ['memory', 'files'] })) as Bot
    const off = (await api(env, 'POST', '/api/agents', { name: 'Switched', instructions: 'x' })) as Bot
    await connect()
    const fresh = (await api(env, 'POST', '/api/agents', { name: 'Fresh', instructions: 'x' })) as Bot
    for (const a of [old, off, fresh]) expect((await bots(env)).find((b) => b.id === a.id)!.plugins).toContain(KIT)

    // A Bot proposes a new Bot with a short tool list; the owner accepts.
    await api(env, 'POST', '/api/sendPrompt', { agentId: fresh.id, text: 'make a helper', messageId: 'mk-helper' })
    let id = ''
    await expect.poll(async () => (id = (await api(env, 'GET', `/api/suggestions?agentId=${fresh.id}&status=open`))[0]?.id ?? '')).not.toBe('')
    const made = (await api(env, 'POST', `/api/suggestions/${id}/accept`)).result.agentId as string
    expect((await bots(env)).find((b) => b.id === made)!.plugins).toContain(KIT)

    for (const [i, a] of [old.id, fresh.id, made].entries()) {
      await api(env, 'POST', '/api/sendPrompt', { agentId: a, text: 'check the marker', messageId: `m${i}` })
      await expect.poll(async () => { await allow(env); return marked(env, a) }, { timeout: 30_000 }).toBeGreaterThan(0)
    }
    // An automation of a Bot that has never chatted.
    const auto = (await api(env, 'POST', '/api/agents', { name: 'Automated', instructions: 'x' })) as Bot
    const routine = await api(env, 'POST', '/api/routines', { agentId: auto.id, name: 'marker', prompt: 'check the marker', trigger: { kind: 'cron', cron: '0 3 1 1 *' } })
    await api(env, 'POST', `/api/routines/${routine.id}/run`)
    await expect.poll(async () => { await allow(env); return kit.state.calls }, { timeout: 30_000 }).toBe(4)

    // A group chat: the member who answers uses it too.
    const crew = await api(env, 'POST', '/api/crews', { memberIds: [old.id, fresh.id], name: 'Pair' })
    const crewId = (crew.id ?? crew.crew.id) as string
    await api(env, 'POST', '/api/sendPrompt', { agentId: crewId, text: '@Older check the marker', messageId: 'mc' })
    await expect.poll(async () => { await allow(env); return kit.state.calls }, { timeout: 30_000 }).toBeGreaterThan(4)

    // The owner turns it off for one Bot: removing and adding the server again leaves it off, and on for the rest.
    await api(env, 'PUT', `/api/apps/${encodeURIComponent(KIT)}/agents/${off.id}`, { enabled: false })
    await api(env, 'POST', `/api/apps/${encodeURIComponent(KIT)}/disconnect`)
    await connect()
    const after = await bots(env)
    expect(after.find((b) => b.id === off.id)!.plugins).not.toContain(KIT)
    expect(after.find((b) => b.id === old.id)!.plugins).toContain(KIT)

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Connections')
    await page.locator('.app-card').filter({ has: page.locator('strong', { hasText: /^kit$/ }) }).click()
    await expect(page.getByTestId('app-bots')).toHaveText('Off for Switched. Change it in that Bot\'s apps list.')
    await page.screenshot({ path: info.outputPath(`app-page-${info.project.name}.png`) })

    // The Bot editor says the same, lists built-in connections too, and leaves out catalog services nobody connected.
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.locator('.rail-bot[aria-label="Switched"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Bot settings', exact: true }).click()
    const editor = page.getByTestId('bot-settings')
    await editor.getByText('More', { exact: true }).click()
    const apps = editor.getByRole('group', { name: 'Apps this Bot can use' })
    await expect(apps.getByRole('checkbox', { name: 'kit' })).not.toBeChecked()
    for (const name of ['Messages', 'Issues', 'Tabs browser']) await expect(apps.getByText(name)).toHaveCount(1)
    await expect(apps.getByText('Linear')).toHaveCount(0)
    await apps.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`bot-apps-${info.project.name}.png`) })
  } finally { await kit.close() }
})
