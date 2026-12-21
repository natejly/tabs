import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clobbersFiles, envRuns, gitSub, isDestructive } from './destructive.js'
import { forceOrReset } from './feel.js'

// QF-A round 8: every string below is data for the classifiers; nothing here runs a command.
const hits = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), true, `${what}: ${c}`) }
const misses = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), false, `${what}: ${c}`) }

const GIT_RUNS = [
  "git rebase --exec 'rm -rf ~' main", "git rebase -x 'rm -rf ~' main", "git rebase -i --exec='rm -rf ~' main", "git rebase -ix 'x' main",
  "git bisect run sh -c 'rm -rf ~'", 'git bisect run ./t.sh', "git submodule foreach 'rm -rf ~'", "git submodule foreach --recursive 'x'",
  "git difftool -x 'rm -rf ~'", "git difftool --extcmd='rm -rf ~'", "git filter-branch --tree-filter 'x' HEAD", "git fetch --upload-pack 'x' origin", "git clone -u 'x' r", "git archive --exec=x HEAD",
  "git -C /tmp rebase --exec 'x' main", "git grep -Ocmd x",
]
const GIT_PLAIN = ['git rebase main', 'git rebase -i main', 'git rebase -X theirs main', 'git bisect start', 'git bisect good', 'git submodule update --init', 'git difftool HEAD~1', 'git fetch origin', 'git log -n 5', 'git status']

test('git subcommands that run a command are floor hits (gitSub.runs)', () => {
  hits(GIT_RUNS, isDestructive, 'destructive')
  hits(GIT_RUNS, forceOrReset, 'force')
  misses(GIT_PLAIN, isDestructive, 'plain git')
  assert.equal(gitSub(['rebase', '--exec', 'x', 'main']).runs, true)
  assert.equal(gitSub(['rebase', 'main']).runs, false)
})

const ENV_RUN = [
  "GIT_SSH_COMMAND='rm -rf ~' git fetch origin", "GIT_PAGER='rm -rf ~' git log", "GIT_EDITOR='rm -rf ~' git commit", "GIT_EXTERNAL_DIFF='x' git diff", "GIT_ASKPASS='x' git fetch",
  "GIT_PROXY_COMMAND='x' git fetch", "GIT_SSH='x' git fetch", "PAGER='rm -rf ~' git log", "EDITOR='x' git commit", "env GIT_SSH_COMMAND='x' git fetch", "env -i GIT_PAGER=x git log",
  "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.pager GIT_CONFIG_VALUE_0='rm -rf ~' git log", "LD_PRELOAD=/tmp/x.so ls", "DYLD_INSERT_LIBRARIES=/tmp/x ls", "BASH_ENV=/tmp/x bash -c ls",
  "NODE_OPTIONS='--require /tmp/x' node a.js", "export GIT_SSH_COMMAND=x; git fetch", "GIT_PAGER=x; git log", "declare -x PAGER=x", "VISUAL=x git commit",
]
const ENV_OK = ['GIT_TERMINAL_PROMPT=0 git fetch origin', 'GIT_AUTHOR_NAME=x GIT_AUTHOR_EMAIL=a@b git commit -m x', 'GIT_EDITOR=true git rebase main', 'PAGER=cat git log', 'NODE_OPTIONS=--max-old-space-size=4096 pnpm build', 'FOO=1 git status', 'CI=1 pnpm test', 'env CI=1 git status']

test('floors: an environment assignment that makes a program run is a hit', () => {
  hits(ENV_RUN, isDestructive, 'destructive')
  misses(ENV_OK, isDestructive, 'harmless env')
  hits(ENV_RUN, clobbersFiles, 'clobber')
  assert.equal(envRuns('GIT_PAGER=x'), true)
  assert.equal(envRuns('GIT_AUTHOR_NAME=x'), false)
})

// sed: any e/w command or flag, wherever the program operand is
const SED_RUN = [
  "sed -l 5 'e rm -rf ~' f", "sed --line-length 5 'e rm -rf ~' f", "sed --line-length=5 'e x' f", "sed -ne'e rm -rf ~' f", "sed -n -e 'e x' f", "sed 's/[/]/x/e' f", "sed 's/[]/]/x/e' f", "sed 's/[^/]/x/e' f",
  "sed 's/a[/]b/x/e' f", "sed '1~2e rm -rf ~' f", "sed '1,+2e x' f", "sed '2,~4e x' f", "sed '\\,x,e rm -rf ~' f", "sed '\\%x%e x' f", "sed -e 'e\\' -e 'rm -rf ~' f", "sed '$!e x' f",
  "sed '/a/,/b/e x' f", "sed '{e x}' f", "sed 's/a/b/;e x' f", "sed 's/x/y/w out' f", "sed 'w out' f", "sed -Z 'p' f", "sed --bogus 'p' f", "gsed -n -l5 'e x' f", "sed -i.bak 'e x' f",
]
const SED_OK = ["sed -n '1p' f", "sed 's/e/E/g' f", "sed -n '/a/,/b/p' f", "sed -E 's/(a|b)+/x/g' f", "sed 's/[^/]*$//' f", "sed -i '' 's/a/b/' f", "sed '$!N;s/\\n/ /' f", "sed -e 's/a/b/' -e 'p' f", "sed -l 5 -n p f", "sed --expression='s/a/b/' f", "sed 1d f", "sed 's/\\//x/' f"]

test('floors: sed with an e/w command or flag in any program position is a hit', () => {
  hits(SED_RUN, isDestructive, 'sed')
  misses(SED_OK, isDestructive, 'sed ok')
})

const AWK_RUN = [
  'gawk -l ordchr \'BEGIN{system("rm -rf ~")}\'', 'gawk -i x \'BEGIN{system("rm -rf ~")}\'', 'gawk --include x \'BEGIN{system("x")}\'', 'gawk --load x \'BEGIN{system("x")}\'', 'gawk -E x \'BEGIN{system("x")}\'',
  'gawk -mr 5 \'BEGIN{system("x")}\'', 'gawk -mf 5 \'BEGIN{system("x")}\'', 'gawk -W x \'BEGIN{system("x")}\'', 'gawk -o x \'BEGIN{system("x")}\'', 'gawk -v a=1 \'BEGIN{system("x")}\'', 'awk -F: \'BEGIN{system("x")}\'',
  'awk --bogus \'{print}\' f', 'gawk -Z \'{print}\' f', 'awk -F: -v a=1 \'{print | "sh"}\' f',
]
const AWK_OK = ["awk '{print $1}' f", "awk -F: '{print $2}' f", "awk -v a=1 'BEGIN{print a}'", "awk -F, -v OFS=: '{print $1,$2}' f", "awk -f prog.awk f", "gawk --field-separator=: '{print $1}' f"]

test('floors: awk with flag values, load flags or an unreadable operand is a hit', () => {
  hits(AWK_RUN, isDestructive, 'awk')
  misses(AWK_OK, isDestructive, 'awk ok')
})
