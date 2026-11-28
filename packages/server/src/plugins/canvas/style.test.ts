import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { canvasTools } from './tools.js'

const style = canvasTools.find((t) => t.name === 'canvas_style')!

test('canvas_style: default, selected, custom and blank custom', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-'))
  const prev = process.env.BOATHOUSE_RESOURCES
  process.env.BOATHOUSE_RESOURCES = dir
  for (const [id, body] of [['apple-hig', '# HIG\nbase\n## Anti-slop checklist\n- no gradients\n## Self-review\n- look again\n## Other\nskip me'], ['editorial', '# Editorial']]) {
    fs.mkdirSync(path.join(dir, 'docs', 'skills', `dashboard-${id}`), { recursive: true })
    fs.writeFileSync(path.join(dir, 'docs', 'skills', `dashboard-${id}`, 'SKILL.md'), `---\nname: ${id}\n---\n${body}`)
  }
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const run = () => style.run({}, { ctx } as never) as Promise<string>
    assert.match(await run(), /^# HIG/)
    ctx.settings.put({ dashboardStyle: 'editorial' }, 'owner')
    assert.match(await run(), /^# Editorial/)
    ctx.settings.put({ dashboardStyle: 'custom', dashboardStylePrompt: 'Use pink.' }, 'owner')
    const c = await run()
    assert.ok(c.startsWith('Use pink.') && c.includes('no gradients') && c.includes('look again') && !c.includes('skip me'))
    ctx.settings.put({ dashboardStylePrompt: '  ' }, 'owner')
    assert.match(await run(), /^# HIG/)
  } finally {
    m.cleanup()
    if (prev === undefined) delete process.env.BOATHOUSE_RESOURCES; else process.env.BOATHOUSE_RESOURCES = prev
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
