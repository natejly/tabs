import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASSIGN, builtinSetRuns, envRuns, isDestructive, clobbersFiles, progRisk, runnerInner, writeVars } from './destructive.js'
import { forceOrReset } from './feel.js'
import { A2_AWK_AT, A2_ENV_CLOSED, A2_FLOOR_ONLY, A2_HITS, A2_PLAIN, A2_REGRESSION_GIT } from './qfa2.corpus.js'

// QF-A2: every string below is data for the classifiers; nothing here runs a command.
const all = (cs: string[], f: (c: string) => boolean, want: boolean, what: string) => { for (const c of cs) assert.equal(f(c), want, `${what}: ${c}`) }

test('each class is a hit at both floors (destructive and clobber), three or more spellings', () => {
  for (const [what, cs] of Object.entries(A2_HITS)) {
    all(cs, isDestructive, true, `${what} (destructive)`)
    all(cs, clobbersFiles, true, `${what} (clobber)`)
  }
})

test('floors only: git file writes outside the working folder, dashed git binaries, abbreviated force options', () => {
  for (const [what, cs] of Object.entries(A2_FLOOR_ONLY)) all(cs, isDestructive, true, what)
  all(A2_FLOOR_ONLY['A2-6e dashed git binaries']!, forceOrReset, true, 'dashed git (force floor)')
})

test('everyday commands are not floor hits', () => {
  all(A2_PLAIN, isDestructive, false, 'plain (destructive)')
})

test('regressions that were already closed on the base stay closed', () => {
  all(A2_ENV_CLOSED, isDestructive, true, 'env value (destructive)')
  all(A2_ENV_CLOSED, forceOrReset, true, 'env value (force)')
  all(A2_AWK_AT, isDestructive, true, 'gawk indirect call')
  all(A2_REGRESSION_GIT, isDestructive, true, 'git class of round 10')
})

test('env assignment built by a command is a hit at every floor (A2-5d)', () => {
  for (const c of ['GIT_PAGER=$(echo x) git log', 'GIT_PAGER=`echo x` git log', 'env GIT_PAGER=$(x) git log']) {
    assert.equal(isDestructive(c), true, c)
    assert.equal(forceOrReset(c), true, `${c} (force)`)
  }
  assert.equal(envRuns('GIT_PAGER=$(x)'), true)
  assert.equal(isDestructive('CI=1 pnpm test'), false)
})

test('a quoted ] in an assignment subscript is still an assignment (A2-5e)', () => {
  for (const c of ['GIT_PAGER[]]=x', 'GIT_PAGER[a]b]=x', 'PAGER[]]+=x']) { assert.equal(ASSIGN.test(c), true, c); assert.equal(envRuns(c), true, c) }
  assert.equal(ASSIGN.test('a[1]b=c'), false)
  assert.equal(envRuns('CI[0]=1'), false)
})

test('client re-pointing names are no longer on the env safe list (A2-5b)', () => {
  for (const n of ['DOCKER_HOST', 'GH_HOST', 'GITHUB_URL', 'KUBE_API_URL', 'SSH_AUTH_ID', 'HTTP_PROXY_URL', 'DOCKER_CONTEXT_NAME']) assert.equal(envRuns(`${n}=x`), true, n)
  for (const n of ['HOST', 'PORT', 'DATABASE_URL', 'API_KEY', 'APP_NAME', 'AWS_REGION']) assert.equal(envRuns(`${n}=x`), false, n)
})

test('builtins that set a variable name a program only for program-like names (A2-5c)', () => {
  assert.equal(builtinSetRuns('read', ['-r', 'GIT_PAGER']), true)
  assert.equal(builtinSetRuns('printf', ['-vPAGER', '%s', 'x']), true)
  assert.equal(builtinSetRuns(':', ['${GIT_EDITOR:=x}']), true)
  assert.equal(builtinSetRuns('read', ['-r', 'line']), false)
  assert.equal(builtinSetRuns('printf', ['-v', 'i', '%s', '1']), false)
  assert.equal(builtinSetRuns('read', ['-p', 'prompt', 'REPLY']), false)
})

test('install over a file is a clobber; install -d is not (A2-6a)', () => {
  for (const c of ['install a /x/f', 'install -m 755 a b', 'install -D a b/c']) assert.equal(clobbersFiles(c), true, c)
  assert.equal(clobbersFiles('install -d d'), false)
})

test('wrappers: the program after the runner is what is judged, and every option reading is tried (A2-3)', () => {
  assert.deepEqual(runnerInner('npx', ['tsc', '--noEmit'])?.cmds, [['tsc', '--noEmit']])
  assert.equal(runnerInner('pnpm', ['test']), undefined)
  assert.equal(runnerInner('pnpm', ['run', 'x']), undefined)
  assert.equal(runnerInner('uv', ['pip', 'install', 'x']), undefined)
  assert.ok(runnerInner('uv', ['run', '--python', '3.11', 'rm', '-rf', '/'])?.cmds.some((c) => c[0] === 'rm'))
  assert.ok(runnerInner('npx', ['-y', 'rm', '-rf', '/'])?.cmds.some((c) => c[0] === 'rm'))
  assert.ok(runnerInner('npx', ['-c', 'x'])?.unsure)
  assert.ok(runnerInner('mise', ['exec', 'node@20', '--', 'rm', 'x'])?.cmds.some((c) => c[0] === 'rm'))
  assert.ok(runnerInner('open', ['-a', 'X', '--args', 'y'])?.unsure)
  assert.equal(runnerInner('open', ['x.txt']), undefined)
  assert.equal(isDestructive('npx tsc --noEmit'), false)
  assert.equal(isDestructive('pnpm exec tsc'), false)
})

test('progRisk reads abbreviations and bundles, and leaves the plain forms alone (A2-1)', () => {
  assert.ok(progRisk('tar', ['--use-comp=x', '-cf', 'a', 'b']))
  assert.ok(progRisk('tar', ['--to-c=x', '-xf', 'a']))
  assert.equal(progRisk('tar', ['--checkpoint=10', '-cf', 'a', 'b']), undefined)
  assert.ok(progRisk('python3', ['-m', 'http.server']))
  assert.equal(progRisk('python3', ['-m', 'pytest']), undefined)
  assert.equal(progRisk('python3', ['x.py', '-m', 'y']), undefined) // -m after the script is the script's own
  assert.ok(progRisk('sqlite3', ['db'], true))
  assert.equal(progRisk('sqlite3', ['db', 'select 1']), undefined)
})

test('variable write targets: reads, sources and a literal set on the same line stay allowed (A2-4)', () => {
  assert.equal(writeVars('for f in *; do cp $f dest/; done').dyn, false)
  assert.equal(writeVars('cat < $F').dyn, false)
  assert.equal(writeVars('cat f > $1').dyn, true)
  assert.equal(writeVars('cd $X && ls').dyn, false)
  assert.equal(writeVars('cd $X && touch y').dyn, true)
  assert.equal(writeVars('cd $X; echo hi > out').dyn, true)
  const lit = writeVars('OUT_NAME=out; cp b $OUT_NAME')
  assert.deepEqual([lit.dyn, lit.lits], [false, ['out']])
  assert.equal(isDestructive('OUT_NAME=out; cp b $OUT_NAME'), false)
  assert.equal(writeVars('OUT_NAME=$(pwd); cp b $OUT_NAME').dyn, true)
  assert.equal(writeVars('OUT_NAME=a; read OUT_NAME; cp b $OUT_NAME').dyn, true)
})
