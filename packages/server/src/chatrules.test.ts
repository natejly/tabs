import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Surface } from '@boathouse/protocol'
import { ChatRules, scopeFor } from './chatrules.js'

const sh = (command: string, tool = 'box_shell', surface: Surface = 'box_shell') => scopeFor(tool, { command }, surface)

test('scopeFor: low-risk calls get a prefix scope', () => {
  assert.deepEqual(sh('git status'), { pattern: 'git status', label: 'box_shell: git status*' })
  assert.equal(sh('git status -s')!.pattern, 'git status')
  assert.equal(sh('npm test')!.pattern, 'npm test')
  assert.equal(sh('pnpm test --filter x')!.pattern, 'pnpm test')
  assert.equal(sh('ls -la')!.pattern, 'ls')
  assert.equal(sh('pnpm run test')!.pattern, 'pnpm run test')
  assert.equal(sh('npm run-script lint -- x')!.pattern, 'npm run lint')
  assert.equal(sh('make test')!.pattern, 'make test')
  assert.equal(sh('sed s/a/b/ x')!.pattern, 'sed')
  assert.deepEqual(sh('git log --oneline', 'claude_code.Bash', 'host_shell'), { pattern: 'git log', label: 'Claude Code Bash: git log*' })
  assert.deepEqual(scopeFor('claude_code.Read', { file_path: 'a.ts' }, 'host_read'), { label: 'Claude Code Read' })
  assert.deepEqual(scopeFor('mcp__linear__list_issues', {}, 'box_shell'), { label: 'mcp__linear__list_issues' })
  assert.deepEqual(scopeFor('Grep', { pattern: 'x' }, 'host_read'), { label: 'Grep' })
})

test('scopeFor: risky shapes are never rememberable', () => {
  for (const c of ['rm -rf x', 'git push', 'git push --force', 'git reset --hard', 'git status && rm -rf /', 'cat ~/.ssh/id_rsa', 'cat .env', 'echo $(whoami)', 'ls > out', 'curl https://x', 'npm publish', 'npx foo', "node -e 'x'", 'FOO=1 npm test', 'cat ../../etc/passwd', 'cat /etc/passwd', 'security find-generic-password', "sh -c 'ls'",
    'ls; ls', 'ls | wc', 'sleep 1 &', 'echo `id`', 'git -c core.pager=x log', 'git commit --amend', 'git branch -D x', 'git checkout .', 'git stash drop', 'git config user.name x', 'pnpm dlx x', 'pnpm --filter x test', 'git log --output=x', 'echo sk-abcdefghijklmnopqrstuvwxyz', './run.sh', 'python3 -c "x"',
    'pnpm run', 'pnpm run deploy', 'pnpm run release', 'yarn publish:prod', 'make deploy', 'make test deploy', 'gh issue comment 1 -b x', 'gh pr list', 'find . -delete', 'truncate -s 0 x', 'sed -i s/a/b/ x', 'sed -i.bak s/a/b/ x',
    'node build.js', 'python3 x.py', 'perl x.pl', "awk 'BEGIN{x=1}'", 'tee out', 'cp a b', 'tar xf a.tar', 'git rm x', 'git apply p.diff', 'git worktree add x', 'bun x.ts', 'deno run x.ts'])
    assert.equal(sh(c), undefined, c)
  assert.equal(sh('bun run test')!.pattern, 'bun run test')
  for (const tn of ['ExitPlanMode', 'claude_code.ExitPlanMode', 'AskUserQuestion', 'claude_code.AskUserQuestion']) assert.equal(scopeFor(tn, {}, 'host_shell'), undefined, tn)
  assert.equal(scopeFor('gmail_send', { to: 'a' }, 'box_shell'), undefined)
  assert.equal(scopeFor('mcp__stripe__create_payment', {}, 'box_shell'), undefined)
  assert.equal(scopeFor('WebFetch', { url: 'https://x' }, 'outbound'), undefined)
})

test('ChatRules: dedupe, exact match, per-chat, revoke', () => {
  const r = new ChatRules()
  const a = r.add('c1', 'b', 'box_shell', { pattern: 'git status', label: 'L' })
  assert.equal(r.add('c1', 'b', 'box_shell', { pattern: 'git status', label: 'L' }).id, a.id)
  assert.equal(r.list('c1').length, 1)
  assert.ok(r.match('c1', 'b', 'box_shell', { pattern: 'git status', label: 'L' }))
  for (const [chat, bot, tool, pattern] of [['c2', 'b', 'box_shell', 'git status'], ['c1', 'x', 'box_shell', 'git status'], ['c1', 'b', 'other', 'git status'], ['c1', 'b', 'box_shell', 'git log'], ['c1', 'b', 'box_shell', undefined]] as const)
    assert.equal(r.match(chat, bot, tool, { pattern, label: '' }), undefined)
  assert.equal(r.revoke('c1', 'nope'), false)
  assert.equal(r.revoke('c1', a.id), true)
  assert.equal(r.list('c1').length, 0)
})

test('forget drops a deleted Bot rules in its own chats and in shared chats', () => {
  const r = new ChatRules(), sc = { pattern: 'ls', label: 'ls' }
  r.add('a:s1', 'a', 'box_shell', sc); r.add('crew:s', 'a', 'box_shell', sc); r.add('crew:s', 'b', 'box_shell', sc); r.add('b:s', 'b', 'box_shell', sc)
  r.forget('a')
  assert.deepEqual([r.list('a:s1').length, r.list('crew:s').map((x) => x.botId), r.list('b:s').length], [0, ['b'], 1])
})

test('scopeFor: wrapper programs and script runners are never rememberable', () => {
  for (const c of ['time python3 x.py', 'timeout 5 curl x', 'nohup ls', 'caffeinate ls', 'stdbuf -o0 ls', 'watch ls', 'php x.php', 'lua x.lua', 'Rscript x.R']) assert.equal(sh(c), undefined, c)
})

test('a chat rule holds only in the folder it was approved in', () => {
  const rules = new ChatRules()
  const make = (input: Record<string, unknown>, cwd?: string) => scopeFor('host_shell', { command: 'make build', ...input }, 'host_shell', cwd)!
  rules.add('c', 'bot', 'host_shell', make({ cwd: '/a' }))
  const hit = (s: ReturnType<typeof make>) => !!rules.match('c', 'bot', 'host_shell', s)
  assert.equal(hit(make({ cwd: '/a/' })), true)
  assert.equal(hit(make({}, '/a')), true)
  assert.equal(hit(make({ cwd: '/b' })), false)
  assert.equal(hit(make({})), false)
  assert.equal(hit(make({ cwd: '/a', machine: 'laptop' })), false)
  assert.equal(make({ cwd: '/a' }).label, 'host_shell: make build* in /a')
})
