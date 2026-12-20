import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, SHOWN_CHAT } from '../fixtures'

const PROMPT = 'make the pdf export canvas'
const TITLE = 'PDF Export Canvas'
const tsx = `import { Section, Checkbox, Table, LineChart, Math } from 'boathouse/canvas'
export default function Canvas() {
  return (
    <div>
      <h1>Sales report</h1>
      <Math tex="E = mc^2" block />
      <LineChart data={[{ label: 'Jan', value: 3 }, { label: 'Feb', value: 7 }, { label: 'Mar', value: 5 }]} />
      <Checkbox id="done" label="Reviewed by finance" />
      <Section id="appendix" title="Appendix" defaultOpen={false}>
        <p>ZEBRA-COLLAPSED-MARKER lives only in the closed section.</p>
        <Table columns={['Region', 'Units']} rows={[['North', 12], ['South', 34]]} />
      </Section>
    </div>
  )
}
`

// Export as PDF: the server prints the canvas in a local Chromium with every section open and saves the PDF into the Bot's files.
test('canvas: Export as PDF saves a PDF with the collapsed section, math and chart, without touching saved state', async ({ page, env, boot }) => {
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
    return r.json() as Promise<any>
  }
  const script = JSON.parse(readFileSync(env.fakeScript, 'utf8'))
  script['canvas-pdf-e2e'] = { match: PROMPT, tool: 'canvas_create', input: { title: TITLE, tsx } }
  writeFileSync(env.fakeScript, JSON.stringify(script, null, 2))

  const name = 'Canvas PDF E2E'
  const agent = await call('POST', '/api/agents', { name })
  await boot()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill(name)
  await page.keyboard.press('Enter')
  const box = page.locator(`.composer textarea[placeholder^="Message ${name}"]`)
  await expect(box).toBeVisible()
  await box.fill(PROMPT)
  await box.press('Enter')
  const card = page.locator(`${SHOWN_CHAT} .transcript .canvas-card:has(iframe)`).first()
  await expect(card).toBeVisible({ timeout: 30_000 })
  const frame = page.frameLocator('.transcript .canvas-card iframe')
  await expect(frame.getByText('Reviewed by finance')).toBeVisible({ timeout: 15_000 })
  await expect(frame.getByText('ZEBRA-COLLAPSED-MARKER')).toHaveCount(0) // closed on screen

  const [cv] = await call('GET', `/api/canvases?agentId=${agent.id}`)
  await call('PUT', `/api/canvases/${cv.id}/state`, { state: { 'check:done': true, 'section:appendix': false } })

  await card.getByRole('button', { name: 'Open in new tab' }).click()
  await page.getByRole('button', { name: 'More', exact: true }).click()
  // dispatchEvent, not a pointer click: on a bare X display (no window manager) the window blurs and the menu closes before a pointer click lands.
  await page.getByRole('menuitem', { name: 'Export as PDF' }).dispatchEvent('click')
  await expect(page.getByText(`Saved ${TITLE}.pdf to Library`)).toBeVisible({ timeout: 60_000 })

  const list = (await call('GET', `/api/files?agentId=${agent.id}`)) as { files?: { id: string; name: string }[] } | { id: string; name: string }[]
  const pdfRow = (Array.isArray(list) ? list : list.files ?? []).find((f) => f.name === `${TITLE}.pdf`)
  expect(pdfRow, 'the PDF is in the Bot\'s Library').toBeTruthy()
  const bytes = Buffer.from(await (await fetch(`${env.url}/api/files/${pdfRow!.id}/blob`, { headers: { authorization: `Bearer ${env.token}` } })).arrayBuffer())
  expect(bytes.subarray(0, 4).toString()).toBe('%PDF')

  const dir = mkdtempSync(join(tmpdir(), 'canvas-pdf-e2e-'))
  try {
    const file = join(dir, 'out.pdf')
    writeFileSync(file, bytes)
    const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' }))![1])
    expect(pages).toBeGreaterThan(0)
    const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' })
    expect(text).toContain('Sales report')
    expect(text).toContain('ZEBRA-COLLAPSED-MARKER') // collapsed section forced open
    expect(text).toContain('Appendix')
    expect(text).toContain('North') // table complete
    expect(text).toMatch(/Jan[\s\S]*Feb[\s\S]*Mar/) // chart axis labels
    expect(text).toMatch(/E\s*=\s*mc|mc/) // KaTeX text layer
  } finally { rmSync(dir, { recursive: true, force: true }) }

  // Saved state was only read: the section is still closed and the box still checked.
  const { state } = await call('GET', `/api/canvases/${cv.id}/state`)
  expect(state).toEqual({ 'check:done': true, 'section:appendix': false })
})
