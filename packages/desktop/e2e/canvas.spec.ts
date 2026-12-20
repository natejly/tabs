import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, shownChat, SHOWN_CHAT } from './fixtures'

const PROMPT = 'make the tsx canvas e2e'
const tsx = `import { Section, Checkbox, Table, BarChart, Math, useCanvasState } from 'boathouse/canvas'
export default function Canvas() {
  const [n, setN] = useCanvasState('count', 0)
  return (
    <Section id="s1" title="Tasks">
      <Checkbox id="c1" label="Done item" />
      <Table columns={['Name', 'Qty']} rows={[['Apples', 3], ['Pears', 5]]} />
      <BarChart data={[{ label: 'A', value: 3 }, { label: 'B', value: 5 }]} />
      <Math tex="x^2" />
      <button onClick={() => setN(n + 1)}>Count: {n}</button>
    </Section>
  )
}
`

test('canvas: a tsx canvas renders, persists state, and opens in the panel', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['canvas-tsx-e2e'] = { match: PROMPT, tool: 'canvas_create', input: { title: 'TSX e2e', tsx } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))

  const name = 'Canvas E2E'
  const agent = await call('POST', '/api/agents', { name })
  const open = async () => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.locator('.palette input').fill(name)
    await page.keyboard.press('Enter')
    await expect(shownChat(page).box).toHaveAttribute('placeholder', new RegExp(`^Message ${name}`)) // the Main chat from #828 is kept hidden: wait for this Bot's own composer in the shown chat
  }
  const closePanel = async () => {
    const on = page.locator('.chat-stage[data-stage="on"]')
    if (await on.waitFor({ timeout: 2500 }).then(() => true, () => false)) { await page.locator('.top-rail').getByRole('button', { name: /^Close / }).first().click(); await expect(on).toHaveCount(0) } // the viewer is a Stage item: close it from the Stage bar
  }
  await boot()
  await open()
  const box = shownChat(page).box
  await box.fill(PROMPT)
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  await closePanel()

  const content = (sel: string) => page.frameLocator(sel)
  const frame = () => content('.transcript .canvas-card iframe')
  const renders = async (f: ReturnType<typeof frame>) => {
    await expect(f.getByText('Done item')).toBeVisible({ timeout: 15_000 })
    await expect(f.locator('table')).toBeVisible()
    await expect(f.locator('svg rect').first()).toBeAttached()
    await expect(f.locator('.katex').first()).toBeVisible()
  }
  await renders(frame())
  await frame().getByText('Done item').click()
  await frame().getByRole('button', { name: /^Count:/ }).click()
  await frame().getByRole('button', { name: /^Count:/ }).click()
  await expect(frame().getByRole('button', { name: 'Count: 2' })).toBeVisible()

  await page.waitForTimeout(1500) // state PUT is debounced 500ms
  const list = await call('GET', `/api/canvases?agentId=${agent.id}`)
  expect(list).toHaveLength(1)
  const { state } = await call('GET', `/api/canvases/${list[0].id}/state`)
  expect(state['check:c1']).toBe(true)
  expect(state.count).toBe(2)

  await boot()
  await open()
  await closePanel()
  const again = frame()
  await renders(again)
  await expect(again.getByRole('checkbox')).toBeChecked()
  await expect(again.getByRole('button', { name: 'Count: 2' })).toBeVisible()

  await page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first().getByRole('button', { name: 'Open in new tab' }).click()
  const pf = content(`[aria-label="${name} canvas"] iframe.viewer-frame`) // the viewer is a Stage item
  await renders(pf)
  await expect(pf.getByRole('button', { name: 'Count: 2' })).toBeVisible()
})
