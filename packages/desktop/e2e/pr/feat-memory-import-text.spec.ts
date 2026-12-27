import { test, expect } from '../fixtures'
import { openBotEditor } from '../settingsNav'

type Line = { text: string; source?: string; scope: string }
/** Projects may share a server. Base 36: one 13-digit timestamp in ten passes the card number check, and memory refuses it. */
const tagOf = (project: string) => `${project}-${Date.now().toString(36)}`

test('import from another assistant: copy the prompt, paste the answer, untick, save; nothing is stored before that', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: '413' }) // the over-long paste below
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string; kind: string }[]
  const bot = bots.find((a) => a.name === 'Bot 01' && a.kind === 'bot')!
  const tag = tagOf(info.project.name)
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

  await paste.fill(['Here is what I remember.', '```', `- <b>Plays</b> the cello ${tag}`, `- Has two cats ${tag}`, `- Likes long walks ${tag}`, '- Card 4111 1111 1111 1111', '- Languages:', '  - C', '```'].join('\n'))
  await review.click()
  const box = (name: string | RegExp) => dialog.getByRole('checkbox', { name })
  await expect(box(/<b>Plays<\/b> the cello/)).toBeChecked() // drawn as text, not as markup
  await expect(box(/Has two cats/)).toBeDisabled()
  await expect(dialog.getByText('Already saved')).toBeVisible()
  await expect(box(/Card 4111/)).toBeDisabled()
  await expect(box(/Here is what I remember/)).not.toBeChecked()
  await expect(box(/^Languages: C$/)).toBeChecked() // one character long, and not lost
  await expect(dialog.getByText('it stops adding to shared memory in that chat until you start fresh')).toBeVisible()
  await box(/Likes long walks/).uncheck()
  await box(/^Languages: C$/).uncheck()
  await page.screenshot({ path: info.outputPath('review.png') })
  expect((await list()).filter((l) => l.text.includes(tag))).toHaveLength(1)

  // A press outside closes the dialog without saving and without losing the paste.
  await page.mouse.click(4, 4)
  await expect(dialog).toHaveCount(0)
  expect((await list()).filter((l) => l.text.includes(tag))).toHaveLength(1)
  await page.getByTestId('bot-settings').getByRole('button', { name: 'Import from another assistant…' }).click()
  await review.click()
  await box(/Likes long walks/).uncheck()
  await box(/^Languages: C$/).uncheck()

  await dialog.getByRole('button', { name: 'Save 1 memory' }).click()
  await expect(dialog).toHaveCount(0)
  const row = page.getByTestId('bot-settings').getByRole('listitem').filter({ hasText: `the cello ${tag}` })
  await expect(row).toContainText('another assistant')
  expect((await list()).filter((l) => l.text.includes(tag)).map((l) => [l.text, l.source])).toEqual([[`Has two cats ${tag}`, 'owner'], [`<b>Plays</b> the cello ${tag}`, 'another assistant']])
})

test('a paste of more than 200 memories comes up in parts, and a line passed on does not come back', async ({ page, env }, info) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string; kind: string }[]
  const bot = bots.find((a) => a.name === 'Bot 02' && a.kind === 'bot')!
  const tag = tagOf(info.project.name)
  const saved = async () => (await (await fetch(`${env.url}/api/memories?agentId=${bot.id}`, { headers: h })).json() as Line[]).map((l) => l.text).filter((x) => x.includes(tag))

  await openBotEditor(page, bot.id, 'Memory')
  await page.getByTestId('bot-settings').getByRole('button', { name: 'Import from another assistant…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Import from another assistant' })
  const list = dialog.getByRole('list', { name: 'Memories to import' })
  await dialog.getByLabel('Paste its answer').fill(Array.from({ length: 405 }, (_, i) => `- Fact ${i} ${tag}`).join('\n'))
  await dialog.getByRole('button', { name: 'Review' }).click()
  await expect(list.getByRole('listitem')).toHaveCount(200)
  await expect(dialog.getByText('205 more did not fit. They come up next.')).toBeVisible()

  // Keep only two of the first part.
  await dialog.getByRole('checkbox', { name: 'Select all' }).uncheck()
  await expect(dialog.getByRole('button', { name: 'Skip these' })).toBeEnabled()
  await dialog.getByRole('checkbox', { name: `Fact 3 ${tag}` }).check()
  await dialog.getByRole('checkbox', { name: `Fact 199 ${tag}` }).check()
  await dialog.getByRole('button', { name: 'Save 2 memories' }).click()
  await expect(list.getByRole('listitem').first()).toHaveText(`Fact 200 ${tag}`)
  await expect(list.getByRole('listitem').first()).toBeInViewport()
  await expect(list.getByRole('listitem')).toHaveCount(200)
  expect(await saved()).toEqual([`Fact 3 ${tag}`, `Fact 199 ${tag}`])
  await page.screenshot({ path: info.outputPath('part2.png') })

  // Closing keeps the place; nothing of the second part is wanted.
  await dialog.getByRole('button', { name: 'Back' }).click()
  await expect(dialog.getByText('Review carries on where you left off.')).toBeVisible()
  await page.screenshot({ path: info.outputPath('carry-on.png') })
  await dialog.getByRole('button', { name: 'Review' }).click()
  await expect(list.getByRole('listitem').first()).toHaveText(`Fact 200 ${tag}`)
  await dialog.getByRole('checkbox', { name: 'Select all' }).uncheck()
  await dialog.getByRole('button', { name: 'Skip these' }).click()

  await expect(list.getByRole('listitem')).toHaveText([400, 401, 402, 403, 404].map((i) => `Fact ${i} ${tag}`))
  await dialog.getByRole('button', { name: 'Save 5 memories' }).click()
  await expect(dialog).toHaveCount(0)
  expect(await saved()).toEqual([3, 199, 400, 401, 402, 403, 404].map((i) => `Fact ${i} ${tag}`))
})

test('a second press on Review, Skip these or Save does not save the list it has just brought up', async ({ page, env }, info) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; name: string; kind: string }[]
  const bot = bots.find((a) => a.name === 'Bot 02' && a.kind === 'bot')!
  const tag = tagOf(info.project.name)
  const saved = async () => (await (await fetch(`${env.url}/api/memories?agentId=${bot.id}`, { headers: h })).json() as Line[]).map((l) => l.text).filter((x) => x.includes(tag))

  await openBotEditor(page, bot.id, 'Memory')
  await page.getByTestId('bot-settings').getByRole('button', { name: 'Import from another assistant…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Import from another assistant' })
  const list = dialog.getByRole('list', { name: 'Memories to import' })
  await dialog.getByLabel('Paste its answer').fill(Array.from({ length: 605 }, (_, i) => `- Fact ${i} ${tag}`).join('\n'))

  /** Presses the main button, and presses what it became as soon as the next list is drawn and the button is not busy: a double click at its worst moment, on any machine. */
  const pressTwice = (first: string) => dialog.evaluate(async (el, first) => {
    const main = () => el.querySelector<HTMLButtonElement>('.ui-dialog-foot .ui-btn.primary')!
    const drawn = new Promise<void>((done) => {
      const o = new MutationObserver(() => { if (el.querySelector('li')?.textContent === first && !main().hasAttribute('aria-busy')) { o.disconnect(); done() } })
      o.observe(el, { subtree: true, childList: true, characterData: true, attributes: true })
    })
    main().click()
    await drawn
    main().click()
  }, first)
  /** The list is still up with nothing more saved, the button works again, and Enter does not press it: the focus is on the line above the list. */
  const held = async (first: string, before: string[]) => {
    const save = dialog.getByRole('button', { name: 'Save 200 memories' })
    await expect(save).toBeEnabled()
    await expect(list.getByRole('listitem').first()).toHaveText(first)
    expect(await saved()).toEqual(before)
    await expect(dialog.getByRole('status')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(save).toBeEnabled()
    await expect(list.getByRole('listitem').first()).toHaveText(first)
    expect(await saved()).toEqual(before)
  }

  await pressTwice(`Fact 0 ${tag}`) // Review
  await held(`Fact 0 ${tag}`, [])

  await dialog.getByRole('checkbox', { name: 'Select all' }).uncheck()
  await pressTwice(`Fact 200 ${tag}`) // Skip these
  await held(`Fact 200 ${tag}`, [])

  await dialog.getByRole('checkbox', { name: 'Select all' }).uncheck()
  await dialog.getByRole('checkbox', { name: `Fact 201 ${tag}` }).check()
  await pressTwice(`Fact 400 ${tag}`) // Save 1 memory
  await held(`Fact 400 ${tag}`, [`Fact 201 ${tag}`])
})
