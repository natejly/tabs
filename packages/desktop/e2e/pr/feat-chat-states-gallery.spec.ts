import { mkdirSync } from 'node:fs'
import { test, expect } from '../fixtures'

// The dev `#chat-states` gallery: every chat state from fixtures through the real components. Writes one PNG per state (no pixel baselines yet).
const SHOTS = process.env.CHAT_STATES_SHOTS ?? '/Users/natejly/Desktop/personal-agent/qa-shots/chat-states'

test('chat states gallery renders every state without errors and screenshots each one', async ({ page }, info) => {
  test.skip(!['large-dark', 'small-light'].includes(info.project.name), 'screenshots only at large-dark and small-light')
  const errors: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.evaluate(() => { location.hash = '#chat-states' })
  await page.reload()
  await expect(page.locator('#chat-states')).toBeVisible()
  mkdirSync(SHOTS, { recursive: true })

  const sections = page.locator('main > section[data-state]') // not the plan dock's own section[data-state]
  const n = await sections.count()
  expect(n).toBeGreaterThanOrEqual(29)
  for (let i = 0; i < n; i++) {
    const s = sections.nth(i)
    const id = (await s.getAttribute('data-state'))!
    await s.scrollIntoViewIfNeeded()
    expect(errors, `${id}: console errors before it`).toEqual([])
    if (id === 'dock-done') await s.getByRole('button', { name: 'Replay' }).click() // the "Done" line hides after 4 s: replay it right before it is read, however long the run took to get here
    // aria-labelledby points at a visible, non-empty heading
    const heading = s.locator('h2')
    await expect(heading, id).toBeVisible()
    expect(((await heading.textContent()) ?? '').trim().length, id).toBeGreaterThan(0)
    expect(await s.getAttribute('aria-labelledby'), id).toBe(await heading.getAttribute('id'))
    // rendered something beyond its heading, and nothing fell into an error boundary
    await expect(s.locator('h2 ~ *').first(), id).toBeVisible()
    await expect(s.getByText(/could not be shown|Something went wrong/i), id).toHaveCount(0)
    // every button has an accessible name
    const unnamed = await s.locator('button').evaluateAll((bs) => bs.filter((b) => !(b.getAttribute('aria-label') || b.textContent?.trim() || b.getAttribute('title'))).length)
    expect(unnamed, `${id}: buttons without a name`).toBe(0)
    if (id === 'dock-done') await expect(s.locator('.sp-dock')).toHaveAttribute('data-state', 'done')
    await s.screenshot({ path: `${SHOTS}/${info.project.name}-${id}.png` })
  }
  expect(errors).toEqual([])

  await page.evaluate(() => { location.hash = '' }) // the window is shared with later specs
  await page.reload()
})
