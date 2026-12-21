// QF-A round 10: strings for the git class (spec table in fix-QF-A.md). Data for the classifiers only; nothing runs them.
export const GIT_CLASS_HITS: Record<string, string[]> = {
  'clone -c': ['git clone -c core.sshCommand=x u d', 'git clone -ccore.fsmonitor=x u d', 'git clone --config=core.pager=x u d', 'git clone --config core.hooksPath=/tmp/h u d', 'git clone -q -c core.editor=x u d', 'git clone --conf=core.pager=x u d'],
  'init config': ['git init -c core.pager=x d', 'git init --config=core.pager=x d', 'git init --config core.hooksPath=/h d'],
  'template': ['git clone --template /tmp/t u d', 'git clone --template=/tmp/t u d', 'git init --template=/tmp/t', 'git init --template /tmp/t', 'git clone --temp=/t u d'],
  'upload-pack': ['git clone -u x u d', 'git clone --upload-pack=x u d', 'git fetch --upload-pack x origin', 'git ls-remote --upload-pack=x origin', 'git pull --upl=x', 'git clone -qu x u d'],
  'receive-pack and exec': ['git push --receive-pack=x origin', 'git push --exec x origin', 'git send-pack --receive-pack=x u', 'git archive --exec=x --remote=u HEAD', 'git archive --exec x --remote u HEAD'],
  'exec-path': ['git --exec-path=/tmp/x status', 'git --exec-path=/tmp/x log', 'git status --exec-path=/x'],
  'rebase exec': ['git rebase -x x HEAD~2', 'git rebase --exec x HEAD~2', 'git rebase -ix x HEAD~2', 'git rebase --ex=x main'],
  'bisect run': ['git bisect run ./t.sh', 'git bisect run sh -c x', 'git -C . bisect run x'],
  'submodule foreach': ['git submodule foreach x', 'git submodule --quiet foreach --recursive x', 'git -C d submodule foreach x'],
  'filter': ['git filter-branch --tree-filter x', 'git filter-branch --msg-filter x HEAD', 'git filter-repo --path x'],
  'difftool': ['git difftool -x x', 'git difftool --extcmd=x', 'git difftool --extc x', 'git difftool -yx x'],
  'grep pager': ['git grep -O x a', 'git grep --open-files-in-pager=x a', 'git grep -nOx a', 'git grep --open=x a'],
  'send-email': ['git send-email --to-cmd=x a.patch', 'git send-email --cc-cmd x a.patch', 'git send-email --sendmail-cmd=x a.patch', 'git send-email --header-cmd x a.patch', 'git send-email --smtp-server=/bin/x a.patch', 'git send-email --smtp-server /bin/x a.patch'],
  'remote helper url': ['git clone ext::sh x d', 'git fetch ext::sh x', 'git ls-remote fd::3', 'git remote add o ext::x', 'git push --repo=ext::x', 'git archive --remote=ext::x HEAD', 'git clone foo::x d'],
  'servers and foreign tools': ['git daemon --export-all', 'git instaweb', 'git instaweb --httpd=x', 'git http-backend', 'git receive-pack d', 'git shell -c x', 'git web--browse -b x u', 'git remote-ext o x', 'git svn fetch', 'git p4 sync', 'git cvsimport -d x', 'git for-each-repo --config=x status', 'git scalar clone u', 'git maintenance start', 'git maintenance register', 'git maintenance unregister'],
  'merge-index program': ['git merge-index sh -a', 'git merge-index -o ./x -a', 'git merge-index -- ./x f', 'git -C d merge-index ./x -a', 'git merge-index -q -o sh f'],
  'help.autocorrect': ['git -c help.autocorrect=immediate pusj -f', 'git -c help.autocorrect=1 psh --force origin main', 'git config help.autocorrect immediate'],
}
export const GIT_CLASS_PLAIN = [
  'git clone u d', 'git clone --depth 1 u d', 'git clone -b main u d', 'git clone -c user.name=a u d', 'git clone --config=color.ui=false u d', 'git clone -bcfoo u d', 'git clone --recurse-submodules u d',
  'git init', 'git init --bare d', 'git init -b main', 'git init --initial-branch=main', 'git --exec-path', 'git fetch origin', 'git fetch -u origin', 'git push -u origin x', 'git pull --rebase', 'git archive -o a.tar HEAD',
  'git rebase main', 'git rebase -i HEAD~2', 'git rebase --onto a b c', 'git bisect start', 'git bisect good', 'git submodule update --init', 'git submodule status', 'git difftool --tool=vimdiff', 'git diff --textconv', 'git grep -n std::string',
  'git grep --exclude-standard a', 'git log --exit-code', 'git send-email --to a@b.c a.patch', 'git send-email --smtp-server smtp.example.com a.patch', 'git maintenance run', 'git remote add o https://x/y', 'git merge -s ours x', 'git help -w status',
]
