// tool-guard rules for git, gh, package publishing and "open".

import fs from 'node:fs';
import path from 'node:path';
import { block, vals, splitArgs, hasShort, wordString } from './common.mjs';
import { State, expandWord, lc, braceExpand } from './paths.mjs';
import { litWord } from './parser.mjs';
import { globCouldBeSecret } from './rules.mjs';

const PROTECTED_BRANCHES = new Set(['main', 'master', 'build']);

/** Find the repository that contains dir: { root, branch, worktree } or null. Reads .git and HEAD only. */
export function repoInfo(dir) {
  let d = dir;
  for (let k = 0; k < 64; k++) {
    const g = d === '/' ? '/.git' : d + '/.git';
    let s = null;
    try {
      s = fs.statSync(g);
    } catch {
      /* no .git here */
    }
    if (s) {
      try {
        let gitdir = g;
        if (s.isFile()) {
          const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'));
          if (!m) return { root: d, branch: null, worktree: true };
          gitdir = path.posix.resolve(d, m[1].trim());
        }
        const head = fs.readFileSync(gitdir + '/HEAD', 'utf8');
        const mm = /^ref:\s*refs\/heads\/(\S+)/m.exec(head);
        return { root: d, branch: mm ? mm[1] : null, worktree: s.isFile() };
      } catch {
        return { root: d, branch: null, worktree: s.isFile() };
      }
    }
    if (d === '/') break;
    d = path.posix.dirname(d);
  }
  return null;
}

/** Is the repository at dir the owner's main checkout (P/app)? An unknown folder counts as yes. */
let ownerUnknown = false; // the last ownerCheckout call answered "yes" only because the folder is not known
function ownerCheckout(dir, known, env) {
  ownerUnknown = false;
  if (!known) {
    ownerUnknown = true;
    return true;
  }
  const appLc = env.PLc + '/app';
  const info = repoInfo(dir);
  if (info) return lc(info.root) === appLc;
  return lc(dir) === appLc;
}

// used inside template strings: the text depends on whether the folder was unknown
const OWNER_MSG = {
  toString() {
    return ownerUnknown
      ? "the guard cannot tell which folder this git command runs in (a cd that may not have worked, git -C with a variable, GIT_DIR), so it assumes the owner's working copy (app/). Put a literal cd to an existing folder or git -C <folder> in front, or work in a git worktree."
      : "this is the owner's working copy (app/). Do this in a git worktree instead, for example one made with git worktree add.";
  },
};

/** Does a branch, tag or remote branch of this name exist in the repository that holds dir? (a loose ref file or packed-refs) */
function refExists(dir, name) {
  const info = repoInfo(dir);
  if (!info) return false;
  const g = info.root + '/.git';
  let gitdir = g;
  let common = g;
  try {
    if (fs.statSync(g).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(g, 'utf8'));
      if (m) gitdir = path.posix.resolve(info.root, m[1].trim());
      common = gitdir;
      try {
        common = path.posix.resolve(gitdir, fs.readFileSync(gitdir + '/commondir', 'utf8').trim());
      } catch {
        /* no commondir file */
      }
    }
  } catch {
    return false;
  }
  if (name.includes('..') || name.startsWith('-')) return false;
  for (const pre of ['refs/heads/', 'refs/tags/', 'refs/remotes/']) {
    try {
      if (fs.statSync(common + '/' + pre + name).isFile()) return true;
    } catch {
      /* not a loose ref */
    }
  }
  try {
    const packed = fs.readFileSync(common + '/packed-refs', 'utf8');
    for (const line of packed.split('\n')) {
      const sp = line.indexOf(' ');
      if (sp < 0) continue;
      const ref = line.slice(sp + 1).trim();
      if (ref === 'refs/heads/' + name || ref === 'refs/tags/' + name || ref === 'refs/remotes/' + name) return true;
    }
  } catch {
    /* no packed-refs */
  }
  return false;
}

/**
 * R10-3: "git checkout NAME" with one operand and no "--" restores files when NAME is a file or folder (and not a branch),
 * a glob or "./". true = it can discard changes.
 */
function checkoutOnePath(word, dir, known) {
  if (!word) return false;
  if (word.hasGlob) return true; // git checkout * : the shell turns it into file names
  if (!word.static) return false;
  const v = word.value;
  if (v === '-' || v === '@' || v === 'HEAD') return false;
  if (v === '.' || v === './' || /^\.\/+$/.test(v)) return true;
  if (!known) return false; // the caller already blocks an unknown folder differently
  if (refExists(dir, v)) return false;
  try {
    fs.statSync(path.posix.resolve(dir, v));
    return true; // the name is a file or folder of the working copy
  } catch {
    return false;
  }
}

const SAFE_CFG_VALUE = /^\s*(?:|:|true|false|cat|(?:less|more|cat)(?:\s+-[A-Za-z]+)*)\s*$/;
const EXEC_KEY = /^(?:core\.(?:fsmonitor|pager|editor|sshcommand|askpass|hookspath)|credential\..*|diff\.external|sequence\.editor|pager\..*|filter\..*\.(?:clean|smudge|process)|merge\..*\.driver|mergetool\..*\.cmd|difftool\..*\.cmd|gpg\..*|gpg\.program|protocol\..*|http\.(?:sslcertpasswordprotected)|remote\..*\.(?:uploadpack|receivepack|proxy)|url\..*|submodule\..*\.update|diff\..*\.(?:textconv|command)|browser\..*\.cmd|web\.browser|man\..*\.cmd|sendemail\.smtpserver)$/i;

/** Run a shell string through the guard (static strings only). */
function runCfg(what, text, st, cx) {
  if (text === null) block('dynamic-command', `${what} runs a program and its value is not a literal, so the guard cannot check it. Write the value out.`);
  if (/^ext::/i.test(text.trim())) block('git-exec', `${what} uses an ext:: transport, which runs arbitrary commands.`);
  if (SAFE_CFG_VALUE.test(text)) return;
  cx.runString(text, st);
}

/** A git config key=value (from -c or git config): exec keys run the value as a command. */
function configEntry(key, value, st, cx, depth) {
  const k = key.toLowerCase();
  // settings that turn a plain "git push" into a mirror or force push, or push to a protected branch
  if (/^remote\..+\.mirror$/.test(k) && (value === null || !/^\s*(?:false|0|no|off|)\s*$/i.test(value))) {
    block('git-force-push', `${key} makes git push mirror the whole repository (it deletes remote branches). Do not set it.`);
  }
  // push.default=matching makes a bare "git push" push every branch that exists on both sides
  if (k === 'push.default' && value !== null && /^\s*matching\s*$/i.test(value)) {
    block('git-force-push', `${key}=matching makes git push update every matching branch at once (including main). Do not set it.`);
  }
  // gc and prune settings that destroy recovery data right away
  if (/^gc\.(?:pruneexpire|reflogexpire|reflogexpireunreachable|worktreepruneexpire)$/.test(k) && value !== null && /^\s*(?:now|all|0|\d+\.(?:second|minute)s?\.ago)\s*$/i.test(value)) {
    block('git-destructive', `${key}=${value} makes git gc delete recovery data (unreachable commits, the reflog) immediately. Do not set it.`);
  }
  if (/^remote\..+\.push$/.test(k)) {
    if (value === null) block('git-force-push', `${key} is not a literal, so the guard cannot check the push refspec it sets. Write it out.`);
    const refspec = value.replace(/^\s+/, '');
    if (refspec.startsWith('+') || refspec.startsWith(':')) block('git-force-push', `${key}=${value} makes git push force an update or delete a remote branch. Do not set it.`);
    const dest = refspec.includes(':') ? refspec.slice(refspec.lastIndexOf(':') + 1) : refspec;
    if (cx.env.scopeProject && PROTECTED_BRANCHES.has(dest.replace(/^refs\/heads\//, ''))) block('git-push-protected', `${key}=${value} makes git push update a protected branch. Do not set it.`);
  }
  if (k === 'core.hookspath') {
    if (value !== '/dev/null') block('git-exec', 'core.hooksPath makes git run hook scripts from that folder. Do not set it.');
    return;
  }
  if (/^protocol\./.test(k)) {
    if (value !== null && /^(?:never|user)$/.test(value)) return;
    block('git-exec', 'protocol.* settings can enable the ext:: transport, which runs arbitrary commands.');
  }
  if (EXEC_KEY.test(k)) runCfg(`The git setting ${key}`, value, st, cx);
}

/** Rules for "git ...". Returns { sub, rest, known, dir } so the caller can skip the secret-argument rule for read-only subcommands. */
export /**
 * Is this git clean a dry run? -n / --dry-run count only as options: not after "--" (a pathspec) and not as the
 * value of -e / --exclude (a pattern).
 */
function cleanIsDryRun(rv) {
  for (let i = 0; i < rv.length; i++) {
    const v = rv[i];
    if (v === null) continue;
    if (v === '--') return false;
    if (v === '-e' || v === '--exclude') {
      i++;
      continue;
    }
    if (v.startsWith('--')) {
      const name = v.slice(2).split('=')[0];
      if (name !== '' && 'dry-run'.startsWith(name)) return true;
      continue;
    }
    if (v[0] === '-' && v.length > 1) {
      // a cluster such as -fdn; the letters after an "e" are its value, and "e" also takes the next word
      const e = v.indexOf('e', 1);
      const letters = e < 0 ? v.slice(1) : v.slice(1, e);
      if (letters.includes('n')) return true;
      if (e >= 0 && e === v.length - 1) i++;
    }
  }
  return false;
}

export function gitCheck(args, st, cx) {
  const env = cx.env;
  let dir = st.cwd;
  let known = dir !== null;
  let i = 0;
  const aliases = new Map();
  // GIT_DIR / GIT_WORK_TREE set in the environment move the repository: its folder is not known
  if (cx.gitDirEnv) known = false;
  // GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n in the environment are the same as -c key=value
  if (cx.gitEnv.size) {
    if (cx.gitEnv.has('GIT_CONFIG_PARAMETERS')) block('git-exec', 'GIT_CONFIG_PARAMETERS sets git settings that the guard cannot check. Use git -c key=value instead.');
    for (const [n, kv] of cx.gitEnv) {
      const m = /^GIT_CONFIG_KEY_(\d+)$/.exec(n);
      if (!m) continue;
      if (kv === null) block('dynamic-command', `${n} is not a literal, so the guard cannot check the git setting it names. Write it out.`);
      const val = cx.gitEnv.has('GIT_CONFIG_VALUE_' + m[1]) ? cx.gitEnv.get('GIT_CONFIG_VALUE_' + m[1]) : '';
      configEntry(kv, val, st, cx);
    }
  }
  for (; i < args.length; i++) {
    const w = args[i];
    if (!w.static) block('dynamic-command', 'A git option or subcommand is not literal. Write the git command out literally.');
    const v = w.value;
    if (v === '-C') {
      const d = args[i + 1];
      i++;
      if (!d) break;
      const vs = known ? expandWord(d, new State(dir, st.vars), env) : null;
      if (vs && vs.length === 1) dir = vs[0];
      else known = false;
      continue;
    }
    if (v === '-c' || (v.startsWith('-c') && v.length > 2 && v[2] !== '-' && v.includes('=')) || v === '--config-env') {
      const d = v === '-c' || v === '--config-env' ? args[i + 1] : litWord(v.slice(2), 1);
      if (v === '-c' || v === '--config-env') i++;
      if (!d) break;
      if (v === '--config-env') {
        const eq0 = d.static ? d.value.indexOf('=') : -1;
        if (eq0 > 0 && EXEC_KEY.test(d.value.slice(0, eq0).toLowerCase())) block('dynamic-command', 'git --config-env sets a program from an environment variable, which the guard cannot check.');
        continue;
      }
      const head = d.static ? d.value : d.parts[0] && d.parts[0].k === 'lit' ? d.parts[0].v : '';
      const eq = head.indexOf('=');
      const key = eq >= 0 ? head.slice(0, eq) : head;
      const whole = d.static ? d.value : wordString(d, st, env);
      const value = whole === null ? null : whole.slice(whole.indexOf('=') + 1 || whole.length);
      if (/^alias\./i.test(key)) aliases.set(key.slice(6).toLowerCase(), value);
      else configEntry(key, value, st, cx);
      continue;
    }
    if (v === '--namespace') {
      i++;
      continue;
    }
    if (v === '--git-dir' || v === '--work-tree') {
      i++;
      known = false;
      continue;
    }
    if (v.startsWith('--git-dir=') || v.startsWith('--work-tree=')) {
      known = false;
      continue;
    }
    if (v.startsWith('-')) continue; // --no-pager, -p, --paginate, --bare, --exec-path[=...], -P ...
    break;
  }
  const subW = args[i];
  if (!subW) return { sub: null };
  const sub = subW.value;
  const rest = args.slice(i + 1);
  if (aliases.has(sub.toLowerCase())) {
    const val = aliases.get(sub.toLowerCase());
    if (val === null || val === undefined) block('dynamic-command', 'A git alias given with -c has a value that is not a literal, so the guard cannot check it.');
    if (val.startsWith('!')) cx.runString(val.slice(1), st);
    else {
      cx.gitDepth = (cx.gitDepth || 0) + 1;
      if (cx.gitDepth > 4) block('guard-error', 'git aliases are nested too deeply to check.');
      const expanded = val.trim().split(/\s+/).filter(Boolean).map((x) => litWord(x, 1));
      const r = gitCheck([...expanded, ...rest], st, cx);
      cx.gitDepth--;
      return r;
    }
  }
  // options that name a program to run (clone -u, --upload-pack, --receive-pack, push --exec, difftool --extcmd)
  for (let k = 0; k < rest.length; k++) {
    const x = rest[k];
    let t;
    if (x.static) t = x.value;
    else {
      // --extcmd="rm $H/x": a word with a variable in it is read with the variable's value; unknown = not checkable
      t = wordString(x, st, cx.env);
      if (t === null || t === undefined) {
        if (/^(?:--(?:upload-pack|receive-pack|exec|extcmd|open-files-in-pager)=|-[Ox])/.test(x.raw.replace(/^['"]/, ''))) {
          block('dynamic-command', 'This git option names a program to run and its value is not a literal, so the guard cannot check it. Write the value out.');
        }
        continue;
      }
    }
    if (/^ext::/i.test(t) || /ProxyCommand/i.test(t)) block('git-exec', 'ext:: URLs and ProxyCommand options run arbitrary commands. Use a normal https or ssh URL.');
    // git clone --config KEY=VALUE (or -c) is a setting written into the new repository before anything is checked out
    if (sub === 'clone' && (t === '--config' || t === '-c' || t.startsWith('--config='))) {
      const kw = t.startsWith('--config=') ? litWord(t.slice(9), 0) : rest[k + 1];
      if (t === '--config' || t === '-c') k++;
      if (!kw) continue;
      const s = kw.static ? kw.value : null;
      if (s === null) block('dynamic-command', 'git clone --config is given a value that is not a literal, so the guard cannot check it. Write it out.');
      const eq = s.indexOf('=');
      const key = eq >= 0 ? s.slice(0, eq) : s;
      if (EXEC_KEY.test(key.toLowerCase()) || key.toLowerCase() === 'core.hookspath') {
        block('git-exec', `git clone --config ${key} makes git run a program from inside the freshly cloned repository. Clone first, then check the settings.`);
      }
      configEntry(key, eq >= 0 ? s.slice(eq + 1) : '', st, cx);
      continue;
    }
    let val;
    if (/^--(?:upload-pack|receive-pack|exec|extcmd)$/.test(t) || (sub === 'clone' && t === '-u') || (sub === 'difftool' && t === '-x')) val = rest[k + 1] ? (rest[k + 1].static ? rest[k + 1].value : null) : '';
    else if (/^--(?:upload-pack|receive-pack|exec|extcmd|open-files-in-pager)=/.test(t)) val = t.slice(t.indexOf('=') + 1);
    else if (sub === 'difftool' && /^-x./.test(t)) val = t.slice(2); // -xCMD
    else if (sub === 'grep' && /^-O./.test(t)) val = t.slice(2); // git grep -O'cmd': the pager that opens the matching files
    else if (sub === 'grep' && t === '-O') val = rest[k + 1] ? (rest[k + 1].static ? rest[k + 1].value : null) : '';
    else continue;
    // --upload-pack / --receive-pack / --exec name a program git runs on the other side or locally: only git's own names are fine
    if (/^--(?:upload-pack|receive-pack|exec)/.test(t) || (sub === 'clone' && t === '-u')) {
      if (val === null || !/^\s*(?:git[ -])?(?:upload|receive)-pack\s*$/.test(val)) {
        block('git-exec', `git ${t} names a program that git runs, which the guard cannot check. Do not use it; use a normal https or ssh remote.`);
      }
      continue;
    }
    runCfg(`git ${t}`, val, st, cx);
  }
  const rv = vals(rest);
  const has = (...n) => rv.some((v) => v !== null && n.includes(v));
  // git accepts any unambiguous prefix of a long option (--har, --forc, --discard), so a long option
  // counts as present when what is typed (before any =value) is a prefix of the full name
  const hasL = (...full) => rv.some((v) => {
    if (v === null || !/^--[a-z]/.test(v)) return false;
    const name = v.slice(2).split('=')[0];
    return full.some((o) => o.startsWith(name));
  });
  const opts = splitArgs(rest).opts;
  const project = env.scopeProject;

  switch (sub) {
    case 'push':
    case 'send-pack': // the plumbing behind push: --force and --mirror work the same way
      gitPush(rest, dir, known, st, cx);
      break;
    case 'config': {
      const pos = rest.filter((w) => !(w.static && w.value[0] === '-'));
      const key = pos[0] && pos[0].static ? pos[0].value.toLowerCase() : null;
      const reading = has('--get', '--get-all', '--get-regexp', '--list', '-l', '--unset', '--unset-all', '--show-origin', '--get-urlmatch');
      if (!reading && (key === null || ((/^alias\./.test(key) || EXEC_KEY.test(key) || key === 'core.hookspath') && pos.length >= 2)) && pos.length >= 2) {
        block('git-exec', `git config ${key ?? ''} would store a command that git runs later. Do not set aliases or program settings.`);
      }
      if (has('-e', '--edit')) block('git-exec', 'git config -e opens an editor. Edit config files with the Edit tool.');
      const setting = !reading && !has('--get-color', '--get-colorbool', '--name-only', '--type', '--bool') && pos.length >= 2;
      if (setting) {
        // a value that turns later pushes into force or mirror pushes, or runs a program
        const val = pos[1].static ? pos[1].value : wordString(pos[1], st, env);
        configEntry(pos[0].static ? pos[0].value : '', val, st, cx);
        // --global, --system and --file write ~/.gitconfig, /etc/gitconfig or another file: settings of the owner's account, not of this project
      }
      if ((setting || has('--unset', '--unset-all', '--rename-section', '--remove-section')) && (has('--global', '--system', '--worktree') || rv.some((v) => v !== null && /^--file(?:=|$)/.test(v)) || has('-f'))) {
        block('git-config-global', 'git config --global / --system / --file changes settings outside this repository (~/.gitconfig, /etc/gitconfig). Set options per repository (no --global), or ask the owner.');
      }
      break;
    }
    case 'grep':
      // --no-index (and --untracked without the ignore rules) searches the files git does not track, such as an ignored .env
      if (hasL('no-index') || (hasL('untracked') && hasL('no-exclude-standard'))) {
        block('secret', 'git grep --no-index / --untracked searches files that git does not track, including ignored .env files, and would print their lines. Use plain git grep (tracked files only), or the Grep tool in a source folder.');
      }
      // a pathspec that names or globs secret files (git grep KEY -- '.env*') prints their lines even when they are tracked
      {
        const dd = rest.findIndex((w) => w.static && w.value === '--');
        for (const w of dd >= 0 ? rest.slice(dd + 1) : rest) {
          if (!w.static) continue;
          const seg = w.value.replace(/^:\([^)]*\)|^:[/!^]+/, '').split('/').pop();
          if (/^\.?env(?:$|[.*?[\]])|^\*+\.?env|^\.[*?[]|^id_(?:rsa|dsa|ecdsa|ed25519|[*?[])|\.pem$|\.p12$|^\.npmrc$|^\.netrc$|^\.pypirc$|^credentials(?:\.|$)|^\.git-credentials$/i.test(seg) || globCouldBeSecret(seg, true)) {
            block('secret', `git grep with the pathspec ${w.value} would print lines of secret files (.env, keys, credentials). Search source folders and file types instead.`);
          }
        }
      }
      break;
    case 'prune':
      // git prune --expire=now deletes unreachable objects at once: recovery data
      if (rv.some((v) => v !== null && /^--expire(?:=|$)/.test(v)) && (has('now', 'all') || rv.some((v) => v !== null && /^--expire=(?:now|all|0|\d+\.(?:second|minute)s?\.ago)$/.test(v)))) {
        block('git-destructive', 'git prune --expire=now destroys recovery data (unreachable commits).');
      }
      break;
    case 'rebase':
      for (let k = 0; k < rest.length; k++) {
        const t = rest[k].static ? rest[k].value : null;
        if (t === null) continue;
        // -x CMD, --exec CMD, and a cluster that ends in x (-ix CMD, -fx CMD): the next word is the command
        if (t === '-x' || t === '--exec' || /^-[A-Za-z]+x$/.test(t)) runCfg('git rebase --exec', rest[k + 1] ? (rest[k + 1].static ? rest[k + 1].value : null) : '', st, cx);
        else if (t.startsWith('--exec=')) runCfg('git rebase --exec', t.slice(7), st, cx);
        else if (/^-x./.test(t)) runCfg('git rebase -x', t.slice(2), st, cx);
      }
      break;
    case 'submodule': {
      const k = rest.findIndex((w) => w.static && w.value === 'foreach');
      if (k >= 0) {
        const cmd = rest.slice(k + 1).filter((w) => !(w.static && w.value[0] === '-' && w.value.length > 1));
        if (!cmd.every((w) => w.static)) block('dynamic-command', 'git submodule foreach is given a command that is not a literal.');
        runCfg('git submodule foreach', cmd.map((w) => w.value).join(' '), st, cx);
      }
      break;
    }
    case 'bisect': {
      const k = rest.findIndex((w) => w.static && w.value === 'run');
      if (k >= 0) cx.runWords(rest.slice(k + 1), st);
      break;
    }
    case 'credential':
    case 'credential-osxkeychain':
    case 'credential-store':
    case 'credential-cache':
    case 'credential-manager':
    case 'credential-manager-core':
      block('secret', `git ${sub} reads and writes stored passwords.`);
      break;
    case 'filter-branch':
    case 'filter-repo':
      block('git-destructive', `git ${sub} rewrites history and cannot be undone.`);
      break;
    case 'reflog':
      if (has('expire', 'delete')) block('git-destructive', 'git reflog expire/delete destroys recovery data.');
      break;
    case 'gc':
      if (rv.some((v) => v && /^--p[a-z]*=(?:now|all|0|\d+\.(?:second|minute)s?\.ago)$/i.test(v) && 'prune'.startsWith(v.slice(2, v.indexOf('='))))) block('git-destructive', 'git gc with --prune=now (or 0, N.seconds.ago, N.minutes.ago) destroys recovery data.');
      break;
    case 'update-ref':
      if (has('-d', '--delete')) block('git-destructive', 'git update-ref -d deletes a ref and can destroy recovery data.');
      // --stdin reads "delete REF" lines; an all-zero object id as the new value deletes the ref too
      if (hasL('stdin') || has('--stdin') || rv.some((v) => v !== null && /^0{40}(?:0{24})?$/.test(v))) block('git-destructive', 'git update-ref --stdin (or an all-zero object id) can delete refs and destroy recovery data. Use git branch / git tag with a named ref, or ask the owner.');
      break;
    case 'worktree':
      if (project) {
        const a = rv[0];
        if (a === 'prune' || a === 'unlock') block('git-worktree', `git worktree ${a} could damage the locked session worktrees.`);
        if (a === 'remove' && (has('-f', '--force', '-ff') || hasL('force') || hasShort(opts, 'f'))) {
          block('git-worktree', 'git worktree remove --force could delete a locked session worktree.');
        }
        // move -f -f moves a locked worktree (the owner's session worktrees under app/.claude/worktrees)
        if (a === 'move' && (has('-f', '--force', '-ff') || hasL('force') || hasShort(opts, 'f'))) {
          block('git-worktree', 'git worktree move --force could move a locked session worktree.');
        }
      }
      break;
    case 'stash':
      if (project && !(rv[0] === 'list' || rv[0] === 'show')) block('git-stash', 'git stash is not allowed here (it can hide or lose work).');
      break;
    case 'clean':
      if (project && !cleanIsDryRun(rv)) block('git-clean', 'git clean deletes untracked files. Run it with -n (dry run) first and delete named files with a literal path.');
      break;
    case 'reset':
      if (project && (has('--hard') || hasL('hard')) && ownerCheckout(dir, known, env)) block('git-owner-checkout', `git reset --hard: ${OWNER_MSG}`);
      break;
    case 'checkout-index':
      if (project && (has('-f', '--force', '-a', '--all') || hasL('force', 'all') || hasShort(opts, 'fa')) && ownerCheckout(dir, known, env)) {
        block('git-owner-checkout', `git checkout-index overwrites files: ${OWNER_MSG}`);
      }
      break;
    case 'read-tree':
      if (project && (has('--reset') || hasL('reset') || has('-u')) && ownerCheckout(dir, known, env)) block('git-owner-checkout', `git read-tree --reset rewrites the working tree: ${OWNER_MSG}`);
      break;
    case 'checkout': {
      const positional = rest.filter((w) => !(w.static && w.value[0] === '-' && w.value !== '--')).length;
      const makesBranch = hasShort(opts, 'bB') || has('--orphan', '--detach', '-t', '--track');
      const posWords = rest.filter((w) => !(w.static && w.value[0] === '-' && w.value !== '--'));
      const onePath = project && !makesBranch && posWords.length === 1 && !rv.includes('--') && checkoutOnePath(posWords[0], dir, known);
      if (project && (onePath || hasShort(opts, 'f') || has('--force', '--ours', '--theirs', '--merge', '--conflict', '--overwrite-ignore') || hasL('force', 'ours', 'theirs', 'merge', 'conflict', 'overwrite-ignore') || hasShort(opts, 'm') || rv.includes('--') || rv.includes('.') || hasL('pathspec-from-file', 'pathspec-file-nul') || (positional >= 2 && !makesBranch)) && ownerCheckout(dir, known, env)) {
        block('git-owner-checkout', `this git checkout can discard changes: ${OWNER_MSG}`);
      }
      break;
    }
    case 'restore':
      if (project && (!(has('--staged', '-S') || hasL('staged')) || has('--worktree', '-W') || hasL('worktree')) && ownerCheckout(dir, known, env)) {
        block('git-owner-checkout', `git restore without --staged discards changes: ${OWNER_MSG}`);
      }
      break;
    case 'switch':
      // -C / --force-create resets a branch to another commit (git switch -C main origin/main), --discard-changes and -f drop local changes
      if (project && (has('--force', '--discard-changes', '--force-create') || hasL('force', 'discard-changes', 'force-create') || hasShort(opts, 'f') || hasShort(opts, 'C')) && ownerCheckout(dir, known, env)) {
        block('git-owner-checkout', `git switch --force / -C discards changes or resets a branch: ${OWNER_MSG}`);
      }
      break;
    case 'rm':
      if (project && !(has('--cached') || hasL('cached')) && ownerCheckout(dir, known, env)) block('git-owner-checkout', `git rm without --cached deletes files: ${OWNER_MSG}`);
      break;
    default:
      break;
  }
  return { sub, rest, known, dir };
}

const FORCE_HINT = 'Force pushes, deleting remote branches, --mirror, --prune and --all are not allowed.';

function gitPush(rest, dir, known, st, cx) {
  const env = cx.env;
  const positional = [];
  let tagsOnly = false;
  let dd = false;
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    if (!w.static) {
      positional.push(w);
      continue;
    }
    const v = w.value;
    if (dd) {
      positional.push(w);
      continue;
    }
    if (v === '--') {
      dd = true;
      continue;
    }
    if (v === '-o' || v === '--push-option' || v === '--repo' || v === '--receive-pack' || v === '--exec') {
      k++;
      continue;
    }
    if (v[0] === '-' && v.length > 1) {
      // git accepts any unambiguous abbreviation of a long option (--force-w, --mir, --del, --prun, --al)
      const longName = v.startsWith('--') ? v.slice(2).split('=')[0] : '';
      const abbrevOfDanger = longName !== '' && ['all', 'delete', 'force', 'force-with-lease', 'force-if-includes', 'mirror', 'prune'].some((o) => o.startsWith(longName));
      if (
        v === '-f' || v === '--force' || v.startsWith('--force-with-lease') || v === '--force-if-includes' ||
        v === '--mirror' || v === '--delete' || v === '-d' || v === '--prune' || v === '--all' || abbrevOfDanger ||
        (/^-[A-Za-z]+$/.test(v) && /[fd]/.test(v))
      ) {
        block('git-force-push', `git push ${v} is not allowed. ${FORCE_HINT}`);
      }
      if (v === '--tags') tagsOnly = true;
      continue;
    }
    positional.push(w);
  }
  const refspecs = positional.slice(1); // the first positional is the remote
  const texts = [];
  for (const w of refspecs) {
    let s = w.static ? w.value : wordString(w, st, env);
    if (s === null) {
      if (env.scopeProject) block('git-push-protected', 'The branch to push is not a literal name. Push with an explicit literal refspec such as: git push -u origin feat/x');
      continue;
    }
    // the shell expands braces before git sees them: HEAD:{build,x} is two refspecs, HEAD:buil{d,} too
    if (w.hasBrace && w.static) {
      const alts = braceExpand(s, 64);
      if (!alts) block('git-push-protected', 'The refspec has a brace expansion that is too large to check. Write each refspec out.');
      texts.push(...alts);
      continue;
    }
    texts.push(s);
  }
  for (const s of texts) {
    if (s.startsWith('+') || s.startsWith(':')) {
      block('git-force-push', `git push refspec "${s}" forces an update or deletes a remote branch. ${FORCE_HINT}`);
    }
    // a glob refspec (refs/heads/*:refs/heads/*) pushes every branch, protected ones included
    if (/[*?[]/.test(s)) block('git-force-push', `git push refspec "${s}" has a wildcard, which pushes many branches at once (main and build included). Name the one branch: git push -u origin feat/x`);
  }
  if (!env.scopeProject) return;
  let currentBranchPush = texts.length === 0 && !tagsOnly;
  for (const s of texts) {
    if (s === 'HEAD') {
      currentBranchPush = true;
      continue;
    }
    const dest = s.includes(':') ? s.slice(s.lastIndexOf(':') + 1) : s;
    // git completes a partial name the way it resolves refs: heads/build and refs/heads/build both mean the branch build
    const name = dest.replace(/^(?:refs\/)?(?:heads\/)?/, '');
    if (PROTECTED_BRANCHES.has(name)) {
      block('git-push-protected', `git push to ${name} is not allowed. Push a feature branch and open a pull request: git push -u origin feat/x`);
    }
  }
  if (currentBranchPush) {
    const info = known ? repoInfo(dir) : null;
    if (!info || !info.branch) {
      block('git-push-protected', 'git push without a refspec pushes the current branch, and it cannot be determined here. Give an explicit refspec: git push -u origin feat/x');
    }
    if (PROTECTED_BRANCHES.has(info.branch)) {
      block('git-push-protected', `the current branch is ${info.branch}, and pushing it is not allowed. Push a feature branch: git push -u origin feat/x`);
    }
  }
}

/**
 * gh api is a second way to run blocked gh commands (gh secret, gh variable, gh repo edit/archive/delete) and to
 * commit to a protected branch. When the call changes something (a changing method, or -f/-F/--input fields, which
 * make gh send a POST), block the endpoints that belong to owner-only commands.
 */
function apiWriteChecks(rv, bad) {
  let method = null;
  let fields = false;
  let input = false;
  for (let k = 0; k < rv.length; k++) {
    const v = rv[k];
    if (v === null) continue;
    if (v === '-X' || v === '--method') method = rv[k + 1] ?? null;
    else if (v.startsWith('--method=')) method = v.slice(9);
    else if (/^-X./.test(v)) method = v.slice(2).replace(/^=/, '');
    else if (/^-[fF]|^--(?:raw-)?field/.test(v)) fields = true;
    else if (v === '--input' || v.startsWith('--input=')) input = true;
  }
  const m = method === null ? null : method.toUpperCase();
  const writes = m === null ? fields || input : m !== 'GET' && m !== 'HEAD';
  if (!writes) return;
  for (const v of rv) {
    if (v === null) continue;
    const e = v.replace(/^\/+/, '').replace(/[?#].*$/, '');
    // secrets and variables: what gh secret / gh variable manage
    if (/(?:^|\/)(?:actions|dependabot|codespaces)\/(?:secrets|variables)(?:\/|$)|\/environments\/[^/]+\/(?:secrets|variables)(?:\/|$)/.test(e)) bad('api actions/secrets or variables', 'it manages secrets or variables (gh secret / gh variable)');
    // the repository itself: visibility, archive, rename, default branch, transfer (gh repo edit/archive/rename)
    if (/^repos\/[^/]+\/[^/]+\/?$/.test(e) || /^repos\/[^/]+\/[^/]+\/transfer\/?$/.test(e)) bad('api repos/OWNER/REPO', 'it edits, archives, renames or transfers the repository (gh repo edit / archive)');
    // keys, hooks, collaborators, rulesets and account settings
    if (/^repos\/[^/]+\/[^/]+\/(?:keys|hooks|collaborators|invitations|rulesets|pages|autolinks|actions\/permissions|actions\/runners)(?:\/|$)/.test(e) || /^(?:user|orgs\/[^/]+)\/(?:keys|gpg_keys|ssh_signing_keys|emails|hooks|memberships|actions\/(?:secrets|variables))(?:\/|$)/.test(e)) {
      bad('api keys, hooks or settings', 'it changes deploy keys, webhooks, collaborators, rulesets or account settings');
    }
    // the contents API commits straight to a branch; no branch field means the default branch (main)
    if (/^repos\/[^/]+\/[^/]+\/contents\//.test(e)) {
      const br = rv.find((x) => x !== null && /^(?:-[fF]|--(?:raw-)?field=)?branch=/.test(x));
      const brName = br ? br.replace(/^(?:-[fF]|--(?:raw-)?field=)?branch=/, '').replace(/^refs\/heads\//, '').toLowerCase() : null;
      if (input || brName === null || brName === '' || PROTECTED_BRANCHES.has(brName)) bad('api contents', 'it commits straight to a branch (main, master or build when no other branch is named)');
    }
  }
}

/** Rules for "gh ...". */
export function ghCheck(args, cx) {
  const rv = vals(args);
  const pos = [];
  for (let k = 0; k < rv.length; k++) {
    const v = rv[k];
    if (v === null) {
      pos.push(null);
      continue;
    }
    if (v === '-R' || v === '--repo') {
      k++;
      continue;
    }
    if (v.startsWith('-')) continue;
    pos.push(v);
  }
  // gh command aliases: "gh repository delete" is "gh repo delete"
  const GH_ALIASES = { repository: 'repo', extensions: 'extension', ext: 'extension', cs: 'codespace', rs: 'ruleset' };
  const group = pos[0] && Object.hasOwn(GH_ALIASES, pos[0]) ? GH_ALIASES[pos[0]] : pos[0];
  const sub = pos[1];
  const any = (...n) => rv.some((v) => v !== null && n.includes(v));
  const bad = (what, why = 'it changes credentials, settings, or publishes or deletes things') =>
    block('gh-restricted', `gh ${what} is not allowed (${why}). Ask the owner to run it.`);
  switch (group) {
    case 'auth':
      if (['token', 'logout', 'refresh', 'switch', 'login', 'setup-git', 'git-credential'].includes(sub)) bad(`auth ${sub}`, 'it handles login tokens, prints the stored token (git-credential get) or changes the git credential settings');
      // -t may hide in a cluster (-ht github.com); -t takes no value, and -h takes the host
      // (also written with a value: --show-token=true, --show-token=1, -t=true)
      if (sub === 'status' && rv.some((v) => v !== null && (/^--show-token(?:=|$)/.test(v) || (/^-[A-Za-z]+(?:=.*)?$/.test(v) && v.split('=')[0].includes('t'))))) bad('auth status --show-token', 'it prints the login token');
      break;
    case 'config':
      if (sub === 'set') bad('config set');
      break;
    case 'alias':
      if (['set', 'delete', 'import'].includes(sub)) bad(`alias ${sub}`);
      break;
    case 'extension':
      if (['install', 'upgrade', 'exec'].includes(sub)) bad(`extension ${sub}`, 'it runs third-party code');
      break;
    case 'repo':
      if (['delete', 'archive', 'rename', 'edit'].includes(sub)) bad(`repo ${sub}`);
      break;
    case 'release':
      if (sub === 'delete' || (sub === 'create' && cx.env.scopeProject)) bad(`release ${sub}`, 'it publishes or deletes a release');
      break;
    case 'secret':
    case 'variable':
    case 'ssh-key':
    case 'gpg-key':
      bad(group, 'it manages secrets or keys');
      break;
    case 'api':
      // the HTTP method has to be a literal: -X $M could be DELETE
      for (let k = 0; k < args.length; k++) {
        const w = args[k];
        const nextDyn = args[k + 1] && !args[k + 1].static;
        if (w.static ? (w.value === '-X' || w.value === '--method') && nextDyn : /^['"]?(?:-X|--method)/.test(w.raw)) {
          bad('api -X <variable>', 'its HTTP method is not a literal, so the guard cannot tell whether it deletes things. Write the method out');
        }
      }
      for (let k = 0; k < rv.length; k++) {
        const v = rv[k];
        if (v === null) continue;
        let m = null;
        if (v === '-X' || v === '--method') m = rv[k + 1];
        else if (v.startsWith('--method=')) m = v.slice(9);
        else if (v.startsWith('-X') && v.length > 2) m = v.slice(2).replace(/^=/, ''); // -XDELETE and -X=DELETE
        if (m && m.replace(/^=/, '').toUpperCase() === 'DELETE') bad('api -X DELETE', 'it deletes things on GitHub');
      }
      apiWriteChecks(rv, bad);
      // merging a pull request and moving or forcing a ref through the API are owner-only, whatever the HTTP method
      for (const v of rv) {
        if (v === null) continue;
        if (/(?:^|\/)pulls\/\d+\/merge\b|\/merges\b/.test(v)) bad('api .../merge', 'it merges a pull request or a branch, which is owner-only');
        if (/\/git\/refs\b/.test(v) || /\/branches\/[^/]+\/protection\b/.test(v)) {
          const writes = rv.some((x, k) => x !== null && (/^(?:-X|--method)$/.test(x) ? /^(?:PATCH|PUT|POST|DELETE)$/i.test(rv[k + 1] || '') : /^--method=(?:PATCH|PUT|POST|DELETE)$/i.test(x) || /^-X(?:PATCH|PUT|POST|DELETE)$/i.test(x))) || rv.some((x) => x !== null && /^-[fF]$|^--(?:raw-)?field$/.test(x));
          if (writes) bad('api git/refs', 'it moves, forces or protects a git ref');
        }
        if (/\b(?:delete|transfer|archive|unarchive|update)Repository\b|\bdelete(?:Environment|Release|Issue|Discussion|BranchProtectionRule|DeployKey)\b|\b(?:create|update)BranchProtectionRule\b|\bcreateCommitOnBranch\b|\baddDeployKey\b/.test(v)) bad('api graphql mutation', 'it deletes, archives or transfers a repository, changes protection, or commits to a branch');
        if (/mergePullRequest|enablePullRequestAutoMerge|updateRef\b|deleteRef\b|createRef\b/.test(v)) bad('api graphql mutation', 'it merges a pull request or changes a ref');
      }
      break;
    case 'pr':
      if (sub === 'merge' && rv.some((v) => v !== null && /^--admin(?:=|$)/.test(v))) bad('pr merge --admin', 'it bypasses branch protection');
      break;
    case 'run':
      if (sub === 'delete') bad('run delete');
      break;
    case 'cache':
      if (sub === 'delete') bad('cache delete');
      break;
    case 'workflow':
      if (sub === 'disable') bad('workflow disable');
      break;
    case 'codespace':
      if (sub === 'delete') bad('codespace delete');
      break;
    default:
      break;
  }
}

const PM_OPT_ARG = {
  pnpm: new Set(['-C', '--dir', '--filter', '-F', '--filter-prod', '--reporter', '--test-pattern', '--changed-files-ignore-pattern']),
  npm: new Set(['--prefix', '-C', '-w', '--workspace', '--userconfig', '--cache', '--registry', '--tag', '--otp', '--loglevel']),
  yarn: new Set(['--cwd', '--use-yarnrc']),
  bun: new Set(['--cwd']),
};

/**
 * The folder named by pnpm -C / --dir, npm --prefix, yarn --cwd or bun --cwd among the options before the subcommand
 * (pre = those words): a Word, null when the option has no value, or undefined when there is no such option.
 */
export function pmDirOption(name, pre) {
  const keys = { pnpm: ['-C', '--dir'], npm: ['--prefix', '-C'], yarn: ['--cwd'], bun: ['--cwd'] }[name] || [];
  let dir;
  for (let k = 0; k < pre.length; k++) {
    const w = pre[k];
    if (!w.static) continue;
    const v = w.value;
    if (keys.includes(v)) {
      dir = pre[k + 1] || null;
      k++;
      continue;
    }
    const eq = v.indexOf('=');
    if (eq > 0 && keys.includes(v.slice(0, eq))) dir = litWord(v.slice(eq + 1), 0);
  }
  return dir;
}

/** Find the subcommand of pnpm, npm, yarn or bun, skipping their global options: { idx, value } or null. */
export function pmSub(name, args) {
  const withArg = PM_OPT_ARG[name] || new Set();
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    if (!w.static) return { idx: k, value: null };
    const v = w.value;
    if (v === '--') return null;
    if (v.length > 1 && v[0] === '-') {
      if (withArg.has(v)) k++;
      continue;
    }
    return { idx: k, value: v };
  }
  return null;
}

/** [project] npm, pnpm, yarn and bun publish. */
export function pmCheck(name, args, cx) {
  if (!cx.env.scopeProject) return;
  const sub = pmSub(name, args);
  if (!sub) return;
  const next = args[sub.idx + 1];
  const nv = next && next.static ? next.value : null;
  // npm / pnpm / yarn config: setting a value (an auth token goes into ~/.npmrc) or reading a token is not allowed
  if (sub.value === 'config' || sub.value === 'c') {
    const words = args.slice(sub.idx + 1).filter((w) => w.static).map((w) => w.value);
    if (words.some((v) => /^(?:set|delete|rm|edit|fix)$/.test(v))) block('pm-config', `${name} config ${nv ?? ''} changes the package manager settings (they live in ~/.npmrc and may hold tokens). Ask the owner.`);
    if (words.some((v) => /_auth|authtoken|_password|npmauth|npmpublishregistry|token|secret/i.test(v))) block('secret', `${name} config get of a token or password prints a credential. Do not read it.`);
  }
  if (['login', 'logout', 'adduser', 'token'].includes(sub.value ?? '')) block('pm-config', `${name} ${sub.value} handles registry credentials. Ask the owner.`);
  // "pnpm package" builds and signs the owner's release: owner-only, however it is spelled (pnpm run package, pnpm -C app package)
  // also with options between run and the script name: pnpm run -r package, pnpm run --filter x package, npm run --silent package
  const runsPackage = /^(?:run|run-script|rum|urn)$/.test(sub.value ?? '') && (() => {
    for (const w of args.slice(sub.idx + 1)) {
      if (!w.static) continue;
      if (w.value === '--') return false;
      if (w.value === 'package') return true;
    }
    return false;
  })();
  if (sub.value === 'package' || runsPackage) {
    block('pm-package', `${name} package builds the owner's release package and is owner-only. Ask the owner to run it.`);
  }
  // changesets publish through a runner: pnpm exec changeset publish, pnpm dlx changeset publish
  {
    const tail = args.filter((w) => w.static).map((w) => w.value);
    const ci = tail.findIndex((v) => v === 'changeset' || v === 'changesets' || /^@changesets\/cli(?:@.*)?$/.test(v));
    if (ci >= 0 && tail.slice(ci + 1).includes('publish')) block('publish', `changeset publish through ${name} publishes packages, which is owner-only.`);
  }
  // yarn runs a subcommand for a workspace: "yarn workspace x npm publish", "yarn workspaces foreach npm publish"
  const yarnWs = name === 'yarn' && (sub.value === 'workspace' || sub.value === 'workspaces') && args.slice(sub.idx + 1).some((w, k, all) => w.static && (w.value === 'publish' || (w.value === 'npm' && all[k + 1] && all[k + 1].static && all[k + 1].value === 'publish')));
  if (sub.value === 'publish' || (name === 'yarn' && sub.value === 'npm' && nv === 'publish') || yarnWs) {
    block('publish', `${name} publish is not allowed here. Publishing is owner-only.`);
  }
}

/** [project] never launch the owner's installed Tabs app. */
export function openCheck(args, st, cx, fx = {}) {
  if (!cx.env.scopeProject) return;
  const why = "never launch the owner's installed Tabs app while testing. Launch your own build from a temp folder instead.";
  const text = (w) => (w.static ? w.value : wordString(w, st, cx.env));
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    const v = text(w);
    const isAppFlag = w.static && w.value[0] === '-' && w.value[1] !== '-' && w.value.includes('a');
    if (v !== null) {
      const l = v.toLowerCase();
      if (l.includes('/applications/tabs.app') || /(?:^|\/)tabs\.app/.test(l)) block('open-tabs', why);
      if (/^\s*tabs\s*$/.test(l)) block('open-tabs', why);
    }
    if (isAppFlag) {
      // -a NAME, -aNAME and clusters such as -na NAME or -naNAME: the name may be glued to the flag
      const glued = w.value.slice(w.value.indexOf('a') + 1);
      const nw = glued !== '' ? litWord(glued, 0) : args[k + 1];
      if (!nw) {
        if (fx.fromXargs) block('open-tabs', 'open -a under xargs takes the app name from its input, which could be the owner\'s Tabs app. Write the app name out.');
        continue;
      }
      const nxt = text(nw);
      if (nxt === null || nw.hasGlob || nw.hasBrace) {
        block('open-tabs', 'open -a with an app name that is not a literal could launch the owner\'s Tabs app. Write the app name out.');
      }
      const n = nxt.toLowerCase().trim().replace(/\.app$/, '');
      if (n === 'tabs' || n.endsWith('/tabs') || /[*?[{]/.test(n)) block('open-tabs', why);
    }
    if (w.hasGlob || w.hasBrace) {
      const raw = w.raw.toLowerCase();
      if (/tabs|\*|\?|\[/.test(raw) && /applications/.test(raw)) block('open-tabs', why);
    }
  }
}
