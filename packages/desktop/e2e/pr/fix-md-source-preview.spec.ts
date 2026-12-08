import { expect, test } from '../fixtures'
import { openLibraryFile } from '../library'

type Env = { url: string; token: string }
const api = (env: Env) => async (method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}
type FileRow = { id: string; name: string; version: number }
const bot01 = async (call: ReturnType<typeof api>) => ((await call('GET', '/api/agents')) as { id: string; name: string }[]).find((a) => a.name === 'Bot 01')!.id
const row = async (call: ReturnType<typeof api>, name: string) => ((await call('GET', `/api/files?agentId=${await bot01(call)}`)) as FileRow[]).find((f) => f.name === name)!

const ESCAPED = 'U.S. health spending reached \\$5.3 trillion in 2024, or 18% of GDP, including \\$467 billion in retail prescription drugs [1]. Sequoia puts outsourced U.S. healthcare revenue-cycle work alone at \\$50–80 billion [3].'
const BARE = 'The deal paid $82.5 million upfront against potential value of nearly $3 billion [7].'
const DOC = `# Money\n\n${ESCAPED}\n\n${BARE}\n\nInline math $x^2$ here.\n\n$$\nE = mc^2\n$$\n\n\`\`\`\necho $HOME $PATH\n\`\`\`\n`

test('markdown has exactly Preview and Source; dollars stay text, real math renders, and nothing is rewritten', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/files', { agentId: await bot01(call), name: 'src-preview.md', text: DOC })
  const before = await row(call, 'src-preview.md')
  const pane = await openLibraryFile(page, 'Bot 01', 'src-preview.md')

  const mode = pane.getByRole('radiogroup', { name: 'Preview or source' })
  await expect(mode.getByRole('radio')).toHaveText(['Preview', 'Source'])
  await expect(mode.getByRole('radio', { name: 'Preview' })).toBeChecked() // opens in Preview, editable
  const ed = pane.locator('.ip-pm')
  await expect(ed).toBeVisible()
  await expect(pane.locator('.cm-editor')).toHaveCount(0)
  await expect(pane.getByRole('menuitem', { name: 'Side by side' })).toHaveCount(0)

  // Currency is literal text, never a formula and never a locked source block.
  const p1 = ed.locator('p', { hasText: 'U.S. health spending' })
  await expect(p1).toContainText('$5.3 trillion')
  await expect(p1).toContainText('$467 billion')
  await expect(p1).toContainText('$50–80 billion')
  await expect(p1.locator('.katex')).toHaveCount(0)
  const p2 = ed.locator('p', { hasText: 'The deal paid' })
  await expect(p2).toContainText('$82.5 million')
  await expect(p2).toContainText('$3 billion')
  await expect(p2.locator('.katex')).toHaveCount(0)
  await expect(ed.locator('.ip-raw')).toHaveCount(0)
  // Real math renders.
  await expect(ed.locator('p', { hasText: 'Inline math' }).locator('.katex')).toHaveCount(1)
  await expect(ed.locator('.ip-math.block .katex-display')).toHaveCount(1)

  // Source is the raw markdown in CodeMirror; going there and back writes nothing.
  await mode.getByRole('radio', { name: 'Source' }).click()
  const src = pane.locator('.cm-editor')
  await expect(src).toBeVisible()
  await expect(src).toContainText('\\$5.3 trillion')
  await expect(src).toContainText('$82.5 million')
  await expect(pane.locator('.ip-pm')).toHaveCount(0)
  await mode.getByRole('radio', { name: 'Preview' }).click()
  await expect(pane.locator('.ip-pm')).toBeVisible()
  await expect(pane.locator('.cm-editor')).toHaveCount(0)
  await page.waitForTimeout(800) // past the editor's debounce
  const after = await call('GET', `/api/files/${before.id}`)
  expect(after.text).toBe(DOC)
  expect(after.version).toBe(before.version)
})

test('Source edits are saved exactly as typed', async ({ page, env }) => {
  const call = api(env)
  await call('POST', '/api/files', { agentId: await bot01(call), name: 'src-typed.md', text: 'one\n' })
  const f = await row(call, 'src-typed.md')
  const pane = await openLibraryFile(page, 'Bot 01', 'src-typed.md')
  await pane.getByRole('radiogroup', { name: 'Preview or source' }).getByRole('radio', { name: 'Source' }).click()
  const src = pane.getByLabel('Edit src-typed.md')
  await src.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\ncosts $5 and $6 \\$7')
  await page.keyboard.press('Control+s')
  await expect.poll(async () => (await call('GET', `/api/files/${f.id}`)).text).toBe('one\n\ncosts $5 and $6 \\$7')
})
