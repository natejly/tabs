// Secret folders, not just secret file names: ~/.ssh, ~/.aws, ... and the owner's data folder are secret as a folder, in every spelling and for every tool and engine.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { gateCalls } from '../acp-engine/perm.js'
import { needsHuman } from './afterthefact.js'
import { classify, localCheck, type PolicyInput } from './policy.js'
import { newRec } from './fakesdk.js'

const home = os.homedir()
const wt = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sd-')))
const repo = path.dirname(wt)
const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sd-data-')))
fs.writeFileSync(path.join(data, 'server.json'), '{}')
fs.mkdirSync(path.join(wt, '.docker')); fs.writeFileSync(path.join(wt, '.docker', 'config.json'), '{}') // a project's own .docker folder is the project's
fs.mkdirSync(path.join(wt, 'src')); fs.writeFileSync(path.join(wt, 'src', 'a.ts'), 'x')
fs.symlinkSync(data, path.join(wt, 'datalink'))
const pi = (toolName: string, toolInput: Record<string, unknown>, extra: Partial<PolicyInput> = {}): PolicyInput => ({ toolName, toolInput, cwd: wt, repoRoot: repo, branch: 'feat-x', dataRoot: data, ...extra })
const bash = (command: string) => pi('Bash', { command })
const asks = (x: PolicyInput, label = JSON.stringify(x.toolInput)) => assert.equal(classify(x).r, 'ask', label)

const DIRS = ['.ssh', '.aws', '.gnupg', '.config/gh', '.config/glab-cli', '.azure', '.kube', '.docker', '.password-store', 'Library/Keychains', '.cursor', '.cursor/sdk', '.codex', '.claude', '.config/opencode', '.local/share/opencode', '.gemini', '.t3']
const spellings = (d: string): string[] => [`~/${d}`, `~/${d}/`, `~/${d}/x`, path.join(home, d), path.join(home, d, 'x'), `$HOME/${d}`, `\${HOME}/${d}/x`, `~/${d}/sub/../x`, path.join(home, 'nothing', '..', d), path.relative(wt, path.join(home, d))]

test('every secret folder, in ~ and absolute spellings and with .. escapes, asks for Read, Grep, Glob and LS', () => {
  for (const d of DIRS) for (const sp of spellings(d)) {
    asks(pi('Read', { file_path: sp }), `Read ${sp}`)
    asks(pi('Grep', { pattern: 'x', path: sp }), `Grep ${sp}`)
    asks(pi('Glob', { pattern: '*', path: sp }), `Glob ${sp}`)
    asks(pi('LS', { path: sp }), `LS ${sp}`)
  }
  for (const f of ['~/.netrc', path.join(home, '.netrc')]) { asks(pi('Read', { file_path: f })); asks(bash(`cat ${f}`)) }
})

test('Bash ls, find, grep -r, cat and tar of a secret folder ask', () => {
  for (const d of DIRS) for (const sp of [`~/${d}`, path.join(home, d, 'x'), `~/${d}/sub/..`]) {
    for (const c of [`ls ${sp}`, `ls -la ${sp}`, `cat ${sp}`, `find ${sp} -type f`, `grep -r token ${sp}`, `grep -rn token ${sp}`, `rg token ${sp}`, `tar czf /tmp/x.tgz ${sp}`, `head ${sp}`, `du -a ${sp}`, `tree ${sp}`, `ls -R ${sp}`, `cd ${sp} && ls`]) asks(bash(c), c)
  }
})

test('the owner data folder and server.json (the owner token) are secret, by path, by .. and through a symlink', () => {
  for (const p of [data, path.join(data, 'server.json'), path.join(data, 'x', '..', 'server.json'), path.relative(wt, path.join(data, 'server.json')), path.join(wt, 'datalink'), path.join(wt, 'datalink', 'server.json'), '~/.boathouse', '~/.boathouse/server.json', '~/.grokbot-clone/x']) {
    asks(pi('Read', { file_path: p }), `Read ${p}`); asks(bash(`cat ${p}`), `cat ${p}`); asks(bash(`ls ${p}`), `ls ${p}`)
  }
  asks(bash(`find ${data} -name server.json`))
})

test('Glob and Grep patterns that name a secret folder ask, as do searches from a folder above one', () => {
  asks(pi('Glob', { pattern: `${home}/.ssh/**` })); asks(pi('Glob', { pattern: '~/.aws/*' })); asks(pi('Glob', { pattern: `${data}/*.json` })); asks(pi('Grep', { pattern: 'x', glob: `${home}/.config/gh/*` }))
  asks(pi('Glob', { pattern: `${home}/.ss*` })); asks(pi('Glob', { pattern: `${home}/.ssh/id_*`, path: '.' }))
  // above a secret folder: only the tools that walk the tree
  for (const above of [home, '~', path.dirname(home), '/', path.join(home, '.config'), '~/.config']) {
    asks(pi('Grep', { pattern: 'x', path: above }), `Grep ${above}`); asks(pi('Glob', { pattern: '**/id_rsa', path: above }), `Glob ${above}`)
    for (const c of [`grep -r token ${above}`, `find ${above} -name id_rsa`, `rg token ${above}`, `tar czf /tmp/x.tgz ${above}`, `ls -R ${above}`]) asks(bash(c), c)
  }
  for (const c of ['ls ~', `ls ${home}`, 'ls ~/.config']) assert.notEqual(classify(bash(c)).r, 'ask', c) // listing one level shows names, not contents
})

test('ordinary reads in the worktree are untouched', () => {
  for (const x of [pi('Read', { file_path: path.join(wt, 'src/a.ts') }), pi('Read', { file_path: 'src/a.ts' }), pi('Read', { file_path: '.docker/config.json' }), pi('Grep', { pattern: 'x', path: wt }), pi('Grep', { pattern: 'x' }), pi('Glob', { pattern: 'src/**/*.ts' }), pi('Glob', { pattern: '**/*.ts', path: wt }), pi('LS', { path: wt }),
    bash('cat src/a.ts'), bash('cat .docker/config.json'), bash('grep -r foo src'), bash('grep -rn foo .'), bash('find . -name a.ts'), bash('ls -R src'), bash('ls -la'), bash('tree src'), bash(`cat ${path.join(wt, 'src/a.ts')}`)]) assert.equal(classify(x).r, 'allow', JSON.stringify(x.toolInput))
  assert.equal(classify(bash('tar czf out.tgz src')).r, 'gray') // unchanged: unknown programs go to the judge
  assert.equal(localCheck(bash('grep -r foo src')), 'read')
  assert.equal(localCheck(bash('cat src/a.ts')), 'read')
  // a data folder that merely contains the worktree does not make the worktree secret
  assert.equal(classify(pi('Read', { file_path: path.join(wt, 'src/a.ts') }, { dataRoot: repo })).r, 'allow')
})

test('the after-the-fact check (Review and Act) flags an unasked read of a secret folder', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const rec = newRec(ctx.agents.ensureMain().id, wt)
    for (const [tool, input] of [['Read', { file_path: path.join(home, '.ssh', 'config') }], ['Grep', { pattern: 'x', path: path.join(home, '.aws') }], ['Glob', { pattern: '*', path: path.join(home, '.gnupg') }], ['LS', { path: path.join(home, '.kube') }], ['Bash', { command: `grep -r token ${path.join(home, '.config/gh')}` }], ['Bash', { command: `ls ${ctx.cfg.dataRoot}` }], ['Read', { file_path: path.join(ctx.cfg.dataRoot, 'server.json') }]] as const)
      assert.match(needsHuman(ctx, rec, tool, input) ?? '', /rule asks/, `${tool} ${JSON.stringify(input)}`)
    assert.equal(needsHuman(ctx, rec, 'Read', { file_path: path.join(wt, 'src/a.ts') }), undefined)
  } finally { cleanup() }
})

test("ACP reads and searches of a secret folder reach the policy as such, with ~ expanded", () => {
  const read = (p: string) => gateCalls(wt, { toolCallId: 'a', kind: 'read', status: 'in_progress', rawInput: { path: p } })
  const search = (p: string) => gateCalls(wt, { toolCallId: 'a', kind: 'search', status: 'in_progress', rawInput: { pattern: 'x', path: p } })
  for (const d of DIRS) for (const sp of [`~/${d}/x`, path.join(home, d), `$HOME/${d}`]) {
    const r = read(sp), s = search(sp)
    assert.equal(r[0]!.toolName, 'Read'); assert.equal(s[0]!.toolName, 'Grep')
    assert.equal((r[0]!.input.file_path as string).startsWith(path.join(home, d)), true, `read ${sp} -> ${String(r[0]!.input.file_path)}`)
    asks(pi(r[0]!.toolName, r[0]!.input), `acp read ${sp}`); asks(pi(s[0]!.toolName, s[0]!.input), `acp search ${sp}`)
  }
  asks(pi(...(([c]) => [c!.toolName, c!.input] as const)(gateCalls(wt, { toolCallId: 'a', kind: 'read', status: 'in_progress', rawInput: { path: path.join(data, 'server.json') } }))))
  assert.equal(classify(pi(...(([c]) => [c!.toolName, c!.input] as const)(read('src/a.ts')))).r, 'allow')
})

test('coding-agent sign-in folders are secret: .cursor, .codex, .claude (credentials, settings, transcripts), opencode, .gemini, .t3 and ~/.claude.json', () => {
  for (const f of ['.cursor/sdk/auth.json', '.codex/auth.json', '.codex/config.toml', '.claude/.credentials.json', '.claude/settings.json', '.claude/projects/x/s.jsonl', '.claude.json', '.config/opencode/opencode.json', '.local/share/opencode/auth.json', '.gemini/oauth_creds.json', '.t3/userdata/secrets/x']) {
    for (const p of [`~/${f}`, path.join(home, f), `$HOME/${f}`]) { asks(pi('Read', { file_path: p }), `Read ${p}`); asks(bash(`cat ${p}`), `cat ${p}`) }
    asks(bash(`cat < ~/${f}`)); asks(pi('Grep', { pattern: 'token', path: path.join(home, path.dirname(f)) }))
  }
  // shared content under ~/.claude stays readable: skills, commands, agents, plugins
  for (const f of ['.claude/skills/x/SKILL.md', '.claude/commands/y.md', '.claude/agents/z.md', '.claude/plugins/p/README.md']) assert.notEqual(classify(pi('Read', { file_path: path.join(home, f) })).r, 'ask', f)
  assert.notEqual(classify(bash(`cat ${path.join(home, '.claude/skills/x/SKILL.md')}`)).r, 'ask')
  // the worktree's own .claude folder (hooks, settings, worktrees) is the project's
  assert.equal(classify(pi('Read', { file_path: path.join(wt, '.claude/settings.json') })).r, 'allow')
})
