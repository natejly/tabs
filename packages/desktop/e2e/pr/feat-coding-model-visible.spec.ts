import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSessions, setLayout } from '../stage'
import { stub } from '../codeSessionStub'

// The coding chip names the model the session runs (an Opus 5.6 session reads "Opus 5.6") and its label carries the exact id.
const SHOTS = process.env.BH_SHOTS ?? '/tmp/feat-coding-model-visible'

test('chip shows the live model, its label carries the id', async ({ page, env, size }, info) => {
  test.skip(size.width < 1000, 'the sessions panel sits under the chat at this width; the chip is the same')
  test.setTimeout(120_000)
  info.annotations.push({ type: 'allow-console-error', description: 'status of 404' })
  mkdirSync(SHOTS, { recursive: true })
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  await stub(page, env.throwaway, agents.find((a) => a.id === env.throwaway)!.currentSessionId)
  await page.addInitScript(() => { // the session reports a model the stub's list does not know
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const r = await orig(input, init)
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === '/api/claude-code/sessions/s1' || u.pathname === '/api/claude-code/sessions') {
        const d = await r.clone().json()
        const fix = (s: object) => ({ ...s, model: 'claude-opus-5-6' })
        return new Response(JSON.stringify(Array.isArray(d) ? d.map(fix) : fix(d)), { headers: { 'content-type': 'application/json' } })
      }
      return r
    }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openSessions(page)
  await page.getByTestId('sessions-panel').locator('[data-session="s1"]').click()
  const tab = page.getByTestId('code-session')
  await expect(tab).toBeVisible()
  await setLayout(page, 'full')
  const chip = tab.getByTestId('ct-model')
  await expect(chip).toContainText('Opus 5.6')
  await expect(chip).toHaveAttribute('aria-label', /claude-opus-5-6/)
  await page.screenshot({ path: `${SHOTS}/chip-${size.width}.png` })
})
