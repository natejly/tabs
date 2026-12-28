import { expect, test } from '../fixtures'
import { stub } from '../codeSessionStub'
import { openSessions } from '../stage'

// Each time one of these places measures itself again it makes a new ResizeObserver, so their number says how often it was drawn for nothing.
test('the session list and a session tab stay still while nothing happens, and still follow their width', async ({ page, env }, info) => {
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' }) // routes the stub leaves out
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.addInitScript(() => {
    const w = window as unknown as { __observers: number }, Real = window.ResizeObserver
    w.__observers = 0
    window.ResizeObserver = class extends Real { constructor(cb: ResizeObserverCallback) { super(cb); w.__observers++ } }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  const made = () => page.evaluate(() => (window as unknown as { __observers: number }).__observers)
  const inTwoSeconds = async () => { const before = await made(); await page.waitForTimeout(2000); return (await made()) - before }

  await openSessions(page)
  const list = page.getByTestId('sessions-panel')
  await expect(list.locator('[data-session="s1"]')).toBeVisible()
  await expect.poll(inTwoSeconds, { timeout: 20_000 }).toBeLessThan(5) // it was 240

  const wide = (on: boolean) => on ? expect(list).toHaveAttribute('data-wide', '') : expect(list).not.toHaveAttribute('data-wide')
  const now = (await list.getAttribute('data-wide')) !== null
  const put = (px: string) => list.evaluate((n, px) => { n.style.width = px; n.style.flex = px ? 'none' : ''; n.style.maxWidth = px ? 'none' : '' }, px)
  await put('1200px'); await wide(true)
  await put('700px'); await wide(false)
  await put(''); await wide(now)

  await list.locator('[data-session="s1"]').dispatchEvent('click') // in a small window the chat can lie over the row
  await expect(page.getByTestId('ct-composer')).toBeVisible()
  await expect.poll(inTwoSeconds, { timeout: 20_000 }).toBeLessThan(5)
})
