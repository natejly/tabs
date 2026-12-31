import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openNewTab } from '../stage'

// The top row lines up with the panes under it: the tab strip starts where the Stage does, and with no Stage the Bot's name is over the middle of the chat.
const box = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, mid: r.left + r.width / 2 } })

test('the Bot name is centred over the chat, and the tab strip starts at the Stage on either side', async ({ page, env, size }) => {
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'hidden')
  const off = async () => Math.abs((await box(page, '.top-rail [data-testid="chat-identity"]')).mid - (await box(page, '.cs-chat')).mid)
  await expect.poll(off, 'the name is centred').toBeLessThanOrEqual(1)
  // the lights and toggle reach past a narrow sidebar on a Mac (more than the Linux window buttons take)
  await page.evaluate(() => document.querySelector<HTMLElement>('.top-rail')!.style.setProperty('--tr-clear', '160px'))
  await expect.poll(off, 'centred with room kept for the lights').toBeLessThanOrEqual(1)
  await page.evaluate(() => document.querySelector<HTMLElement>('.top-rail')!.style.removeProperty('--tr-clear'))

  test.skip(size.width < 1000, 'a small window has no split')
  await openNewTab(page)
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  for (const stageSide of ['right', 'left'] as const) {
    const cur = await (await fetch(`${env.url}/api/settings`, { headers })).json()
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers, body: JSON.stringify({ ...cur, stageSide }) })
    await expect(page.locator('.top-rail')).toHaveAttribute('data-side', stageSide)
    await expect.poll(async () => Math.abs((await box(page, '.top-rail .tr-stage')).left - (await box(page, 'aside.stage')).left), `Stage on the ${stageSide}`).toBeLessThanOrEqual(1)
  }
})
