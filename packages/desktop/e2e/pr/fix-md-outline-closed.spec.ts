import { expect, test } from '../fixtures'
import { openLibraryFileFull } from '../library'

const MD = '# Plan\n\nIntro.\n\n## One\n\nText.\n\n## Two\n\nText.\n\n## Three\n\nText.\n'

test('a markdown file opens with its outline collapsed; opening it sticks across reopen', async ({ page, env }) => {
  const hdr = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const bots = (await (await fetch(env.url + '/api/agents', { headers: hdr })).json()) as { id: string; name: string }[]
  const bot = bots.find((a) => a.name === 'Bot 02')!
  const r = await fetch(env.url + '/api/files', { method: 'POST', headers: hdr, body: JSON.stringify({ agentId: bot.id, name: 'outline-default.md', text: MD }) })
  expect(r.ok).toBe(true)

  const file = await openLibraryFileFull(page, 'Bot 02', 'outline-default.md')
  const outline = file.getByRole('complementary', { name: 'Outline' })
  await expect(outline).toBeVisible() // the strip stays
  expect((await file.locator('.viewer-doc').boundingBox())!.width).toBeGreaterThan(520) // a wide pane, which used to open it
  await expect(outline.getByRole('navigation')).toHaveCount(0)
  const toggle = outline.getByRole('button', { name: 'Show outline' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')

  await toggle.click()
  await expect(outline.getByRole('navigation')).toBeVisible()
  await expect(outline.getByRole('button', { name: 'Three' })).toBeVisible()

  // close the tab and reopen in the same window: the choice holds
  await page.locator('.top-rail .bs-tab.on .bs-x').click()
  await expect(file).toHaveCount(0)
  const again = await openLibraryFileFull(page, 'Bot 02', 'outline-default.md')
  await expect(again.getByRole('complementary', { name: 'Outline' }).getByRole('navigation')).toBeVisible()
})
