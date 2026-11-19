import { expect, test } from '../fixtures'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** T3-style chip row under the chat input: model picker, effort chip, mode chip. A pick belongs to that chat, persists, and changes the next request. */
const SHOTS = join(import.meta.dirname, '../../../../../qa-shots/feat-chat-composer-t3')

test('model and effort picks reach the request, persist across reload, reset to the Bot default, and effort hides where unsupported', async ({ page, env }, testInfo) => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const get = async (p: string) => (await fetch(env.url + p, { headers: auth })).json() as Promise<any>
  const bots = (await get('/api/agents')) as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 01')!
  const prefs = () => get(`/api/agents/${bot.id}/chatprefs`)
  const lastRequest = async (needle: string) => {
    let r: any
    await expect.poll(async () => { const res = await fetch(`${env.url}/api/agents/${bot.id}/ctxpanel/request`, { headers: auth }); r = res.ok ? await res.json() : null; return JSON.stringify(r?.messages ?? []).includes(needle) }, { message: 'the request for this message was recorded' }).toBe(true)
    return r as { model: string; effort?: string }
  }
  const clear = () => fetch(`${env.url}/api/agents/${bot.id}/chatprefs`, { method: 'PUT', headers: auth, body: JSON.stringify({ model: null, effort: null }) })
  await clear()
  try {
    await page.keyboard.press('ControlOrMeta+n')
    await page.locator('.palette input').fill('Bot 01')
    await page.keyboard.press('Enter')
    const meta = page.locator('.composer-meta')
    await expect(meta).toBeVisible()
    const modelChip = meta.getByRole('button', { name: /^Model:/ })
    const effortChip = meta.getByRole('button', { name: /^Effort:/ })

    // Nothing picked: the chips show the Bot's own model and the global effort.
    const start = await prefs()
    expect(start.model).toBeUndefined(); expect(start.effort).toBeUndefined()
    await expect(effortChip).toBeVisible()
    await expect(effortChip).toHaveAttribute('data-effort', start.botEffort)

    // Pick a model: searchable, grouped by route, the Bot's model carries the default mark.
    await expect(modelChip).toBeEnabled() // the provider list has loaded
    await page.keyboard.press('ControlOrMeta+Shift+l') // the picker shortcut
    const pop = page.getByRole('dialog', { name: 'Choose a model' })
    await expect(pop).toBeVisible()
    await expect(pop.locator('.mp-pill')).toHaveCount(1) // "default" on the Bot's model only
    await pop.getByRole('combobox', { name: 'Search models' }).fill('haiku')
    await pop.getByRole('option', { name: /Haiku/ }).first().click()
    await expect.poll(async () => (await prefs()).model).toBe('anthropic:claude-haiku-5-5')
    await expect(modelChip).toContainText('Haiku')

    // Pick an effort different from the default.
    const next = start.botEffort === 'low' ? 'High' : 'Low'
    await effortChip.click()
    await page.getByRole('menuitemcheckbox', { name: new RegExp(`^${next}`) }).click()
    await expect.poll(async () => (await prefs()).effort).toBe(next.toLowerCase())
    await expect(effortChip).toHaveAttribute('data-effort', next.toLowerCase())

    // Send: the exact request the server built carries both.
    const text = `chip check ${Date.now()}`
    await page.getByLabel('Message', { exact: true }).fill(text)
    await page.getByLabel('Message', { exact: true }).press('Enter')
    const req = await lastRequest(text)
    expect(req.model).toBe('anthropic:claude-haiku-5-5')
    expect(req.effort).toBe(next.toLowerCase())
    await expect.poll(async () => (((await get('/api/agents')) as { id: string; model?: string }[]).find((b) => b.id === bot.id)?.model ?? '')).not.toContain('haiku') // the Bot itself kept its model

    // Reload: both picks are still there.
    await page.reload()
    await page.locator('.rail').waitFor()
    await expect(page.locator('.composer-meta').getByRole('button', { name: /^Model:.*Haiku/ })).toBeVisible()
    await expect(page.locator('.composer-meta').getByRole('button', { name: /^Effort:/ })).toHaveAttribute('data-effort', next.toLowerCase())

    // A model without reasoning effort hides the chip.
    await page.locator('.composer-meta').getByRole('button', { name: /^Model:/ }).click()
    await pop.getByRole('combobox', { name: 'Search models' }).fill('openai fake model 1,')
    await pop.getByRole('option').first().click()
    await expect.poll(async () => (await prefs()).model).toBe('openai:fake-model-01')
    await expect(page.locator('.composer-meta').getByRole('button', { name: /^Effort:/ })).toHaveCount(0)
    await page.getByLabel('Message', { exact: true }).fill('x')
    await expect(page.locator('.composer-meta').getByRole('button', { name: /^Effort:/ })).toHaveCount(0)
    await page.getByLabel('Message', { exact: true }).fill('')

    // Back to a model with effort, then look at it.
    await page.locator('.composer-meta').getByRole('button', { name: /^Model:/ }).click()
    await pop.getByRole('combobox', { name: 'Search models' }).fill('sonnet')
    await pop.getByRole('option', { name: /Sonnet/ }).first().click()
    await expect(page.locator('.composer-meta').getByRole('button', { name: /^Effort:/ })).toBeVisible()
    mkdirSync(SHOTS, { recursive: true })
    await page.locator('.composer-meta').getByRole('button', { name: /^Model:/ }).click()
    await expect(pop).toBeVisible()
    await page.screenshot({ path: join(SHOTS, `${testInfo.project.name}-picker.png`) })
    await page.keyboard.press('Escape')
    await page.screenshot({ path: join(SHOTS, `${testInfo.project.name}-chips.png`), clip: await page.locator('.composer-meta').evaluate((el) => { const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left - 400), y: r.top - 70, width: 800, height: r.height + 80 } }) })

    // Reset to Bot default clears both.
    await page.locator('.composer-meta').getByRole('button', { name: /^Model:/ }).click()
    await pop.getByRole('button', { name: 'Reset to Bot default' }).click()
    await expect.poll(async () => { const p = await prefs(); return [p.model, p.effort] }).toEqual([undefined, undefined])
    const again = `after reset ${Date.now()}`
    await page.getByLabel('Message', { exact: true }).fill(again)
    await page.getByLabel('Message', { exact: true }).press('Enter')
    const back = await lastRequest(again)
    expect(back.model).not.toContain('haiku')
    expect(back.effort).toBe(start.botEffort)
  } finally { await clear() }
})
