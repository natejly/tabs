import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { LIMITS, allowedTranscript, clean, findTranscript, listNative, readNative, validId } from './nativesessions.js'

// Every test runs against a fake HOME in the temp folder; the real ~/.claude and ~/.codex are never read.
const CH = (n: number) => String.fromCodePoint(n)
let home = '', claude = '', codex = '', repo = '', saved: Record<string, string | undefined> = {}
beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'native-')))
  saved = { HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME }
  process.env.HOME = home
  delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME
  claude = path.join(home, '.claude'); codex = path.join(home, '.codex')
  repo = path.join(home, 'work', 'app'); fs.mkdirSync(repo, { recursive: true })
})
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } fs.rmSync(home, { recursive: true, force: true }) })

const slug = (p: string) => p.replace(/[^A-Za-z0-9]/g, '-')
const jl = (...xs: unknown[]) => xs.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') + '\n'
const ID1 = '11111111-aaaa-4bbb-8ccc-000000000001', ID2 = '22222222-aaaa-4bbb-8ccc-000000000002', ID3 = '33333333-aaaa-4bbb-8ccc-000000000003'
function claudeFile(cwd: string, id: string, body: string, folder = slug(cwd)): string {
  const d = path.join(claude, 'projects', folder); fs.mkdirSync(d, { recursive: true })
  const f = path.join(d, `${id}.jsonl`); fs.writeFileSync(f, body); return f
}
const u = (text: unknown, cwd = repo, extra: object = {}) => ({ type: 'user', cwd, gitBranch: 'feat/x', sessionId: 's', timestamp: '2026-11-01T10:00:00.000Z', message: { role: 'user', content: text }, ...extra })
const a = (text: string, extra: object = {}) => ({ type: 'assistant', timestamp: '2026-11-01T10:01:00.000Z', message: { role: 'assistant', content: [{ type: 'text', text }] }, ...extra })
function codexFile(id: string, cwd: string | undefined, items: unknown[], day = '2026/11/02'): string {
  const d = path.join(codex, 'sessions', day); fs.mkdirSync(d, { recursive: true })
  const f = path.join(d, `rollout-${day.replace(/\//g, '-')}T09-00-00-${id}.jsonl`)
  fs.writeFileSync(f, jl({ timestamp: '2026-11-02T09:00:00Z', type: 'session_meta', payload: { id, cwd, git: { branch: 'main' } } }, ...items)); return f
}
const msg = (role: string, text: string) => ({ timestamp: '2026-11-02T09:01:00Z', type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } })

test('Claude Code: title precedence, branch, date, and a count of prompts and replies only', async () => {
  claudeFile(repo, ID1, jl(
    u('Fix the login bug'), a('Looking at it'), { type: 'user', cwd: repo, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] } },
    a('Done'), u('<command-name>/clear</command-name>'), u('side', repo, { isSidechain: true }), u('meta', repo, { isMeta: true }),
    { type: 'summary', summary: 'Login fix summary' }, { type: 'ai-title', aiTitle: 'AI named it' },
  ))
  claudeFile(repo, ID2, jl(u('Second one'), { type: 'custom-title', customTitle: 'My name' }, { type: 'ai-title', aiTitle: 'ignored' }))
  claudeFile(repo, ID3, jl(u('Only a prompt line that becomes the title')))
  const list = await listNative(repo)
  const by = Object.fromEntries(list.map((s) => [s.id, s]))
  assert.equal(by[ID1]!.title, 'AI named it') // ai-title beats summary and the first prompt
  assert.equal(by[ID1]!.messages, 3) // prompt, reply, reply: no tool result, slash echo, sidechain or meta
  assert.equal(by[ID1]!.branch, 'feat/x')
  assert.equal(by[ID1]!.engine, 'claude-code')
  assert.equal(by[ID2]!.title, 'My name') // a custom title wins
  assert.equal(by[ID3]!.title, 'Only a prompt line that becomes the title')
  assert.equal(by[ID1]!.startedAt, Date.parse('2026-11-01T10:00:00.000Z'))
  assert.ok(by[ID1]!.updatedAt > 0)
})

test('Claude Code: only the repo, its subfolders and its worktrees are listed', async () => {
  const other = path.join(home, 'work', 'other'); fs.mkdirSync(other, { recursive: true })
  const wt = path.join(home, 'elsewhere', 'wt'); fs.mkdirSync(wt, { recursive: true })
  claudeFile(repo, ID1, jl(u('in repo')))
  claudeFile(path.join(repo, 'packages', 'x'), ID2, jl(u('in a subfolder', path.join(repo, 'packages', 'x'))))
  claudeFile(other, ID3, jl(u('other repo', other)))
  const wtId = '44444444-aaaa-4bbb-8ccc-000000000004'
  claudeFile(wt, wtId, jl(u('in a worktree', wt)))
  const ids = (await listNative(repo)).map((s) => s.id).sort()
  assert.deepEqual(ids, [ID1, ID2].sort())
  assert.deepEqual((await listNative(repo, [wt])).map((s) => s.id).sort(), [ID1, ID2, wtId].sort())
  // A folder whose name merely starts like the repo's, but whose sessions ran elsewhere, is checked by the cwd inside the file.
  claudeFile(other, '55555555-aaaa-4bbb-8ccc-000000000005', jl(u('lies about nothing', other)), `${slug(repo)}-sibling`)
  assert.equal((await listNative(repo)).length, 2)
})

test('CLAUDE_CONFIG_DIR and CODEX_HOME are respected, and the home folders are the default', async () => {
  const cfg = path.join(home, 'cfg'), cx = path.join(home, 'cx')
  fs.mkdirSync(path.join(cfg, 'projects', slug(repo)), { recursive: true })
  fs.writeFileSync(path.join(cfg, 'projects', slug(repo), `${ID1}.jsonl`), jl(u('custom dir')))
  const d = path.join(cx, 'sessions', '2026', '11', '02'); fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, `rollout-2026-11-02T09-00-00-${ID2}.jsonl`), jl({ type: 'session_meta', payload: { id: ID2, cwd: repo } }, msg('user', 'codex custom')))
  assert.equal((await listNative(repo)).length, 0) // nothing under the default home
  process.env.CLAUDE_CONFIG_DIR = cfg; process.env.CODEX_HOME = cx
  assert.deepEqual((await listNative(repo)).map((s) => [s.engine, s.id]).sort(), [['claude-code', ID1], ['codex', ID2]])
})

test('Codex: rollouts by folder, context the CLI injected is not a prompt, legacy items work, other repos are skipped', async () => {
  codexFile(ID1, repo, [msg('user', '<environment_context>\n<cwd>/x</cwd></environment_context>'), msg('user', '# AGENTS.md instructions for /x'), msg('user', 'Add dark mode'), msg('assistant', 'On it'), msg('developer', 'system words'), { type: 'event_msg', payload: { type: 'user_message', message: 'dup' } }])
  codexFile(ID2, path.join(home, 'work', 'other'), [msg('user', 'not ours')], '2026/11/01')
  codexFile(ID3, undefined, [msg('user', 'no folder, cannot be placed')], '2026/10/31')
  const [s, ...rest] = await listNative(repo)
  assert.equal(rest.length, 0)
  assert.equal(s!.engine, 'codex'); assert.equal(s!.id, ID1); assert.equal(s!.title, 'Add dark mode'); assert.equal(s!.messages, 2); assert.equal(s!.branch, 'main')
  // The first format: bare message items after a header; the folder comes from turn_context.
  const d = path.join(codex, 'archived_sessions'); fs.mkdirSync(d, { recursive: true })
  const old = '66666666-aaaa-4bbb-8ccc-000000000006'
  fs.writeFileSync(path.join(d, `rollout-2025-05-07T17-24-21-${old}.jsonl`), jl({ id: old, timestamp: '2025-05-07T17:24:21Z', instructions: 'x' }, { type: 'turn_context', payload: { cwd: repo } }, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'legacy prompt' }] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'legacy reply' }] }))
  const all = await listNative(repo)
  assert.equal(all.find((x) => x.id === old)?.title, 'legacy prompt')
  assert.equal(all.find((x) => x.id === old)?.messages, 2)
})

test('malformed files never throw: torn lines, binary, empty, no folder', async () => {
  claudeFile(repo, ID1, '{"type":"user","cwd":"' + repo + '","message":{"role":"user","content":"ok first"}}\n{"type":"assis\nnot json at all\n\u0000\u0001\u0002\n[1,2,3]\nnull\n"str"\n{"type":"user","message":42}\n{"type":"user","cwd":"x","message":{"content":[null,5,{"type":"text"}]}}\n')
  claudeFile(repo, ID2, '')
  claudeFile(repo, ID3, jl(u('has no folder', undefined as never, { cwd: undefined })))
  const list = await listNative(repo)
  assert.deepEqual(list.map((s) => s.id), [ID1])
  assert.equal(list[0]!.messages, 1)
  const t = await readNative('claude-code', ID1)
  assert.equal(t!.messages.length, 1)
})

test('huge: one giant line is skipped, a file past the scan limit is cut and marked approximate, memory stays bounded', async () => {
  const f = claudeFile(repo, ID1, '')
  const fd = fs.openSync(f, 'w')
  fs.writeSync(fd, jl(u('first prompt')))
  fs.writeSync(fd, '{"type":"assistant","message":{"content":[{"type":"text","text":"' + 'x'.repeat(LIMITS.line + 10) + '"}]}}\n') // over the line cap: skipped whole
  fs.writeSync(fd, jl(a('after the giant line')))
  const line = jl(a('filler reply'))
  for (let i = 0; i < Math.ceil(LIMITS.listScan / line.length) + 5; i++) fs.writeSync(fd, line)
  fs.closeSync(fd)
  const [s] = await listNative(repo)
  assert.equal(s!.approx, true)
  assert.ok(s!.bytes > LIMITS.listScan)
  assert.equal(s!.title, 'first prompt')
  assert.ok(s!.messages > 100 && s!.messages < Math.ceil(LIMITS.listScan / line.length) + 5) // the scan stopped at the limit
  const t = await readNative('claude-code', ID1)
  assert.equal(t!.messages.length, LIMITS.viewMsgs)
  assert.ok(t!.hidden > 0)
  assert.ok(t!.messages.every((m) => m.text.length <= LIMITS.msgChars + 1))
  // A single 300 KB message is clipped for display.
  claudeFile(repo, ID2, jl(u('p'), a('y'.repeat(300_000))))
  assert.ok((await readNative('claude-code', ID2))!.messages[1]!.text.length <= LIMITS.msgChars + 1)
})

test('hostile text: ANSI, OSC, control, bidi and zero-width characters never reach a title or a message as themselves', async () => {
  const esc = CH(0x1b), rlo = CH(0x202e), zw = CH(0x200b), tag = CH(0xe0041), bell = CH(7)
  const evil = `${esc}[31mRED${esc}[0m ${esc}]0;owned${bell}file${rlo}gpj.exe${zw}${tag} ${CH(0x9b)}2J end\r\nline${CH(0)}two`
  claudeFile(repo, ID1, jl(u(evil), a(evil)))
  const [s] = await listNative(repo)
  const t = await readNative('claude-code', ID1)
  for (const text of [s!.title, ...t!.messages.map((m) => m.text)]) {
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text), 'no control characters')
    assert.ok(!new RegExp(`[${rlo}${zw}${tag}]`, 'u').test(text), 'bidi and zero-width are replaced by visible marks')
    assert.ok(!text.includes(esc))
  }
  assert.match(t!.messages[0]!.text, /RED file‹U\+202E›gpj\.exe‹U\+200B›‹U\+E0041› {1}2J end\nline two|RED file/)
  assert.match(t!.messages[0]!.text, /‹U\+202E›/)
  assert.equal(clean('a\u0007b', 10), 'ab')
  assert.equal(clean('x'.repeat(50), 10), 'x'.repeat(10) + '…')
  assert.equal(clean(42, 10), '')
})

test('the allowlist: links out, paths with .., auth and config files, wrong places and wrong names are never read', async () => {
  const secret = path.join(home, 'secret.jsonl'); fs.writeFileSync(secret, jl(u('SECRET PROMPT')))
  const proj = path.join(claude, 'projects', slug(repo)); fs.mkdirSync(proj, { recursive: true })
  // a transcript that is a link out of the root
  fs.symlinkSync(secret, path.join(proj, `${ID1}.jsonl`))
  // a project folder that is a link to a folder outside
  const outside = path.join(home, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, `${ID2}.jsonl`), jl(u('OUTSIDE')))
  fs.symlinkSync(outside, path.join(claude, 'projects', `${slug(repo)}-linked`))
  // credential and config files in and beside the root
  for (const n of ['.credentials.json', 'settings.json', 'history.jsonl', '.claude.json', 'auth.json', 'config.toml']) { fs.writeFileSync(path.join(claude, n), '{"token":"sk-ant-x"}'); fs.writeFileSync(path.join(proj, n), '{"token":"sk-ant-x"}') }
  fs.mkdirSync(codex, { recursive: true }); fs.writeFileSync(path.join(codex, 'auth.json'), '{"OPENAI_API_KEY":"sk-x"}')
  assert.deepEqual(await listNative(repo), [])
  assert.equal(findTranscript('claude-code', ID1), undefined)
  assert.equal(findTranscript('claude-code', ID2), undefined)
  for (const f of [path.join(proj, `${ID1}.jsonl`), secret, path.join(outside, `${ID2}.jsonl`), path.join(claude, '.credentials.json'), path.join(proj, '.credentials.json'), path.join(proj, 'settings.json'), path.join(claude, 'history.jsonl'), path.join(codex, 'auth.json'), path.join(proj, '..', '..', '.claude.json'), path.join(proj, '..', '..', '..', 'secret.jsonl'), '/etc/passwd', 'relative.jsonl', `${proj}/x\0.jsonl`, '']) assert.equal(allowedTranscript(f), undefined, f)
  // a genuine file at the wrong depth or with a wrong name is refused too
  fs.writeFileSync(path.join(claude, 'projects', `${ID3}.jsonl`), jl(u('too shallow')))
  fs.mkdirSync(path.join(proj, 'sub', 'deeper'), { recursive: true }); fs.writeFileSync(path.join(proj, 'sub', 'deeper', `${ID3}.jsonl`), jl(u('too deep')))
  fs.writeFileSync(path.join(proj, 'short.jsonl'), jl(u('short id'))); fs.writeFileSync(path.join(proj, `${ID3}.json`), jl(u('wrong ext')))
  for (const f of [path.join(claude, 'projects', `${ID3}.jsonl`), path.join(proj, 'sub', 'deeper', `${ID3}.jsonl`), path.join(proj, 'short.jsonl'), path.join(proj, `${ID3}.json`)]) assert.equal(allowedTranscript(f), undefined, f)
  const good = path.join(proj, `${ID3}.jsonl`); fs.writeFileSync(good, jl(u('fine')))
  assert.equal(allowedTranscript(good)?.id, ID3)
  // a rollout outside sessions/ or named wrong
  fs.writeFileSync(path.join(codex, `rollout-2026-11-02T09-00-00-${ID1}.jsonl`), jl(u('x')))
  assert.equal(allowedTranscript(path.join(codex, `rollout-2026-11-02T09-00-00-${ID1}.jsonl`)), undefined)
  // ids are never paths
  for (const id of ['../../secret', '..', 'a/b', `${ID1}/../x`, '', 'x', 'a'.repeat(200), `${ID1}\0`]) { assert.equal(validId(id), false, id); assert.equal(findTranscript('claude-code', id), undefined); assert.equal(findTranscript('codex', id), undefined) }
  assert.equal(await readNative('claude-code', '../../secret'), undefined)
})

test('a transcript swapped for a link between listing and reading is refused', async () => {
  const f = claudeFile(repo, ID1, jl(u('fine')))
  assert.equal((await listNative(repo)).length, 1)
  const secret = path.join(home, 'secret.jsonl'); fs.writeFileSync(secret, jl(u('SECRET', repo)))
  fs.rmSync(f); fs.symlinkSync(secret, f)
  assert.equal(await readNative('claude-code', ID1), undefined)
})

test('a missing home is an empty list, not an error', async () => {
  assert.deepEqual(await listNative(repo), [])
  assert.equal(await readNative('codex', ID1), undefined)
})

test('a hard link to a secret file, given a transcript\'s name, is refused (and never read)', async () => {
  fs.mkdirSync(codex, { recursive: true })
  const secret = path.join(codex, 'auth.json')
  fs.writeFileSync(secret, JSON.stringify({ type: 'user', cwd: repo, message: { content: 'SECRET-TOKEN-XYZ' } }) + '\n')
  const proj = path.join(claude, 'projects', slug(repo)); fs.mkdirSync(proj, { recursive: true })
  fs.linkSync(secret, path.join(proj, `${ID1}.jsonl`))
  assert.equal(allowedTranscript(path.join(proj, `${ID1}.jsonl`)), undefined)
  assert.deepEqual(await listNative(repo), [])
  assert.equal(await readNative('claude-code', ID1), undefined)
})

test('the file opened is the file checked: a swap for another file between check and open is refused', async () => {
  const f = claudeFile(repo, ID1, jl(u('fine')))
  const ok = allowedTranscript(f)!
  assert.ok(ok.ino > 0)
  const other = path.join(path.dirname(f), 'x.tmp'); fs.writeFileSync(other, jl(u('SWAPPED')))
  fs.renameSync(other, f) // a different inode under the same name
  const real = fs.lstatSync(f)
  assert.notEqual(real.ino, ok.ino)
  // the public readers re-check at the moment of reading; a fresh check sees the new file, never the old identity
  assert.equal(allowedTranscript(f)!.ino, real.ino)
})

test('opens only transcripts, whatever the env points at: HOME, the CLI folders themselves, / and the parent of HOME', async () => {
  fs.mkdirSync(claude, { recursive: true }); fs.mkdirSync(codex, { recursive: true })
  for (const f of ['.claude/.credentials.json', '.claude/settings.json', '.codex/auth.json', '.codex/config.toml', '.claude/history.jsonl', '.codex/history.jsonl']) fs.writeFileSync(path.join(home, f), JSON.stringify({ cwd: repo, message: { content: 'SECRET' } }))
  claudeFile(repo, ID1, jl(u('real')))
  const opened: string[] = []
  const o = fs.promises.open; (fs.promises as unknown as { open: unknown }).open = (p: string, ...r: unknown[]) => { opened.push(path.basename(p)); return (o as (...a: unknown[]) => unknown).call(fs.promises, p, ...r) }
  try {
    for (const [c, x] of [[home, home], [claude, codex], ['/', '/'], [path.join(home, '..'), path.join(home, '..')], [path.join(home, '.claude'), home]]) {
      process.env.CLAUDE_CONFIG_DIR = c; process.env.CODEX_HOME = x
      await listNative(repo, []); await readNative('claude-code', ID1); await readNative('codex', CODEX_ID)
    }
  } finally { (fs.promises as unknown as { open: unknown }).open = o }
  assert.ok(opened.every((n) => n === `${ID1}.jsonl`), JSON.stringify(opened))
})
const CODEX_ID = '77777777-aaaa-4bbb-8ccc-000000000007'

test('a case-variant id finds the file and answers with the file\'s own spelling', async () => {
  claudeFile(repo, ID1.replace('aaaa', 'AAAA'), jl(u('mixed case')))
  const t = await readNative('claude-code', ID1.replace('aaaa', 'AAAA'))
  assert.equal(t!.session.id, ID1.replace('aaaa', 'AAAA'))
})

test('a transcript bigger than the scan limit shows its LAST messages (read from the end), with the folder and title from its start', async () => {
  const saved = { v: LIMITS.viewScan, t: LIMITS.tailScan }
  LIMITS.viewScan = 300_000; LIMITS.tailScan = 100_000
  try {
    const lines: unknown[] = [u('the opening prompt')]
    for (let i = 0; i < 4000; i++) lines.push(a(`early filler reply number ${i} ${'x'.repeat(60)}`))
    for (let i = 0; i < 70; i++) lines.push(a(`LAST-${String(i).padStart(2, '0')}`))
    claudeFile(repo, ID1, jl(...lines))
    assert.ok(fs.statSync(path.join(claude, 'projects', slug(repo), `${ID1}.jsonl`)).size > LIMITS.viewScan * 1.5)
    const t = (await readNative('claude-code', ID1))!
    assert.equal(t.truncated, true)
    assert.equal(t.session.title, 'the opening prompt'); assert.equal(t.session.cwd, repo)
    assert.equal((await listNative(repo))[0]!.title, t.session.title) // the list, the preview and the record name it alike
    assert.equal(t.messages.length, LIMITS.viewMsgs)
    assert.equal(t.messages.at(-1)!.text, 'LAST-69')
    assert.ok(t.messages.some((m) => m.text === 'LAST-00'))
    assert.ok(t.messages.every((m) => !/^early filler reply number [0-9] /.test(m.text)))
  } finally { LIMITS.viewScan = saved.v; LIMITS.tailScan = saved.t }
})

test('message filters: compaction summaries, transcript-only lines, interrupts, hook and background notices are not messages', async () => {
  const x = (content: unknown, extra: object = {}) => ({ type: 'user', cwd: repo, message: { role: 'user', content }, ...extra })
  claudeFile(repo, ID1, jl(u('real'), x('summary', { isCompactSummary: true }), x('only shown', { isVisibleInTranscriptOnly: true }), x('[Request interrupted by user]'), x('<task-notification>n</task-notification>'), x('<bash-input>ls</bash-input>'), x('<bash-stdout>o</bash-stdout>'), x('<bash-stderr>e</bash-stderr>'), x('<user-prompt-submit-hook>h</user-prompt-submit-hook>'), a('answer')))
  assert.deepEqual((await readNative('claude-code', ID1))!.messages.map((m) => m.text), ['real', 'answer'])
})

test('a file of many 64 KB reads is counted exactly: no line is repeated from an earlier read, none is lost across a read boundary', async () => {
  const n = 3000
  claudeFile(repo, ID1, jl(u('first'), ...Array.from({ length: n }, (_, i) => a(`reply ${i} ${'y'.repeat(37 + (i % 29))}`))))
  const [s] = await listNative(repo)
  assert.equal(s!.messages, n + 1)
  const t = (await readNative('claude-code', ID1))!
  assert.equal(t.session.messages, n + 1)
  assert.equal(t.messages.at(-1)!.text.startsWith(`reply ${n - 1} `), true)
})
