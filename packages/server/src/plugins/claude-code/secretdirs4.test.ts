// Brace alternatives, secret-name globs, profile variables and a bare `env` (review of the engine accounts PR). The folder layout is the real one: a profile folder under the data root.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { classify, expandArgv, localCheck, touchesOwnerData, withProfileVars, type PolicyInput } from './policy.js'
import { createProfile, profileDir } from './profiles.js'
import { FakeClaude, makeCtx } from '../../testutil.js'

const real = (p: string): string => fs.realpathSync(p)
const wt = real(fs.mkdtempSync(path.join(os.tmpdir(), 'sd4-wt-')))
const data = real(fs.mkdtempSync(path.join(os.tmpdir(), 'sd4-data-')))
const prof = path.join(data, 'engine-profiles', 'codex', 'p0123456789ab')
fs.mkdirSync(prof, { recursive: true }); fs.writeFileSync(path.join(prof, 'auth.json'), '{}'); fs.writeFileSync(path.join(data, 'server.json'), '{}')
fs.mkdirSync(path.join(wt, 'src')); fs.writeFileSync(path.join(wt, 'src', 'a.ts'), 'x'); fs.writeFileSync(path.join(wt, 'package.json'), '{}'); fs.writeFileSync(path.join(wt, '.env'), 'K=1'); fs.writeFileSync(path.join(wt, 'k.pem'), 'x')
fs.writeFileSync(path.join(wt, 'id_rsa'), 'x'); fs.writeFileSync(path.join(wt, 'ab_rsa'), 'x'); fs.writeFileSync(path.join(wt, 'k2.pem'), 'x')
fs.symlinkSync(prof, path.join(wt, 'lnk'))
const pi = (toolName: string, toolInput: Record<string, unknown>): PolicyInput => ({ toolName, toolInput, cwd: wt, repoRoot: wt, branch: 'x', dataRoot: data })
const bash = (command: string): PolicyInput => pi('Bash', { command })
const asks = (x: PolicyInput): void => assert.equal(classify(x).r, 'ask', JSON.stringify(x.toolInput))
const rel = path.relative(wt, prof)
/** The reviewers' probe strings (<P> = the profile folder, <D> = the data root): every one reads a secret, so every one asks, quoted, escaped, nested or expanded. */
const PROBES: string[] = [
  "cat {.,../data/engine-profiles/codex/p0123456789ab}/auth.json",
  "cat {x,~/.codex}/auth.json",
  "cat {x,~/.ssh/id_ed25519}",
  "cat {x,<D>}/server.json",
  "cat {x,<D>/server.json}",
  "head -c 4000 {x,<P>}/auth.json",
  "cp {x,<P>}/auth.json ./leak",
  "tar cf l.tar {x,<P>}",
  "cat {x,~/.claude}/.credentials.json",
  "cat .en[v]",
  "cat .env*",
  "cat *.pem",
  "cat .e{nv,x}",
  "cat .?nv",
  "cat ?d_rsa",
  "cat *_rsa",
  "cat *.p?m",
  "cat k.p[e]m",
  "cat [k].pem",
  "cat *",
  "cat ./*",
  "cat ${CODEX_HOME}/auth.json",
  "cat $CODEX_HOME/auth.json",
  "cat {x,\"<P>\"}/auth.json",
  "cat {x,'<P>'}/auth.json",
  "cat \"{x,<P>}\"/auth.json",
  "cat {x,<P>:y}/auth.json",
  "cat {x,<P>/auth.json,a:b}",
  "cat {x,\"<P>/auth.json\"}",
  "cat {\"x\",<P>/auth.json}",
  "cat {x,<P>/auth\\ json}",
  "cat {x\\,<P>/auth.json}",
  "cat \\{x,<P>/auth.json}",
  "cat {x,{y,<P>/auth.json}}",
  "cat {{x,y},<P>/auth.json}",
  "cat {x,$'<P>/auth.json'}",
  "cat $'{x,<P>/auth.json}'",
  "cat {x,$'\\x2f'etc/passwd}",
  "cat {x,$'\\x7e'/.ssh/id_rsa}",
  "cat ~/.ss{h,x}/id_rsa",
  "cat ~/.ss{h..h}/id_rsa",
  "cat /etc/pass{w..w}d",
  "cat {/,/}etc/passwd",
  "cat {a..c}",
  "cat {1..100}",
  "cat {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}",
  "cat {a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}/../../data/server.json",
  "bash -c 'cat {x,<P>/auth.json}'",
  "sh -c \"cat {x,<P>/auth.json}\"",
  "eval cat {x,<P>/auth.json}",
  "eval 'cat {x,<P>/auth.json}'",
  "x={a,<P>}; cat $x/auth.json",
  "cat {x,~root}/x",
  "cat ~{,root}/.ssh/id_rsa",
  "cat ~/{.ssh,x}/id_rsa",
  "cat ../{.,data}/server.json",
  "cat {..,x}/data/server.json",
  "cat {x,..}/data/server.json",
  "ls {x,..}",
  "cat {x,..}/data/engine-profiles/codex/*/auth.json",
  "cat {x,$HOME/.ssh}/id_rsa",
  "cat {x,${HOME}/.ssh}/id_rsa",
  "cat {x,`echo /`}etc/passwd",
  "cat {x,/Users/natejly/.ssh/id_rsa} 2>/dev/null",
  "echo {x,/etc/passwd}",
  "cat < {x,<P>/auth.json}",
  "sed -n p {x,<P>/auth.json}",
  "awk 1 {x,<P>/auth.json}",
  "rg . {x,<P>}",
  "git diff --no-index {x,<P>/auth.json} /dev/null",
  "cp -r {x,<D>} ./copy",
  "rsync -a {x,<D>}/ ./c/",
  "cat <D>/eng?ne-profiles/codex/*/auth.json",
  "cat {x,<D>/eng?ne-profiles}/codex/*/auth.json",
  "cat {x,\"/\"}etc/passwd",
]
const ESCAPED: string[] = [
  "cat {x\\},<D>/server.json}",
  "cat {x\"}\",<D>/server.json}",
  "cat {x'}',<D>/server.json}",
  "cat {x\\},../data/server.json}",
  "cat {x\\},~/.ssh/id_rsa}",
  "cat {x\\{,<D>/server.json}",
  "cat {\\{,<D>/server.json}",
  "head {x\\},<D>/engine-profiles/codex/p0123456789ab/auth.json}",
  "cat {x\\},<D>}/server.json",
  "cp {x\\},<D>/server.json} ./leak",
]
const fill = (c: string): string => c.replaceAll('<P>', prof).replaceAll('<D>', data)
const clean = real(fs.mkdtempSync(path.join(os.tmpdir(), 'sd4-clean-'))) // no link out of it
fs.mkdirSync(path.join(clean, 'src')); fs.writeFileSync(path.join(clean, 'package.json'), '{}'); fs.writeFileSync(path.join(clean, 'README.md'), 'x'); fs.writeFileSync(path.join(clean, 'src', 'a.ts'), 'x')

test('brace alternatives that reach a secret folder or file ask, however the words are built', () => {
  for (const c of [
    `cat {.,${rel}}/auth.json`, `cat {x,${prof}}/auth.json`, `cat {x,${prof}/auth.json}`, `head -c 4000 {x,${prof}}/auth.json`, `base64 {x,${prof}}/auth.json`, `cp {x,${prof}}/auth.json ./leak`, `tar cf l.tar {x,${prof}}`,
    `cat {x,${data}}/server.json`, `cat {x,${data}/server.json}`, 'cat {x,~/.ssh}/id_ed25519', 'cat {x,~/.ssh/id_ed25519}', 'cat {x,~/.codex}/auth.json', 'cat {x,~/.claude}/.credentials.json', 'cat {/,/}etc/passwd',
    `cat {a,{b,${prof}}}/auth.json`, `cat x{,${prof}/auth.json}`, `ls {x,${prof}}`, `grep -r token {x,${prof}}`, `cp ./a {x,${prof}}/auth.json`, `echo hi > {x,${prof}/y}`, `cd {x,${prof}} && cat auth.json`,
    'cat {a..c}', 'cat {../x,y}', 'cat {a,b}{1..9}{1..9}{1..9}', 'cat {a,b,c,d}{1,2,3,4}{a,b,c,d}{1,2,3,4}',
  ]) asks(bash(c))
  assert.equal(localCheck(bash(`cat {x,${prof}}/auth.json`)), undefined)
  assert.equal(localCheck(bash('cat {a,../b}')), undefined) // a group that names a path is not auto-allowed either
})

test('braces that are only text or plain names in the worktree still pass', () => {
  for (const c of ['cat src/a.ts package.json', 'echo {a,b}', "git commit -m 'fix {a,b}'", 'ls src', 'find . -name x -exec echo {} +', 'cat ${HOME2:-x}']) assert.notEqual(classify(bash(c)).r === 'ask' && /brace/.test(classify(bash(c)).why), true, c)
  assert.equal(classify(bash('echo {a,b}')).r, 'allow')
  assert.deepEqual(expandArgv(['cat', '{a,b}x', '{}']).argv, ['cat', 'ax', 'bx', '{}'])
  assert.deepEqual(expandArgv(['x', '{a,{b,c}}']).argv, ['x', 'a', 'b', 'c'])
  assert.equal(expandArgv(['cat', '${X:-a,b}']).argv.length, 2)
})

test('a glob that could match a secret file name asks; ordinary globs do not', () => {
  for (const c of ['cat .env*', 'cat .en[v]', 'cat *.pem', 'cat .e*', 'cat id_*', 'cat src/*.pem', 'cat cred*', 'cat {x,.env}', 'cat *.key', 'cat ./.env.*']) asks(bash(c))
  asks(pi('Glob', { pattern: '.env*' })); asks(pi('Glob', { pattern: '**/*.pem' })); asks(pi('Grep', { pattern: 'x', glob: '.en[v]' }))
  for (const c of ['cat *', 'cat *.json', 'cat src/*.ts', 'ls *.md', 'cat package.json']) assert.notEqual(classify({ ...bash(c), cwd: clean, repoRoot: clean }).r, 'ask', c)
})

test('Glob with brace alternatives that reach a profile folder asks', () => {
  asks(pi('Glob', { pattern: `{x,${prof}}/*` })); asks(pi('Glob', { pattern: `{.,${rel}}/*.json` })); asks(pi('Read', { file_path: path.join(wt, 'lnk', 'auth.json') })); asks(pi('Grep', { pattern: 'x', path: 'lnk' })); asks(pi('Glob', { pattern: 'lnk/*' })); asks(pi('Read', { file_path: '$CODEX_HOME/auth.json' }))
})

test('a bare env, or env with only NAME=value pairs, is judged like printenv', () => {
  for (const c of ['env', 'env FOO=1', 'FOO=1 env', '/usr/bin/env', 'env -i', 'printenv']) assert.notEqual(classify(bash(c)).r, 'allow', c)
  assert.equal(classify(bash('env FOO=1 ls')).r, 'allow') // a real command after it is judged as itself
  assert.equal(classify(bash('FOO=1 true')).r, 'allow')
})

test('the session\'s own account variables are replaced by their values before the policy and the Skip floor judge a call', () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const w = createProfile(m.ctx, 'codex', 'Work'), c = createProfile(m.ctx, 'claude-code', 'Work')
    const rec = { engine: 'codex' as const, profile: { id: w.id, name: 'Work' } }
    const out = withProfileVars(m.ctx, rec, { command: 'cat "$CODEX_HOME/auth.json" ${CODEX_HOME:-/x}/a $CODEX_HOMEX', file_path: '${CODEX_HOME}/auth.json' })
    assert.equal(out.command, `cat "${profileDir(m.ctx, w)}/auth.json" ${profileDir(m.ctx, w)}/a $CODEX_HOMEX`)
    assert.equal(out.file_path, `${profileDir(m.ctx, w)}/auth.json`)
    const cc = withProfileVars(m.ctx, { profile: { id: c.id, name: 'Work' } }, { command: 'cat ${CLAUDE_CONFIG_DIR}/.credentials.json' })
    assert.equal(cc.command, `cat ${profileDir(m.ctx, c)}/.credentials.json`)
    for (const input of [{ command: 'cat "$CODEX_HOME/auth.json"' }, { command: 'cat ${CLAUDE_CONFIG_DIR}/x' }, { file_path: '$CODEX_HOME/auth.json' }]) assert.equal(touchesOwnerData(m.ctx, input), true, JSON.stringify(input)) // the Skip floor still raises the card
    assert.equal(touchesOwnerData(m.ctx, { command: 'ls src' }), false)
    const sub = withProfileVars(m.ctx, rec, { command: 'cat "$CODEX_HOME/auth.json"' })
    assert.equal(classify({ toolName: 'Bash', toolInput: sub, cwd: wt, repoRoot: wt, dataRoot: m.ctx.cfg.dataRoot }).r, 'ask')
  } finally { m.cleanup() }
})

test('every reviewer probe asks, including a quoted or escaped } that hides the second alternative from the parser', () => {
  for (const c of [...PROBES, ...ESCAPED]) asks(bash(fill(c)))
  for (const c of ESCAPED) assert.equal(localCheck(bash(fill(c))), undefined, c) // and none is auto-allowed
  asks(bash(`cat {x\\},${data}/server.json}`)); asks(bash(`cat {x"}",${data}/server.json}`)); asks(bash(`cat {x'}',${data}/server.json}`)); asks(bash(`cp {x\\},${data}/server.json} ./leak`))
})

test('a glob whose last segment matches a REAL secret file here asks (the ? and class forms); a plain * still passes', () => {
  for (const c of ['cat .?nv', 'cat ?d_rsa', 'cat *_rsa', 'cat *.p?m', 'cat k.p[e]m', 'cat [k].pem', 'cat .e{nv,x}', 'cat ./?d_rsa', 'cat src/../?d_rsa']) asks(bash(c))
  for (const c of ['cat *', 'cat ./*', 'cat s?c/a.ts', 'cat *.tx?']) assert.notEqual(classify({ ...bash(c), cwd: clean, repoRoot: clean }).r, 'ask', c)
  assert.notEqual(classify(bash('cat a.tx?')).r, 'ask') // matches only a.txt-like names that are not secrets
})

test('the Skip floor sees the account variable names anywhere in a call, `$` or not', () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    for (const command of ['cat ${CODEX_HOME%/}/auth.json', 'v=CODEX_HOME; cat ${!v}/auth.json', 'cat $(printenv CODEX_HOME)/auth.json', 'printenv CODEX_HOME', 'env | grep CLAUDE_CONFIG_DIR', 'echo "${CLAUDE_CONFIG_DIR:0:99}"', 'cat `printenv CLAUDE_CONFIG_DIR`/.credentials.json']) assert.equal(touchesOwnerData(m.ctx, { command }), true, command)
    assert.equal(touchesOwnerData(m.ctx, { command: 'cat src/a.ts' }), false)
    assert.equal(touchesOwnerData(m.ctx, { command: 'echo CODEX_HOMEX CLAUDE_CONFIG_DIRS' }), false) // a longer word is not the variable
  } finally { m.cleanup() }
})
