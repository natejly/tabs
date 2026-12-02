import { expect, openBotChat, test } from '../fixtures'
import { openStagePanel } from '../stage'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Export of notes/doc.md with a subfolder image, a `../` image, an svg and math: html and pdf inline every image, md puts the escaping one under assets/ and rewrites the link.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><script>window.__svgRan=1</script><rect width="80" height="40" fill="#c33"/></svg>'
const DOC = '# Export check\n\n![sub](sub/b.png)\n\n![up](../img/a.png)\n\n![[../img/logo.svg|120]]\n\nInline $a^2+b^2=c^2$ and\n\n$$\\int_0^1 x\\,dx=\\tfrac12$$\n'
const OUT = process.env.EXPORT_OUT ?? mkdtempSync(join(tmpdir(), 'md-export-'))

test('md, html and pdf export of a doc with ../ images, an svg and math', async ({ page, env }) => {
  test.setTimeout(180_000)
  const auth = { authorization: `Bearer ${env.token}` }
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: auth })).json() as { id: string; name: string }[]
  const bot = bots.find((b) => b.name === 'Bot 01')!
  const up = async (name: string, data: Buffer | string, type: string, folder: string) => {
    const fd = new FormData(); fd.set('agentId', bot.id); fd.set('folder', folder); fd.set('file', new Blob([data], { type }), name)
    const r = await fetch(`${env.url}/api/files/upload`, { method: 'POST', headers: auth, body: fd }); expect(r.ok, await r.clone().text()).toBe(true)
  }
  await up('b.png', PNG, 'image/png', 'notes/sub')
  await up('a.png', PNG, 'image/png', 'img')
  await up('logo.svg', SVG, 'image/svg+xml', 'img')
  const r = await fetch(`${env.url}/api/files`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: bot.id, name: 'notes/doc.md', text: DOC }) })
  expect(r.ok).toBe(true)
  await page.reload(); await page.locator('.rail').waitFor()
  await openBotChat(page, 'Bot 01')
  const panel = await openStagePanel(page, 'Library')
  // The Library tab is a card grid (no folder rows): search for the doc, then a double-click opens it as a tab.
  await panel.getByRole('searchbox', { name: 'Search library' }).fill('doc')
  await panel.getByRole('button', { name: /^doc\b/ }).first().dblclick()
  const pane = page.locator('.stage-item:not(.kept)').filter({ has: page.locator('.viewer-head') }).last()
  await expect(pane.locator('.viewer-head')).toBeVisible()
  // the viewer itself: every image loaded, svg included
  await expect.poll(() => pane.locator('.viewer-doc img').evaluateAll((l) => l.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length), { timeout: 15_000 }).toBe(3)

  const exportAs = async (fmt: 'md' | 'html' | 'pdf', label: string) => {
    const dir = join(OUT, fmt); mkdirSync(dir, { recursive: true })
    const out = join(dir, `doc.${fmt}`)
    await env.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never }, out)
    await pane.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Export' }).hover()
    await page.getByRole('menuitem', { name: 'Export' }).press('ArrowRight')
    await page.getByText(`Export as ${label}`, { exact: true }).click()
    await expect.poll(() => existsSync(out), { timeout: 40_000 }).toBe(true)
    await page.waitForTimeout(800)
    return dir
  }

  const md = await exportAs('md', 'Markdown')
  const mdText = readFileSync(join(md, 'doc.md'), 'utf8')
  expect(mdText).toContain('![sub](sub/b.png)')
  expect(mdText).toContain('![up](assets/a.png)')
  expect(mdText).toContain('![[assets/logo.svg|120]]')
  expect(mdText).not.toContain('..')
  expect(readdirSync(join(md, 'assets')).sort()).toEqual(['a.png', 'logo.svg'])
  expect(existsSync(join(md, 'sub/b.png'))).toBe(true)
  expect(readFileSync(join(md, 'assets/logo.svg'), 'utf8')).toContain('<rect')
  expect(readdirSync(OUT).sort(), 'nothing written outside the chosen folder').toEqual(['md'])

  const html = readFileSync(join(await exportAs('html', 'HTML'), 'doc.html'), 'utf8')
  expect(html.match(/src="data:image\/png;base64/g)?.length).toBe(2)
  expect(html).toContain('src="data:image/svg+xml;base64')
  expect(html).toContain('class="katex"')
  expect(html).not.toMatch(/src="blob:/)

  const pdf = join(await exportAs('pdf', 'PDF'), 'doc.pdf')
  expect(readFileSync(pdf).subarray(0, 4).toString()).toBe('%PDF')
})
