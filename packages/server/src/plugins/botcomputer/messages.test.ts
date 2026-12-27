import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withoutMessages } from './messages.js'

test('the text that a here-document gives to a commit or a pull request is left out', () => {
  for (const [command, short] of [
    ['git commit -m "$(cat <<\'EOF\'\nMove it\n\nIt\'s "done" (see `x` and $y).\nEOF\n)" && git push', 'git commit -m "text" && git push'],
    ['cd "$d"; if x; then git commit -qam "$(cat <<EOF\none\nEOF\n)"; fi', 'cd "$d"; if x; then git commit -qam "text"; fi'],
    ['git -C "$d" tag -m"$(cat <<-"E"\n\tone\n\tE\n\t)" v1', 'git -C "$d" tag -m"text" v1'],
    ['gh pr create --title x --body "$(cat <<\'E\'\none\nE\n)" --draft\ngh pr comment 1 --body="$(cat <<\'E\'\ntwo\nE\n)"', 'gh pr create --title x --body "text" --draft\ngh pr comment 1 --body="text"'],
    ["git add *.md && git commit -F - <<'E' && git push\none\nE\nls", 'git add *.md && git commit -F - <<\'E\' && git push\n\nls'],
    ["gh pr edit 1 --body-file - 2>&1 <<'E' | tail -1\none\nE", "gh pr edit 1 --body-file - 2>&1 <<'E' | tail -1\n"],
    ["cat <<'A' > f\nit's $(x)\nA\ngit commit -m \"$(cat <<'B'\none\nB\n)\"", "cat <<'A' > f\nit's $(x)\nA\ngit commit -m \"text\""], // another text before it
  ] as const) assert.equal(withoutMessages(command), short, command)
})

test('a text that something could run, or a command that is not followed, stays as it is', () => {
  const text = (before: string, tag = "'E'", body = 'one'): string => `${before} "$(cat <<${tag}\n${body}\nE\n)"`
  for (const c of [
    // not a message
    text('sh -c'), text('eval'), text('echo'), text('x='), text('git'), text('git commit'), text('git rebase -x'), text('git -c alias.x=y commit -m'), text('git config alias.x'), text('GIT_EDITOR=sh git commit -m'), text('sudo git commit -m'), text('gh alias set x'), text('git commit -m x; sh -c'),
    "sh <<'E'\none\nE", "git commit <<'E'\none\nE", "git commit -F x; sh <<'E'\none\nE", "python3 - <<'E'\none\nE",
    // the shell puts something into it, the text goes on to another program, or it does not end
    text('git commit -m', 'E', 'a $(x)'), text('git commit -m', 'E', 'a `x`'), "git commit -F - <<E\n$(x)\nE", 'git commit -m "$(cat <<\'E\' | sh\none\nE\n)"', 'git commit -m "$(cat <<\'E\'\none\nE\nx\n)"', "git commit -m \"$(cat <<'E'\none\n)\"", "git commit -F - <<'E'\none",
    // the shell of macOS ends `$(` at the first `)`
    text('git commit -m', "'E'", 'a) $(x)'), text('git commit -m', "'E'", 'a)" ; x ; echo "'),
    // what decides where the quotes are is not followed
    ...['x=`y`;', "echo $'a\\'b';", 'echo ${x:-"}"};', 'echo $((1<<2));', 'case x in x) y;; esac;', 'x="$(case x in x) y;; esac)";', "x=$(cat <<'A'\na\nA\n);", 'echo $(x # it\'s\n);', 'echo $(x # "it"\n);', 'x);'].map((c) => text(`${c} git commit -m`)),
    // in quotes it is only text
    'echo \'git commit -m "$(cat <<"E"\n\'; x; echo \'\nE\n)"\'',
  ]) assert.equal(withoutMessages(c), c, c)
})
