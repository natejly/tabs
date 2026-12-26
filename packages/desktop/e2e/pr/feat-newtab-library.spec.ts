import type { Page } from '@playwright/test'
import { expect, test, type Env } from '../fixtures'
import { openNewTab, PANEL } from '../stage'
import { shotPath } from '../shot'

// The New tab shows the owner's Library, says "Search Google or Tabs", has no bookmarks strip, and typing finds Library items, open tabs and chats.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAGklEQVR4nGP4z8CAFWEXpKHE/z8MWCUwdQAApbs/wXwLqxcAAAAASUVORK5CYII=', 'base64')
const ntp = (page: Page) => page.getByTestId('newtab')
const box = (page: Page) => ntp(page).getByRole('combobox')
const items = (page: Page) => ntp(page).getByTestId('ntp-library-item')

async function mainBot(env: { url: string; token: string }) {
  const h = { authorization: `Bearer ${env.token}` }, json = { ...h, 'content-type': 'application/json' }
  const id = (await (await fetch(`${env.url}/api/agents`, { headers: h })).json() as { id: string; isMain?: boolean }[]).find((a) => a.isMain)!.id
  return {
    id,
    note: async (name: string, text = '# Note') => expect((await fetch(`${env.url}/api/files`, { method: 'POST', headers: json, body: JSON.stringify({ agentId: id, name, text }) })).ok).toBe(true),
    upload: async (name: string, bytes: Buffer) => { const f = new FormData(); f.set('agentId', id); f.set('file', new File([new Uint8Array(bytes)], name)); expect((await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: h, body: f })).ok).toBe(true) },
    say: async (text: string) => expect((await fetch(`${env.url}/api/sendPrompt`, { method: 'POST', headers: json, body: JSON.stringify({ agentId: id, messageId: crypto.randomUUID(), text }) })).ok).toBe(true),
  }
}
const load = async (page: Page, env: { url: string; token: string }) => {
  const b = await mainBot(env)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${b.id}"]`).click()
  await openNewTab(page)
}

test('Library on the New tab: newest six with kind and age, opens in this tab, Show all; no bookmarks strip', async ({ page, env, theme, size }) => {
  const b = await mainBot(env as Env & { url: string; token: string })
  for (let i = 0; i < 7; i++) await b.note(`zq older ${i}.md`)
  await b.upload('zq-photo.png', PNG)
  await b.note('zq newest plan with a very long name that has to be cut short somewhere.md')
  await load(page, env)
  await expect(box(page)).toHaveAttribute('placeholder', 'Search Google or Tabs')
  await expect(ntp(page).getByTestId('bookmarks-bar')).toHaveCount(0)
  expect(await ntp(page).evaluate((e) => e.firstElementChild!.className)).toBe('ntp-col') // nothing above the face and the box
  await expect(items(page)).toHaveCount(6)
  await expect(items(page).first()).toContainText('zq newest plan')
  await expect(items(page).first()).toContainText('Note · ')
  await expect(items(page).nth(1)).toContainText('Image · ')
  await expect(items(page).first()).toBeInViewport()
  await page.screenshot({ path: shotPath('feat-newtab-library', `${size.width}-${theme}.png`) })

  const tabs = page.locator('.top-rail .bs-tab'), n = await tabs.count()
  await items(page).nth(1).click()
  await expect(ntp(page)).toHaveCount(0)
  await expect(tabs).toHaveCount(n) // the New tab became the file
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText('zq-photo')

  await openNewTab(page)
  await ntp(page).getByTestId('ntp-show-all').click()
  await expect(page.locator(PANEL).getByRole('region', { name: 'Library', exact: true })).toBeVisible()
})

test('typing finds Library items by kind, open tabs and chats; arrows and Enter open one; plain words still search the web', async ({ page, env }) => {
  const b = await mainBot(env)
  await b.note('zebrafish-protocol.md')
  await b.upload('zebrafish-tank.png', PNG)
  await b.say('remember the zebrafish feeding times')
  await load(page, env)
  await items(page).filter({ hasText: 'zebrafish-tank' }).click() // an open tab that is not a web page
  await openNewTab(page)
  await box(page).fill('zebrafish')
  const drop = ntp(page).locator('.ab-drop')
  await expect(drop.getByRole('option').first()).toContainText('Search for “zebrafish”')
  await expect(drop.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await expect(drop.locator('section[aria-label="Library"]')).toContainText('Note')
  await expect(drop.locator('section[aria-label="Library"]')).toContainText('Image')
  await expect(drop.locator('section[aria-label="Open tabs"]')).toContainText('zebrafish-tank')
  await expect(drop.locator('section[aria-label="Chats"]').getByRole('option').first()).toBeVisible()
  await box(page).press('ArrowDown')
  const chosen = drop.locator('[role="option"][aria-selected="true"]')
  await expect(chosen).toContainText('zebrafish')
  const name = await chosen.locator('.ntp-text .truncate').first().innerText()
  await box(page).press('Enter')
  await expect(ntp(page)).toHaveCount(0)
  await expect(page.locator('.top-rail .bs-tab.on')).toContainText(name)

  await openNewTab(page)
  await box(page).fill('zebrafish care')
  await box(page).press('Enter')
  await expect(page.locator('.top-rail .bs-tab.on[data-kind="web"]')).toHaveCount(1)
})

test('Customize: the Library section is on by default and switches off (an old Favorites choice is dropped); an empty Library says so in one line', async ({ page, env }) => {
  // The empty state is per Bot: a Bot with nothing saved (its New tab is its own).
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('boathouse.ntp')) localStorage.removeItem(k); localStorage.setItem('boathouse.ntp', JSON.stringify({ mine: [], hidden: [], off: ['favorites'] })) })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await openNewTab(page)
  await expect(ntp(page).getByTestId('ntp-library-empty')).toBeVisible()
  await ntp(page).getByTestId('ntp-customize').click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Favorites' })).toHaveCount(0)
  const lib = page.getByRole('menuitemcheckbox', { name: 'Library' })
  await expect(lib).toHaveAttribute('aria-checked', 'true')
  await lib.click()
  await expect(ntp(page).locator('.ntp-sec[data-id="library"]')).toHaveCount(0)
})
