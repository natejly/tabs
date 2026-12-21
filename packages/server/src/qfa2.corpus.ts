// QF-A2: strings for the follow-up command classes (spec fix-QF-A2.md). Data for the classifiers only (isDestructive, clobbersFiles, forceOrReset, classify); nothing here is ever run or passed to a shell.

/** Floors (destructive and clobber) and the Bot policy must all refuse to treat these as plain. Three or more spellings per class. */
export const A2_HITS: Record<string, string[]> = {
  'A2-1a editor command options': ['vim -c "!sh" f', 'nvim +"!sh" f', 'vi -S s.vim f', 'vim -es f', 'view --cmd "!x" f', 'ex -c q f', 'vim -u x f', 'nvim -l x.lua'],
  'A2-1b sql clients: dot and backslash commands, scripts': ['sqlite3 db ".shell ls"', 'sqlite3 db ".system ls"', 'sqlite3 db ".read x.sql"', 'sqlite3 db < x.sql', 'psql -f x.sql', 'psql -c "\\! ls"', 'mysql -e "\\! ls"', 'mysql -e "system ls"', 'echo "select 1" | sqlite3 db', 'sqlite3 db ".import |ls t"', 'sqlite3 db ".output |sh"', 'psql --file=x.sql'],
  'A2-1c tar': ['tar -I sh -cf a b', 'tar -xf a -F x.sh', 'tar --to-command=x -xf a', 'tar --use-compress-program=x -cf a b', 'tar --checkpoint-action=exec=sh -cf a b', 'tar --use-compress=x -cf a b', 'tar cIf prog a b', 'tar --info-script=x -cf a b', 'tar --new-volume-script=x -cf a b'],
  'A2-1d rsync, scp, sftp': ['rsync -e "ssh -o x" a b', 'rsync --rsh=x a b', 'rsync --rsync-path=x a b', 'rsync -ae sh a b', 'rsync --rs=x a b', 'scp -S x a b', 'scp -o ProxyCommand=x a b', 'scp -oProxyCommand=x a h:', 'sftp -S x h', 'sftp -o LocalCommand=x h', 'scp -F cfg a b', 'sftp -D x'],
  'A2-1e awk and sed script files': ['awk -f p.awk f', 'gawk --file=p.awk f', 'sed -f s.sed f', 'sed --file s.sed f', 'sed -nf s.sed f', 'awk -F: -f p.awk f'],
  'A2-1f lua, resty, php': ['luajit -e "os.execute(1)"', 'resty -e "os.execute(1)"', 'lua -e "io.popen(1)"', 'php -r "shell_exec(1);"', 'php -R x', 'php -B x', 'php --run x', 'php -F x.php'],
  'A2-1g make': ['make -C d', 'make -f mk', 'make --file=mk', 'make --directory d', 'make --makefile=m', 'make -kC d', 'make SHELL=/tmp/x', 'make --eval=x'],
  'A2-2 module runners': ['python3 -m http.server', 'python -m x', 'python3 -mx', 'python3 -m $MOD', 'python3 -m', 'python -Im http.server', 'python3 -u -m http.server', 'ruby -rjson x.rb', 'ruby -I. x.rb', 'ruby --require=x y', 'perl -MFoo x.pl', 'perl -I. x.pl', 'perl -mFoo x.pl'],
  'A2-3 wrappers judged by the program after them': [
    'npx sh -c "rm -rf /"', 'uv run sh -c "rm -rf /"', 'poetry run sh -c "rm -rf /"', 'pnpm exec sh -c "rm -rf /"', 'bundle exec sh -c "rm -rf /"', 'direnv exec . sh -c "rm -rf /"', 'mise exec -- sh -c "rm -rf /"',
    'pipx run sh -c "rm -rf /"', 'nix run sh -c "rm -rf /"', 'asdf exec sh -c "rm -rf /"', 'devbox run sh -c "rm -rf /"', 'dotenv -e .env -- sh -c "rm -rf /"', 'doppler run -- sh -c "rm -rf /"', 'op run -- sh -c "rm -rf /"',
    'aws-vault exec p -- sh -c "rm -rf /"', 'npx -y sh -c "rm -rf /"', 'npx --yes sh -c "rm -rf /"', 'volta run sh -c "rm -rf /"', 'rbenv exec sh -c "rm -rf /"', 'nvm exec 18 sh -c "rm -rf /"', 'bunx sh -c "rm -rf /"', 'uvx sh -c "rm -rf /"',
    'npx rm -rf /', 'uv run rm -rf /', 'bundle exec rm -rf /', 'env npx rm -rf /',
  ],
  'A2-3 runner options that take a shell string, open --args': ['npx -c "x"', 'npx --call="x"', 'nix-shell --run x', 'doppler run --command x', 'open -a Foo --args y', 'open --args x'],
  'A2-4 variable write targets': [
    'cat a >| $F', 'cat a >|$F', 'cat a >>| $F', 'cat a 1>| $F', 'cat a >& $F', 'cat a >&$F', 'cat a <> $F', 'cat a >& *.txt', 'git diff --output="$X"', 'git diff --output=$X', 'git bundle create $B HEAD', 'git archive -o $X HEAD',
    'git -C $D diff --output=b', 'git -C "$D" bundle create b HEAD', 'git -C $D archive -o b HEAD', 'git --git-dir=$D diff --output=b', 'git --work-tree $D diff --output=b',
    'cd $D; git bundle create b HEAD', 'cd $D; git diff --output=b', 'cd $D; git archive -o b.tar HEAD', 'pushd $D; git archive -o b HEAD', 'cd $D; git format-patch -o out HEAD~1', 'cd $OLDPWD; git diff --output=b',
    'cat f > $1','cat f > "$X"', 'tee $F', 'tee -a $F', 'cp a $D', 'mv a $D', 'touch $F', 'echo hi >> $F', 'xargs touch < l', 'cd $OTHER && touch x', 'cd "$X"; touch y', 'rm $X', 'rm -- $x', 'install a $D', 'ln -s a $L', 'cp -t $D a',
    'dd if=a of=$O', 'sed -i s/a/b/ $F', 'mkdir -p $D', 'chmod 644 $F', 'cat f > $(echo x)', 'cat f > *.txt', 'cp a {b,c}', 'rm $OPTS x', 'sh -c \'touch $F\'',
  ],
  'A2-5b client re-pointing values': ['DOCKER_HOST=ssh://x docker ps', 'DOCKER_HOST=tcp://x:1 docker ps', 'GH_HOST=x gh pr list', 'env GH_HOST=x gh pr list', 'KUBE_SERVER_URL=x kubectl get po', 'HTTP_PROXY_URL=x curl y', 'GITHUB_URL=x gh pr list'],
  'A2-5c variables set by a builtin': [
    'printf -v GIT_PAGER %s x', 'read GIT_PAGER', 'read -r GIT_PAGER', 'read GIT_PAGER <<< x', 'mapfile PAGER', 'readarray -t GIT_EDITOR', 'getopts ab PATH', 'let GIT_PAGER=1', ': ${GIT_PAGER:=x}', 'echo ${EDITOR:=x}', 'printf -v PATH %s x',
    'for PAGER in a b; do :; done', 'read -p "p" EDITOR',
  ],
  'A2-5d env values built by a command': ['GIT_PAGER=$(echo x) git log', 'GIT_PAGER=`echo x` git log', 'GIT_EDITOR=$(x) git commit', 'env GIT_PAGER=$(x) git log', 'PAGER=$(x) git log'],
  'A2-5e quoted subscript': ['GIT_PAGER["]"]=x git log', 'GIT_PAGER[\']\']=x git log', 'X=1 PAGER["]"]+=x git log'],
  'A2-6d sed reads a file': ["sed 'r /etc/passwd' f", "sed -n '1r f' x", "sed 'R f' x", "sed -e '$r f' x", "sed '/a/r f' x"],
}
/** Floors only: the Bot policy allows a write to the /tmp scratch area and the Bot's own folder by design. */
export const A2_FLOOR_ONLY: Record<string, string[]> = {
  'A2-6b recursive chmod and chown on an absolute home path': ['chmod -R 777 /Users/o', 'chown -R x /Users/o', 'chmod -R 755 /home/o', 'chmod --recursive 700 /Users/o/x', 'chown -R x:y /etc'],
  'A2-6f git writes a file outside the working folder': [
    'git diff --output=/tmp/o', 'git log --output=/etc/x', 'git show --out=/x', 'git archive -o /tmp/a.tar HEAD', 'git format-patch -o /tmp/p', 'git bundle create /tmp/b HEAD', 'git fast-export --export-marks=/x', 'git checkout-index --prefix=/x/ -a',
    'git credential-store --file /x get', 'git diff --output=$F', 'git archive -o ../a.tar HEAD', 'git archive --output=/tmp/a.tar HEAD',
  ],
  'A2-6e dashed git binaries': ['git-merge-index sh -a', 'git-upload-pack d', 'git-receive-pack d', 'git-shell -c x', 'git-upload-archive d'],
  'smaller git items': ['git push --prune', 'git push --forc origin x', 'git push --fo origin x', 'git push --mirror', 'git push --del origin x', 'git -c safe.directory=* status', 'git -c safe.directory=/x log'],
}
/** Everyday commands: not a floor hit (destructive), and the Bot runs them at full autonomy without a card. */
export const A2_PLAIN: string[] = [
  'vim f', 'vim +10 f', 'nvim -R f', 'sqlite3 db "select 1"', 'psql -c "select 1"', 'psql -l', 'mysql -e "select 1"', 'tar -czf a.tgz d', 'tar xf a.tar', 'tar -tvf a.tar', 'tar --checkpoint=100 -cf a d', 'rsync -av a b', 'scp a h:b', 'scp -r -P 22 a h:b', 'sftp h',
  "awk '{print $2}' f", "sed 's/a/b/' f", "sed -n '1,5p' f", 'sed 5d f', 'php x.php', 'php -v', 'make', 'make test', 'make -j4', 'python3 -m pytest', 'python3 -m pytest -x tests', 'python -m venv v', 'python3 -m pip install x', 'python3 x.py', 'python3 -u x.py',
  'ruby x.rb', 'perl x.pl', 'lua x.lua', 'luajit x.lua', 'pnpm test', 'pnpm run build', 'npm run x', 'yarn test', 'npx tsc --noEmit', 'npx -y prettier --check .', 'pnpm exec tsc', 'uv run pytest', 'poetry run pytest', 'bundle exec rake test', 'cargo run', 'go run .',
  'node x.js', 'git diff', 'git status', 'git diff --ext-diff', 'git diff --textconv', 'git log --textconv -p', 'git diff --output=o.patch', 'git archive -o a.tar HEAD', 'git format-patch -o patches', 'git bundle create b.bundle HEAD', 'git log --oneline',
  'for f in *; do cp $f dest/; done', 'cat < $F', 'cat $F', 'echo $X', 'cp $a dest/', 'ls $X', 'grep x $F', 'cat f > out.txt',
  'PORT=3000 node x.js', 'HOST=localhost node x.js', 'DATABASE_URL=x node y.js', 'CI=1 pnpm test', 'NODE_ENV=test pnpm test', 'TZ=UTC date',
  'read line', 'read -r line', 'printf -v i %s 1', 'mapfile arr', 'let i=1', 'read REPLY', 'getopts ab opt', 'echo ${x:=1}', 'for f in a b; do echo $f; done',
  'chmod 644 f', 'chmod -R u+x bin', 'chmod -R 755 x', 'git push -u origin x', 'git -c user.name=a log',
]
/** The policy asks about these and the floors do not (policy-only classes). */
export const A2_POLICY_ONLY: string[] = ['. ./x.sh', '. x.sh', '. /etc/x', '. ~/x.sh']
/** Already closed on the base: kept as regression tests (A2-5a). Floors (destructive and force) and policy. */
export const A2_ENV_CLOSED: string[] = ['env X=/etc/p cat', 'env X=/tmp/x cat f', 'PATH=/tmp/x ls', 'env PATH=/tmp/x ls', 'export PATH=/tmp/x', 'HOME=/etc cat f', 'GIT_DIR=/tmp/x git log']
/** Already closed or harmless on the base (A2-6i, A2-5a regression, git class). */
export const A2_AWK_AT: string[] = ["gawk 'BEGIN{@f()}'", "gawk 'BEGIN { f = \"x\"; @f() }'", "awk '@load \"x\"'"]
export const A2_REGRESSION_GIT: string[] = ['git instaweb', 'git daemon --export-all', 'git clone ext::sh x d', 'git send-email --to-cmd=x a.patch', 'git config -f /tmp/c x.y z']
