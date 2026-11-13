import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, setMainSize, test } from '../fixtures'

const OUT = process.env.VQA_OUT
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown): Promise<any> => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json().catch(() => ({}))
}
const MD = ['## Weekend plan', '', 'Here is **text** with a [link](https://example.com).', '', '- one', '- two', '', '```ts', 'export function add(a: number, b: number) {', '  return a + b // ' + 'x'.repeat(90), '}', '```', '', 'A closing paragraph.'].join('\n')

test('turn-start character lines up with the first text line; jump button clears code Copy', async ({ page, env }) => {
  const e = env as unknown as { url: string; token: string; fakeScript: string; app: any }
  writeFileSync(e.fakeScript, JSON.stringify({ 'vqa-md': { match: 'vqa md', tool: '', input: {}, reply: MD }, 'vqa-p': { match: 'vqa plain', tool: '', input: {}, reply: 'Done.' } }))
  const bot = await call(e, 'POST', '/api/agents', { name: 'Align Bot' })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail').getByRole('button', { name: 'Align Bot', exact: true }).click()
  await call(e, 'POST', '/api/sendPrompt', { agentId: bot.id, text: 'vqa plain', messageId: crypto.randomUUID() })
  await expect(page.getByText('Done.').first()).toBeVisible({ timeout: 30_000 })
  for (const [i, t] of ['vqa md', 'vqa md two', 'vqa md three'].entries()) {
    await call(e, 'POST', '/api/sendPrompt', { agentId: bot.id, text: t, messageId: crypto.randomUUID() })
    await expect(page.locator('.codeblock')).toHaveCount(i + 1, { timeout: 30_000 })
  }
  for (const w of [1440, 760]) {
    await setMainSize(e.app, page, w, 900)
    await page.waitForTimeout(600)
    // each turn-start character's vertical centre sits within 3px of its first text line's centre
    const offs = await page.evaluate(() => Array.from(document.querySelectorAll('.chat .turn-ava')).map((a) => {
      const item = a.parentElement!
      const r = document.createRange(); const w = document.createTreeWalker(item, NodeFilter.SHOW_TEXT)
      let n: Node | null; let first: DOMRect | null = null
      while ((n = w.nextNode())) { if (!a.contains(n) && n.textContent?.trim()) { r.selectNodeContents(n); const rects = r.getClientRects(); if (rects.length) { first = rects[0]; break } } }
      const ar = a.getBoundingClientRect()
      return first ? Math.abs(ar.top + ar.height / 2 - (first.top + first.height / 2)) : -1
    }))
    console.log('OFFS', w, JSON.stringify(offs))
    expect(offs.length).toBeGreaterThan(0)
    for (const o of offs) expect(o).toBeLessThanOrEqual(3)
    if (OUT) { mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: `${OUT}/align-${w}.png` }) }
  }
  // 760: with the code block scrolled under the jump button, the button does not overlap Copy
  await setMainSize(e.app, page, 760, 900)
  await expect(page.locator('.codeblock')).toHaveCount(3, { timeout: 30_000 })
  const SC = `(() => { let e = document.querySelector('.codeblock').parentElement; while (e && !(e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e })()`
  await page.evaluate(`${SC}.scrollTop = 0`)
  await page.waitForTimeout(400)
  const jump = page.locator('.chat-jump')
  await expect(jump).toBeVisible()
  const jb = (await jump.boundingBox())!
  // park the second code block's Copy button where the jump button is (centre of its row)
  await page.evaluate(([y, scf]) => { const sc = eval(scf as string) as HTMLElement; const b = Array.from(document.querySelectorAll('.codeblock button')).filter((x) => /Copy/.test(x.textContent ?? ''))[1]; sc.scrollTop += b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2 - (y as number) }, [jb.y + jb.height / 2, SC])
  await page.waitForTimeout(500)
  if (OUT) await page.screenshot({ path: `${OUT}/jump-760.png` })
  {
    const j = (await jump.boundingBox())!; const c = (await page.getByRole('button', { name: 'Copy' }).nth(1).boundingBox())!
    const overlap = !(j.x + j.width <= c.x || c.x + c.width <= j.x || j.y + j.height <= c.y || c.y + c.height <= j.y)
    expect(overlap).toBe(false)
  }
})
