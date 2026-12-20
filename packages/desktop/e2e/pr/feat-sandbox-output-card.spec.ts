import { expect, test, SHOWN_CHAT } from '../fixtures'

const SHOTS = '/Users/natejly/Desktop/personal-agent/shots/output-card'

// Seeded transcript: a python_run call and the files.delivered card the server posts for it (server side is covered by python.test.ts).
// Files are real rows so a row click can open them in the side pane.
async function seedCard(page: any, env: any, names: string[], type = 'files.delivered') {
  const api = (method: string, path: string, body?: unknown) =>
    fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<any>)
  const files = []
  for (const [i, name] of names.entries()) {
    const f = await api('POST', '/api/files', { agentId: env.throwaway, name, text: `# ${name}\n\nMade by python_run, file ${i + 1}.` })
    files.push({ id: f.id, name, size: 40 + i, kind: 'md', version: i === 0 ? 2 : 1 })
  }
  const agents = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string; currentSessionId: string }[]
  const sessionId = agents.find((a) => a.id === env.throwaway)!.currentSessionId
  const entries = [{
    seq: 1, updatedSeq: 1, entryId: 'oc1', agentId: env.throwaway, sessionId, createdAt: Date.now(),
    body: { kind: 'widget', pluginId: type === 'files.delivered' ? 'files' : 'computer', type, state: 'active', fallback: 'fallback output card', data: { files, note: 'runs/photos/' } },
  }]
  await page.addInitScript(({ id, entries }: any) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes(`/api/agents/${id}/transcript`)) return new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, { id: env.throwaway, entries })
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
}

test('python_run output card: one row per file, a row opens it in the side pane, +N more expands, keyboard reachable', async ({ page, env }, testInfo) => {
  const names = ['merged.md', 'b.md', 'c.md', 'd.md', 'e.md', 'f.md', 'g.md']
  await seedCard(page, env, names)
  const card = page.locator(`${SHOWN_CHAT} .wg-card`, { hasText: 'Delivered' })
  await expect(card).toBeVisible()
  await expect(page.getByText('fallback output card')).toHaveCount(0)
  // capped at five rows with "+2 more"; a new version carries its number
  await expect(card.locator('.wg-df')).toHaveCount(5)
  await expect(card.locator('.wg-df').first()).toContainText('v2')
  await expect(card.getByRole('button', { name: 'Open' })).toHaveCount(0) // no extra button that duplicates the row click
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-collapsed.png` })
  await card.getByRole('button', { name: '+2 more' }).click()
  await expect(card.locator('.wg-df')).toHaveCount(7)
  await expect(card.getByRole('button', { name: 'Show fewer' })).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${testInfo.project.name}-expanded.png` })

  // keyboard: the row button takes focus and Enter opens the file
  const panel = page.getByRole('group', { name: / (file|tile)$/ }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last() // the file opens as a workbench tab pane (the Bot panel's .side-panel is gone)
  await expect(panel).toHaveCount(0)
  await card.locator('.wg-df-open').nth(2).focus()
  await page.keyboard.press('Enter')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('file 3')
  await page.locator('.top-rail .bs-tab.on .bs-x').click() // the tab's ×: a tab's viewer has no Close // the viewer tab covers the chat: close it to get the card back
  await expect(panel).toHaveCount(0)
  // the secondary actions are on the row and reachable by Tab from its open button
  await card.locator('.wg-df-open').nth(1).focus()
  await page.keyboard.press('Tab')
  await expect(card.getByRole('button', { name: /Save b\.md as/ })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(card.getByRole('button', { name: /Reveal b\.md/ })).toBeFocused()
  // a row click opens too
  await card.locator('.wg-df-open').first().click()
  await expect(panel).toContainText('file 1')
})

test('an old stored computer.delivered card renders the same component', async ({ page, env }) => {
  await seedCard(page, env, ['old.md'], 'computer.delivered')
  const card = page.locator(`${SHOWN_CHAT} .wg-card`, { hasText: 'Delivered' })
  await expect(card.locator('.wg-name')).toHaveText('old.md')
  await card.locator('.wg-df-open').click()
  await expect(page.getByRole('group', { name: / (file|tile)$/ }).and(page.locator('.stage-item:not(.kept)')).filter({ has: page.locator('.viewer-head') }).last()).toContainText('file 1')
})
