import { expect, test } from '../fixtures'
import { openBotEditor } from '../settingsNav'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// Round-4 friction fixes: toasts, Library folder and note, Memory share reset and cap, routine edit, waiting list.
const SHOTS = process.env.R4_SHOTS
type Env = Parameters<Parameters<typeof test>[2]>[0]['env']
const api = (env: Env) => async (method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const bots = async (env: Env) => (await api(env)('GET', '/api/agents') as { id: string; name: string }[])
const shot = async (page: import('@playwright/test').Page, name: string, theme: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` }) } }

test('Library: New folder keeps its dialog and text on a bad name; a long name truncates; New note opens beside the grid with the caret in it', async ({ page, env, theme }) => {
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  const nav = page.getByRole('navigation', { name: 'Library' })
  await nav.locator('.lib-row', { has: page.locator('span.truncate', { hasText: /^Bot 01$/ }) }).click()
  await page.getByRole('button', { name: 'New folder' }).first().click()
  const dlg = page.getByRole('dialog', { name: 'New folder' })
  const input = dlg.getByLabel('New folder name')
  await expect(input).toHaveAttribute('placeholder', /a\/b makes nested folders/)
  await input.fill('a//b')
  await expect(dlg.getByRole('alert')).toContainText('cannot be empty')
  await expect(dlg.getByRole('button', { name: 'Create' })).toBeDisabled()
  await expect(input).toHaveValue('a//b') // the typed name stays
  await input.fill('x'.repeat(101))
  await expect(dlg.getByRole('alert')).toContainText('100 characters')
  await shot(page, 'r4-folder-error', theme)
  const long = 'Long folder ' + 'y'.repeat(80)
  await input.fill(long)
  await dlg.getByRole('button', { name: 'Create' }).click()
  await expect(dlg).toHaveCount(0) // closed only after the request succeeded
  const card = page.locator('.lib-folder', { hasText: 'Long folder' })
  await expect(card).toBeVisible()
  expect(await card.locator('.lib-card-name').evaluate((e) => getComputedStyle(e).textOverflow)).toBe('ellipsis')
  expect((await card.boundingBox())!.height).toBeLessThan(110) // one line, not a ten-line card

  await page.getByRole('button', { name: 'New folder' }).first().click()
  await dlg.getByLabel('New folder name').fill('r4 outer/r4 inner')
  await dlg.getByRole('button', { name: 'Create' }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.locator('.lib-folder', { hasText: 'r4 outer/r4 inner' })).toBeVisible() // nested path made

  await page.getByRole('button', { name: 'New note' }).first().click()
  const pane = page.getByRole('complementary', { name: 'New note' })
  await expect(pane).toBeVisible()
  await expect(page.getByRole('main', { name: 'Library' })).toBeVisible() // the Library stays
  await expect.poll(() => page.evaluate(() => { const a = document.activeElement; return !!a?.closest('.lib-note') && (a.tagName === 'TEXTAREA' || (a as HTMLElement).isContentEditable) })).toBe(true) // typing goes into the note, not the chat
  await shot(page, 'r4-new-note', theme)
})

test('Memory: Share with every Bot resets after an add; Edit has a live count and a plain message over 280', async ({ page, env, theme }) => {
  const [bot1] = (await bots(env)).filter((b) => b.name === 'Bot 01')
  await openBotEditor(page, bot1!.id, 'Memory')
  const add = page.getByLabel('Add a memory')
  const share = page.getByRole('checkbox', { name: 'Share with every Bot' })
  await add.fill('r4 note one')
  await share.check()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByText('r4 note one')).toBeVisible()
  await expect(share).not.toBeChecked() // never silently shared
  await add.fill('r4 note two')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const shared = page.locator('[data-setting="memory.shared"]')
  await expect(shared).toContainText('r4 note one')
  await expect(shared).not.toContainText('r4 note two')

  await page.getByRole('button', { name: 'Edit r4 note two' }).click()
  const edit = page.getByRole('textbox', { name: /^Edit memory/ })
  await expect(edit).toHaveAttribute('maxlength', '280')
  await edit.fill('é'.repeat(200)) // 400 bytes: the server counts bytes
  await expect(page.getByRole('alert').filter({ hasText: 'too many' })).toContainText('shorten it to save')
  await expect(page.locator('.memory-row').getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await shot(page, 'r4-memory-edit', theme)
  await edit.fill('r4 note two, shorter')
  await expect(page.getByText('/ 280')).toBeVisible()
  await page.locator('.memory-row').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('r4 note two, shorter')).toBeVisible()
})

test('Routines: a one-off can have its time edited, and Edit from the detail puts focus in the form', async ({ page, env, theme }) => {
  const call = api(env)
  const [bot1] = (await bots(env)).filter((b) => b.name === 'Bot 01')
  const at = Date.now() + 5 * 3_600_000
  const r = await call('POST', '/api/routines', { agentId: bot1!.id, name: 'R4 once thing', prompt: 'Say hi', trigger: { kind: 'once', at } })
  await page.reload() // the list loads on start: do not race the event stream
  await page.locator('.rail').waitFor()
  await openBotEditor(page, bot1!.id, 'Routines')
  await page.getByRole('button', { name: 'R4 once thing', exact: true }).click()
  const detail = page.getByRole('dialog', { name: 'R4 once thing' })
  await expect(detail.getByRole('button', { name: 'Delete' })).not.toBeFocused() // never opens on the red button
  await expect(detail.getByRole('button', { name: 'Run now' })).toBeFocused()
  await shot(page, 'r4-routine-detail', theme)
  await detail.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(page.getByLabel('Routine name')).toBeFocused()
  const when = page.getByLabel('Date and time')
  const next = new Date(at + 2 * 3_600_000)
  const local = new Date(next.getTime() - next.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  await when.fill(local)
  await shot(page, 'r4-routine-edit-once', theme)
  await page.locator('.routine-item').getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await call('GET', '/api/routines')).find((x: { id: string }) => x.id === r.id).trigger.at).toBe(new Date(local).getTime())
})

test('Add routine: Save says why it is disabled and an over-long prompt reads in plain words', async ({ page, env, theme }) => {
  const [bot1] = (await bots(env)).filter((b) => b.name === 'Bot 01')
  await openBotEditor(page, bot1!.id, 'Routines')
  await page.getByRole('button', { name: 'Add routine' }).click()
  const dlg = page.getByRole('dialog', { name: 'Add routine' })
  await expect(dlg.getByRole('button', { name: 'Save' })).toBeDisabled()
  await expect(dlg).toContainText('Add a name to save.')
  await dlg.getByLabel('Name').fill('Long one')
  await expect(dlg).toContainText('Say what the Bot should do to save.')
  await dlg.getByLabel('What should the Bot do?').fill('z'.repeat(20_050))
  await expect(dlg.getByRole('alert').filter({ hasText: 'over the 20,000 limit' })).toBeVisible()
  await shot(page, 'r4-add-routine-blocked', theme)
})

test('Waiting: asks that arrive together are one grouped toast in one card; the list answers simple asks in place', async ({ page, env, theme }) => {
  const call = api(env)
  const all = await bots(env)
  const ids = ['Bot 01', 'Bot 02', 'Bot 05'].map((n) => all.find((b) => b.name === n)!.id)
  const watching = all.find((b) => b.name === 'Bot 08')!.id
  const script = Object.fromEntries(['r4 a', 'r4 b', 'r4 c'].map((k) => [k, { match: k, tool: 'box_write_file', input: { path: `${k.replace(/\W/g, '')}.txt`, content: 'hi' } }]))
  const before = readFileSync(env.fakeScript, 'utf8')
  writeFileSync(env.fakeScript, JSON.stringify({ ...script, ...JSON.parse(before) }, null, 2))
  const s = await call('GET', '/api/settings')
  try {
    await call('PUT', '/api/settings', { ...s, autonomyOverride: true, assistant: { ...s.assistant, decide: false }, approvalModes: Object.fromEntries(Object.keys(s.approvalModes).map((k) => [k, 'needs-approval'])) })
    await page.locator(`.rail-bot[data-id="${watching}"]`).click()
    await page.waitForTimeout(1500) // the first poll only records what already waits
    for (const [i, id] of ids.entries()) await call('POST', '/api/sendPrompt', { agentId: id, messageId: crypto.randomUUID(), text: ['r4 a', 'r4 b', 'r4 c'][i] })
    const toast = page.locator('[data-sileo-toast]').filter({ hasText: '3 Bots need you' })
    await expect(toast).toBeVisible({ timeout: 30_000 })
    expect(await page.locator('[data-sileo-toast]').count()).toBe(1) // grouped, not three
    await expect(toast.locator('[data-sileo-content] [data-sileo-button]')).toHaveText('Open list') // the action lives in the body with the text
    expect(await toast.locator('[data-sileo-canvas]').evaluate((e) => getComputedStyle(e).display)).toBe('none') // no goo blob: one card
    await shot(page, 'r4-toast-group', theme)
    await toast.locator('[data-sileo-button]').click() // opens the waiting list
    const list = page.getByRole('dialog', { name: 'Waiting for you' })
    await expect(list.locator('.waiting-row')).toHaveCount(3)
    await shot(page, 'r4-waiting-list', theme)
    await list.getByRole('button', { name: /^Approve for/ }).first().click()
    await expect(list.locator('.waiting-row')).toHaveCount(2, { timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toHaveCount(0) // no lingering "Waiting for you" tip after Esc
    for (const p of await call('GET', '/api/approvals')) await call('POST', `/api/approvals/${p.approvalId}/resolve`, { resolution: 'deny', actionHash: p.actionHash })
  } finally {
    writeFileSync(env.fakeScript, before)
    await call('PUT', '/api/settings', { ...(await call('GET', '/api/settings')), approvalModes: s.approvalModes, assistant: s.assistant, autonomyOverride: s.autonomyOverride })
  }
})
