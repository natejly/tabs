import { join } from 'node:path'
import { expect, SHOWN_CHAT, test } from '../fixtures'
import { shotsDir } from '../shots'

/** The plan's models come from the Claude CLI (the server's part is covered by claude-plan/models.test.ts): the picker shows the newest of each family, and the ones before under "Older models". */
const SHOTS = shotsDir('fix-latest-claude-models')
const row = (v: string, label: string, group: 'latest' | 'older') => ({ id: `claude-cli:claude-${v}`, label: `Claude ${label}`, group, pays: 'plan' })
const PLAN = {
  id: 'claude-cli', name: 'Claude plan', connected: true, source: null,
  models: [row('opus-5-6', 'Opus 5.6', 'latest'), row('fable-5-2', 'Fable 5.2', 'latest'), row('sonnet-5-6', 'Sonnet 5.6', 'latest'), row('haiku-5-5', 'Haiku 5.5', 'latest'), row('opus-5-5', 'Opus 5.5', 'older'), row('fable-5-1', 'Fable 5.1', 'older'), row('sonnet-5-5', 'Sonnet 5.5', 'older')],
}

test('the model picker offers the newest Claude models, with earlier versions folded', async ({ page }) => {
  await page.route(/\/api\/providers(\?.*)?$/, (r) => r.fulfill({ json: [PLAN] }))
  try {
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill('Bot 01')
    await page.keyboard.press('Enter')
    const chip = page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Model:/ })
    await expect(chip).toBeEnabled()
    await chip.click()
    const pop = page.getByRole('dialog', { name: 'Choose a model' })
    const names = async () => (await pop.getByRole('option').allInnerTexts()).map((t) => /(Opus|Fable|Sonnet|Haiku) [\d.]+/.exec(t)?.[0])
    await expect.poll(names).toEqual(['Opus 5.6', 'Fable 5.2', 'Sonnet 5.6', 'Haiku 5.5'])
    await page.screenshot({ path: join(SHOTS, 'picker.png') })
    await pop.getByRole('button', { name: 'Older models (3)' }).click()
    await expect.poll(names).toEqual(['Opus 5.6', 'Fable 5.2', 'Sonnet 5.6', 'Haiku 5.5', 'Opus 5.5', 'Fable 5.1', 'Sonnet 5.5'])
    await page.screenshot({ path: join(SHOTS, 'older.png') })
    await page.keyboard.press('Escape')
  } finally {
    await page.unroute(/\/api\/providers(\?.*)?$/)
    await page.reload()
    await page.locator('.rail').waitFor()
  }
})
