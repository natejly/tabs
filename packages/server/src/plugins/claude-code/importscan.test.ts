import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createApp } from '../../http.js'
import { importRecent } from './importconv.js'
import { isScratch, repositoryOf, scanImport } from './importscan.js'
import { addRepo } from './repos.js'
import { events, sessions } from './store.js'

const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'ignore' })

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c8-import-')))
  const repo = (name: string) => { const d = path.join(root, name); fs.mkdirSync(d); sh(d, 'init', '-q'); sh(d, 'commit', '--allow-empty', '-q', '-m', 'x'); return d }
  const claude = path.join(root, 'claude'), codex = path.join(root, 'codex', 'sessions', '2026', '12', '20')
  fs.mkdirSync(claude, { recursive: true }); fs.mkdirSync(codex, { recursive: true })
  const session = (dir: string, cwd: string, i: number) => { const f = path.join(dir, `abcdefgh-${i}.jsonl`); fs.writeFileSync(f, JSON.stringify({ cwd }) + '\n') }
  // The fixture lives in the temp folder, which is never offered: judge its paths as if it were somewhere else.
  const skip = (p: string) => isScratch(path.join('/fixture', path.relative(root, p)), path.join('/fixture', 'home'), '/nonexistent-tmp')
  return { root, repo, claude, codex, session, skip }
}

test('scan: counts Claude and Codex conversations per repo, ticks the active ones, skips scratch, added and plain folders', async () => {
  const f = fixture()
  const busy = f.repo('busy'), quiet = f.repo('quiet'), added = f.repo('added'), plain = path.join(f.root, 'plain'), dl = path.join(f.root, 'home', 'Downloads', 'dl')
  fs.mkdirSync(plain); fs.mkdirSync(dl, { recursive: true }); sh(dl, 'init', '-q')
  const proj = (n: string) => { const d = path.join(f.claude, 'projects', n); fs.mkdirSync(d, { recursive: true }); return d }
  for (let i = 0; i < 2; i++) f.session(proj('busy'), busy, i)
  for (let i = 0; i < 1; i++) f.session(proj('quiet'), quiet, i)
  f.session(proj('added'), added, 0); f.session(proj('plain'), plain, 0); f.session(proj('dl'), dl, 0)
  const codexFile = path.join(f.codex, 'rollout-2026-12-20T10-00-00-0b1c2d3e-0000-4000-8000-000000000001.jsonl')
  fs.writeFileSync(codexFile, JSON.stringify({ type: 'session_meta', payload: { cwd: busy } }) + '\n')
  const old = process.env.CLAUDE_CONFIG_DIR, oldx = process.env.CODEX_HOME
  process.env.CLAUDE_CONFIG_DIR = f.claude; process.env.CODEX_HOME = path.join(f.root, 'codex')
  try {
    const rows = await scanImport([added], Date.now(), f.skip)
    assert.deepEqual(rows.map((r) => [r.label, r.conversations, r.preselected]).sort(), [['busy', 3, true], ['quiet', 1, false]])
    const aged = await scanImport([added], Date.now() + 40 * 86_400_000, f.skip)
    assert.equal(aged.find((r) => r.label === 'busy')!.preselected, false, 'not active in the last 30 days')
  } finally { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; if (oldx === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldx; fs.rmSync(f.root, { recursive: true, force: true }) }
})

test('isScratch covers Downloads, Codex scratch and temp, not a sibling with the same prefix', () => {
  assert.equal(isScratch('/h/Downloads/x', '/h', '/t'), true)
  assert.equal(isScratch('/h/.codex/y', '/h', '/t'), true)
  assert.equal(isScratch('/h/Downloads-old/x', '/h', '/t'), false)
})

test('import route: owner only, and a folder the scan does not offer is refused', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const f = fixture()
  const old = process.env.CLAUDE_CONFIG_DIR, oldx = process.env.CODEX_HOME
  process.env.CLAUDE_CONFIG_DIR = f.claude; process.env.CODEX_HOME = path.join(f.root, 'codex') // never the real home
  try {
    const app = createApp(ctx, 'tok')
    const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const stranger = f.repo('stranger') // a repo with no conversations: not offered
    const r = await app.request('/api/claude-code/repos/import', { method: 'POST', headers: h, body: JSON.stringify({ paths: [stranger, '/etc'] }) })
    assert.deepEqual(((await r.json()) as { added: string[]; refused: string[] }).refused.sort(), ['/etc', stranger].sort())
    assert.equal((await app.request('/api/claude-code/repos/import-scan')).status, 401)
  } finally { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; if (oldx === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldx; fs.rmSync(f.root, { recursive: true, force: true }); cleanup() }
})

test('scan: skips the home folder and empty transcripts, survives a broken first file, names the origin without its token', async () => {
  const f = fixture()
  const home = f.repo('home'), work = f.repo('work')
  sh(work, 'remote', 'add', 'origin', 'https://someone:secret@github.com/acme/widgets.git')
  const proj = (n: string) => { const d = path.join(f.claude, 'projects', n); fs.mkdirSync(d, { recursive: true }); return d }
  f.session(proj('home'), home, 0)
  for (let i = 0; i < 3; i++) f.session(proj('work'), work, i)
  fs.writeFileSync(path.join(proj('work'), 'abcdefgh-9.jsonl'), 'not json\n') // read first: names sort newest-first
  fs.writeFileSync(path.join(proj('work'), 'abcdefgh-8.jsonl'), '')
  const old = process.env.CLAUDE_CONFIG_DIR, oldx = process.env.CODEX_HOME
  process.env.CLAUDE_CONFIG_DIR = f.claude; process.env.CODEX_HOME = path.join(f.root, 'codex')
  try {
    const rows = await scanImport([], Date.now(), f.skip)
    assert.deepEqual(rows.map((r) => [r.label, r.conversations, r.repository]), [['work', 4, 'acme/widgets']])
    assert.equal(repositoryOf('git@github.com:acme/widgets.git'), 'acme/widgets')
  } finally { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; if (oldx === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldx; fs.rmSync(f.root, { recursive: true, force: true }) }
})

test('importing conversations: 30 days, broken and empty skipped with a reason, 200 messages keeping the first, a second pass continues', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const f = fixture()
  const app0 = f.repo('talk')
  const dir = path.join(f.claude, 'projects', app0.replace(/[^A-Za-z0-9]/g, '-'))
  fs.mkdirSync(dir, { recursive: true })
  const chat = (name: string, n: number, ageDays = 1) => {
    const lines = Array.from({ length: n }, (_, i) => JSON.stringify({ type: i % 2 ? 'assistant' : 'user', cwd: app0, message: { content: i === 0 ? 'the first ask' : `line ${i}` } }))
    const file = path.join(dir, `${name}.jsonl`)
    fs.writeFileSync(file, lines.join('\n') + '\n')
    const at = new Date(Date.now() - ageDays * 86_400_000)
    fs.utimesSync(file, at, at)
  }
  chat('long-0001', 250); chat('short-001', 4, 2); chat('stale-001', 4, 40); chat('empty-001', 0, 3)
  fs.writeFileSync(path.join(dir, 'empty-002.jsonl'), JSON.stringify({ type: 'user', cwd: app0, isMeta: true, message: { content: 'x' } }) + '\n')
  fs.utimesSync(path.join(dir, 'empty-002.jsonl'), new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000))
  const old = process.env.CLAUDE_CONFIG_DIR, oldx = process.env.CODEX_HOME
  process.env.CLAUDE_CONFIG_DIR = f.claude; process.env.CODEX_HOME = path.join(f.root, 'codex')
  try {
    const { repo } = await addRepo(ctx, app0)
    const agent = ctx.agents.ensureMain().id
    const first = await importRecent(ctx, repo.path, agent, 1)
    assert.deepEqual([first.imported, first.waiting, first.older, first.empty], [1, 1, 1, 1])
    const second = await importRecent(ctx, repo.path, agent, 1)
    assert.deepEqual([second.imported, second.waiting, second.already], [1, 0, 1])
    const rec = sessions(ctx).list().find((s) => s.importedFrom?.id === 'long-0001')!
    const said = events(ctx, rec.id, 0, 1000).filter((e) => e.kind === 'text' || (e.kind === 'note' && e.from === 'imported'))
    assert.equal(said.length, 200)
    assert.equal((said[0] as { text: string }).text, 'the first ask')
    assert.equal((said.at(-1) as { text: string }).text, 'line 249')
  } finally { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; if (oldx === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldx; fs.rmSync(f.root, { recursive: true, force: true }); cleanup() }
})
