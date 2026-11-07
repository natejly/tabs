import { expect, test } from '../fixtures'

type Env = { url: string; token: string }
const api = async (env: Env, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
const bot01 = async (env: Env) => ((await api(env, 'GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id

const CHORD = process.platform === 'darwin' ? 'Meta+Shift+m' : 'Control+Shift+m'

test('#253 composer: Mod+Shift+M cycles Auto -> Plan -> Skip -> Normal -> Auto with a mode label; /skip asks to confirm', async ({ page, env }) => {
  const id = await bot01(env)
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click() // the rail is wide rows by default now, not .rail-tile
  const box = page.locator('.composer textarea')
  const composer = page.locator('form.composer, .composer').first()
  const label = page.locator('.composer .mode-label')
  const flags = async () => { const a = ((await api(env, 'GET', '/api/agents')) as any[]).find((x) => x.id === id); return [!!a.planMode, !!a.skipPermissions, !!a.autoMode] }
  await box.click()
  await expect(label).toHaveText('Auto') // new chats start in Auto
  expect(await flags()).toEqual([false, false, true])

  await box.press(CHORD)
  await expect(label).toHaveText('Plan')
  await expect(composer).toHaveClass(/mode-plan/)
  expect(await flags()).toEqual([true, false, false])

  await box.press(CHORD) // Plan -> Skip: asks to confirm
  await page.getByRole('dialog', { name: 'Skip permissions?' }).getByRole('button', { name: 'Turn on' }).click()
  await expect(label).toHaveText('Skip permissions')
  expect(await flags()).toEqual([false, true, false])
  await box.press(CHORD)
  await expect(label).toHaveCount(0) // Normal shows no label
  expect(await flags()).toEqual([false, false, false])

  // /skip is explicit (/skip) and asks once per chat per run: accept the confirm.
  await box.fill('/skip'); await box.press('Enter')
  // The cycle above already confirmed Skip for this chat, so /skip does not ask again.
  await expect(label).toHaveText('Skip permissions')
  await expect(composer).toHaveClass(/mode-skip/)
  expect(await flags()).toEqual([false, true, false])

  await box.press(CHORD); await box.press(CHORD) // Skip -> Normal -> Auto, so later tests start clean
  await expect(label).toHaveText('Auto')
})

test('#253 composer: declining the /skip confirm leaves Plan on', async ({ page, env }) => {
  const id = await bot01(env)
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click() // the rail is wide rows by default now, not .rail-tile
  const box = page.locator('.composer textarea')
  await box.click()
  await box.press(CHORD)
  await expect(page.locator('.composer .mode-label')).toHaveText('Plan')
  await box.fill('/skip'); await box.press('Enter')
  await page.getByRole('dialog', { name: /Skip permissions/ }).getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(async () => ((await api(env, 'GET', '/api/agents')) as any[]).find((x) => x.id === id).skipPermissions ?? false).toBe(false)
  await expect(page.locator('.composer .mode-label')).toHaveText('Plan')
})

// The routine_create tool card needs a real model call (the fake provider only echoes), so only the run path is covered here.
test('#233 routine run-now runs a quiet routine turn; plumbing rows stay hidden without Dev mode', async ({ page, env }) => {
  const id = await bot01(env)
  const r = await api(env, 'POST', '/api/routines', { agentId: id, name: 'QA rowing log', prompt: 'log', trigger: { kind: 'cron', cron: '0 9 * * *' } })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click() // the rail is wide rows by default now, not .rail-tile
  await api(env, 'POST', `/api/routines/${r.id}/run`)
  const log = page.getByRole('log', { name: 'Conversation' })
  // Since 38ff57a0 a run is isolated and quiet: its text is not posted to the chat, only a routine_report call is. The fake provider only echoes, so the run ends 'quiet'.
  await expect.poll(async () => ((await api(env, 'GET', '/api/routines')) as any[]).find((x) => x.id === r.id)?.lastResult?.outcome, { timeout: 30_000 }).toBe('quiet')
  await expect(log).not.toContainText('A scheduled routine fired')
  await expect(log.getByText(/^Routine (fired|started) ·/)).toHaveCount(0)
})
