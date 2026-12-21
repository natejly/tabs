import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { config, saveConfig } from '../claude-code/store.js'
import { workspaceProblem } from './workspace.js'

test('sec-7-09: a worktree workspace must be an existing folder inside a configured project or the Bot home', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wsp-')))
  const proj = path.join(root, 'proj'), sub = path.join(proj, 'pkg'), other = path.join(root, 'other'), link = path.join(proj, 'out')
  fs.mkdirSync(sub, { recursive: true }); fs.mkdirSync(other)
  fs.symlinkSync(other, link)
  const home = path.join(ctx.cfg.dataRoot, 'bots', 'bot1', 'home'); fs.mkdirSync(home, { recursive: true })
  try {
    saveConfig(ctx, { ...config(ctx), repos: [{ id: 'r1', label: 'P', path: proj, base: 'main' }] })
    assert.equal(workspaceProblem(ctx, 'bot1', proj), undefined)
    assert.equal(workspaceProblem(ctx, 'bot1', sub), undefined)
    assert.equal(workspaceProblem(ctx, 'bot1', home), undefined, "the Bot's own home is allowed")
    assert.match(workspaceProblem(ctx, 'bot1', other)!, /not inside a project you added/)
    assert.match(workspaceProblem(ctx, 'bot1', link)!, /not inside a project you added/, 'a symlink out of the project does not count')
    assert.match(workspaceProblem(ctx, 'bot1', path.join(root, 'missing'))!, /not an existing folder/)
    assert.match(workspaceProblem(ctx, 'bot1', path.join(proj, 'x', '..', '..', 'other'))!, /not inside a project you added/)
  } finally { cleanup(); fs.rmSync(root, { recursive: true, force: true }) }
})
