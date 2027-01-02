import assert from 'node:assert/strict'
import { test } from 'node:test'
import { movesOf, plainSteps, tripsOf } from './plaincommand.js'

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
  const moves = (c: string) => { const steps = plainSteps(c); return movesOf(c, steps, !!tripsOf(steps, '/h'), '/h')?.map(({ from, to }) => ({ from, to })) }
  assert.deepEqual(moves('git add mv && git mv -f a x "b c/" ; git -C x mv d e'), [{ from: ['a', 'x'], to: 'b c/' }, { from: ['d'], to: 'e' }])
  for (const c of ['git mv a b -f', 'npm test; git mv -- a b', 'npm test && git --git-dir g mv a -- b']) assert.deepEqual(moves(c), [{ from: ['a'], to: 'b' }], c)
  assert.deepEqual(moves('git mv -- -a -b'), [{ from: ['-a'], to: '-b' }])
  for (const c of [
    'git commit -m "git mv a b"', 'echo git mv a b', 'mv a b && git status', 'npm test && git mvx a', 'x=1; mv a $x; git status', 'gh pr create --title "git mv"',
    // the word in a message, the name of a branch or a folder, or for another program
    'git commit -qm "mv a to b"; echo $HOME >/dev/null', 'git -C "$d" commit -m "git mv a b"', 'git commit -m "$(cat <<\'E\'\nmv a to b\nE\n)"', 'if git tag -m "mv" v1; then echo $x; fi', 'env git commit -m "mv $x"', 'git push origin fix-mv; echo $x', 'npm test && git worktree add ../fix-mv -b fix-mv', 'git clone https://x.test/mv.git && npm i',
    // the words of a here-document that are only a message, and what is only shown
    'git commit -m "$(cat <<\'E\'\nMove it\n\nUsed git mv, so it\'s all there.\nE\n)" && git push origin x', "git add *.md; git commit -F - <<'E'\nUsed git mv\nE", 'gh pr create --title "$t" --body "$(cat <<\'E\'\nUsed git mv\nE\n)"',
    "echo 'done with git mv' && npm --version", 'npm test && echo "a -> b: git mv a b" | head -1', "x=$(date); printf 'git mv a b' > /dev/null", 'npm test && gh pr create --title x --body "git mv a b" 2>&1 | tail -1', "grep -r 'git mv' docs; echo $HOME", 'GIT_EDITOR=true git commit -m "git mv a b"; echo $x',
    'cd "$d" && git status; mv a b', 'x=$(git rev-parse HEAD); mv a b', '$tool run; mv a b', '[ -f a ] && mv a $b && git add -A',
  ]) assert.deepEqual(moves(c), [], c)
  for (const c of [
    'git mv $a b', "git 'm'v *.ts b", 'env git mv a b', 'xargs git -C x mv a', "sh -c 'cd x; git mv a b'", 'X=1 git mv a b', 'for f in *; do git mv $f b/; done',
    // a command line in one word of a git command
    "git rebase -x 'git mv a b/' HEAD~1", "git rebase --exec='git mv a b/' HEAD~1", "git submodule foreach 'git mv a b/'", 'git submodule foreach git mv a b/', "git bisect start HEAD HEAD~1 && git bisect run sh -c 'git mv a b/'", "git -c alias.x='!git mv a b/' x", 'git -c alias.x=mv x a b/', 'npm test && git -c core.editor="git mv a b/;" commit', 'git config alias.x mv && git x a b/',
    // the program or its command from a variable, or from what another program says
    'c=mv; git $c a b/', 'G=git; $G mv a b/', 'G="git mv"; $G a b/', "sh -c 'c=mv; git $c a b/'", "export c=mv; git rebase -x 'git $c a b/' HEAD~1", '$(which git) mv a b/', '`which git` mv a b/', 'git $(echo mv) a b/', 'git m$(echo v) a b/', 'git -C $(pwd) mv a b/', 'd=". mv"; git -C $d a b/', 'x=git; y=mv; eval $x $y a b/', 'x=git; y=mv; eval "$x $y a b/"', 'echo "mv a b/" | xargs git', 'echo mv | xargs -I{} git {} a b/', 'g() { git "$@"; }; g mv a b/',
    'export V=mv; git --config-env=alias.x=V x a b/', 'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.x GIT_CONFIG_VALUE_0=mv; git x a b/', "GIT_EDITOR='git mv a b/; true' git commit",
    // another program that starts it
    "python3 -c \"import subprocess as s; s.run(['git', 'mv', 'a', 'b/'])\"", 'find . -name a -exec git add {} \\; -exec git mv {} b/ \\;', '/usr/lib/git-core/git-mv a b/', "sh <<'E'\nc=mv\ngit $c a b/\nE",
    // git by another name
    'alias g=git\ng mv a b/', 'G=git; alias g="$G"\ng mv a b/', 'alias g=$(which git)\ng mv a b/', "sh -c 'alias g=git\ng mv a b/'", 'hash -p /usr/bin/git g; g mv a b/', 'cp /usr/bin/git g && ./g mv a b/', 'ln -s "$x/git" g; ./g mv a b/', 'git mv<<E a b/\nE',
    // words that are shown to another program, or that come back
    'echo "git mv a b/" | sh', 'echo "git mv a b/" | cat | sh', 'for i in 1; do echo "git mv a b/"; done | sh', '(echo "git mv a b/") | sh', 'echo "git mv a b/" > x; sh x', 'sh <(echo "git mv a b/")', '$(echo "git mv") a b/', 'npm x; gh pr view --json x -q "git mv a b/" | sh', "printf -v x 'git mv'; $x a b/", 'echo "git mv a b/" | tee x; sh x', 'echo "git mv a b/" | cat | tee x; sh x', 'for i in 1; do\necho "git mv a b/"\ndone | tee x; sh x', 'git commit -m "$(case x in x) git mv a b/;; esac)"', 'git commit -m "$(echo \')\'; git mv a b/)"', 'echo "$(echo \')\'; git mv a b/; echo \'(\')"', 'echo "$(case x in x) git mv a b/;; esac)"',
    "sh -c \"$(cat <<'E'\ngit mv a b/\nE\n)\"", "eval \"$(cat <<'E'\ngit mv a b/\nE\n)\"", "git commit -m \"$(cat <<E\n$(git mv a b/)\nE\n)\"", "git commit -F - <<'E'\ngit mv a b/\nE\ngit log -1 --format=%B | sh",
    "export GIT_EDITOR=sh; git commit -em 'git mv a b/'", "export GIT_EDITOR=sh; git commit -eF - <<'E'\ngit mv a b/\nE", "git config core.editor sh; sh -c 'git commit -em \"git mv a b/\"'", "git commit -m 'git mv a b/'; $_",
    "git commit -qm 'git mv a b/' && $(git log -1 --format=%s)", "git commit -qm 'git mv a b/'; x=$(git log -1 --format=%s); $x", "git commit -qm 'git mv a b/'; git log -1 --format=%s | (sh)", "git commit -qm 'git mv a b/'; git log -1 --format=%s | while read x; do $x; done", "alias echo=eval\necho 'git mv a b/'",
  ]) assert.equal(moves(c), undefined, c)
})

test('the folders that a git mv can run in are known, or it says that they are not', () => {
  const at = (c: string) => { const steps = plainSteps(c); return movesOf(c, steps, !!tripsOf(steps, '/h'), '/h')?.map((m) => [m.at.join(' '), m.sure, m.gone.join(' ')]) }
  for (const [c, folders] of [
    ['git mv a b', '/h'], ['npm ci && FOO=1 npm test; git mv a b', '/h'], ['set -e; cd x && git add . && git mv a b', '/h /h/x'], ['cd x && cd .. && git mv a b', '/h /h/x /'], ['cd x && git -C y --no-pager -C z mv a b', '/h/y/z /h/x/y/z'], ['git -C ../y mv a b', '/h/../y'], ['git -C /y mv a b && npm test', '/y'],
  ] as const) assert.deepEqual(at(c), [[folders, true, '']], c)
  // a folder that can be another one by then, or a step that can go to one
  for (const c of ['npm ci && cd x && git mv a b', 'git checkout y && git -C x mv a b', 'cd -P x; git mv a b', 'cd; git mv a b', 'pushd x; git mv a b', 'if cd x; then pwd; fi; git mv a b', 'export CDPATH=/y; cd x; git mv a b', 'git --git-dir=x mv a b', 'set -P; git mv a b']) assert.equal(at(c)?.[0]?.[1], false, c)
  // or one that only the shell reads: then it can be any
  for (const c of ['eval "cd x"; git mv a b', '. ./x; git mv a b', 'source ./x && git mv a b', "alias n='cd x'\nn\ngit mv a b", 'X=1 eval y; git mv a b', 'if eval "cd x"; then pwd; fi; git mv a b', "builtin eval 'cd x'; git mv a b"]) assert.equal(at(c), undefined, c)
  for (const c of ['git mv a b; eval "cd x"', '. ./x; git status']) assert.equal(at(c)?.every((m) => m[1]), true, c)
  // when it moves the folder that the command is in
  const stands = (c: string) => { const steps = plainSteps(c); return movesOf(c, steps, !!tripsOf(steps, '/h/r'), '/h/r')?.map((m) => m.stands) }
  for (const [c, says] of [
    ['cd x && git mv ../x ../y/', [true]], ['git mv ../r ../s', [true]], ['cd x/y; git mv a ../../x /h/r/z', [true]], ['cd x\ngit -C .. mv x y', [true]], ['cd -P x && git mv ../X ../y', [true]], ['cd /h/r/x && git -C /h/r mv x y', [true]],
    ['git mv x y', [false]], ['cd x && git mv a b && cd .. && git mv x y', [false, false]], ['cd x && git mv x y && git mv r s', [false, false]], ['git -C x mv ../x ../y', [false]], ['cd x && git mv ../xy ../z', [false]], ['cd x; cd -; git mv x y', [false]],
  ] as const) assert.deepEqual(stands(c), says, c)
  // what is taken away since the one before
  assert.deepEqual(at('git rm -rq x y && git mv a b; cd z; rm -r w; git -C v rm u; git mv c d')?.map((m) => m[2]), ['/h/x /h/y', '/h/w /h/z/w /h/v/u /h/z/v/u'])
  // when each one did what it says
  const after = (c: string) => { const steps = plainSteps(c); return movesOf(c, steps, !!tripsOf(steps, '/h'), '/h')?.map((m) => m.after) }
  for (const [c, says] of [['git mv a b && git commit -m x && git mv -v c d && git mv -f e f && git mv g h', [true, true, true, false]], ['git mv a b; git mv c d', [false, false]], ['git mv a b\ngit mv c d', [false, false]], ['git mv a b || git mv c d', [false, false]], ['git mv -k a b && git mv c d', [true, false]], ['git mv -n a b && git mv c d', [true, false]], ['npm ci && git mv a b', [false]], ['git mv -- -k b && git mv c d', [true, true]]] as const) assert.deepEqual(after(c), says, c)
  // more folders than are followed: only a command without a `git mv` is known then
  const far = 'abcdef'.split('').map((d) => `cd ${d}`).join('; '); assert.deepEqual([at(`${far}; git mv a b`), at(`${far}; ls`)], [undefined, []])
})

test('a line in a line in a line is read once', () => {
  const inside = (levels: number, start: string, end = ''): string => { let c = 'true'; for (let i = 0; i < levels; i++) c = `${start} $'${c.replace(/[\\']/g, (x) => (x === "'" ? '\\x27' : '\\x5c'))}'${end}`; return c }
  for (const [start, end] of [['eval'], ['eval', ' ""'], ['env -S'], ['sh -c'], ['X="a b" eval', ' "" ""']]) {
    const c = inside(20, start!, end), before = process.cpuUsage(); assert.ok(c.length < 4000, String(c.length)); assert.deepEqual(movesOf(c, undefined, false, '/h'), [], c.slice(0, 40)) // twice at each level takes seconds
    const ms = process.cpuUsage(before).user / 1000; assert.ok(ms < 1000, `${start}: ${ms} ms`)
    assert.equal(movesOf(inside(20, start!, end).replace('true', 'git mv a b/'), undefined, false, '/h'), undefined)
  }
})
