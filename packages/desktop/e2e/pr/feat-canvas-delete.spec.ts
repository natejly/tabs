import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { openLibraryTab } from '../library'
import { expect, test } from '../fixtures'

// A Bot finds canvas_delete with tool_search and deletes a canvas; it lands in the Library's Trash beside files, and Restore brings it back.
// The owner's Move to Trash on a canvas tile now goes to the same Trash (it used to delete for good), with Undo.
const BOT = 'Easel'
const TSX = `import { Section } from 'boathouse/canvas'
export default function Canvas() { return <Section id="s" title="Blank">nothing yet</Section> }
`
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const lib = (page: Page) => page.getByRole('region', { name: 'Library files' })
const tile = (page: Page, name: string) => lib(page).locator('.lib-card', { has: page.locator('.lib-card-name', { hasText: new RegExp(`^${esc(name)}$`) }) })
const script = (path: string, add: Record<string, unknown>) => writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), ...add }, null, 2))

test('canvas delete: Bot canvas_delete -> Trash -> Restore; owner Move to Trash with Undo and Delete key', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  script(env.fakeScript, {
    'cd-make-1': { match: 'make the blank canvas', tool: 'canvas_create', input: { title: 'Blank Canvas', tsx: TSX } },
    'cd-make-2': { match: 'make the spare canvas', tool: 'canvas_create', input: { title: 'Spare Canvas', tsx: TSX } },
  })
  const agent = await call('POST', '/api/agents', { name: BOT })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(BOT)
  await page.keyboard.press('Enter')
  const box = page.locator(`.composer textarea[placeholder^="Message ${BOT}"]`)
  const idle = () => expect.poll(async () => (await call('GET', '/api/agents')).find((b: { id: string }) => b.id === agent.id).status, { timeout: 30_000 }).toBe('idle')
  for (const [n, m] of ['make the blank canvas', 'make the spare canvas'].entries()) { // one turn each: a message sent mid-turn steers into it
    await box.fill(m)
    await box.press('Enter')
    await expect.poll(async () => (await call('GET', `/api/canvases?agentId=${agent.id}`)).length, { timeout: 30_000 }).toBe(n + 1)
    await idle()
  }
  const blank = (await call('GET', `/api/canvases?agentId=${agent.id}`)).find((c: { title: string }) => c.title === 'Blank Canvas').id as string

  // Bot path. canvas_delete is not a hot tool: the model finds it with tool_search ("delete canvas"), as a real one would.
  // Like file_delete it runs ungated (restorable from Trash), so no approval card.
  script(env.fakeScript, { 'cd-del': { match: 'delete the blank canvas', steps: [{ tool: 'tool_search', input: { query: 'delete canvas' } }, { tool: 'canvas_delete', input: { id: blank } }] } })
  await box.fill('delete the blank canvas')
  await box.press('Enter')
  await expect.poll(async () => (await call('GET', `/api/canvases?agentId=${agent.id}`)).map((c: { title: string }) => c.title), { timeout: 30_000 }).toEqual(['Spare Canvas'])

  await openLibraryTab(page, BOT)
  await expect(tile(page, 'Spare Canvas')).toBeVisible()
  await expect(tile(page, 'Blank Canvas')).toHaveCount(0)
  await lib(page).getByRole('button', { name: 'Trash', exact: true }).click()
  await expect(lib(page).getByText('Blank Canvas')).toBeVisible()
  await lib(page).getByRole('button', { name: 'Restore' }).first().click()
  await expect(lib(page).getByText('The Trash is empty.')).toBeVisible()
  await lib(page).getByRole('button', { name: 'Back to files', exact: true }).click()
  await expect(tile(page, 'Blank Canvas')).toBeVisible()
  expect((await call('GET', `/api/canvases/${blank}`)).html).toBe(TSX)

  // Owner path: the menu's Move to Trash (no confirm, Undo in the toast), then the Delete key on a focused tile.
  await tile(page, 'Spare Canvas').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to Trash' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(tile(page, 'Spare Canvas')).toHaveCount(0)
  await page.locator('[data-sileo-button]', { hasText: 'Undo' }).last().click()
  await expect(tile(page, 'Spare Canvas')).toBeVisible()
  await tile(page, 'Blank Canvas').locator('[data-lib-key]').focus()
  await page.keyboard.press('Delete')
  await expect(tile(page, 'Blank Canvas')).toHaveCount(0)
  const trash = (await call('GET', `/api/files/trash?agentId=${agent.id}`)) as { tid: string; kind: string }[]
  expect(trash.map((t) => [t.tid, t.kind])).toEqual([[blank, 'canvas']])
  await call('DELETE', `/api/agents/${agent.id}`) // leave no Bot behind for later specs
})
