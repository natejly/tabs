import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { A2_AWK_AT, A2_ENV_CLOSED, A2_FLOOR_ONLY, A2_HITS, A2_PLAIN, A2_POLICY_ONLY, A2_REGRESSION_GIT } from '../../qfa2.corpus.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { homeOf } from './home.js'
import { classify, type Autonomy } from './policy.js'
import { saveSettings, settingsOf } from './state.js'
import botcomputer from './index.js'

// QF-A2: the strings are data for classify(); nothing here is run.
function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  const home = homeOf(m.ctx, bot.id)
  fs.mkdirSync(home, { recursive: true })
  const v = (command: string, autonomy: Autonomy = 'full') => classify({ ctx: m.ctx, agentId: bot.id, command, cwd: home, autonomy, tainted: false, gitBranch: () => 'bot/x' })
  return { ...m, v }
}
const ASKS = [...Object.values(A2_HITS).flat(), ...A2_POLICY_ONLY, ...A2_ENV_CLOSED, ...A2_AWK_AT, ...A2_REGRESSION_GIT, ...A2_FLOOR_ONLY['A2-6e dashed git binaries']!, ...A2_FLOOR_ONLY['smaller git items']!]

test('policy: every new class asks or denies at full, workspace and report', () => {
  const s = setup()
  try {
    for (const autonomy of ['full', 'workspace', 'report'] as Autonomy[]) for (const c of ASKS) assert.notEqual(s.v(c, autonomy).v, 'run', `${autonomy}: ${c}`)
  } finally { s.cleanup?.() }
})

test('policy: everyday commands still run at full autonomy', () => {
  const s = setup()
  try {
    for (const c of A2_PLAIN) assert.equal(s.v(c).v, 'run', c)
  } finally { s.cleanup?.() }
})

test('policy: a variable set to a literal on the line is path-checked as that literal (A2-4)', () => {
  const s = setup()
  try {
    assert.equal(s.v('OUT_NAME=out; cp b $OUT_NAME').v, 'run')
    assert.notEqual(s.v('OUT_NAME=/etc/z; cp b $OUT_NAME').v, 'run')
    assert.notEqual(s.v('OUT_NAME=$X; cp b $OUT_NAME').v, 'run')
    for (const c of ['OUT_NAME=/Users/o/f; cat a >| $OUT_NAME', 'OUT_NAME=/Users/o/f; cat a >>| $OUT_NAME', 'OUT_NAME=/Users/o/f; cat a >& $OUT_NAME', 'OUT_NAME=/Users/o/f; git diff --output=$OUT_NAME', 'OUT_NAME=/Users/o/f; git bundle create $OUT_NAME HEAD']) for (const a of ['full', 'workspace'] as Autonomy[]) assert.notEqual(s.v(c, a).v, 'run', `${a}: ${c}`)
    for (const c of ['git -C $D diff --output=b', 'git -C "$D" bundle create b HEAD', 'git -C $D archive -o b HEAD', 'git --git-dir=$D diff --output=b', 'git --work-tree $D diff --output=b', 'cd $D; git bundle create b HEAD','cd $D; git diff --output=b', 'cd $D; git archive -o b.tar HEAD', 'pushd $D; git archive -o b HEAD', 'cd $D; git format-patch -o out HEAD~1', 'cd $OLDPWD; git diff --output=b']) for (const a of ['full', 'workspace'] as Autonomy[]) assert.notEqual(s.v(c, a).v, 'run', `${a}: ${c}`)
    assert.equal(s.v('git -C $D status').v, 'run')
    assert.equal(s.v('git -C sub diff --output=b').v, 'run')
    assert.equal(s.v('OUT_NAME=out; cat a >| $OUT_NAME').v, 'run')
    assert.equal(s.v('OUT_NAME=out; git diff --output=$OUT_NAME').v, 'run')
    assert.equal(s.v('cat a >& 2').v, 'run')
    assert.notEqual(s.v('ls | xargs touch').v, 'run')
    assert.equal(s.v('ls | xargs grep x').v, 'run')
  } finally { s.cleanup?.() }
})

test('policy: the program after a runner is judged by the same rules (A2-3)', () => {
  const s = setup()
  try {
    assert.equal(s.v('npx tsc --noEmit').v, 'run')
    assert.equal(s.v('uv run python3 -m pytest').v, 'run')
    assert.notEqual(s.v('npx python3 -m http.server').v, 'run')
    assert.notEqual(s.v('uv run vim -c "!sh" f').v, 'run')
    assert.notEqual(s.v('pnpm exec tar -I sh -cf a b').v, 'run')
  } finally { s.cleanup?.() }
})

test('policy: dashed git binaries and source-by-dot ask like their long forms', () => {
  const s = setup()
  try {
    assert.notEqual(s.v('git-merge-index sh -a').v, 'run')
    assert.notEqual(s.v('FOO_NAME=1 git-upload-pack d').v, 'run')
    assert.notEqual(s.v('source x.sh').v, 'run')
    assert.notEqual(s.v('. x.sh').v, 'run')
  } finally { s.cleanup?.() }
})
