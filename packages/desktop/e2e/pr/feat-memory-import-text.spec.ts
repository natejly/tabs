import { test, expect } from '../fixtures'
import { openBotEditor } from '../settingsNav'

type Line = { text: string; source?: string; scope: string }

test('import from another assistant: copy the prompt, paste the answer, untick, save; nothing is stored before that', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: '413' }) // the over-long paste below
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string; kind: string }[]
  const bot = bots.find((a) => a.name === 'Bot 01' && a.kind === 'bot')!
  const tag = `${info.project.name}-${Date.now()}` // projects may share a server
  const list = async () => await (await fetch(`${env.url}/api/memories?agentId=${bot.id}`, { headers: h })).json() as Line[]
  expect((await fetch(`${env.url}/api/memories`, { method: 'POST', headers: h, body: JSON.stringify({ agentId: bot.id, text: `Has two cats ${tag}` }) })).status).toBe(201)

  await openBotEditor(page, bot.id, 'Memory')
  await page.getByTestId('bot-settings').getByRole('button', { name: 'Import from another assistant…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Import from another assistant' })
  const review = dialog.getByRole('button', { name: 'Review' })
  await expect(review).toBeDisabled()

  await page.evaluate(() => { navigator.clipboard.writeText = async (x: string) => { (window as unknown as { __copied: string }).__copied = x } }) // never the machine's own clipboard
  await dialog.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __copied: string }).__copied)).toBe(await dialog.getByLabel('Copy this prompt into the other assistant').inputValue())
  await page.screenshot({ path: info.outputPath('paste.png') })

  const paste = dialog.getByLabel('Paste its answer')
  await paste.fill('---\n# About you\n')
  await review.click()
  await expect(dialog.getByText('No memories found in that text.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Back' }).click()

  await paste.fill('x'.repeat(100_001))
  await review.click()
  await expect(dialog.getByRole('alert')).toContainText('over 100,000 characters')

  await paste.fill(['Here is what I remember.', '```', `- <b>Plays</b> the cello ${tag}`, `- Has two cats ${tag}`, `- Likes long walks ${tag}`, '- Card 4111 1111 1111 1111', '```'].join('\n'))
  await review.click()
  const box = (name: string | RegExp) => dialog.getByRole('checkbox', { name })
  await expect(box(/<b>Plays<\/b> the cello/)).toBeChecked() // drawn as text, not as markup
  await expect(box(/Has two cats/)).toBeDisabled()
  await expect(dialog.getByText('Already saved')).toBeVisible()
  await expect(box(/Card 4111/)).toBeDisabled()
  await expect(box(/Here is what I remember/)).not.toBeChecked()
  await box(/Likes long walks/).uncheck()
  await page.screenshot({ path: info.outputPath('review.png') })
  expect((await list()).filter((l) => l.text.includes(tag))).toHaveLength(1)

  // A press outside closes the dialog without saving and without losing the paste.
  await page.mouse.click(4, 4)
  await expect(dialog).toHaveCount(0)
  expect((await list()).filter((l) => l.text.includes(tag))).toHaveLength(1)
  await page.getByTestId('bot-settings').getByRole('button', { name: 'Import from another assistant…' }).click()
  await review.click()
  await box(/Likes long walks/).uncheck()

  await dialog.getByRole('button', { name: 'Save 1 memory' }).click()
  await expect(dialog).toHaveCount(0)
  const row = page.getByTestId('bot-settings').getByRole('listitem').filter({ hasText: `the cello ${tag}` })
  await expect(row).toContainText('another assistant')
  expect((await list()).filter((l) => l.text.includes(tag)).map((l) => [l.text, l.source])).toEqual([[`Has two cats ${tag}`, 'owner'], [`<b>Plays</b> the cello ${tag}`, 'another assistant']])
})
