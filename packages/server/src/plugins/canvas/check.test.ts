import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Canvas } from '@boathouse/protocol'
import { makeCtx, FakeClaude } from '../../testutil.js'
import { offlinePage, themeStyle } from '../genui/htmlpreview.js'
import { pageNote, setPageCheck } from './check.js'
import { canvasTools, CANVAS_GUIDE } from './tools.js'

const kit = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'check-')), 'runtime.js')
fs.writeFileSync(kit, 'window.__KIT=1')
const BAD = 'export default function Canvas() { const rows: any = undefined; return <div>{rows.length}</div> }'
const cv = (over: Partial<Canvas> = {}): Canvas => ({ id: 'c1', agentId: 'a', title: 'T', version: 1, html: '<p>x</p>', format: 'html', createdAt: 1, updatedAt: 1, ...over })

function setup() {
  const made = makeCtx(new FakeClaude([]))
  process.env.BOATHOUSE_CANVAS_KIT = kit
  const agent = made.ctx.agents.ensureMain()
  const tool = (name: string, input: Record<string, unknown>) => canvasTools.find((t) => t.name === name)!.run(input, { ctx: made.ctx, t: { agent, tAgentId: agent.id, tSessionId: 's', author: undefined }, turn: { sources: new Set<string>() } } as never) as Promise<string>
  return { ...made, tool }
}

test('a write returns what the page logged: errors and exceptions only, ten at most', async () => {
  const { ctx, tool, cleanup } = setup()
  try {
    const pages: string[] = []
    setPageCheck(ctx, async (html) => { pages.push(html); return { lines: ['warning: slow', "exception: TypeError: Cannot read properties of undefined (reading 'length')", ...Array.from({ length: 12 }, (_, i) => `error: e${i}`)] } })
    const out = await tool('canvas_create', { title: 'Broken', tsx: BAD })
    assert.match(out, /^Created canvas /)
    assert.match(out, /reading 'length'/)
    assert.doesNotMatch(out, /warning: slow/)
    assert.equal(out.split('\n- ').length - 1, 10)
    assert.ok(pages[0]!.includes('window.__KIT=1') && pages[0]!.includes("connect-src 'none'"), 'the kit page, offline')
    const id = /Created canvas (\S+)/.exec(out)![1]!
    setPageCheck(ctx, async () => ({ lines: [] }))
    assert.match(await tool('canvas_edit', { id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'rows.length', new: '0' }] }), /\(version 2\)\nNo console errors\./)
    assert.match(await tool('canvas_edit', { id, baseVersion: 2, ops: [{ op: 'set_title', title: 'Same page' }] }), /\(version 3\)$/)
    assert.match(await tool('html_render', { title: 'P', html: '<p>p</p>' }), /No console errors\.$/)
  } finally { delete process.env.BOATHOUSE_CANVAS_KIT; cleanup() }
})

test('the check never fails or stalls a write: no browser, a crash, a hang, a page that needs the network', async () => {
  const { ctx, tool, cleanup } = setup()
  try {
    assert.match(await tool('html_render', { title: 'P', html: '<p/>' }), /\(version 1\)\.$/) // no renderer set: unchanged
    setPageCheck(ctx, async () => { throw new Error('No browser') })
    assert.match(await tool('html_render', { title: 'P', html: '<p/>' }), /\(version 1\)\.$/)
    let running = 0, most = 0
    setPageCheck(ctx, async () => { most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 30)); running--; return { lines: [] } })
    await Promise.all([pageNote(ctx, cv()), pageNote(ctx, cv()), pageNote(ctx, cv())])
    assert.equal(most, 1, 'one browser at a time')
    let calls = 0
    setPageCheck(ctx, async () => { calls++; return { lines: [] } })
    assert.equal(await pageNote(ctx, cv({ html: '<script src="https://cdn.jsdelivr.net/npm/x"></script>' })), '')
    assert.equal(calls, 0)
    setPageCheck(ctx, () => new Promise((r) => setTimeout(() => r({ lines: ['error: late'] }), 200)))
    assert.equal(await pageNote(ctx, cv(), 40), '')
  } finally { delete process.env.BOATHOUSE_CANVAS_KIT; cleanup() }
})

test('a preview sees the theme variables, and the Bot is told how to use them', () => {
  for (const dark of [false, true]) for (const k of ['bg', 'fg', 'mute', 'line', 'accent', 'soft', 'chart-1', 'chart-8']) assert.match(themeStyle(dark), new RegExp(`--bh-${k}:#[0-9a-f]{6}`), `${dark} ${k}`)
  assert.notEqual(themeStyle(true), themeStyle(false))
  const page = offlinePage('<!doctype html><script>tabs.draft("x")</script>')
  assert.ok(page.startsWith('<!doctype html><meta http-equiv') && page.indexOf('window.tabs') < page.indexOf('tabs.draft("x")'))
  const html = canvasTools.find((t) => t.name === 'html_render')!.description
  assert.match(html, /--bh-chart-1\.\.8/)
  assert.match(html, /tabs\.draft/)
  assert.match(CANVAS_GUIDE, /draft\(text\)/)
})
