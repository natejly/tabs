import { expect, test, shownChat, SHOWN_CHAT } from '../fixtures'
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
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 01')
    await page.keyboard.press('Enter')
    const meta = page.locator(`${SHOWN_CHAT} .composer-meta`)
    await expect(meta).toBeVisible()
    const modelChip = meta.getByRole('button', { name: /^Model:/ })

    // Nothing picked: the chips show the Bot's own model and the global effort.
    const start = await prefs()
    expect(start.model).toBeUndefined(); expect(start.effort).toBeUndefined()
    await expect(modelChip).toHaveAttribute('data-effort', start.botEffort) // effort rides inside the model chip
    expect(await page.locator(`${SHOWN_CHAT} .composer`).locator('.composer-meta').count()).toBe(1) // the chips live inside the composer card, not under it
    expect(await modelChip.evaluate((el) => el.getBoundingClientRect().height)).toBe(28)

    // Pick a model: searchable, grouped by route, the Bot's model carries the default mark.
    await expect(modelChip).toBeEnabled() // the provider list has loaded
    await page.keyboard.press('ControlOrMeta+Shift+l') // the picker shortcut
    const pop = page.getByRole('dialog', { name: 'Choose a model' })
    await expect(pop).toBeVisible()
    await expect(pop.locator('.mp-opt .mp-def')).toHaveCount(1) // "Default" on the Bot's model only
    await expect(pop.getByRole('radiogroup', { name: 'Thinking effort' })).toBeVisible()
    await pop.getByRole('combobox', { name: 'Search models' }).fill('haiku')
    await pop.getByRole('option', { name: /Haiku/ }).first().click()
    await expect.poll(async () => (await prefs()).model).toBe('anthropic:claude-haiku-5-5')
    await expect(modelChip).toContainText('Haiku')

    // Pick an effort different from the default.
    const next = start.botEffort === 'low' ? 'High' : 'Low'
    await modelChip.click()
    await pop.getByRole('radio', { name: new RegExp(`^${next}`) }).click()
    await expect.poll(async () => (await prefs()).effort).toBe(next.toLowerCase())
    await page.keyboard.press('Escape')
    await expect(modelChip).toHaveAttribute('data-effort', next.toLowerCase())

    // Send: the exact request the server built carries both.
    const text = `chip check ${Date.now()}`
    await shownChat(page).box.fill(text)
    await shownChat(page).box.press('Enter')
    const req = await lastRequest(text)
    expect(req.model).toBe('anthropic:claude-haiku-5-5')
    expect(req.effort).toBe(next.toLowerCase())
    await expect.poll(async () => (((await get('/api/agents')) as { id: string; model?: string }[]).find((b) => b.id === bot.id)?.model ?? '')).not.toContain('haiku') // the Bot itself kept its model

    // Reload: both picks are still there.
    await page.reload()
    await page.locator('.rail').waitFor()
    await expect(page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:.*Haiku/ })).toBeVisible()
    await expect(page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ })).toHaveAttribute('data-effort', next.toLowerCase())

    // A model without reasoning effort hides the chip.
    await page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ }).click()
    await pop.getByRole('combobox', { name: 'Search models' }).fill('openai fake model 1,')
    await pop.getByRole('option').first().click()
    await expect.poll(async () => (await prefs()).model).toBe('openai:fake-model-01')
    await expect(page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ })).not.toHaveAttribute('data-effort', /.+/)
    await page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ }).click()
    await expect(pop.getByRole('radiogroup', { name: 'Thinking effort' })).toHaveCount(0) // no effort column for this model
    await page.keyboard.press('Escape')

    // Back to a model with effort, then look at it.
    await page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ }).click()
    await pop.getByRole('combobox', { name: 'Search models' }).fill('sonnet')
    await pop.getByRole('option', { name: /Sonnet/ }).first().click()
    await expect(page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ })).toHaveAttribute('data-effort', /.+/)
    mkdirSync(SHOTS, { recursive: true })
    await page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ }).click()
    await expect(pop).toBeVisible()
    await pop.getByRole('button', { name: /Add to favorites: Haiku/ }).click({ force: true })
    await expect(pop.getByRole('group', { name: 'Favorites' })).toBeVisible()
    await expect(pop.getByRole('option', { name: /Haiku/ })).toHaveCount(1) // a starred model is listed once, under Favorites
    const foot = await pop.locator('.mp-foot').boundingBox(); const col = await pop.locator('.mp-effort-col').boundingBox(); const card = await pop.boundingBox()
    expect(foot!.x + foot!.width).toBeGreaterThanOrEqual(col!.x + col!.width - 1) // the footer spans the effort column too
    expect(foot!.x).toBeLessThanOrEqual(card!.x + 1)
    await page.screenshot({ path: join(SHOTS, `${testInfo.project.name}-picker.png`) })
    await page.keyboard.press('Escape')
    await page.locator(`${SHOWN_CHAT} .composer`).screenshot({ path: join(SHOTS, `${testInfo.project.name}-chips.png`) })

    // Reset to Bot default clears both.
    await page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ }).click()
    await pop.getByRole('button', { name: 'Reset to Bot default' }).click()
    await expect(pop).toHaveCount(0)
    await expect.poll(async () => { const p = await prefs(); return [p.model, p.effort] }).toEqual([undefined, undefined])
    const again = `after reset ${Date.now()}`
    await shownChat(page).box.fill(again)
    await shownChat(page).box.press('Enter')
    const back = await lastRequest(again)
    expect(back.model).not.toContain('haiku')
    expect(back.effort).toBe(start.botEffort)
  } finally { await clear() }
})

test('narrow composer: the effort word hides, the permissions text stays and opens its menu', async ({ page, env }, testInfo) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const meta = page.locator(`${SHOWN_CHAT} .composer-meta`)
  await expect(meta).toBeVisible()
  const wide = await meta.getByRole('button', { name: /^Mode:/ }).locator('.mode-text').isVisible()
  expect(wide).toBe(true)
  const size = async (w: number) => { await env.app.evaluate(({ BrowserWindow }, [cw]) => { const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!; win.setMinimumSize(300, 300); win.setContentSize(cw!, 700) }, [w]); await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w) }
  await size(380)
  await expect(meta.locator('.mp-effort')).toBeHidden() // the effort word gives way first
  await expect(meta.getByRole('button', { name: /^Mode:/ })).toBeVisible() // the permissions text stays (it truncates, it does not fold)
  mkdirSync(SHOTS, { recursive: true })
  await page.locator(`${SHOWN_CHAT} .composer`).screenshot({ path: join(SHOTS, `${testInfo.project.name}-narrow.png`) })
  await meta.getByRole('button', { name: /^Mode:/ }).click()
  await expect(page.getByRole('menu', { name: 'Permission mode' })).toBeVisible()
  await page.keyboard.press('Escape')
})
