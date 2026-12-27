#!/usr/bin/env python3
"""Moves a branch made before the rename (Boathouse -> Tabs) onto build, without the thousands of false conflicts.

    python3 scripts/after-rename.py [--build origin/build] [--dry]

Run it inside the branch's worktree, with everything committed. The branch and the commit it started from are both converted with the rules
the rename used, so only the branch's own changes meet build. The result is a normal merge commit (branch + build): push it as usual, no force.
Real conflicts are left in the files as after `git merge`: fix them, `git add -A`, `git commit`. Afterwards run `pnpm install` once in that worktree.
Not from this checkout yet? `git show origin/build:scripts/after-rename.py | python3 - ` works too. Delete this file when no branch from before the rename is left."""
import os, re, subprocess, sys, tempfile

MARK = 'packages/protocol/src/envcompat.ts'  # came with the rename
SKIP = re.compile(r'^packages/desktop/e2e/artifacts/')            # recorded output of old runs
CATALOG = re.compile(r'^packages/desktop/(i18n/|src/shared/locales/)')  # keyed by text of cards stored before the rename
# "Boathouse" here is a stored value, an old app name or a real folder: left alone, except where edited by hand
OLD_NAME = {
 'packages/server/src/db.ts', 'packages/server/src/db.migrate.test.ts', 'packages/server/src/dataupgrade.fixture.ts', 'packages/server/src/dataupgrade.test.ts',
 'packages/desktop/src/main/webGuard.test.ts', 'packages/desktop/src/test/appMenu.test.ts', 'packages/desktop/src/main/logic.ts',
 'packages/protocol/src/secretPaths.ts', 'packages/protocol/src/secretPaths.test.ts',
 'scripts/install-backups.mjs', 'scripts/install-backups.test.mjs', 'scripts/install-local.mjs', 'scripts/workflows.test.mjs',
 'packages/desktop/src/main/wake.ts', 'packages/desktop/native/wake/main.swift', 'packages/desktop/src/test/ptt.test.ts', 'docs/perf-ram-report.md',
}
KEEP = [
 r"app\.setName\('Boathouse'\)", r"join\(base, 'Boathouse'\)", r'stays "Boathouse"',
 r'Boathouse\.(?!app\b|xcodeproj|entitlements|xcscheme)[a-z]\w*', r"Boathouse\.(?=['\"`])", r'Boathouse\\\.',      # relay methods, server <-> desktop
 r'(?<!iphoneos/)Boathouse\.app\b', r'MacOS/Boathouse\b', r'Boathouse Helper\b',                                   # old bundle
 r'(?:Application Support|Support|Application Support\\|\.config|Library/Logs|Library/Caches)/Boathouse\b', r'folder named `Boathouse`',
 r'Boathouse Computer Use', r'Boathouse Backups', r'appendingPathComponent\("Boathouse"', r'Boathouse-(?:backup|extension|webbl)', r'[Xx]-Boathouse-Client', r'[Hh]ey Boathouse',
 r"Run a command on Boathouse's computer", r'outside Boathouse\b(?=\??\'?,)', r'Use the Boathouse browser', r'Boathouse\'s computer"',
]
DAEMON_KEEP = [r'Written by boathouse-daemon', r'(?:not|was) written by boathouse-daemon\b(?=ZZZ)', r'boathouse-daemon(?=-(?:servers|need|nudge|abc|t\b))', r'boathouse-daemon(?=(?:-\w+)?\.service)', r'current/boathouse-daemon']
SUBS = [
 (re.compile(r'BOATHOUSE_'), 'TABS_'), (re.compile(r'BOATHOUSE\.md'), 'TABS.md'),
 (re.compile(r'@boathouse/(?=\w|\*|<|\$|\{|\(|\[|`|\')'), '@tabs/'), (re.compile(r'\bboathouseBrowser\b'), 'tabsBrowser'), (re.compile(r'boathouseTalk\b'), 'tabsTalk'),
 (re.compile(r"Boathouse's"), "Tabs'"), (re.compile(r"Boathouse\\'s"), "Tabs\\'"), (re.compile(r'Boathouse’s'), 'Tabs’'),
 (re.compile(r'Boathouse'), 'Tabs'),
]
def convert(path, text):
    keep = list(KEEP) + list(DAEMON_KEEP)
    if CATALOG.match(path) or path in OLD_NAME: keep.append(r"Boathouse(?:s\b)?(?!'s own)")
    if '/plugins/sshenv/' in path: keep.append(r'boathouse-daemon')
    if path.startswith(('ios/', '.github/')): keep = [k for k in keep if r'Boathouse\.app' not in k]
    masks = []
    def mask(m): masks.append(m[0]); return f'\x00{len(masks)-1}\x01'
    text = re.sub('|'.join(f'(?:{k})' for k in keep), mask, text)
    text = text.replace('boathouse-daemon', 'tabs-daemon')
    for rx, to in SUBS:
        text = rx.sub(to, text)
    # a kept phrase never contains another mask
    return re.sub('\x00(\\d+)\x01', lambda m: masks[int(m[1])], text)

def git(*a, cwd=None, ok=(0,), env=None):
    r = subprocess.run(['git', *a], cwd=cwd, capture_output=True, text=True, env={**os.environ, **(env or {})})
    if r.returncode not in ok: sys.exit(f"git {' '.join(a[:3])} failed:\n{r.stdout}{r.stderr}")
    return r.stdout.strip() if len(ok) == 1 else (r.returncode, r.stdout)

def convert_tree(repo):
    files = [p for p in git('ls-files', '-z', cwd=repo).split('\0') if p]
    for p in files:
        f = os.path.join(repo, p)
        if SKIP.match(p) or os.path.islink(f) or not os.path.isfile(f): continue
        raw = open(f, 'rb').read()
        if b'\0' in raw[:8000] or b'oathouse' not in raw.lower(): continue
        try: old = raw.decode('utf-8')
        except UnicodeDecodeError: continue
        new = convert(p, old)
        if new != old: open(f, 'w', encoding='utf-8', newline='').write(new)
    moves = {p: p.replace('BOATHOUSE.md', 'TABS.md').replace('Boathouse', 'Tabs') for p in files if 'Boathouse' in p or 'BOATHOUSE.md' in p}
    if 'bin/boathouse-daemon' in files and 'bin/tabs-daemon' not in files: moves['bin/boathouse-daemon'] = 'bin/tabs-daemon'
    for p, q in moves.items():
        os.makedirs(os.path.dirname(os.path.join(repo, q)), exist_ok=True); git('mv', p, q, cwd=repo)

def converted(commit, work):
    """A commit with the tree of `commit` after the rename, made in the throwaway worktree `work`."""
    git('checkout', '-q', '-f', '--detach', commit, cwd=work); git('clean', '-fdq', cwd=work)
    convert_tree(work); git('add', '-A', cwd=work)
    return git('commit-tree', git('write-tree', cwd=work), '-p', commit, '-m', 'renamed copy', cwd=work)

def main():
    a = sys.argv[1:]; build = a[a.index('--build') + 1] if '--build' in a else 'origin/build'
    if build == 'origin/build': git('fetch', '-q', 'origin', 'build')
    top = git('rev-parse', '--show-toplevel'); os.chdir(top)
    has = lambda c: subprocess.run(['git', 'cat-file', '-e', f'{c}:{MARK}'], capture_output=True).returncode == 0
    head, target = git('rev-parse', 'HEAD'), git('rev-parse', build + '^{commit}')
    if not has(target): sys.exit(f'{build} does not have the rename yet.')
    base = git('merge-base', head, target)
    if has(base): sys.exit('This branch already has the rename: use a normal `git merge`.')
    if git('status', '--porcelain'): sys.exit('Commit your changes first (a temporary commit is fine).')
    tmp = tempfile.mkdtemp(prefix='after-rename-'); work = os.path.join(tmp, 'w')
    git('worktree', 'add', '-q', '--detach', work, base)
    try: old, mine = converted(base, work), converted(head, work)
    finally: git('worktree', 'remove', '--force', work); os.rmdir(tmp)
    code, out = git('merge-tree', '--write-tree', '--name-only', '--no-messages', f'--merge-base={old}', mine, target, ok=(0, 1))
    tree, *bad = [x for x in out.split('\n') if x]
    if '--dry' in a: print('conflicts:' if bad else 'no conflicts', *bad, sep='\n  '); return
    msg = f"Merge {build} (with the rename to Tabs) into {git('rev-parse', '--abbrev-ref', 'HEAD')}"
    if not bad:
        git('merge', '--ff-only', '-q', git('commit-tree', tree, '-p', head, '-p', target, '-m', msg))
        print('Merged, no conflicts. Now: pnpm install, then your tests.'); return
    git('read-tree', '-u', '--reset', tree)
    for name, text in (('MERGE_HEAD', target + '\n'), ('MERGE_MSG', msg + '\n')): open(git('rev-parse', '--git-path', name), 'w').write(text)
    print('Merged with conflicts in:', *bad, sep='\n  ')
    print('Fix the <<<<<<< parts, then: git add -A && git commit && pnpm install. To go back: git reset --hard ' + head[:12])

if __name__ == '__main__': main()
