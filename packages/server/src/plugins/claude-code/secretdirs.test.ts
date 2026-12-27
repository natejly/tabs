// Secret folders, not just secret file names: ~/.ssh, ~/.aws, ... and the owner's data folder are secret as a folder, in every spelling and for every tool and engine.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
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

const DIRS = ['.ssh', '.aws', '.gnupg', '.config/gh', '.config/glab-cli', '.azure', '.kube', '.docker', '.password-store', 'Library/Keychains', '.cursor', '.cursor/sdk', '.config/cursor', '.grok', '.codex', '.claude', '.config/opencode', '.local/share/opencode', '.gemini', '.t3']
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

test('~/.cursor/projects (the CLI\'s own transcripts) is open to read; the rest of ~/.cursor stays secret', () => {
  const tr = path.join(home, '.cursor', 'projects', 'foo', 'agent-transcripts')
  for (const p of [tr, `~/.cursor/projects/foo/agent-transcripts`]) {
    assert.notEqual(classify(pi('Read', { file_path: p })).r, 'ask', `Read ${p}`)
    assert.notEqual(classify(pi('Glob', { pattern: '*', path: p })).r, 'ask', `Glob ${p}`)
  }
  asks(pi('Read', { file_path: path.join(home, '.cursor', 'sdk', 'auth.json') }))
  asks(pi('Glob', { pattern: '*', path: path.join(home, '.cursor') }))
  asks(pi('Write', { file_path: path.join(tr, 'x.md'), content: 'x' })) // a write outside the worktree still asks
})

test('Cursor\'s own mcp__cursor__ tools are judged by the paths they name; other mcp__ tools stay unknown', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const cur = newRec(ctx.agents.ensureMain().id, wt, { engine: 'cursor-cli' })
    const other = newRec(ctx.agents.ensureMain().id, wt)
    const tool = 'mcp__cursor__getMcpTools'
    assert.equal(needsHuman(ctx, cur, tool, { server: 'cursor', toolName: 'Task' }), undefined)
    assert.match(needsHuman(ctx, cur, tool, { server: 'cursor', paths: [path.join(home, '.ssh', 'id_rsa')] }) ?? '', /rule asks/)
    assert.match(needsHuman(ctx, cur, tool, { args: { file: path.join(home, '.ssh') } }) ?? '', /rule asks/)
    assert.match(needsHuman(ctx, other, tool, { server: 'cursor', toolName: 'Task' }) ?? '', /does not know/)
    assert.match(needsHuman(ctx, cur, 'mcp__github__create_issue', { title: 'x' }) ?? '', /does not know/)
  } finally { cleanup() }
})

test('a prompt that mentions a folder, a variable or a secret is prose, not a path: only the paths a call names are judged (mcp__cursor__ and mcp__grok__)', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const prose = 'Make the title page red. Add `\\usepackage{xcolor}` and `\\definecolor{red}{rgb}{1,0,0}` to the preamble. Do not touch /.claude or /.cursor or /.codex or /.ssh or /.aws folders; cost is $5 and `echo $HOME` is not needed.'
    for (const [engine, tool] of [['cursor-cli', 'mcp__cursor__task'], ['grok', 'mcp__grok__task']] as const) {
      const rec = newRec(ctx.agents.ensureMain().id, wt, { engine })
      assert.equal(needsHuman(ctx, rec, tool, { prompt: prose, description: 'LaTeX' }), undefined, `${tool} prose`)
      assert.equal(needsHuman(ctx, rec, tool, { prompt: [prose], nested: { a: prose } }), undefined, `${tool} nested prose`)
      // a prompt only mentions paths, variables and secret folders for the subagent to read: words, not a file access, so it is not stopped
      for (const mention of ['Open /home/nate/Thesis/.env.mac and `summarize` it.', 'Do not read /.boathouse/server.json today', 'Read ${HOME}/.ssh/id_rsa please', 'Run it in /tmp/$(id)/x now', 'Run it in /tmp/`id`/x now', 'Look at `~/.ssh/id_rsa`.', 'Compile with "$THESIS/main.tex" as the root.'])
        assert.equal(needsHuman(ctx, rec, tool, { prompt: mention, description: 'x' }), undefined, `${tool} prose: ${mention}`)
      // a path the call itself names (an argument called path, filePath, paths, targetDirectories, workingDirectory) is still judged: a secret, a variable or a substitution asks
      assert.match(needsHuman(ctx, rec, tool, { prompt: 'x', filePath: '/home/nate/Thesis/.env.mac' }) ?? '', /rule asks/, `${tool} .env.mac`)
      assert.match(needsHuman(ctx, rec, tool, { query: 'x', targetDirectories: ['src', '~/.ssh'] }) ?? '', /rule asks/, `${tool} .ssh in an array`)
      assert.match(needsHuman(ctx, rec, tool, { nested: { workingDirectory: '/.boathouse' } }) ?? '', /rule asks/, `${tool} nested .boathouse`)
      assert.match(needsHuman(ctx, rec, tool, { paths: ['${HOME}/.ssh/id_rsa'] }) ?? '', /rule asks/, `${tool} variable path`)
      assert.match(needsHuman(ctx, rec, tool, { path: '/tmp/$(id)/x' }) ?? '', /shell variable/, `${tool} substitution path`)
      assert.equal(needsHuman(ctx, rec, tool, { prompt: 'x', path: 'src/a.ts' }), undefined, `${tool} ordinary path`)
      assert.match(needsHuman(ctx, rec, tool, { path: '~/.aws/credentials' }) ?? '', /rule asks/, `${tool} single path`)
      assert.match(needsHuman(ctx, rec, tool, { path: '/tmp/$X/y' }) ?? '', /shell variable/, `${tool} single path with $`)
    }
    // the other engine's prefix is not its own tool
    assert.match(needsHuman(ctx, newRec(ctx.agents.ensureMain().id, wt, { engine: 'grok' }), 'mcp__cursor__task', { prompt: 'x' }) ?? '', /does not know/)
    assert.match(needsHuman(ctx, newRec(ctx.agents.ensureMain().id, wt, { engine: 'cursor-cli' }), 'mcp__grok__task', { prompt: 'x' }) ?? '', /does not know/)
    assert.match(needsHuman(ctx, newRec(ctx.agents.ensureMain().id, wt, { engine: 'grok' }), 'mcp__github__create_issue', { title: 'x' }) ?? '', /does not know/)
  } finally { cleanup() }
})

test('Reads and commands that name a real secret still ask', () => {
  asks(pi('Read', { file_path: '/home/nate/Thesis/.env.mac' }))
  assert.match(classify(pi('Read', { file_path: '/home/nate/Thesis/.env.mac' })).why, /secrets or credentials/)
  asks(pi('Read', { file_path: 'x/.env.mac' }))
  asks(bash('cat ${HOME}/.ssh/id_rsa'))
  asks(bash('cat "${HOME}/.ssh/id_rsa"'))
})

const cur = { engine: 'cursor-cli' }
const notAsk = (x: PolicyInput, label = JSON.stringify(x.toolInput)) => assert.notEqual(classify(x).r, 'ask', label)

test('cursor-cli reads its own ~/.cursor state, but sign-in files, writes and other secret folders still ask', () => {
  for (const sp of ['~/.cursor', `${home}/.cursor`, '~/.cursor/', path.relative(wt, path.join(home, '.cursor'))]) { notAsk(pi('Glob', { pattern: '**/*grok*', path: sp }, cur), `Glob ${sp}`); notAsk(pi('LS', { path: sp }, cur), `LS ${sp}`) }
  for (const f of ['~/.cursor/cli-config.json', path.join(home, '.cursor', 'cli-config.json')]) notAsk(pi('Read', { file_path: f }, cur), `Read ${f}`)
  for (const f of ['~/.cursor/sdk/auth.json', path.join(home, '.cursor', 'auth.json'), '~/.cursor/credentials.json', '~/.cursor/x/credentials.json']) asks(pi('Read', { file_path: f }, cur), `Read ${f}`)
  asks(pi('Write', { file_path: '~/.cursor/projects/x/notes.md', content: 'x' }, cur), 'Write under ~/.cursor/projects')
  asks(pi('Write', { file_path: '~/.cursor/cli-config.json', content: 'x' }, cur), 'Write ~/.cursor/cli-config.json')
  asks(bash('cat ~/.ssh/id_rsa'), 'Bash cat id_rsa'); asks(pi('Bash', { command: 'cat ~/.ssh/id_rsa' }, cur), 'cursor Bash cat id_rsa')
  for (const d of ['.ssh', '.aws', '.codex', '.claude', '.config/gh']) asks(pi('Read', { file_path: `~/${d}/x` }, cur), `cursor Read ~/${d}/x`)
  // the exception is the Cursor engine's alone
  for (const sp of ['~/.cursor', '~/.cursor/cli-config.json']) { asks(pi('Glob', { pattern: '*', path: sp }), `no engine ${sp}`); asks(pi('Read', { file_path: sp }, { engine: 'claude-code' }), `claude ${sp}`); asks(pi('Read', { file_path: sp }, { engine: 'codex-cli' }), `codex ${sp}`) }
})

test('a Grok session reads its own ~/.grok state, but its sign-in files, writes and other secret folders still ask', () => {
  const grok = { engine: 'grok' }
  for (const p of ['~/.grok', path.join(home, '.grok', 'skills', 'x', 'SKILL.md'), '~/.grok/sessions/a/out.log']) { notAsk(pi('Read', { file_path: p }, grok), `Read ${p}`); notAsk(pi('Grep', { pattern: 'x', path: p }, grok), `Grep ${p}`) }
  for (const f of ['~/.grok/auth.json', path.join(home, '.grok', 'mcp_credentials.json')]) asks(pi('Read', { file_path: f }, grok), `Read ${f}`)
  asks(pi('Write', { file_path: '~/.grok/config.toml', content: 'x' }, grok), 'Write ~/.grok/config.toml')
  for (const d of ['.cursor', '.codex', '.ssh']) asks(pi('Read', { file_path: `~/${d}/x` }, grok), `grok Read ~/${d}/x`)
  for (const engine of [undefined, 'cursor-cli', 'claude-code', 'codex-cli']) asks(pi('Read', { file_path: '~/.grok/config.toml' }, engine ? { engine } : {}), `${engine} Read ~/.grok`)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const rec = newRec(ctx.agents.ensureMain().id, wt, { engine: 'grok' })
    assert.equal(needsHuman(ctx, rec, 'Read', { file_path: path.join(home, '.grok', 'sessions', 'a', 'out.log') }), undefined)
    assert.match(needsHuman(ctx, rec, 'Read', { file_path: path.join(home, '.grok', 'auth.json') }) ?? '', /rule asks/)
  } finally { cleanup() }
})

test('the after-the-fact check lets a cursor-cli search of ~/.cursor run, and still flags it for other engines', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const input = { pattern: '**/*grok*', path: path.join(home, '.cursor') }
    const rec = newRec(ctx.agents.ensureMain().id, wt)
    assert.match(needsHuman(ctx, rec, 'Glob', input) ?? '', /rule asks/)
    assert.match(needsHuman(ctx, { ...rec, engine: 'claude-code' }, 'Glob', input) ?? '', /rule asks/)
    assert.equal(needsHuman(ctx, { ...rec, engine: 'cursor-cli' }, 'Glob', input), undefined)
    assert.match(needsHuman(ctx, { ...rec, engine: 'cursor-cli' }, 'Read', { file_path: path.join(home, '.cursor', 'sdk', 'auth.json') }) ?? '', /rule asks/)
  } finally { cleanup() }
})
