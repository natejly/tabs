import { expect, test } from '../fixtures'

type Env = { url: string; token: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const bot01 = async (env: Env) => ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id

const CHORD = process.platform === 'darwin' ? 'Meta+Shift+m' : 'Control+Shift+m'

// The routine_create tool card needs a real model call (the fake provider only echoes), so only the run path is covered here.
test('#233 routine run-now runs a quiet routine turn; plumbing rows stay hidden without Dev mode', async ({ page, env }) => {
  const id = await bot01(env)
  const r = await api(env, 'POST', '/api/routines', { agentId: id, name: 'QA rowing log', prompt: 'log', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click() // the rail is wide rows by default now, not .rail-tile
  await api(env, 'POST', `/api/routines/${r.id}/run`)
  const log = page.getByRole('log', { name: 'Conversation' })
  // Since cde46328 a run is isolated and quiet: its text is not posted to the chat, only a routine_report call is. The fake provider only echoes, so the run ends 'quiet'.
  await expect.poll(async () => ((await api(env, 'GET', '/api/routines')) as any[]).find((x) => x.id === r.id)?.lastResult?.outcome, { timeout: 30_000 }).toBe('quiet')
  await expect(log).not.toContainText('A scheduled routine fired')
  await expect(log.getByText(/^Routine (fired|started) ·/)).toHaveCount(0)
})
