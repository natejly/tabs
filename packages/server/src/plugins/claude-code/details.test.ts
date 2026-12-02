import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changeTotals, installedEditors, linesOf } from './details.js'

test('changes vs base: numstat rows are summed, a rename counts once, binary rows add nothing', () => {
  const z = ['3\t1\tsrc/a.ts', '-\t-\timg.png', '2\t2\t', 'old.ts', 'new.ts', ''].join('\0')
  assert.deepEqual(changeTotals(z), { add: 5, del: 3, files: 3 })
  assert.deepEqual(changeTotals(''), { add: 0, del: 0, files: 0 })
})

test('untracked text files add their lines; binary and empty ones add nothing', () => {
  assert.equal(linesOf(Buffer.from('a\nb\n')), 2)
  assert.equal(linesOf(Buffer.from('a\nb')), 2)
  assert.equal(linesOf(Buffer.from('')), 0)
  assert.equal(linesOf(Buffer.from([1, 0, 2])), 0)
  assert.deepEqual(changeTotals('1\t0\ta\0', [4, 0, 2]), { add: 7, del: 0, files: 3 })
})

test('editors: Finder and Terminal are always offered, the rest only when installed', () => {
  assert.deepEqual(installedEditors(() => false).map((e) => e.id), ['finder', 'terminal'])
  assert.deepEqual(installedEditors((p) => p === '/Applications/Cursor.app' || p === '/Applications/Zed.app').map((e) => e.id), ['cursor', 'zed', 'finder', 'terminal'])
})

test('a session on another computer: Details reads branch and changes there (its folder is not on this disk), not "folder gone"', async () => {
  const { execFileSync } = await import('node:child_process')
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path')
  const { FakeClaude, makeCtx } = await import('../../testutil.js')
  const { remoteDetails } = await import('./routes.details.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rd-')))
  try {
    const g = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a])
    g('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'init')
    g('switch', '-qc', 'feat/x'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n'); g('commit', '-qam', 'more')
    fs.writeFileSync(path.join(dir, 'new.txt'), 'x\ny\n') // untracked: 2 lines
    // the paired computer's daemon, played by a local shell
    ctx.bridge.request = (async (f: { command: string }, o: { onFrame?: (x: unknown) => void }) => {
      const out = execFileSync('bash', ['-c', f.command]).toString()
      o.onFrame?.({ type: 'client', stream: 'stdout', chunk: out })
      return { type: 'control', event: 'exit', exitCode: 0 }
    }) as never
    const s = { id: 's1', remote: true, machineId: 'm1', cwd: dir, live: true, state: 'idle', repoId: 'r1' } as never
    const d = await remoteDetails(ctx, s, { ref: 'main', label: 'main' })
    assert.equal(d.folderGone, false)
    assert.equal(d.branch, 'feat/x')
    assert.deepEqual(d.changes, { add: 4, del: 0, files: 2, base: 'main' })
    assert.deepEqual(d.editors, [])
    const gone = await remoteDetails(ctx, { ...(s as object), cwd: path.join(dir, 'nope') } as never, {})
    assert.equal(gone.folderGone, true)
    ctx.bridge.request = (async () => { throw new Error('That computer is offline') }) as never
    const off = await remoteDetails(ctx, s, {})
    assert.equal(off.folderGone, false)
    assert.match(String(off.unreachable), /offline/)
  } finally { cleanup(); fs.rmSync(dir, { recursive: true, force: true }) }
})
