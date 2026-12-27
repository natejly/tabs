import assert from 'node:assert/strict'
import { test } from 'node:test'
import { movesOf, plainSteps, tripsOf } from './plaincommand.js'
import { segments } from './policy.js'

test('a plain command is read into the words that its programs get', () => {
  for (const [command, steps] of [
    ['git add . && git commit -m "it\'s \\"one\\" \\$5" ; git push origin topic', [['git', 'add', '.'], ['git', 'commit', '-m', 'it\'s "one" $5'], ['git', 'push', 'origin', 'topic']]],
    ["echo 'a $b `c` (d) # e' x#y HEAD~1 a\\ b", [['echo', 'a $b `c` (d) # e', 'x#y', 'HEAD~1', 'a b']]],
    ['git push 2>&1 | tail -5\ngit log >/dev/null 2> /dev/null', [['git', 'push'], ['tail', '-5'], ['git', 'log']]],
    ['git commit -m "one\ntwo" -m \'\'', [['git', 'commit', '-m', 'one\ntwo', '-m', '']]],
    ['a&&b||c|d;e', [['a'], ['b'], ['c'], ['d'], ['e']]],
    ['a\u00a0b\tc', [['a\u00a0b', 'c']]], // only a space, a tab and a new line end a word
  ] as [string, string[][]][]) assert.deepEqual(plainSteps(command), steps, command)
})

test('a command that only the shell can read is not plain', () => {
  for (const c of ['git push $x', 'git push "$x"', 'echo `x`', 'echo "$(x)"', '(git push)', 'f() { x; }', 'ls *.ts', 'ls a?', 'ls [ab]', 'cat <<E\nx\nE', 'cat <<< x', 'git push # it\'s', 'ls ~', 'x --dir=~/a', 'echo x > f', 'x &> /dev/null', 'x & y', 'x |& y', 'x 12>/dev/null', 'git pu\\\nsh', 'echo "x', 'echo x >', 'x \\']) assert.equal(plainSteps(c), undefined, c)
})

test('every push, fetch and pull is found with the folders it can run in, or the command is not understood', () => {
  const trips = (c: string) => tripsOf(plainSteps(c), '/h')
  assert.deepEqual(trips('git add . && git commit -am x'), [])
  assert.deepEqual(trips('git push'), [{ push: true, to: undefined, from: ['/h'] }])
  assert.deepEqual(trips('cd a && cd b && git push -u origin x'), [{ push: true, to: 'origin', from: ['/h', '/h/a', '/h/b', '/h/a/b'], names: ['x'] }])
  assert.deepEqual(trips('git -C a -C b --no-pager pull --rebase up main; git push --force-with-lease=x:y up'), [{ push: false, to: 'up', from: ['/h/a/b'] }, { push: true, to: 'up', from: ['/h'] }])
  assert.deepEqual(trips('git push origin x && gh pr create --head x --title "git push y"')?.length, 1)
  // what a push sends under the name it has here, and a push after a step that can stop halfway
  assert.deepEqual(trips('git push origin +a b:c HEAD && git fetch origin d')?.map((t) => t.names), [['a', 'HEAD'], undefined])
  assert.deepEqual(trips('git push; git pull --rebase; git push')?.map((t) => t.loose), [undefined, undefined, true])
  for (const c of ['git rebase main; git push --tags', 'git rebase -q --autostash main; git pull']) assert.deepEqual(trips(c)?.map((t) => [t.to, t.loose]), [[undefined, true]], c)
  for (const c of ['git stash && git push', 'git stash pop && git push', 'git merge x && git push', 'git reset --hard x && git push', 'git rebase main next && git push origin x', 'git stash branch next && git push origin x']) assert.equal(trips(c)?.length, 1, c)
  for (const c of [
    // another program, or git in a way that is not known here
    'npm test && git push origin x', 'X=1 git push', 'env git push', 'if git push; then echo; fi', '/usr/bin/git push', 'git', 'git pub', 'git -c a.b=c push', 'git --git-dir=x push', 'git submodule update', 'gh alias set x y',
    'git rebase -x y z', 'git log --output=f', 'git mv a .git/b', 'git config a.b c && git push', 'git remote add x y', 'git worktree add x', 'git clone x',
    // an option that says where it goes, or what runs
    'git push --repo=x', 'git push --repo x', 'git push -o x', 'git push --rec=x', 'git push --recurse-submodules=on-demand', 'git push -- x', 'git pull --upload-pack=x', 'git fetch --all', 'git fetch --multiple a b', 'git pull -s x',
    // a folder that cannot be told, or can be another one by then
    'cd && git push', 'cd - && git push', 'cd a/.. && git push', 'cd -P a', 'cd a b', 'git checkout x && cd a && git push origin x', 'git pull origin && git -C a push origin x',
    // a branch that can have another remote by then
    'git checkout x && git push', 'git branch -u main && git push', 'git switch -c x && git pull', 'git stash branch next && git push', 'git rebase main next && git push', 'git rebase --onto a b c && git push', 'git rebase --continue && git push', 'git rebase --abort; git push', 'git rebase --skip; git pull', 'git rebase --quit; git push --tags',
  ]) assert.equal(trips(c), undefined, c)
})

test('what a git mv gets is known, or the command says that it is not', () => {
  const moves = (c: string) => { const steps = plainSteps(c); return movesOf(steps ?? segments(c), !!steps, !!tripsOf(steps, '/h')) }
  assert.deepEqual(moves('git add mv && git mv -f a "b c/" ; git -C x mv d e'), ['-f', 'a', 'b c/', 'd', 'e'])
  for (const c of ['git commit -m "git mv a b"', 'echo git mv a b', 'mv a b && git status', 'npm test && git mvx a', 'x=1; mv a $x; git status', 'gh pr create --title "git mv"']) assert.deepEqual(moves(c), [], c)
  for (const c of ['git mv $a b', "git 'm'v *.ts b", 'env git mv a b', 'xargs git -C x mv a', "sh -c 'cd x; git mv a b'", 'X=1 git mv a b', 'for f in *; do git mv $f b/; done']) assert.equal(moves(c), undefined, c)
})
