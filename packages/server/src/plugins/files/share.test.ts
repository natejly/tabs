import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import filesPlugin from './index.js'
import { pageHtml, sharePage, wantsReport } from './share.js'

test('share_page writes a standalone HTML file and the Bot is told to offer it for a report', async () => {
  assert.equal(wantsReport('Write a report'), true)
  assert.equal(wantsReport('draft a plan'), true)
  assert.equal(wantsReport('How many cedar panels are in the garden fence plan?'), false)
  assert.equal(wantsReport('hello'), false)
  const html = pageHtml('Plan', '## Next\n\n- one')
  assert.match(html, /<h2>Next<\/h2>/)
  assert.equal(/https?:/.test(html), false)

  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const main = ctx.agents.ensureMain()
  const made = sharePage(ctx, main.id, 'Weekly plan', 'A plan.\n\n- ship it', main.currentSessionId)
  assert.match(made.path, /\.html$/)
  const text = fs.readFileSync(made.abs, 'utf8')
  assert.match(text, /Weekly plan/)
  assert.equal(/https?:/.test(text), false)
  const card = ctx.tx.since(0, main.id)
  assert.ok(card.some((e) => e.body.kind === 'artifact' && e.body.type === 'file'))
  const note = await filesPlugin.notes!(ctx, main, { text: 'draft a plan' }, (t) => t === 'share_page')
  assert.match(note?.text ?? '', /share_page/)
  assert.equal(await filesPlugin.notes!(ctx, main, { text: 'hello' }, () => true), undefined)
  cleanup()
})
