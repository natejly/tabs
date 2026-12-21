// tool-guard layer 1: walk the parsed command and apply the rules to every simple command.
//
// The walk tracks the working directory and static variables, follows every substitution,
// function body, "sh -c" string, eval, trap and xargs/find/watch command line, and throws a
// Block (see common.mjs) at the first rule that fires. Nothing is ever executed.

import fs from 'node:fs';
import { parse, finishWord, litWord, unknownWord, ParseError } from './parser.mjs';
import {
  State, canon, expandWord, expandWordAll, wordTemplate, braceExpand, deleteVerdict, deleteVerdictPure, writeVerdict, secretVerdict, secretByName, stripFork,
  dotGlobUnderHome, isDirNow, globSecretKind, isTempZone, isSecretAncestor, resolveVar, realOf, lc, tildeText, expandText,
} from './paths.mjs';
import { findTripwire } from './tripwires.mjs';
import { trimSlashes, squeezeRuns, Block, block, vals, splitArgs, hasShort, hasLong, normName, wordString, varNames, evalArith, SECRET_VAR_RE } from './common.mjs';
import { badInline, inlineMutation, envDump, awkDanger, awkRedirects, osascriptDanger, pathTokens, joinLiterals } from './inline.mjs';
import { gitCheck, ghCheck, pmCheck, pmSub, pmDirOption, openCheck } from './vcs.mjs';

export { Block };

const MAX_WORDS = 5000; // most words one simple command may have
const ZONE_HINT ='Use a literal absolute path inside an allowed zone: a temp folder (/private/tmp), a build folder (node_modules, dist, build ...) or a deep folder of this project.';

/** Entry point: returns null (nothing found) or { rule, reason }. Throws ParseError when the command cannot be parsed. */
export function checkShell(src, payload, env) {
  const cwd = typeof payload.cwd === 'string' && payload.cwd.startsWith('/') ? canon(payload.cwd) : null;
  const cx = { env, depth: 0, files: new Map(), funcs: new Map(), inFunc: new Set(), made: new Set(), written: new Set(), writtenDirs: new Set(), writtenAny: false, links: new Map(), aliases: new Map(), gitEnv: new Map(), gitDirEnv: false, intVars: new Set(), ticks: 0, guard: false, deadline: env.deadline || 0 };
  // callbacks for vcs.mjs (git -c alias.x=..., rebase -x, bisect run ...): they check a string or a command like any other
  cx.runString = (str, st) => checkShellString(str, st, cx);
  cx.runWords = (words, st) => runCommand(words, st, cx, { pipeIn: false, hereIn: false, inFiles: [], guarded: false }, { fromXargs: false });
  const ast = parse(src, cx.deadline);
  try {
    const st0 = new State(cwd);
    walk(ast, st0, cx, null);
    // trap actions run later: check each once more with the folder and variables the command ends with
    if (cx.traps) for (const t of cx.traps.slice(0, 16)) checkShellString(t, st0, cx);
  } catch (e) {
    if (e instanceof Block) return { rule: e.rule, reason: e.reason };
    throw e;
  }
  return null;
}

// ---------------------------------------------------------------- the walk

/** Run the nested commands inside the substitutions of a word (they run before the command does). */
function subs(word, st, cx) {
  // the body of an output process substitution >( ... ) receives data on stdin
  for (const p of word.parts) if (p.asts) for (const a of p.asts) walk(a, st.clone(), cx, p.kind === 'proc-out' ? { pipeIn: true } : null);
  indirect(word, st, cx);
}

/** The text a variable holds is evaluated as code or arithmetic: its $( ) and backtick parts run (the variable's value is known to the guard). */
function evalVar(name, st, cx) {
  const s = st.vars.get(name);
  if (s && typeof s.v === 'string') embeddedSubs(s.v, st, cx);
}

/**
 * Expansions that evaluate the VALUE of a variable again: $((x)) and (( x )) (arithmetic runs a[$(cmd)] subscripts), zsh ${(e)x} and
 * ${(%)x}, bash ${x@P}. A single-quoted $(...) kept in a variable is harmless until one of these runs it.
 */
function indirect(word, st, cx) {
  for (const p of word.parts) {
    if (p.k === 'sub' && p.kind === 'arith' && typeof p.expr === 'string') {
      for (const m of p.expr.matchAll(/[A-Za-z_]\w*/g)) evalVar(m[0], st, cx);
    } else if (p.k === 'var' && p.complex && typeof p.raw === 'string') {
      let m = /^\(([^)]*)\)[^A-Za-z_]*([A-Za-z_]\w*)/.exec(p.raw);
      if (m && /[e%]/.test(m[1])) evalVar(m[2], st, cx);
      m = /^([A-Za-z_]\w*)@P$/.exec(p.raw);
      if (m) evalVar(m[1], st, cx);
    }
  }
}

/** Over the time budget? Fail closed instead of letting the hook time out (a timed-out hook does not block). */
function tick(cx) {
  if ((++cx.ticks & 63) === 0 && cx.deadline && Date.now() > cx.deadline) {
    block('guard-error', 'tool-guard ran out of time checking this command (it is too large or too complex). Split it into smaller commands or put the work in a script file written with the Write tool.');
  }
}

/** Walk a branch on a copy of the state; a cd inside it makes the working directory unknown afterwards. */
function branch(st, fn) {
  const c = st.clone();
  fn(c);
  if (c.cwd !== st.cwd) st.cwd = null;
  mergeVars(st, c);
}

/** A variable changed (or removed) inside a branch, loop, function or eval has an unknown value afterwards. */
function mergeVars(st, c) {
  for (const [k, v] of c.vars) if (st.vars.get(k) !== v) st.vars.set(k, { v: null, secret: !!(v.secret || (st.vars.get(k) && st.vars.get(k).secret)) });
  for (const k of st.vars.keys()) if (!c.vars.has(k)) st.vars.set(k, { v: null, secret: !!(st.vars.get(k) && st.vars.get(k).secret) });
}

/** A loop body can run many times: if it changes the directory, walk it again from "unknown". */
function loopBody(st, fn) {
  const c = st.clone();
  fn(c);
  const changed = [];
  for (const [k, v] of c.vars) if (st.vars.get(k) !== v && !v.loopVar) changed.push(k);
  const cwdChanged = c.cwd !== st.cwd;
  if (changed.length || cwdChanged) {
    // the second round starts from what the first one may have changed
    const c2 = st.clone();
    if (cwdChanged) c2.cwd = null;
    for (const k of changed) c2.vars.set(k, { v: null });
    fn(c2);
    if (cwdChanged) st.cwd = null;
  }
  mergeVars(st, c);
}

/** Collect the simple commands in a tree, and whether it has a pipe or a background item. */
function scanAst(node, acc) {
  switch (node.t) {
    case 'seq':
      for (const it of node.items) {
        if (it.bg) acc.bg = true;
        scanAst(it.node, acc);
      }
      break;
    case 'andor':
      for (const n of node.items) scanAst(n, acc);
      break;
    case 'pipe':
      acc.pipe = true;
      for (const n of node.stages) scanAst(n, acc);
      break;
    case 'simple':
      acc.simples.push(node);
      break;
    case 'subshell':
    case 'group':
    case 'func':
      scanAst(node.body, acc);
      break;
    case 'if':
      for (const b of node.branches) {
        scanAst(b.cond, acc);
        scanAst(b.body, acc);
      }
      if (node.else) scanAst(node.else, acc);
      break;
    case 'loop':
      scanAst(node.cond, acc);
      scanAst(node.body, acc);
      break;
    case 'for':
      scanAst(node.body, acc);
      break;
    case 'case':
      for (const cl of node.clauses) scanAst(cl.body, acc);
      break;
    default:
      break;
  }
}

const staticWords = (n) => n.words.filter((w) => w.static).map((w) => normName(w.value));

/** Static words of a pipeline stage, lower-cased base names. Compound stages give []. */
function stageWords(stage) {
  return stage.t === 'simple' ? staticWords(stage) : [];
}

/** Is "lsof" aimed at port 4000 (the owner's app)? */
const port4000 = (words) => words.some((w) => /(?:^|[:=])4000$/.test(w) || /^-i.*:4000$/.test(w));

/** pgrep|xargs kill: killing by name or by the owner's port, through a pipe. */
function pipelineChecks(node) {
  const stages = node.stages.map((s) => (s.t === 'simple' ? s.words.filter((w) => w.static).map((w) => w.value) : []));
  // find -name .env* | xargs cat: the names of secret files go into a command that reads them
  for (let i = 0; i < stages.length; i++) {
    if (!stages[i].length || normName(stages[i][0]) !== 'find') continue;
    const fv = stages[i];
    let secretName = false;
    for (let k = 1; k < fv.length - 1; k++) {
      if (!['-name', '-iname', '-path', '-ipath', '-wholename', '-regex'].includes(fv[k])) continue;
      const seg = fv[k + 1].slice(fv[k + 1].lastIndexOf('/') + 1).replace(/\.\*/g, '*');
      if (findNameIsSecret(seg)) secretName = true;
    }
    if (!secretName) continue;
    for (let j = i + 1; j < node.stages.length; j++) {
      const s = node.stages[j];
      if (s.t !== 'simple') continue;
      const sw = s.words;
      const xi = sw.findIndex((w) => w.static && normName(w.value) === 'xargs');
      if (xi < 0) continue;
      const cmd = sw.slice(xi + 1 + skipOpts(sw.slice(xi + 1), XARGS_ARG))[0];
      if (!cmd || !cmd.static || !SECRET_SKIP.has(normName(cmd.value))) {
        block('secret', 'find ... -name .env* | xargs <command> would run a command on secret files (.env, SSH keys ...). Name the files you need, or search with the Grep tool in specific source folders.');
      }
    }
  }
  for (let j = 1; j < stages.length; j++) {
    const names = stages[j].map((v) => normName(v));
    const x = names.indexOf('xargs');
    if (x < 0 || !names.slice(x + 1).includes('kill')) continue;
    for (let i = 0; i < j; i++) {
      const prev = stages[i].map((v) => normName(v));
      if (prev.includes('pgrep') || prev.includes('pidof') || prev.includes('pkill')) {
        block('kill-by-name', 'Do not kill by process name (pgrep ... | xargs kill). Find the PID of the process you started and run kill <pid>.');
      }
      if (prev[0] === 'ps' && stages.slice(i + 1, j).some((s) => s.length && ['grep', 'egrep', 'fgrep', 'awk', 'gawk', 'rg', 'sed', 'cut'].includes(normName(s[0])))) {
        block('kill-by-name', 'Do not kill processes found by name (ps | grep | xargs kill). Find the PID of the process you started and run kill <pid>.');
      }
      if (prev[0] === 'lsof' && port4000(stages[i])) {
        block('kill-by-name', 'Port 4000 is the owner\'s app. Never kill what listens there; kill only a PID you started yourself.');
      }
    }
  }
}

/**
 * ls, du, file, realpath ... only list names, so they may point at secret files. Their output piped into xargs (or a
 * while-read loop) is then handed to a command that reads or copies those files: the listing counts as a read.
 */
function listingFlowCheck(node, st, cx) {
  const LISTERS = new Set(['ls', 'du', 'file', 'realpath', 'readlink', 'stat', 'wc', 'basename', 'dirname', 'find', 'gfind']);
  let sinkAt = -1;
  for (let j = 1; j < node.stages.length; j++) {
    const s = node.stages[j];
    if (s.t === 'simple') {
      const xi = s.words.findIndex((w) => w.static && normName(w.value) === 'xargs');
      if (xi >= 0) {
        const cmd = s.words.slice(xi + 1 + skipOpts(s.words.slice(xi + 1), XARGS_ARG))[0];
        if (!cmd || !cmd.static || !SECRET_SKIP.has(normName(cmd.value))) {
          sinkAt = j;
          break;
        }
      }
    } else if (s.t === 'loop' || s.t === 'for') {
      sinkAt = j; // a while-read loop: its body may read each line
      break;
    }
  }
  if (sinkAt < 0) return;
  for (let i = 0; i < sinkAt; i++) {
    const s = node.stages[i];
    if (s.t !== 'simple' || !s.words.length || !s.words[0].static || !LISTERS.has(normName(s.words[0].value))) continue;
    for (const w of s.words.slice(1)) secretArg(w, st.clone(), cx);
  }
}

/** env | grep -c NAME (or -q): the whole environment goes into a pipe, but only a count or a status comes out. */
function envCountPipe(node) {
  if (node.stages.length !== 2) return false;
  const [a, b] = node.stages;
  if (a.t !== 'simple' || b.t !== 'simple' || a.words.length !== 1 || !a.words[0].static) return false;
  if (!['env', 'printenv'].includes(normName(a.words[0].value))) return false;
  if (!b.words[0] || !b.words[0].static || !['grep', 'egrep', 'fgrep'].includes(normName(b.words[0].value))) return false;
  const opts = b.words.slice(1).filter((w) => w.static && w.value[0] === '-' && w.value[1] !== '-').map((w) => w.value);
  const longs = b.words.slice(1).filter((w) => w.static && w.value.startsWith('--')).map((w) => w.value);
  const counts = opts.some((o) => /[cq]/.test(o) && !/[oA-Z]/.test(o.slice(1).replace(/[cqiEFwxv]/g, ''))) || longs.includes('--count') || longs.includes('--quiet');
  return counts && !opts.some((o) => o.includes('o')) && !longs.includes('--only-matching');
}

/** The input of a compound command (group, subshell, loop, if, case) is the input of the commands inside it. */
function redirPc(node, pc) {
  if (!node.redirs || !node.redirs.length) return pc;
  const here = node.redirs.some(isHereInput);
  const files = node.redirs.filter((r) => r.op === '<' && (r.fd === null || r.fd === '0')).map((r) => r.target);
  if (!here && !files.length) return pc;
  const texts = [];
  for (const r of node.redirs) {
    if (r.op === '<<<' && r.target.static) texts.push(r.target.value);
    else if ((r.op === '<<' || r.op === '<<-') && r.heredoc && typeof r.heredoc.body === 'string') texts.push(r.heredoc.body);
  }
  const p = pc || {};
  return { ...p, hereIn: !!p.hereIn || here, inFiles: [...(p.inFiles || []), ...files], hereTexts: [...(p.hereTexts || []), ...texts] };
}

function walk(node, st, cx, pc) {
  tick(cx);
  if (node.t === 'subshell' || node.t === 'group' || node.t === 'if' || node.t === 'loop' || node.t === 'for' || node.t === 'case') pc = redirPc(node, pc);
  const guarded = cx.guard; // this node is joined to the previous command with && (so a failing cd stops the chain)
  cx.guard = false;
  switch (node.t) {
    case 'seq':
      for (const it of node.items) walk(it.node, it.bg ? st.clone() : st, cx, pc);
      break;
    case 'andor': {
      let uncertain = false;
      const cwd0 = st.cwd;
      cx.guard = node.ops[0] === '&&';
      walk(node.items[0], st, cx, pc);
      // R10-FP-1: "cd W && A; B" runs B in W whether A succeeds or not, when the cd itself cannot fail. A cd to a folder that
      // exists now cannot fail (the first item always runs; a later cd runs when every item before it was a cd that worked).
      let sure = true;
      if (st.cwd !== cwd0 && node.ops.includes('&&') && !(st.cwd && isDirNow(st.cwd))) uncertain = true;
      if (st.cwd === cwd0) sure = false;
      // R10-1: an item after && may not run, so a variable it changes is unknown afterwards (the && items still see each other's values)
      const snap = node.ops.includes('&&') ? st.clone() : null;
      for (let i = 1; i < node.items.length; i++) {
        if (node.ops[i - 1] === '&&') {
          const before = st.cwd;
          cx.guard = true;
          walk(node.items[i], st, cx, pc);
          if (st.cwd !== before) {
            if (!(sure && st.cwd && isDirNow(st.cwd))) uncertain = true;
          } else sure = false;
        } else {
          sure = false;
          const c = st.clone();
          cx.guard = false;
          walk(node.items[i], c, cx, pc);
          if (c.cwd !== st.cwd) st.cwd = null;
          mergeVars(st, c);
        }
      }
      if (uncertain) st.cwd = null; // the chain may have stopped early: the directory afterwards is not certain
      if (snap) {
        const merged = snap.clone();
        mergeVars(merged, st);
        st.vars = merged.vars;
      }
      break;
    }
    case 'pipe': {
      pipelineChecks(node);
      listingFlowCheck(node, st, cx);
      pipeScriptFlow(node, st, cx);
      const envOk = envCountPipe(node);
      let changed = false;
      node.stages.forEach((stage, idx) => {
        const c = st.clone();
        // R10-5: the first stage reads what the enclosing group, loop or if reads ({ sh | cat; } <<< 'x'); later stages read the pipe
        walk(stage, c, cx, idx === 0 ? { ...(pc || {}), pipeIn: !!(pc && pc.pipeIn), envOk: envOk } : { pipeIn: true, envOk: false });
        if (c.cwd !== st.cwd) changed = true;
        mergeVars(st, c);
      });
      if (changed) st.cwd = null;
      break;
    }
    case 'simple':
      walkSimple(node, st, cx, pc, guarded);
      break;
    case 'subshell':
      walk(node.body, st.clone(), cx, pc);
      redirChecks(node.redirs, st, cx);
      break;
    case 'group':
      walk(node.body, st, cx, pc);
      redirChecks(node.redirs, st, cx);
      break;
    case 'if':
      for (const b of node.branches) {
        walk(b.cond, st, cx, pc);
        branch(st, (c) => walk(b.body, c, cx, pc));
      }
      if (node.else) branch(st, (c) => walk(node.else, c, cx, pc));
      redirChecks(node.redirs, st, cx);
      break;
    case 'loop':
      walk(node.cond, st, cx, pc);
      loopBody(st, (c) => walk(node.body, c, cx, pc));
      redirChecks(node.redirs, st, cx);
      break;
    case 'for': {
      for (const w of node.words) subs(w, st, cx);
      for (const a of node.asts) walk(a, st.clone(), cx, null);
      // the paths a loop over a list of paths can hand to its body: writes through the loop variable are checked against them
      let cands = node.words.length && node.words.length <= 64 ? [] : null;
      for (const w of node.words) {
        // the words of the list are looked at like arguments: a glob of secret files is blocked here
        secretArg(w, st.clone(), cx);
        if (cands) {
          const vs = expandWordAll(w, st, cx.env);
          if (!vs || vs.length > 64 || cands.length > 256) cands = null;
          else cands.push(...vs);
        }
      }
      loopBody(st, (c) => {
        if (node.name) c.vars.set(node.name, { v: null, loopVar: true, cands });
        walk(node.body, c, cx, pc);
      });
      redirChecks(node.redirs, st, cx);
      break;
    }
    case 'case':
      subs(node.word, st, cx);
      for (const cl of node.clauses) {
        for (const p of cl.patterns) subs(p, st, cx);
        branch(st, (c) => walk(cl.body, c, cx, pc));
      }
      redirChecks(node.redirs, st, cx);
      break;
    case 'func': {
      // a function body is checked as if it runs, from the directory known at the definition
      const acc = { simples: [], pipe: false, bg: false };
      scanAst(node.body, acc);
      if ((acc.pipe || acc.bg) && acc.simples.some((s) => s.words.length && s.words[0].static && s.words[0].value === node.name)) {
        block('fork-bomb', `The function ${node.name} calls itself from a pipe or in the background (a fork bomb). Never define it.`);
      }
      cx.funcs.set(node.name, node.body);
      // defining a function runs nothing: check the body now on a copy (so a body that is never called is still
      // checked), and check it again, with the real variables and folder, at every call (see runFunctionCall)
      walk(node.body, st.clone(), cx, null);
      break;
    }
    case 'cond':
      for (const w of node.words) subs(w, st, cx);
      // [[ 'a[$(cmd)]' -eq 0 ]] and [[ -v 'a[$(cmd)]' ]]: bash evaluates the operand as arithmetic, which runs the substitution
      if (node.words.some((w) => w.static && /^-(?:eq|ne|lt|gt|le|ge|v|R)$/.test(w.value))) {
        for (const w of node.words) {
          if (w.static) embeddedSubs(w.value, st, cx);
          else for (const p of w.parts) if (p.k === 'var' && p.name) evalVar(p.name, st, cx); // [[ $x -eq 0 ]]: the value of x is evaluated as arithmetic
        }
      }
      redirChecks(node.redirs, st, cx);
      break;
    case 'arith':
      for (const a of node.asts) walk(a, st.clone(), cx, null);
      if (typeof node.expr === 'string') for (const m of node.expr.matchAll(/[A-Za-z_]\w*/g)) evalVar(m[0], st, cx);
      redirChecks(node.redirs, st, cx);
      break;
    default:
      block('guard-error', `unknown syntax node ${node.t}`);
  }
}

const isHereInput = (r) => r.op === '<<' || r.op === '<<-' || r.op === '<<<' || (r.op === '<' && r.target.parts.some((p) => p.k === 'sub' && p.kind.startsWith('proc')));

// Variables that name a program the next command will run (git runs GIT_SSH_COMMAND, GIT_PAGER, ...).
const EXEC_ENV = new Set([
  'GIT_SSH_COMMAND', 'GIT_SSH', 'GIT_PAGER', 'PAGER', 'GIT_EDITOR', 'EDITOR', 'VISUAL', 'GIT_EXTERNAL_DIFF', 'GIT_ASKPASS',
  'SSH_ASKPASS', 'GIT_SEQUENCE_EDITOR', 'MANPAGER', 'BROWSER', 'GH_EDITOR', 'GH_BROWSER', 'GH_PAGER', 'GIT_BROWSER', 'GH_ASKPASS', 'LESSEDIT', 'FCEDIT',
]);
// Variables that make a shell or the loader run code of their own (a proxy command is run by git for every connection).
const INJECT_ENV = new Set(['BASH_ENV', 'ZDOTDIR', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'PROMPT_COMMAND', 'PS4', 'GIT_PROXY_COMMAND', 'GIT_EXEC_PATH', 'MAKEFILES', 'DYLD_FRAMEWORK_PATH', 'DYLD_LIBRARY_PATH', 'DYLD_FALLBACK_FRAMEWORK_PATH', 'DYLD_FALLBACK_LIBRARY_PATH', 'DYLD_IMAGE_SUFFIX', 'DYLD_VERSIONED_LIBRARY_PATH', 'DYLD_VERSIONED_FRAMEWORK_PATH', 'LD_LIBRARY_PATH']);

const STD_SHELL = /^\/(?:usr\/)?(?:local\/)?bin\/(?:sh|bash|zsh|dash)$|^\/opt\/homebrew\/bin\/(?:bash|zsh)$/;

/**
 * Variables that make an allowed program load or run something of the caller's choosing: a pager filter (LESSOPEN), a login
 * shell (SHELL), a module path (PERL5OPT, RUBYOPT, PYTHONPATH, NODE_PATH), another config file (GIT_CONFIG_GLOBAL, XDG_CONFIG_HOME,
 * a changed HOME for git or zsh) or the shell that npm runs scripts with. Returns the reason, or null.
 */
function envInjectReason(name, value, st, cx) {
  const env = cx.env;
  const s = value.static ? value.value : wordString(value, st, cx.env);
  const dyn = s === null || s === undefined;
  const outside = (p) => {
    // R10-11: a relative path is resolved against the folder the command runs in, and ".." is collapsed first
    let abs = p;
    if (abs[0] !== '/') {
      if (!st.cwd) return true; // the folder is not known: the path may lead anywhere
      abs = st.cwd + '/' + abs;
    }
    const l = lc(canon(abs));
    return !(env.PLc && (l === env.PLc || l.startsWith(env.PLc + '/'))) && !(env.projLc && (l === env.projLc || l.startsWith(env.projLc + '/')));
  };
  switch (name) {
    case 'LESSOPEN':
    case 'LESSCLOSE':
      return dyn || s !== '' ? `${name} makes less run a program every time it opens a file. Do not set it.` : null;
    case 'SHELL':
      return dyn || !STD_SHELL.test(s) ? `SHELL names the program that git, make, less and editors run commands through. Leave it alone, or set it to /bin/sh or /bin/bash.` : null;
    case 'PERL5OPT':
      return dyn || /(?:^|\s)-[MmI]/.test(s) ? 'PERL5OPT can load a module before the script runs. Do not set it.' : null;
    case 'RUBYOPT':
      return dyn || /(?:^|\s)-[rI]/.test(s) ? 'RUBYOPT can require a file before the script runs. Do not set it.' : null;
    case 'MAKEFLAGS':
    case 'GNUMAKEFLAGS':
      return dyn || /SHELL\s*=|(?:^|\s)-[A-Za-z]*f|--(?:file|makefile|include-dir)|(?:^|\s)-I/.test(s) ? `${name} can name another shell, makefile or include folder that make runs. Do not set it; pass options on the make command line.` : null;
    case 'JAVA_TOOL_OPTIONS':
    case '_JAVA_OPTIONS':
    case 'JDK_JAVA_OPTIONS':
      return dyn || /-javaagent|-agentlib|-agentpath|-Xbootclasspath|-XX:(?:OnError|OnOutOfMemoryError)|-Xrun|@/.test(s) ? `${name} can load a Java agent or run a program when the JVM starts. Do not set it.` : null;
    case 'ENV':
      // sh reads the file named by ENV when it starts interactively; a plain word such as ENV=production is not a file name
      return dyn ? null : /^[~/.]/.test(s) && (s[0] === '~' || outside(s)) ? `ENV=${s} names a startup file that sh runs. Do not set it to a path outside the project.` : null;
    case 'PYTHONPATH':
    case 'NODE_PATH':
    case 'XDG_CONFIG_HOME':
    case 'PYTHONHOME':
    case 'PYTHONUSERBASE':
    case 'RUBYLIB':
    case 'PERL5LIB':
    case 'GIT_TEMPLATE_DIR':
      if (dyn) return name === 'XDG_CONFIG_HOME' || name === 'GIT_TEMPLATE_DIR' || name === 'PYTHONHOME' ? `${name} points git and other tools at another config folder, and its value is not a literal. Do not set it.` : null;
      return s.split(':').some((seg) => seg !== '' && (seg[0] === '~' || outside(seg))) ? `${name}=${s} puts a folder outside the project in front of the module or config search path (a module named like a standard one, or a config file, then runs). Use a path inside the project.` : null;
    case 'GIT_CONFIG_GLOBAL':
    case 'GIT_CONFIG_SYSTEM':
      return dyn || (s !== '/dev/null' && (s[0] === '~' || outside(s))) ? `${name} points git at a config file the guard cannot see (core.fsmonitor or an alias runs a program). Use /dev/null or a file in the project.` : null;
    case 'HOME':
      return dyn || lc(s) !== lc(env.home) ? 'A changed HOME makes git, zsh, ssh and npm read their config and startup files from another folder, which can run a program. Do not set HOME.' : null;
    default:
      if (/^npm_config_script_shell$/i.test(name)) return dyn || !STD_SHELL.test(s) ? `${name} names the program npm runs every script with. Leave it alone.` : null;
      return null;
  }
}

/** NAME=value for a variable that makes a program run: the value is checked like a command line. */
function envAssignCheck(name, value, st, cx, standalone = false) {
  if (name === 'HOME' && standalone) {
    // HOME=/tmp/x; (nothing else): harmless alone, but every git, shell or package manager that runs afterwards reads its config from there
    const hv = value.static ? value.value : wordString(value, st, cx.env);
    if (hv === null || hv === undefined || lc(hv) !== lc(cx.env.home)) cx.homeChanged = true;
  } else {
    const why = envInjectReason(name, value, st, cx);
    if (why) block('dynamic-command', why);
  }
  // GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n set git config without a -c flag; GIT_DIR / GIT_WORK_TREE move the repository
  if (/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(name)) cx.gitEnv.set(name, value.static ? value.value : wordString(value, st, cx.env));
  else if (name === 'GIT_CONFIG_PARAMETERS') cx.gitEnv.set(name, value.static ? value.value : null);
  else if (name === 'GIT_DIR' || name === 'GIT_WORK_TREE') cx.gitDirEnv = true;
  if (INJECT_ENV.has(name)) {
    block('dynamic-command', `${name} makes the shell or the loader run code that the guard cannot see. Do not set it.`);
  }
  // modules or files that the next node / python run loads before its own script: read them like a script
  if (name === 'NODE_OPTIONS' && value.static) {
    const re = /(?:^|\s)(?:--require|--import|--loader|--experimental-loader|-r)(?:=|\s+)(\S+)/g;
    let m;
    let n = 0;
    while ((m = re.exec(value.value)) !== null && n++ < 16) scriptFileCheck(litWord(m[1], 1), st, cx, 'interp');
  }
  if ((name === 'PYTHONSTARTUP' || name === 'PYTHONINSPECT') && value.static && value.value) scriptFileCheck(value, st, cx, 'interp');
  // a variable whose value names a secret or owner data folder (BOATHOUSE_DATA_ROOT=~/.boathouse pnpm dev) points a program at it
  const vtext = value.static ? value.value : wordString(value, st, cx.env); // BOATHOUSE_DATA_ROOT=$HOME/.boathouse: the variable is read too
  if (cx.env.scopeProject && /^(?:PORT|VITE_PORT|SERVER_PORT|DEV_PORT|HTTP_PORT|API_PORT|APP_PORT)$/.test(name) && /^0*4000$/.test(vtext || '')) {
    block('owner-port', `${name}=4000: port 4000 belongs to the owner's running app. Use another port (for example 4100).`);
  }
  // BASE_URL=http://localhost:4000 pnpm test, export VITE_API_URL=...: a program is pointed at the owner's app
  if (cx.env.scopeProject && !standalone && typeof vtext === 'string' && OWNER_URL.test(vtext)) {
    block('owner-port', `${name}=${vtext}: port 4000 belongs to the owner's running app. Use another port (for example 4100) and never call that port.`);
  }
  if (typeof vtext === 'string' && vtext.length < 2048 && /[/~]/.test(vtext)) {
    for (const seg of vtext.split(':')) {
      if (seg[0] !== '/' && seg[0] !== '~') continue;
      const cs = expandText(seg, cx.env, 0, st.cwd);
      for (const c of cs || []) {
        const r = secretVerdict(c, cx.env, 'write');
        if (r) block('secret', `${name}=${seg}: ${r.reason}`);
      }
    }
  }
  if (!EXEC_ENV.has(name)) return;
  const s = value.static ? value.value : wordString(value, st, cx.env);
  if (s === null) block('dynamic-command', `${name} names a program to run, and its value is not a literal, so the guard cannot check it. Write the value out.`);
  if (s.trim() !== '') checkShellString(s, st, cx);
}

/** zsh's environ / parameters / commands arrays expanded as a whole (${(kv)environ}) list the environment with its values. */
function zshEnvArray(w) {
  // $environ[GITHUB_TOKEN]: the array indexed by the name of a secret variable
  for (let k = 0; k + 1 < w.parts.length; k++) {
    const p = w.parts[k];
    const nx = w.parts[k + 1];
    if (p.k === 'var' && p.name === 'environ' && nx.k === 'lit') {
      const m = /^\[([^\]]*)\]/.exec(nx.v);
      if (m && SECRET_VAR_RE.test(m[1].replace(/['"\\]/g, ''))) block('secret', `$environ[${m[1]}] is the value of a secret variable (key, token, password or session). Do not print or send it.`);
    }
  }
  for (const p of w.parts) {
    if (p.k !== 'var' || typeof p.raw !== 'string') continue;
    const m = /^[^A-Za-z_]*(?:\([^)]*\))?[^A-Za-z_]*(environ|parameters)\b(?!\s*\[)/.exec(p.raw);
    if (m || (typeof p.name === 'string' && (p.name === 'environ' || p.name === 'parameters') && !p.complex)) {
      block('secret', 'The zsh arrays environ and parameters hold every variable of the shell, including secrets. Do not expand them as a whole; name the one variable you need.');
    }
  }
}

function walkSimple(node, st, cx, pc, guarded = false) {
  for (const a of node.assigns) subs(a.value, st, cx);
  for (const w of node.words) subs(w, st, cx);
  for (const a of node.assigns) zshEnvArray(a.value);
  for (const w of node.words) zshEnvArray(w);
  redirChecks(node.redirs, st, cx);
  for (const a of node.assigns) envAssignCheck(a.name, a.value, st, cx, node.words.length === 0);
  // Z="$SECRET" sh -c 'echo $Z': a prefix assignment copies a secret under another name into a program that can print it
  if (node.words.length && node.assigns.length) {
    const c0 = node.words[0].static ? normName(node.words[0].value) : null;
    if (c0 === null || SHELLS.has(c0) || ALT_SHELLS.has(c0) || interpFamily(c0) || ECHO_LIKE.has(c0) || ['eval', 'exec', 'command', 'builtin', 'xargs', 'awk', 'gawk', 'nawk', 'mawk', 'sed', 'jq', 'perl', 'osascript'].includes(c0)) {
      for (const a of node.assigns) {
        if (varNames(a.value).some((n) => secretVar(n, st))) block('secret', `${a.name}=... copies a secret variable (key, token, password or session) into a program that can print or send it. Pass the variable by its own name only to the program that needs it (for example GH_TOKEN="$GITHUB_TOKEN" gh ...).`);
      }
    }
  }
  if (node.words.length === 0) {
    applyAssigns(node.assigns, st, cx);
    return;
  }
  // every word costs file system lookups: a command of thousands of words is not checked word by word
  if (node.words.length > MAX_WORDS) {
    block('guard-error', `tool-guard cannot check a command with more than ${MAX_WORDS} words (this one has ${node.words.length}); a time-out would let it through. Pass the names through a file (xargs -a LIST, or find ... -exec ... +) or split the command.`);
  }
  const inFiles = node.redirs.filter((r) => r.op === '<' && (r.fd === null || r.fd === '0')).map((r) => r.target);
  const hereTexts = [];
  for (const r of node.redirs) {
    if (r.op === '<<<' && r.target.static) hereTexts.push(r.target.value);
    else if ((r.op === '<<' || r.op === '<<-') && r.heredoc && typeof r.heredoc.body === 'string') hereTexts.push(r.heredoc.body);
  }
  // a here-string or file on a group, subshell, loop or if reaches the commands inside it
  const info = {
    pipeIn: !!(pc && pc.pipeIn),
    hereIn: node.redirs.some(isHereInput) || !!(pc && pc.hereIn),
    inFiles: pc && pc.inFiles ? inFiles.concat(pc.inFiles) : inFiles,
    hereTexts: pc && pc.hereTexts ? hereTexts.concat(pc.hereTexts) : hereTexts,
    envOk: !!(pc && pc.envOk),
    guarded,
  };
  // CDPATH=x cd dir, HOME=x cd: the shell looks in other folders than the guard tracks
  const cdpAssign = node.assigns.find((a) => a.name === 'CDPATH');
  info.cdpathPrefix = !!cdpAssign;
  info.cdpathValue = cdpAssign ? wordString(cdpAssign.value, st, cx.env) : null;
  info.homePrefix = node.assigns.some((a) => a.name === 'HOME');
  // NAME=x cmd: the command (and every shell string, eval, watch, find -exec it runs) sees NAME=x. The words of
  // this command were already expanded with the old values, but a nested string expands again with the new one.
  const savedOverlay = cx.overlay;
  if (node.assigns.length) {
    cx.overlay = new Map(savedOverlay || []);
    for (const a of node.assigns) cx.overlay.set(a.name, wordString(a.value, st, cx.env));
  }
  try {
    runCommand(node.words, st, cx, info, { fromXargs: false, envOk: info.envOk });
  } finally {
    cx.overlay = savedOverlay;
  }
}

/** Set the variables of a prefix assignment (NAME=x cmd, env NAME=x cmd) on the state a nested string is checked with. */
function setOverlay(cx, name, value) {
  cx.overlay = new Map(cx.overlay || []);
  cx.overlay.set(name, value);
}

function applyOverlay(c, cx) {
  if (cx.overlay) for (const [k, v] of cx.overlay) c.vars.set(k, { v, cwdAt: undefined });
}

// ---------------------------------------------------------------- variables

/** Is this word exactly $(mktemp ...) with a template (if any) inside a temp zone? */
function isFreshMktemp(word, st, cx) {
  if (word.parts.length !== 1) return false;
  const p = word.parts[0];
  if (p.k !== 'sub' || p.kind !== 'cmd' || p.asts.length !== 1) return false;
  let n = p.asts[0];
  if (n.t === 'seq' && n.items.length === 1) n = n.items[0].node;
  if (n.t !== 'simple' || n.assigns.length || n.redirs.length || !n.words.length) return false;
  if (!n.words[0].static || normName(n.words[0].value) !== 'mktemp') return false;
  const { opts, optArgs, operands } = splitArgs(n.words.slice(1), new Set(['-p', '--tmpdir']));
  const env = cx.env;
  const inTemp = (w) => {
    const vs = expandWord(w, st, env);
    return !!vs && vs.every((v) => isTempZone(lc(v)));
  };
  const dir = optArgs.get('-p') || optArgs.get('--tmpdir');
  if (dir && !inTemp(dir)) return false;
  const longDir = opts.find((o) => o.startsWith('--tmpdir='));
  if (longDir && !inTemp(litWord(longDir.slice(9), 0))) return false;
  if (operands.length > 1) return false;
  if (operands.length === 1 && !hasShort(opts, 't') && !dir && !longDir && !inTemp(operands[0])) return false;
  return true;
}

function applyAssigns(assigns, st, cx) {
  for (const a of assigns) {
    envAssignCheck(a.name, a.value, st, cx, true);
    if (/^(?:chpwd|precmd|preexec|periodic)_functions$/.test(a.name)) cx.hookAll = true; // zsh hook arrays: any function may run after a cd
    // an integer variable (declare -i) evaluates what is assigned to it as arithmetic: x='a[$(cmd)]' runs cmd
    if (cx.intVars.has(a.name) && a.value.static) embeddedSubs(a.value.value, st, cx);
    // a readonly variable cannot be assigned again: the assignment fails and the old value stays (R10: readonly D=x; D=y)
    if (st.vars.get(a.name) && st.vars.get(a.name).ro) continue;
    if (isFreshMktemp(a.value, st, cx)) {
      st.vars.set(a.name, { v: null, fresh: true });
      continue;
    }
    let s = wordString(a.value, st, cx.env);
    if (a.append) {
      const prev = st.vars.get(a.name);
      s = prev && prev.v !== null && s !== null ? prev.v + s : null;
    }
    // a variable copied from a secret one is secret too (x=$GH_TOKEN; echo "$x")
    const secret = varNames(a.value).some((n) => secretVar(n, st));
    // x=$(lsof -ti :4000) / $(pgrep -f x): the PIDs were found by port or by name; a later kill of the variable is a kill by name
    const byName = /\b(?:pgrep|pidof)\b|\blsof\b[^)]*:\s*4000\b|\blsof\b[^)]*-i\s*:?4000\b/.test(a.value.raw || '');
    st.vars.set(a.name, { v: s, secret, cwdAt: st.cwd, byName }); // cwdAt: PWD follows every cd after this assignment
  }
}

// ---------------------------------------------------------------- partly known paths

/**
 * The known literal start of a word whose end is unknown ("~/.ssh/$(x)" gives "/Users/me/.ssh/";
 * "cred*" gives "cred"). null when the word is fully known (the normal path check handles it).
 */
function dynPrefix(word, st, env) {
  let s = '';
  let broke = false;
  for (let k = 0; k < word.parts.length && !broke; k++) {
    const p = word.parts[k];
    if (p.k === 'lit') {
      let t = p.v;
      if (k === 0 && p.q === 0 && t[0] === '~') {
        t = tildeText(t, st, env);
        if (t === null) return null;
      }
      if (p.q === 0) {
        const idx = t.search(/[*?[{]/);
        if (idx >= 0) {
          s += t.slice(0, idx);
          broke = true;
          continue;
        }
      }
      s += t;
    } else if (p.k === 'var') {
      const v = resolveVar(p, st, env);
      if (v === null || v === undefined) broke = true;
      else s += v;
    } else broke = true;
  }
  return broke ? s : null;
}

/** The canonical folder of a partly known path (everything before its last "/"), plus the unfinished last segment. */
function prefixDir(pre, st) {
  const cut = pre.lastIndexOf('/');
  let dir;
  let partial;
  if (cut < 0) {
    if (!st.cwd) return null;
    dir = st.cwd;
    partial = pre;
  } else {
    dir = pre.slice(0, cut) || '/';
    partial = pre.slice(cut + 1);
    if (dir[0] !== '/') {
      if (!st.cwd) return null;
      dir = st.cwd + '/' + dir;
    }
  }
  return { dir: canon(dir), partial };
}

// ---------------------------------------------------------------- redirections

// First folder of a path tail that, appended to HOME, names a dotfile or a folder of the owner's setup.
const HOME_SETUP_NAME = /^(?:\.(?:z[a-z]*|bash[a-z_]*|profile|inputrc|git[a-z_]*|npmrc|pypirc|netrc|vimrc|tmux\.conf|ssh|aws|gnupg|config|claude(?:\.json)?|codex|cursor|kube|docker|boathouse|grokbot-clone)|Library)$/;

/**
 * A write target with an unknown start ("$(pwd)/.claude/x", "$GUARD_DIR/tool-guard.mjs", "${PWD%/*}/.claude/y") still has a
 * known end. Whatever the unknown part is, the end must not name the project's .claude folder (subagents) or a dotfile or
 * setup folder of HOME. A relative path with an unknown working folder is the same: its whole text is the end.
 */
function unknownTailCheck(word, cx) {
  const env = cx.env;
  const parts = word.parts;
  let lastDyn = -1;
  for (let k = 0; k < parts.length; k++) if (parts[k].k !== 'lit') lastDyn = k;
  const lits = parts.filter((p) => p.k === 'lit').map((p) => p.v).join('');
  let tail = parts.slice(lastDyn + 1).filter((p) => p.k === 'lit').map((p) => p.v).join('');
  if (lastDyn < 0 && tail[0] !== '/') tail = '/' + tail;
  if (!env.isMain && (/(?:^|[/\\'"])\.claude(?:[/\\'"]|$)/.test(lits) || /tool-guard|\/settings(?:\.local)?\.json$/.test(lits))) {
    block('protected-config', `This destination is built from an unknown part and names a .claude folder (the guard and its settings live in the project's .claude folder). Only the main session may change it; a subagent must report what it needs. Write to a literal path in your own folder or a temp folder.`);
  }
  const seg = /^\/+([^/]*)/.exec(tail);
  if (seg && HOME_SETUP_NAME.test(seg[1]) && !(env.isMain && seg[1] === '.claude')) {
    const r = writeVerdict(canon(env.home + tail), env);
    if (r) block(r.rule, `The end of this destination (${tail}) names a file of the home folder setup, and its start is not known. ${r.reason}`);
  }
}

/** A write target. An unknown tail after a known folder ("> ~/Documents/$(date)") is checked by the folder. */
function writeWordCheck(word, st, cx, fx) {
  tick(cx);
  // a loop variable over known paths (for f in ~/x/*; do : > "$f"; done): every path it can hold is a target
  const vparts = word.parts.filter((p) => !(p.k === 'lit' && p.v === ''));
  if (vparts.length === 1 && vparts[0].k === 'var' && vparts[0].name) {
    const lv = st.vars.get(vparts[0].name);
    if (lv && lv.loopVar && lv.cands) {
      for (const cpath of lv.cands) {
        const r = writeVerdict(cpath, cx.env);
        if (r) block(r.rule, r.reason);
      }
    }
  }
  if (word.static) {
    const base = trimSlashes(stripFork(word.value));
    const n = secretByName(base.slice(base.lastIndexOf('/') + 1), 'write');
    if (n) block('secret', n.reason);
  }
  const vs = expandWordAll(word, st, cx.env);
  if (!vs) {
    if (fx && (fx.fromXargs || fx.findExec)) {
      block('write-outside-zone', 'The destination comes from xargs, parallel or find input, so it cannot be checked. Name the destination folder literally (for example cp -t /private/tmp/x).');
    }
    const pre = dynPrefix(word, st, cx.env);
    if (pre) {
      const d = prefixDir(pre, st);
      if (d) {
        const r = writeVerdict(canon(d.dir + '/x'), cx.env);
        if (r) block(r.rule, r.reason);
      }
    }
    unknownTailCheck(word, cx);
    return; // an unknown write target is otherwise allowed: writes are less dangerous than deletes
  }
  for (let k = 0; k < vs.length; k++) {
    const r = writeVerdict(vs[k], cx.env, vs.raws && vs.raws[k]);
    if (r) block(r.rule, r.reason);
    if (fx && fx.inPlace) (cx.edited ||= new Set()).add(lc(vs[k])); // edited in place (sed -i, perl -pi): the message differs
    if (!(fx && fx.modeOnly)) cx.written.add(lc(vs[k])); // (chmod and chown change no content) a later command of this line that runs this file would run code the guard never saw
    const via = followLinks(vs[k], cx);
    if (via) {
      const r2 = writeVerdict(via, cx.env);
      if (r2) block(r2.rule, `${r2.reason} (${vs[k]} is a symlink made earlier in this command, pointing at ${via})`);
    }
  }
}

/** Secret-looking variables expanded in text that a command will receive on stdin. */
function secretVarsIn(names, what) {
  for (const n of names) {
    if (SECRET_VAR_RE.test(n)) block('secret', `${what} would pass the value of $${n} (a key, token, password or session) to a command that can print or send it.`);
  }
}

function redirChecks(redirs, st, cx) {
  if (!redirs) return;
  for (const r of redirs) {
    subs(r.target, st, cx);
    if (r.heredoc) for (const a of r.heredoc.asts) walk(a, st.clone(), cx, null);
    if (r.op === '<<' || r.op === '<<-' || r.op === '<<<') {
      if (cx.env.scopeProject) {
        block('heredoc', 'Here-docs and here-strings (<<, <<-, <<<) are not allowed in this project: a here-doc that ends early runs the rest of its text as commands. Write files with the Write tool and pass data through files.');
      }
      if (r.heredoc && !r.heredoc.quoted && (r.heredoc.asts.length > 0 || /`|\$\(/.test(r.heredoc.body))) {
        block('heredoc-subst', 'This here-doc has an unquoted delimiter and its body contains $( or a backtick, so the body runs commands. Quote the delimiter or write the file with the Write tool.');
      }
      if (r.op === '<<<') secretVarsIn(varNames(r.target), 'This here-string');
      else if (r.heredoc && !r.heredoc.quoted) {
        const names = [];
        const re = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
        let m;
        while ((m = re.exec(r.heredoc.body)) !== null && names.length < 200) names.push(m[1]);
        secretVarsIn(names, 'This here-doc');
      }
      continue;
    }
    const t = r.target;
    const fdTarget = t.static && /^(?:\d+|-)$/.test(t.value);
    if (r.op === '<&' || (r.op === '>&' && fdTarget)) continue;
    if (r.op === '<') {
      secretArg(t, st, cx);
      continue;
    }
    writeWordCheck(t, st, cx); // > >> >| <> &> &>> >&
  }
}

// ---------------------------------------------------------------- running a command

function checkShellString(str, st, cx, merge = false) {
  if (++cx.depth > 6) block('guard-error', 'shell strings are nested too deeply to check.');
  const c = st.clone();
  applyOverlay(c, cx);
  walk(parse(str, cx.deadline), c, cx, null);
  cx.depth--;
  if (merge) {
    // eval runs in this shell: what it assigns is unknown afterwards, and a cd in it moves this shell
    mergeVars(st, c);
    st.cwd = c.cwd;
  }
}

/**
 * Text that bash evaluates as arithmetic or runs as a callback (let, unset a[..], declare -i, printf -v, test -v,
 * [[ -eq ]], mapfile -C) runs the $( ... ) and `...` inside it even when it is quoted. Check those bodies as commands.
 */
function embeddedSubs(text, st, cx) {
  if (!text.includes('$(') && !text.includes('`')) return;
  let from = 0;
  let n = 0;
  while (n++ < 32) {
    const i = text.indexOf('$(', from);
    if (i < 0) break;
    let depth = 1;
    let j = i + 2;
    for (; j < text.length && depth > 0; j++) {
      if (text[j] === '(') depth++;
      else if (text[j] === ')') depth--;
    }
    checkShellString(text.slice(i + 2, depth === 0 ? j - 1 : j), st, cx);
    from = j;
  }
  const ticks = text.split('`');
  for (let k = 1; k < ticks.length; k += 2) checkShellString(ticks[k], st, cx);
}

const SKIP_NONE = new Set();

/** Index of the first word that is not an option (options start with "-"; withArg ones swallow the next word). */
function skipOpts(args, withArg = SKIP_NONE) {
  let i = 0;
  while (i < args.length) {
    const w = args[i];
    if (!w.static) break;
    const v = w.value;
    if (v === '--') {
      i++;
      break;
    }
    if (v.length > 1 && v[0] === '-') {
      i += withArg.has(v) ? 2 : 1;
      continue;
    }
    break;
  }
  return Math.min(i, args.length);
}

/**
 * A command word with a variable in it ("$TMPDIR/x.sh", "$G" where G="git -C dir"): when every variable has a
 * known value the word is replaced by that text (split into words if it is one unquoted variable).
 * null when something is unknown.
 */
function expandCommandWord(w0, st, cx) {
  if (w0.hasGlob || w0.hasBrace) return null;
  if (!w0.parts.every((p) => p.k === 'lit' || (p.k === 'var' && (st.vars.has(p.name) || p.name === 'TMPDIR')))) return null;
  // IFS was assigned in this command (IFS=: ; X=rm:-rf:dir ; $X): an unquoted variable may split at other characters
  // than white space, so the command it holds is not the one name the guard sees. Treat it as unknown.
  if (st.vars.has('IFS') && w0.parts.some((p) => p.k === 'var' && p.q === 0)) return null;
  const s = wordString(w0, st, cx.env);
  if (s === null || /[*?[]/.test(s)) return null;
  const one = w0.parts.length === 1 && w0.parts[0].k === 'var' && w0.parts[0].q === 0;
  const words = one ? s.split(/\s+/).filter(Boolean) : [s];
  return words.map((x) => litWord(x, 1));
}

/**
 * A call of a shell function runs its body in the current shell, with the variables and folder of the moment of the
 * call (not of the definition), and what the body assigns stays set afterwards. Walk the body again on the real state.
 * A budget keeps functions that call each other many times from growing without limit; past it, every variable and
 * the folder become unknown (which blocks deletes, the safe side).
 */
function runFunctionCall(name, st, cx) {
  if ((cx.funcWalks = (cx.funcWalks || 0) + 1) > 200) {
    for (const [k, v] of st.vars) st.vars.set(k, { v: null, secret: !!v.secret });
    st.cwd = null;
    return;
  }
  cx.inFunc.add(name);
  // FOO=x f: the body sees FOO=x during the call only
  const saved = new Map();
  if (cx.overlay) for (const [k, v] of cx.overlay) { saved.set(k, st.vars.get(k)); st.vars.set(k, { v, cwdAt: undefined }); }
  try {
    walk(cx.funcs.get(name), st, cx, null);
  } finally {
    cx.inFunc.delete(name);
    for (const [k, v] of saved) { if (v === undefined) st.vars.delete(k); else st.vars.set(k, v); }
  }
}

function runCommand(words, st, cx, info, fx) {
  let args = words;
  for (let guard = 0; guard < 24; guard++) {
    tick(cx);
    if (args.length === 0) return;
    const w0 = args[0];
    if (!w0.static) {
      const exp = expandCommandWord(w0, st, cx);
      if (!exp) {
        block('dynamic-command', `The command name "${w0.raw}" is not a literal (it contains an expansion), so the guard cannot tell what runs. Use a literal command name (a variable that was set earlier in the same command to a plain name or path is fine; for a shorter spelling use a shell function).`);
      }
      args = [...exp, ...args.slice(1)];
      continue;
    }
    if (w0.hasBrace || w0.hasGlob) {
      block('dynamic-command', `The command name "${w0.raw}" contains brace expansion or a glob, so it is not a plain name and the guard cannot tell what runs. Use a literal command name.`);
    }
    let cmd = w0.value;
    if (cmd.length > 1 && cmd[0] === '=' && /[A-Za-z0-9_./]/.test(cmd[1])) cmd = cmd.slice(1); // zsh: =rm runs /bin/rm
    if (cx.env.scopeProject && lc(cmd).includes('/applications/tabs.app')) {
      block('open-tabs', "never launch the owner's installed Tabs app while testing. Launch your own build from a temp folder instead.");
    }
    // zsh AUTO_CD: a lone word that is a folder is a cd (the owner's shell may have it on). The folder afterwards is unknown.
    if (args.length === 1 && (cx.autocd || cmd.includes('/') || cmd[0] === '~' || cmd === '.' || cmd === '..')) {
      const vs = expandWordAll(w0, st, cx.env);
      let isDir = !vs;
      if (vs) for (const v of vs) { try { if (fs.statSync(v).isDirectory()) isDir = true; } catch { /* not a folder */ } }
      if (isDir) {
        st.cwd = null;
        afterCd(st, cx);
        return;
      }
    }
    if (cmd.includes('/')) scriptCommandWord(w0, st, cx);
    // an alias defined earlier in the same command line (zsh expands it): check its value plus the arguments as one command
    if (cx.aliases.size && cx.aliases.has(cmd) && !(cx.aliasBusy && cx.aliasBusy.has(cmd))) {
      (cx.aliasBusy ||= new Set()).add(cmd);
      try {
        checkShellString([cx.aliases.get(cmd), ...args.slice(1).map((w) => w.raw)].join(' '), st, cx);
      } finally {
        cx.aliasBusy.delete(cmd);
      }
      return;
    }
    const name = normName(cmd);
    const rest = args.slice(1);
    if (cx.funcs.has(cmd) && !cx.inFunc.has(cmd)) runFunctionCall(cmd, st, cx);
    // a function that reads stdin (f() { sh; }; ... | f): check its body again with a pipe in front of it
    if ((info.pipeIn || info.hereIn) && cx.funcs.has(cmd) && !cx.inFunc.has(cmd)) {
      cx.inFunc.add(cmd);
      try {
        walk(cx.funcs.get(cmd), st.clone(), cx, { pipeIn: true });
      } finally {
        cx.inFunc.delete(cmd);
      }
    }
    // npx / bunx / pnpm dlx @changesets/cli publish: the runner starts changesets under another name (checked here, before the runner is peeled off)
    if (rest.some((w) => w.static && /^@changesets\/cli(?:@\S*)?$/.test(w.value)) && rest.some((w) => w.static && w.value === 'publish')) {
      block('publish', `changeset publish through ${name} publishes packages, which is owner-only.`);
    }
    const peeled = peel(name, rest, st, cx, fx, info);
    if (peeled === undefined) {
      dispatch(name, rest, st, cx, info, fx);
      unknownRunner(name, rest, st, cx, info, fx);
      return;
    }
    if (peeled === null) return;
    args = peeled;
  }
  block('guard-error', 'too many nested prefix commands to check.');
}

const XARGS_ARG = new Set(['-I', '-J', '-L', '-n', '-P', '-s', '-E', '-d', '-a', '-R', '-S', '--max-args', '--max-procs', '--delimiter', '--max-lines', '--arg-file', '--max-chars']);
const PARALLEL_ARG = new Set(['-j', '--jobs', '-n', '--max-args', '-N', '-a', '--arg-file', '-S', '--sshlogin', '-I', '--replace', '-L', '--max-lines', '-d', '--delimiter', '--joblog', '--results', '--timeout', '-P']);

/** xargs and parallel read their argument list from the file named by -a FILE, -aFILE, --arg-file FILE or --arg-file=FILE: a read of that file. */
function argFileCheck(optWords, st, cx) {
  for (let k = 0; k < optWords.length; k++) {
    const v = optWords[k].static ? optWords[k].value : '';
    let f = null;
    if ((v === '-a' || v === '--arg-file') && optWords[k + 1]) f = optWords[k + 1];
    else if (v.startsWith('--arg-file=')) f = litWord(v.slice(11), 0);
    else if (/^-a./.test(v)) f = litWord(v.slice(2), 0);
    if (f) secretArg(f, st, cx);
  }
}

/** The replace string given to xargs (-I X, -IX, -i, --replace=X), or null. */
function xargsRepl(optWords) {
  for (let k = 0; k < optWords.length; k++) {
    const v = optWords[k].static ? optWords[k].value : '';
    if ((v === '-I' || v === '-J') && optWords[k + 1] && optWords[k + 1].static) return optWords[k + 1].value;
    if ((v.startsWith('-I') || v.startsWith('-J')) && v.length > 2) return v.slice(2);
    if (v === '-i' || v === '--replace') return '{}';
    if (v.startsWith('-i') && v.length > 2 && !v.startsWith('-in')) return v.slice(2);
    if (v.startsWith('--replace=')) return v.slice(10);
  }
  return null;
}

/** The remaining words of an npx-like command line: skips -y, -p PKG and so on; "-c STRING" is checked as a shell string. */
function peelNpxLike(args, st, cx) {
  let i = 0;
  while (i < args.length) {
    const w = args[i];
    const v = w.static ? w.value : null;
    if (v === null) break;
    if (v === '--') {
      i++;
      break;
    }
    if (v === '-c' || v === '--call' || v === '--shell-mode') {
      const s = args[i + 1];
      if (!s) return null;
      if (!s.static) block('dynamic-command', 'The string given with -c is not a literal. Use a literal command.');
      checkShellString(s.value, st, cx);
      return null;
    }
    // the same string option in the glued forms: --call=STRING, --shell-mode=STRING, -cSTRING (in any position)
    const glued = /^--(?:call|shell-mode)=([\s\S]*)$/.exec(v) || /^-c([\s\S]+)$/.exec(v);
    if (glued) {
      checkShellString(glued[1], st, cx);
      return null;
    }
    if (v === '-p' || v === '--package') {
      i += 2;
      continue;
    }
    if (v.length > 1 && v[0] === '-') {
      i++;
      continue;
    }
    break;
  }
  const rest = args.slice(Math.min(i, args.length));
  // a package with a version (rimraf@5, @scope/pkg@latest) runs the program of that name: drop the version
  if (rest.length && rest[0].static) {
    const m = /^(@?[^@/\s][^@\s]*?)@[^@\s/]+$/.exec(rest[0].value);
    if (m && !rest[0].value.startsWith('@') ) return [litWord(m[1], 0), ...rest.slice(1)];
    const ms = /^(@[^@/\s]+\/[^@\s]+?)@[^@\s/]+$/.exec(rest[0].value);
    if (ms) return [litWord(ms[1], 0), ...rest.slice(1)];
  }
  return rest;
}

/**
 * Prefix runners ("env", "nice", "timeout", "xargs" ...): return the words of the command they run.
 * undefined = not a runner; null = fully handled; an array = continue with that command.
 */
function peel(name, args, st, cx, fx, info = {}) {
  switch (name) {
    case 'env': {
      let i = 0;
      let chdir; // undefined = no -C / --chdir; null = the new folder is not known; a path = the folder the command runs in
      while (i < args.length) {
        const w = args[i];
        const v = w.static ? w.value : null;
        if (v === null) {
          const p0 = w.parts[0];
          if (p0 && p0.k === 'lit' && /^[A-Za-z_]\w*=/.test(p0.v)) {
            const nm = p0.v.slice(0, p0.v.indexOf('='));
            if (EXEC_ENV.has(nm) || INJECT_ENV.has(nm)) block('dynamic-command', `${nm} names a program to run, and its value is not a literal, so the guard cannot check it.`);
            setOverlay(cx, nm, null);
            i++;
            continue;
          }
          break;
        }
        if (v === '--') {
          i++;
          break;
        }
        // -S STRING, -SSTRING and clusters such as -iS STRING or -iSSTRING (the S ends the cluster's flags)
        const sIdx = v[0] === '-' && v[1] !== '-' ? v.indexOf('S', 1) : -1;
        if (v === '--split-string' || v.startsWith('--split-string=') || sIdx > 0) {
          const glued = v.startsWith('--split-string=') ? v.slice(15) : sIdx > 0 ? v.slice(sIdx + 1) : '';
          const attached = glued !== '';
          const str = attached ? glued : args[i + 1] && args[i + 1].static ? args[i + 1].value : null;
          if (str === null) block('dynamic-command', 'env -S needs a literal string.');
          const extra = attached ? i + 1 : i + 2;
          const parts = [...str.split(/\s+/).filter(Boolean).map((s) => litWord(s, 1)), ...args.slice(extra)];
          // R10: env -S 'NAME=value cmd': the leading NAME=value words are assignments for the command, checked like "env NAME=value cmd"
          let k = 0;
          while (k < parts.length && parts[k].static && /^[A-Za-z_]\w*=/.test(parts[k].value)) {
            const eq = parts[k].value.indexOf('=');
            envAssignCheck(parts[k].value.slice(0, eq), litWord(parts[k].value.slice(eq + 1), 1), st, cx);
            setOverlay(cx, parts[k].value.slice(0, eq), parts[k].value.slice(eq + 1));
            k++;
          }
          if (k > 0 && k === parts.length) {
            if (fx.envOk) return null;
            block('secret', 'env with no command prints the whole environment, which holds secrets.');
          }
          return parts.slice(k);
        }
        if (v === '-C' || v === '--chdir' || v.startsWith('--chdir=')) {
          // env -C DIR runs the command in DIR: relative paths in it are relative to DIR
          const dw = v.startsWith('--chdir=') ? litWord(v.slice(8), 0) : args[i + 1];
          chdir = dw ? chdirOf(dw, chdir === undefined ? st : new State(chdir, st.vars), cx) : null;
          i += v.startsWith('--chdir=') ? 1 : 2;
          continue;
        }
        if (v === '-u' || v === '-P' || v === '--unset') {
          if (v !== '-P' && args[i + 1] && args[i + 1].static) setOverlay(cx, args[i + 1].value, null); // unset: unknown inside
          i += 2;
          continue;
        }
        if (v.length > 1 && v[0] === '-') {
          i++;
          continue;
        }
        if (/^[A-Za-z_]\w*=/.test(v)) {
          const eq = v.indexOf('=');
          envAssignCheck(v.slice(0, eq), litWord(v.slice(eq + 1), 1), st, cx);
          setOverlay(cx, v.slice(0, eq), v.slice(eq + 1));
          i++;
          continue;
        }
        break;
      }
      if (i >= args.length) {
        if (fx.envOk) return null; // env | grep -c NAME: only a count comes out
        block('secret', 'env with no command prints the whole environment, which holds secrets. To check that a variable is set, use [ -n "${NAME:-}" ] or, for GitHub login, gh auth status.');
      }
      if (chdir !== undefined) {
        const c = st.clone();
        c.cwd = chdir;
        runCommand(args.slice(i), c, cx, info, fx);
        return null;
      }
      return args.slice(i);
    }
    case 'command': {
      let i = 0;
      for (; i < args.length; i++) {
        const v = args[i].static ? args[i].value : null;
        if (v === '-v' || v === '-V') return null; // a lookup
        if (v === '--' || v === '-p') continue;
        if (v !== null && v.length > 1 && v[0] === '-') continue;
        break;
      }
      return args.slice(i);
    }
    case 'builtin':
      return args;
    case 'exec':
      return args.slice(skipOpts(args, new Set(['-a'])));
    case 'nice':
      return args.slice(skipOpts(args, new Set(['-n'])));
    case 'nohup':
    case 'unbuffer':
    case 'chronic':
    case 'time':
      return args.slice(skipOpts(args));
    case 'caffeinate':
      return args.slice(skipOpts(args, new Set(['-t', '-w'])));
    case 'stdbuf':
      return args.slice(skipOpts(args, new Set(['-i', '-o', '-e'])));
    case 'ionice':
      return args.slice(skipOpts(args, new Set(['-c', '-n', '-p', '-P'])));
    case 'taskpolicy':
      return args.slice(skipOpts(args, new Set(['-c', '-d', '-g', '-p', '-a'])));
    case 'arch':
      return args.slice(skipOpts(args, new Set(['-arch'])));
    case 'timeout': {
      const i = skipOpts(args, new Set(['-s', '-k', '--signal', '--kill-after']));
      return args.slice(Math.min(i + 1, args.length)); // skip the duration
    }
    case 'script': {
      const i = skipOpts(args, new Set(['-t']));
      if (args[i]) writeWordCheck(args[i], st, cx);
      return args.slice(Math.min(i + 1, args.length));
    }
    case 'flock': {
      const i = skipOpts(args, new Set(['-w', '-E', '--timeout', '--conflict-exit-code']));
      const rest = args.slice(Math.min(i + 1, args.length));
      if (rest[0] && rest[0].static && rest[0].value === '-c') {
        const s = rest[1];
        if (!s || !s.static) block('dynamic-command', 'The string given to flock -c is not a literal.');
        checkShellString(s.value, st, cx);
        return null;
      }
      return rest;
    }
    case 'npx':
    case 'bunx':
      return peelNpxLike(args, st, cx);
    case 'pnpm':
    case 'npm':
    case 'yarn':
    case 'bun': {
      const sub = pmSub(name, args);
      if (!sub || sub.value === null) return undefined;
      const v = sub.value;
      const isExec =
        (name === 'pnpm' && (v === 'exec' || v === 'dlx' || v === 'x')) ||
        (name === 'npm' && (v === 'exec' || v === 'x')) ||
        (name === 'yarn' && (v === 'dlx' || v === 'exec')) ||
        (name === 'bun' && v === 'x');
      if (!isExec) return undefined;
      // pnpm -C DIR / --dir DIR, npm --prefix DIR, yarn --cwd DIR: the command runs in DIR
      const dir = pmDirOption(name, args.slice(0, sub.idx));
      if (dir !== undefined) {
        const c = st.clone();
        c.cwd = dir === null ? null : chdirOf(dir, st, cx);
        const run = peelNpxLike(args.slice(sub.idx + 1), c, cx);
        if (run) runCommand(run, c, cx, info, fx);
        return null;
      }
      return peelNpxLike(args.slice(sub.idx + 1), st, cx);
    }
    case 'heavy.sh':
      return args;
    case 'xargs': {
      const i = skipOpts(args, XARGS_ARG);
      argFileCheck(args.slice(0, i), st, cx); // -a FILE reads the argument list from FILE
      fx.fromXargs = true; // the arguments come from stdin: the targets are unknown
      fx.repl = xargsRepl(args.slice(0, i));
      return args.slice(i);
    }
    case 'setsid':
    case 'corepack':
    case 'shx':
      return args.slice(skipOpts(args));
    case 'nocorrect':
    case 'noglob':
      return args; // zsh precommand modifiers
    case 'repeat':
      return args.slice(1); // zsh: repeat COUNT command
    case 'xcrun': {
      const i = skipOpts(args, new Set(['-sdk', '--sdk', '-toolchain', '--toolchain']));
      if (args.slice(0, i).some((w) => w.static && /^(?:--find|-f|--show-sdk-.*|--show-toolchain-path|--version)$/.test(w.value))) return null; // a lookup
      return args.slice(i);
    }
    case 'sandbox-exec':
      return args.slice(skipOpts(args, new Set(['-f', '-n', '-p', '-D'])));
    case 'screen': {
      // options that take a value may end a cluster: screen -dmS NAME cmd
      let i = 0;
      while (i < args.length && args[i].static && args[i].value.length > 1 && args[i].value[0] === '-') {
        const v = args[i].value;
        if (v === '--') {
          i++;
          break;
        }
        i += v[1] !== '-' && 'StcpehL'.includes(v[v.length - 1]) ? 2 : 1;
      }
      return args.slice(Math.min(i, args.length));
    }
    case 'entr': {
      // entr [-r -p -c -d -z] utility [args]; -s runs one shell string
      const i = skipOpts(args);
      if (args.slice(0, i).some((w) => w.static && /^-[A-Za-z]*s/.test(w.value))) {
        const s = args[i];
        if (s && !s.static) block('dynamic-command', 'The string given to entr -s is not a literal.');
        if (s) checkShellString(s.value, st, cx);
        return null;
      }
      return args.slice(i);
    }
    case 'nvm': {
      if (!(args[0] && args[0].static && args[0].value === 'exec')) return undefined;
      let rest = args.slice(1);
      rest = rest.slice(skipOpts(rest));
      if (rest[0] && rest[0].static && /^(?:v?\d[\w.]*|node|iojs|lts\/?\S*|default|system|stable|current)$/.test(rest[0].value)) rest = rest.slice(1);
      return rest;
    }
    case 'ssh': {
      // -o ProxyCommand=CMD and -o LocalCommand=CMD (also -oProxyCommand=CMD) make ssh run CMD on this machine
      for (let k = 0; k < args.length; k++) {
        const a = args[k];
        let ov = null;
        if (a.static && a.value === '-o') {
          if (args[k + 1] && !args[k + 1].static) block('dynamic-command', 'An ssh -o option is not a literal, so the guard cannot check it for ProxyCommand or LocalCommand.');
          ov = args[k + 1] ? args[k + 1].value : null;
        } else if (a.static && /^-o./.test(a.value)) ov = a.value.slice(2);
        const om = ov === null ? null : /^\s*(proxycommand|localcommand)\s*[=\s]\s*([\s\S]*)$/i.exec(ov);
        if (om && om[2].trim() !== '' && om[2].trim().toLowerCase() !== 'none') checkShellString(om[2], st, cx);
      }
      const i = skipOpts(args, new Set(['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w']));
      const remote = args.slice(i + 1); // args[i] is the host; the rest is a command line for the other machine
      // data piped into ssh that starts a shell or an interpreter on the other end (curl ... | ssh localhost sh) runs that data
      if ((info.pipeIn || info.hereIn) && (remote.length === 0 || !remote[0].static || SHELLS.has(normName(remote[0].value)) || ALT_SHELLS.has(normName(remote[0].value)) || interpFamily(normName(remote[0].value)) || ['eval', 'source', '.', 'exec', 'env', 'xargs'].includes(normName(remote[0].value)))) {
        block('pipe-to-shell', 'Data piped into ssh would run in a shell on the other machine, and the guard cannot check it. Save the script to a file, read it, then run it.');
      }
      if (remote.length === 0) return null;
      if (!remote.every((w) => w.static)) block('dynamic-command', 'The command given to ssh is not a literal, so the guard cannot check it. Write the command out.');
      checkShellString(remote.map((w) => w.value).join(' '), st, cx);
      return null;
    }
    case 'tmux': {
      const k = skipOpts(args, new Set(['-c', '-f', '-L', '-S', '-T']));
      const sub = args[k];
      const SHELL_SUBS = new Set(['new-session', 'new', 'new-window', 'neww', 'split-window', 'splitw', 'run-shell', 'run', 'respawn-pane', 'respawnp', 'respawn-window', 'respawnw', 'if-shell', 'if', 'pipe-pane', 'pipep', 'send-keys', 'send']);
      if (!sub || !sub.static || !SHELL_SUBS.has(sub.value)) return undefined;
      for (const w of args.slice(k + 1)) {
        if (w.static && w.value.length > 1 && w.value[0] === '-') continue;
        if (!w.static) block('dynamic-command', 'A tmux command string is not a literal, so the guard cannot check it. Write the command out.');
        checkShellString(w.value, st, cx);
      }
      return null;
    }
    case 'parallel': {
      const i = skipOpts(args, PARALLEL_ARG);
      argFileCheck(args.slice(0, i), st, cx);
      fx.fromXargs = true;
      fx.repl = '{}';
      let rest = args.slice(i);
      const cut = rest.findIndex((w) => w.static && (w.value === ':::' || w.value === '::::'));
      const items = cut >= 0 && rest[cut].value === ':::' ? rest.slice(cut + 1) : null;
      if (cut >= 0) rest = rest.slice(0, cut);
      // a single quoted template ('rm -rf {}') is run through a shell, with {} replaced by each item
      if (rest.length === 1 && rest[0].static && /\s/.test(rest[0].value)) {
        const tpl = rest[0].value;
        const sub = (it) => (/\{[^}]*\}/.test(tpl) ? tpl.replace(/\{[^}]*\}/g, () => it) : `${tpl} ${it}`);
        if (items && items.length && items.every((w) => w.static)) {
          for (const w of items) checkShellString(sub(w.value), st, cx);
        } else checkShellString(sub('${__XARGS}'), st, cx);
        return null;
      }
      return rest;
    }
    case 'watch': {
      const i = skipOpts(args, new Set(['-n', '--interval']));
      const rest = args.slice(i);
      if (rest.length === 0) return null;
      if (!rest.every((w) => w.static)) block('dynamic-command', 'The command given to watch is not a literal.');
      checkShellString(rest.map((w) => w.value).join(' '), st, cx);
      return null;
    }
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------- unknown wrappers

// Command names the guard has a rule for. A command that is not here and not in DATA_CMDS may be a wrapper that runs the
// command given in its arguments (mise exec, direnv exec, uv run, somewrapper ...): see unknownRunner.
const HANDLED = new Set([
  'git', 'gh', 'pnpm', 'npm', 'yarn', 'bun', 'open', 'kill', 'pkill', 'killall', 'eval', 'source', '.', 'trap', 'alias', 'export',
  'declare', 'typeset', 'local', 'readonly', 'integer', 'let', 'unset', 'printf', 'test', '[', '[[', 'read', 'mapfile', 'readarray',
  'getopts', 'mkdir', 'mktemp', 'split', 'csplit', 'cd', 'pushd', 'popd', 'rm', 'unlink', 'rimraf', 'trash', 'rmdir', 'del', 'del-cli', 'trash-cli', 'shred', 'srm',
  'truncate', 'tar', 'zip', 'unzip', 'sed', 'curl', 'wget', 'mv', 'cp', 'install', 'ditto', 'ln', 'rsync', 'tee', 'sponge', 'chmod',
  'chown', 'chgrp', 'chflags', 'find', 'gfind', 'expect', 'docker', 'podman', 'nerdctl', 'sqlite3', 'vim', 'vi', 'nvim', 'view', 'ex', 'ed',
  'fd', 'gdb', 'lldb', 'lldb-mi', 'm4', 'gm4', 'serve', 'http-server', 'live-server', 'sirv', 'sirv-cli', 'servor', 'browser-sync', 'static-server', 'patch', 'sort', 'screencapture', 'fuser', 'gpg', 'gpg2', 'aws', 'gcloud', 'kubectl',
]);
// Programs whose arguments are plain data or text (or that the guard has no reason to treat as a wrapper).
const DATA_CMDS = new Set([
  'echo', 'cat', 'ls', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'ugrep', 'zgrep', 'head', 'tail', 'wc', 'uniq', 'cut', 'tr', 'diff', 'cmp',
  'comm', 'jq', 'yq', 'stat', 'file', 'du', 'df', 'less', 'more', 'man', 'which', 'type', 'whereis', 'whatis', 'apropos', 'help', 'info',
  'tldr', 'touch', 'basename', 'dirname', 'realpath', 'readlink', 'pwd', 'date', 'sleep', 'true', 'false', 'printenv', 'id', 'whoami',
  'uname', 'hostname', 'ps', 'lsof', 'pgrep', 'pidof', 'seq', 'expr', 'wait', 'jobs', 'fg', 'bg', 'exit', 'return', 'break', 'continue', 'shift',
  'cargo', 'brew', 'pip', 'pip3', 'gem', 'apt', 'apt-get', 'port', 'go', 'rustup', 'nvm', 'say', 'pbcopy', 'pbpaste',
  'base64', 'xxd', 'od', 'hexdump', 'strings', 'nl', 'rev', 'paste', 'column', 'fold', 'fmt', 'md5', 'md5sum', 'shasum', 'sha256sum', 'openssl',
  'ping', 'dig', 'nslookup', 'host', 'whois', 'nc', 'ssh-keygen', 'ssh-add', 'git-lfs', 'tsc', 'eslint', 'prettier', 'vitest', 'jest',
  'playwright', 'make', 'cmake', 'ninja', 'xcodebuild', 'swiftc', 'clang', 'gcc', 'cc', 'codesign', 'plutil', 'lipo', 'otool', 'nm', 'file',
]);
// Commands that carry rules of their own: a wrapper may hand its arguments to one of them.
const RUNNABLE = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'tcsh', 'csh', 'rm', 'unlink', 'rimraf', 'rmdir', 'trash', 'shred', 'srm', 'truncate',
  'kill', 'pkill', 'killall', 'git', 'gh', 'dd', 'diskutil', 'launchctl', 'find', 'xargs', 'eval', 'mv', 'cp', 'tar', 'chmod', 'chown',
  'curl', 'wget', 'npm', 'pnpm', 'yarn', 'bun', 'node', 'python', 'python3', 'perl', 'ruby', 'php', 'osascript', 'env', 'sudo', 'su',
  'doas', 'open', 'security', 'defaults', 'crontab', 'tee', 'fuser', 'sqlite3', 'vim', 'vi', 'nvim', 'ex', 'ed', 'deno', 'lua', 'awk', 'gawk',
  'ipython', 'ipython3', 'irb', 'pry', 'rscript', 'julia', 'emacs', 'tclsh', 'groovy',
]);

const plainWord = (w) => w.static && w.value.length > 0 && !/\s/.test(w.value);

/**
 * A command the guard does not know may be a wrapper that runs the command in its arguments ("mise exec -- rm -rf x",
 * "direnv exec . sh -c '...'", "somewrapper rm -rf x"). Two checks: (1) a word in command position (after a few plain
 * words and options) that names a command with rules is run through the rules with the rest of the line as its
 * arguments; (2) a string argument that reads like a command line (starts with such a command or with cd) is checked as one.
 */
function unknownRunner(name, args, st, cx, info, fx) {
  if (HANDLED.has(name) || DATA_CMDS.has(name) || SHELLS.has(name) || ALT_SHELLS.has(name) || PRIV.has(name) || ALWAYS_SYSTEM.has(name) || interpFamily(name)) return;
  runFirstRunnable(args, st, cx, info, fx);
  stringCommands(args, st, cx);
}

/** The first word in command position (after a few plain words and options) that names a command with rules: run the rest of the line as that command. */
function runFirstRunnable(args, st, cx, info, fx) {
  for (let i = 0; i < args.length && i < 8; i++) {
    const w = args[i];
    if (!plainWord(w)) return;
    if (w.value[0] !== '-' && RUNNABLE.has(normName(w.value))) {
      runCommand(args.slice(i), st, cx, info, fx);
      return;
    }
  }
}

/** open APP --args CMD...: the words after the marker are handed to the program, which may run them. */
function runFirstRunnableAfter(args, marker, st, cx, info, fx) {
  const k = args.findIndex((w) => w.static && w.value === marker);
  if (k >= 0) runFirstRunnable(args.slice(k + 1), st, cx, info, fx);
}

/** String arguments that read like a command line (they start with a command that has rules, or with cd) are checked as one. */
function stringCommands(args, st, cx) {
  for (const w of args) {
    if (!w.static || w.value.length < 5 || !/[\s;&|]/.test(w.value)) continue;
    const toks = w.value.trim().split(/\s+/);
    const first = normName(toks[0]);
    if (toks.length < 2 || !(RUNNABLE.has(first) || first === 'cd' || first === 'pushd')) continue;
    try {
      checkShellString(w.value, st, cx);
    } catch (e) {
      if (e instanceof Block && e.rule === 'dynamic-command' && /command name "[^"/]*" contains brace expansion or a glob/.test(e.reason)) continue; // a search pattern such as "open file|b.*c" (a bare glob word names no program)
      if (!(e instanceof ParseError)) throw e; // text that is not a command line at all
    }
  }
}

// ---------------------------------------------------------------- the rules for one command

const PRIV = new Set(['sudo', 'su', 'doas', 'pkexec', 'sudoedit', 'visudo', 'run0']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'tcsh', 'csh']);
// Shells with another syntax (PowerShell, Nushell, xonsh, elvish ...): their command strings cannot be parsed like sh, so a command string blocks and code from stdin blocks.
const ALT_SHELLS = new Set(['pwsh', 'powershell', 'pwsh-preview', 'nu', 'nushell', 'xonsh', 'elvish', 'osh', 'oil', 'ysh', 'rc', 'es', 'mksh', 'yash', 'posh']);
const SECRET_SKIP = new Set(['ls', 'stat', 'test', '[', '[[', 'du', 'file', 'wc', 'basename', 'dirname', 'realpath', 'readlink', 'mkdir']);
const ALWAYS_SYSTEM = new Set([
  'dd', 'diskutil', 'fdisk', 'gpt', 'asr', 'bless', 'nvram', 'csrutil', 'systemsetup', 'pmset', 'sysadminctl',
  'fdesetup', 'kextload', 'kextunload', 'kmutil', 'profiles', 'shutdown', 'reboot', 'halt', 'launchctl', 'at', 'batch', 'dseditgroup',
]);

const PORT_NOT_FLAG = new Set(['ps', 'pgrep', 'pidof', 'lsof', 'kill', 'grep', 'egrep', 'fgrep', 'rg', 'top', 'wait', 'sample', 'vmmap', 'gdb', 'lldb', 'pkill', 'killall', 'strace', 'dtruss', 'sort', 'cut', 'chmod', 'mkdir', 'cp', 'mv', 'ln', 'install', 'which', 'type']);

/** R10-13: container clean-up commands remove things that belong to other projects and sessions (volumes hold databases). */
function containerCleanup(name, args) {
  const words = args.filter((w) => w.static).map((w) => w.value);
  const nonOpt = words.filter((v) => v[0] !== '-');
  const has = (...v) => v.some((x) => nonOpt.includes(x));
  const why = (what) => block('destructive-tool', `${name} ${what} removes containers, images or volumes that belong to other projects and sessions (a volume can hold a database). Remove one named container or image with its own name.`);
  if (has('prune')) why('prune');
  if (nonOpt[0] === 'volume' && has('rm', 'remove')) why('volume rm');
  if (has('down') && words.some((v) => v === '-v' || v === '--volumes' || /^-[A-Za-z]*v[A-Za-z]*$/.test(v))) why('compose down -v');
  if (has('rm', 'rmi', 'kill', 'stop', 'restart') || nonOpt[0] === 'container' || nonOpt[0] === 'image') {
    // docker rm -f $(docker ps -aq): everything that exists, found at run time
    for (const w of args) {
      if (!w.static && /\b(?:ps|images|container\s+ls|image\s+ls)\b[^)]*(?:-\w*q|-a\b)/.test(w.raw)) why('rm / stop / kill on a list built from docker ps or docker images');
    }
  }
}

/** [project] port 4000 is the owner's running app: do not start a server on it and do not send it requests. */
// A URL (or host:port) that names the owner's app: localhost, 127.x, 0, [::1] on port 4000 (any case, leading zeros).
const OWNER_URL = /(?:^|[/@=\s,'"])(?:localhost\.?|127(?:\.\d+){1,3}|0\.0\.0\.0|0|\[::1?\]|::1):0*4000(?:[/?#\s'",]|$)/i;
const CONTAINER_TOOLS = /^(?:docker|podman|nerdctl|docker-compose)$/;
// commands that only print or search their arguments: the words are text, not a port to use
const PORT_TEXT_ONLY = new Set(['git', 'gh', 'tee', 'touch', 'wc', 'diff', 'sed', 'awk', 'jq', 'head', 'tail', 'less', 'more', 'open']);

function ownerPortCheck(name, args, cx, st) {
  if (!cx.env.scopeProject) return;
  const why = "port 4000 belongs to the owner's running app. Use another port (for example 4100 or a random free one) and never call that port.";
  const textOnly = PORT_NOT_FLAG.has(name) || PORT_TEXT_ONLY.has(name) || (ECHO_LIKE.has(name) && !/^(?:curl|wget|http|https|xh|httpie|nc|ncat|telnet|socat)$/.test(name));
  let httpServer = false;
  const strOf = (w) => (w.static ? w.value : st ? wordString(w, st, cx.env) : null); // R10-17: a variable that holds 4000 counts
  for (let k = 0; k < args.length; k++) {
    const v = strOf(args[k]);
    if (typeof v !== 'string') continue;
    const nx = args[k + 1] ? strOf(args[k + 1]) : null;
    if (/^--(?:port|server-port|dev-port|http-port|listen)(?:=|$)/.test(v) && /^0*4000$/.test(((v.includes('=') ? v.slice(v.indexOf('=') + 1) : nx) || '').replace(/^.*:/, ''))) block('owner-port', `--port 4000: ${why}`);
    if (!PORT_NOT_FLAG.has(name)) {
      if (/^-p0*4000(?::|$)/.test(v)) block('owner-port', `-p 4000: ${why}`);
      if (v === '-p' && typeof nx === 'string') {
        // docker -p HOST:CONTAINER (or IP:HOST:CONTAINER): only the host side is a port on this machine
        const parts = nx.split(':');
        const hostPorts = CONTAINER_TOOLS.test(name) ? [parts.length >= 3 ? parts[1] : parts[0]] : [parts[0], parts.length === 2 ? parts[1] : ''];
        if (hostPorts.some((x) => /^0*4000$/.test(x))) block('owner-port', `-p 4000: ${why}`);
      }
      // a listen option: serve -l 4000, npx serve -l tcp://0.0.0.0:4000, nc -l 4000, php -S localhost:4000
      if ((v === '-l' || v === '-L' || v === '-S' || v === '--listen') && typeof nx === 'string' && /(?:^|[:/])0*4000$/.test(nx)) block('owner-port', `${v} 4000: ${why}`);
    }
    if (!textOnly && /^(?:PORT|VITE_PORT|SERVER_PORT|DEV_PORT|HTTP_PORT|API_PORT|APP_PORT)=0*4000$/.test(v)) block('owner-port', `${v}: ${why}`);
    // a URL that names the app, in a command that is not only printing or searching text (curl, playwright --base-url=..., node -e fetch)
    if (!textOnly && OWNER_URL.test(v)) block('owner-port', `${name} aimed at localhost:4000: ${why}`);
    if (/^(?:nc|ncat|telnet|socat)$/.test(name) && /^(?:localhost|127(?:\.\d+){1,3}|::1|0\.0\.0\.0|0)$/i.test(v) && typeof nx === 'string' && /^0*4000$/.test(nx)) block('owner-port', `${name} to port 4000: ${why}`);
    // python -m http.server 4000, python -m SimpleHTTPServer 4000
    if (v === 'http.server' || v === 'SimpleHTTPServer') httpServer = true;
    else if (httpServer && /^0*4000$/.test(v)) block('owner-port', `http.server 4000: ${why}`);
    // npx kill-port 4000, fkill :4000: stops whatever listens there
    if ((name === 'kill-port' || name === 'fkill') && /^:?0*4000$/.test(v)) block('kill-by-name', "Port 4000 is the owner's app. Never kill what listens there; kill only a PID you started yourself.");
  }
}

function dispatch(name, args, st, cx, info, fx) {
  const env = cx.env;
  if (PRIV.has(name)) {
    block('privilege', `${name} is never allowed (privileged commands). Ask the owner to run it themselves.`);
  }
  systemTools(name, args);
  // zsh print -P (and print -z, which loads the line editor) expands prompt escapes: $( ) in the text, or in a variable's value, runs
  if ((name === 'print' || name === 'echo') && args.some((w) => w.static && /^-[A-Za-z]*[Pz]/.test(w.value))) {
    for (const w of args) {
      if (w.static) embeddedSubs(w.value, st, cx);
      else for (const p of w.parts) if (p.k === 'var' && p.name) evalVar(p.name, st, cx);
    }
  }
  ownerPortCheck(name, args, cx, st);
  if (cx.homeChanged && !/^(?:echo|printf|true|false|:|cd|pwd|test|\[|\[\[|cat|ls|head|tail|wc|sort|uniq|grep|egrep|fgrep|rm|mkdir|rmdir|touch|cp|mv|chmod|date|sleep|basename|dirname|kill|tr|cut|diff|stat|file|readlink|realpath|export|unset|set|read|exit|return|wait|local|declare|typeset|readonly|let|source|\.|eval|trap|type|which|command|builtin|hash|alias|unalias|shift|break|continue|ln|du|df|tee|xargs|find|sed|awk|jq|mktemp|id|whoami|uname|hostname)$/.test(name)) {
    block('dynamic-command', `HOME was changed earlier in this command, so ${name} would read its config and startup files from another folder (which can run a program). Do not set HOME.`);
  }
  // credential helper programs run directly (git-credential-osxkeychain get, docker-credential-desktop get) print the stored token
  if (/^(?:git|docker|gh)-credential(?:-[\w.-]+)?$/.test(name)) block('secret', `${name} reads and writes stored passwords and tokens. Do not run it.`);

  // npx @changesets/cli publish, bunx @changesets/cli publish: the runner starts changesets under another name
  if (args.some((w) => w.static && /^@changesets\/cli(?:@\S*)?$/.test(w.value)) && args.some((w) => w.static && w.value === 'publish')) {
    block('publish', `changeset publish through ${name} publishes packages, which is owner-only.`);
  }
  // node /path/to/npm-cli.js publish: the package manager is started through node, so its rules apply to the words after the script
  if (name === 'node' || name === 'nodejs') {
    const si = args.findIndex((w) => w.static && w.value[0] !== '-');
    const m = si >= 0 ? /(?:^|\/)(npm-cli|npx-cli|pnpm|pnpm\.c?js|yarn|yarn\.js|yarn\.cjs|bun)(?:\.c?js)?$/.exec(args[si].value) : null;
    if (m) pmCheck(m[1].startsWith('pnpm') ? 'pnpm' : m[1].startsWith('yarn') ? 'yarn' : m[1] === 'bun' ? 'bun' : 'npm', args.slice(si + 1), cx);
  }
  // rules that must see the original arguments
  let gitInfo = null;
  switch (name) {
    case 'git':
      gitInfo = gitCheck(args, st, cx);
      break;
    case 'gh':
      ghCheck(args, cx);
      break;
    case 'pnpm':
    case 'npm':
    case 'yarn':
    case 'bun': {
      pmCheck(name, args, cx);
      for (let k = 0; k < args.length; k++) {
        const a = args[k];
        if (!a.static || !/^--(?:config\.)?script-shell(?:=|$)/.test(a.value)) continue;
        const val = a.value.includes('=') ? a.value.slice(a.value.indexOf('=') + 1) : args[k + 1] && args[k + 1].static ? args[k + 1].value : null;
        if (val === null || !STD_SHELL.test(val)) block('dynamic-command', `${name} --script-shell makes every package script run through another program, which the guard cannot check. Leave it out, or use /bin/sh or /bin/bash.`);
      }
      // "yarn run sh -c ...", "bun run rm ...", "yarn workspaces foreach exec rm ...": the binary after the subcommand runs
      const ps = pmSub(name, args);
      if (ps && ps.value !== null && /^(?:run|run-script|workspace|workspaces|foreach|recursive|exec)$/.test(ps.value)) runFirstRunnable(args.slice(ps.idx + 1), st, cx, info, fx);
      // yarn and pnpm run a program of the project by name: "yarn node -e CODE" runs node with that code
      else if ((name === 'yarn' || name === 'pnpm') && ps && ps.value !== null && RUNNABLE.has(normName(ps.value)) && !/^(?:yarn|pnpm|npm|bun)$/.test(normName(ps.value))) runCommand(args.slice(ps.idx), st, cx, info, fx);
      break;
    }
    case 'ssh-agent':
      sweepScripts(args, st, cx); // ssh-agent PROGRAM runs the program
      break;
    case 'changeset':
      if (args.some((w) => w.static && w.value === 'publish')) block('publish', 'changeset publish publishes packages, which is owner-only.');
      break;
    case 'virtualenv':
      if (args.some((w) => w.static && w.value === '--clear')) checkDeleteTargets(args.filter((w) => !(w.static && w.value[0] === '-')), true, st, cx, fx);
      break;
    case 'open':
      sweepScripts(args, st, cx); // Terminal runs a .command or shell script it is asked to open
      openCheck(args, st, cx, fx);
      runFirstRunnableAfter(args, '--args', st, cx, info, fx);
      break;
    case 'kill':
      killCheck(args, st, cx, fx);
      break;
    case 'pkill':
    case 'killall':
      if (env.scopeProject) block('kill-by-name', `${name} is not allowed here. Kill only by PID: find the PID you started and run kill <pid>.`);
      break;
    default:
      break;
  }
  const gitSub = gitInfo ? gitInfo.sub : null;
  envLeak(name, args, info, st);
  if (!SECRET_SKIP.has(name) && !(name === 'git' && (gitSub === 'check-ignore' || gitSub === 'ls-files'))) {
    for (const w of args) secretArg(w, st, cx);
  } else {
    // the listing tools only print names, except when they read a LIST FILE: file -f LIST, du/wc --files0-from=LIST
    // print the lines of the list (as "cannot open 'line'"), so the list file is read
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (!a.static) continue;
      const v = a.value;
      let target = null;
      if ((name === 'file' && (v === '--files-from' || v === '--magic-file' || /^-[A-Za-z]*[fm]$/.test(v))) || ((name === 'du' || name === 'wc') && v === '--files0-from')) target = args[k + 1];
      else if (name === 'file' && /^-[A-Za-z]*[fm]./.test(v) && !v.startsWith('--')) target = litWord(v.slice(v.search(/[fm]/) + 1), 0);
      else if ((name === 'du' || name === 'wc') && v.startsWith('--files0-from=')) target = litWord(v.slice(14), 0);
      else if (name === 'file' && v.startsWith('--files-from=')) target = litWord(v.slice(13), 0);
      if (target) secretArg(target, st, cx);
    }
  }
  recursiveSecretCheck(name, args, st, cx);
  if (name === 'git' && gitInfo) gitWrites(gitInfo, st, cx, fx);

  if (SHELLS.has(name)) {
    shellCommand(name, args, st, cx, info, fx);
    return;
  }
  if (ALT_SHELLS.has(name)) {
    altShellCommand(name, args, info);
    return;
  }
  if (name === 'make' || name === 'gmake') makeCommand(name, args, st, cx);
  const family = interpFamily(name);
  if (family) {
    interpCommand(name, family, args, st, cx, info, fx);
    return;
  }
  moreWriters(name, args, st, cx, info, fx);
  switch (name) {
    case 'eval': {
      if (!args.every((w) => w.static)) block('dynamic-command', 'eval is given something that is not a literal string, so the guard cannot tell what runs. Do not use eval with expansions.');
      checkShellString(args.map((w) => w.value).join(' '), st, cx, true);
      break;
    }
    case 'source':
    case '.': {
      const si = args.length && args[0].static && args[0].value === '--' ? 1 : 0; // source -- FILE
      const f = args[si];
      if (!f) break;
      sweepScripts(args.slice(si), st, cx);
      if (f.parts.some((p) => p.k === 'sub' && p.kind.startsWith('proc')) || (f.static && (f.value === '/dev/stdin' || f.value.startsWith('/dev/fd/')))) {
        block('shell-from-stdin', 'Sourcing a process substitution or stdin runs code the guard cannot see. Write the script to a file first.');
      }
      scriptFileCheck(f, st, cx, 'shell', true);
      st.cwd = null; // the sourced file runs in this shell and may cd anywhere
      // the sourced file may set any variable
      for (const k of [...st.vars.keys()]) st.vars.set(k, { v: null });
      break;
    }
    case 'trap': {
      const { operands } = splitArgs(args);
      const act = operands[0];
      if (!act) break;
      if (!act.static) block('dynamic-command', 'The trap action is not a literal string.');
      if (act.value !== '' && act.value !== '-') {
        checkShellString(act.value, st, cx);
        // a trap runs later (EXIT, a signal, DEBUG before every command, ERR after a failure), in the shell's folder of that
        // moment, not of this line: the action is checked once more at the end of the command with the final folder and
        // variables, and an action that holds a cd makes the folder unknown from here on
        (cx.traps ||= []).push(act.value);
        if (/\b(?:cd|pushd|popd|chdir)\b|\bbuiltin\b|\beval\b|\bsource\b|(?:^|[\s;&|(])\.\s/.test(act.value)) st.cwd = null;
        // a DEBUG, ERR or RETURN trap runs between the commands of this line: every variable it assigns has no known value after it
        if (operands.slice(1).some((s) => s.static && /^(?:SIG)?(?:DEBUG|ERR|RETURN)$/i.test(s.value))) {
          // R10-15: the action may assign in ways the text does not show (eval "D=x", printf -v, read, a function it calls): no
          // variable has a known value from here on
          for (const m of act.value.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)\+?=/g)) st.vars.set(m[1], { v: null });
          cx.env.debugTrap = true;
          for (const k of [...st.vars.keys()]) st.vars.set(k, { v: null, secret: !!(st.vars.get(k) && st.vars.get(k).secret) });
        }
      }
      break;
    }
    case 'setopt':
    case 'set':
      // setopt autocd / AUTO_CD / set -o autocd: a lone folder name is a cd from then on
      if (args.some((w) => w.static && /^auto_?cd$/i.test(w.value.replace(/_/g, '')))) cx.autocd = true;
      break;
    case 'add-zsh-hook':
      cx.hookAll = true;
      break;
    case 'alias':
      for (const w of args) {
        if (!w.static) block('dynamic-command', 'An alias value is not a literal string.');
        const eq = w.value.indexOf('=');
        if (eq > 0) {
          checkShellString(w.value.slice(eq + 1), st, cx);
          cx.aliases.set(w.value.slice(0, eq), w.value.slice(eq + 1)); // remembered: a later use of the alias is checked as the full command
        }
      }
      break;
    case 'export':
    case 'declare':
    case 'typeset':
    case 'local':
    case 'readonly':
    case 'integer': {
      // declare -i NAME makes later assignments arithmetic (see applyAssigns); the value given right here is checked too
      if (name !== 'export' && args.some((w) => w.static && /^-[A-Za-z]*i/.test(w.value))) {
        for (const w of args) {
          if (!w.static || w.value[0] === '-') continue;
          const nm = /^[A-Za-z_]\w*/.exec(w.value);
          if (nm) cx.intVars.add(nm[0]);
          if (w.value.includes('=')) embeddedSubs(w.value.slice(w.value.indexOf('=') + 1), st, cx);
        }
      }
      const roDecl = name === 'readonly' || args.some((w) => w.static && /^-[A-Za-z]*r/.test(w.value));
      for (const w of args) {
        const p0 = w.parts[0];
        const m = p0 && p0.k === 'lit' && p0.q === 0 ? /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(p0.v) : null;
        if (!m) {
          // readonly NAME (no value) freezes the current value
          const bare = roDecl && w.static ? /^([A-Za-z_]\w*)$/.exec(w.value) : null;
          if (bare) st.vars.set(bare[1], { ...(st.vars.get(bare[1]) || { v: null }), ro: true });
          continue;
        }
        if (st.vars.get(m[1]) && st.vars.get(m[1]).ro) continue;
        const parts = [];
        const rest = p0.v.slice(m[0].length);
        if (rest !== '') parts.push({ k: 'lit', v: rest, q: 0 });
        parts.push(...w.parts.slice(1));
        const val = finishWord(parts, '');
        envAssignCheck(m[1], val, st, cx);
        st.vars.set(m[1], { v: wordString(val, st, env), secret: varNames(val).some((n) => secretVar(n, st)), ro: roDecl || undefined });
      }
      break;
    }
    case 'let':
      // let evaluates each argument as arithmetic: a[$(cmd)] runs cmd, quoted or not
      for (const w of args) if (w.static) embeddedSubs(w.value, st, cx);
      for (const w of args) {
        const m = w.static ? /^([A-Za-z_]\w*)\s*[-+*/%&|^<>]*=/.exec(w.value) : null;
        if (m) st.vars.set(m[1], { v: null });
      }
      break;
    case 'unset':
      // unset 'a[$(cmd)]' evaluates the subscript as arithmetic
      for (const w of args) if (w.static) embeddedSubs(w.value, st, cx);
      for (const w of args) if (w.static && /^[A-Za-z_]\w*/.test(w.value)) st.vars.set(/^[A-Za-z_]\w*/.exec(w.value)[0], { v: null });
      break;
    case 'printf': {
      // printf -v NAME sets a variable (and evaluates a subscript as arithmetic): its old value is gone
      const k = args.findIndex((w) => w.static && w.value === '-v');
      const vn = k >= 0 ? args[k + 1] : null;
      if (vn) {
        if (vn.static) {
          embeddedSubs(vn.value, st, cx);
          const m = /^[A-Za-z_]\w*/.exec(vn.value);
          if (m) st.vars.set(m[0], { v: null });
        } else block('dynamic-command', 'printf -v is given a variable name that is not a literal.');
      }
      break;
    }
    case 'test':
    case '[':
    case '[[':
      // test -v 'a[$(cmd)]' and [ x -eq y ] evaluate their operands as arithmetic in some shells
      if (args.some((w) => w.static && /^-(?:v|R|eq|ne|lt|gt|le|ge)$/.test(w.value))) for (const w of args) if (w.static) embeddedSubs(w.value, st, cx);
      break;
    case 'read':
    case 'mapfile':
    case 'readarray':
    case 'getopts': {
      const { optArgs, operands } = splitArgs(args, new Set(['-p', '-a', '-d', '-n', '-N', '-t', '-u', '-i', '-s', '-C', '-c', '-O']));
      // mapfile -C CMD runs CMD as a callback for every chunk of lines
      const cb = optArgs.get('-C');
      if (cb) {
        if (!cb.static) block('dynamic-command', `The callback given to ${name} -C is not a literal, so the guard cannot check it.`);
        checkShellString(cb.value, st, cx);
      }
      for (const w of operands) {
        const m = w.static ? /^([A-Za-z_]\w*)/.exec(w.value) : null;
        if (m) st.vars.set(m[1], { v: null });
      }
      st.vars.set('REPLY', { v: null });
      break;
    }
    case 'mkdir':
      for (const w of args) {
        if (w.static && w.value[0] === '-') continue;
        const vs = expandWordAll(w, st, env);
        if (vs) for (const v of vs) for (let p = v; p.length > 1; p = p.slice(0, p.lastIndexOf('/')) || '/') cx.made.add(lc(p));
      }
      // creating a folder is a write: not in the guard folder (subagents), not in the rest of HOME
      for (const w of splitArgs(args, new Set(['-m', '--mode', '-Z', '--context'])).operands) writeWordCheck(w, st, cx, fx);
      break;
    case 'touch':
    case 'gtouch':
      // touch creates or changes the named files (-r REF, -t STAMP and -d DATE take a value, not a file to write)
      for (const w of splitArgs(args, new Set(['-r', '-t', '-d', '-A', '--reference', '--date', '--time'])).operands) writeWordCheck(w, st, cx, fx);
      break;
    case 'mktemp':
    case 'gmktemp': {
      // mktemp TEMPLATE creates a file or folder at TEMPLATE (inside the -p DIR / --tmpdir=DIR when given)
      const { opts, optArgs, operands } = splitArgs(args, new Set(['-p', '--tmpdir', '--suffix']));
      const dir = optArgs.get('-p') || optArgs.get('--tmpdir');
      const longDir = opts.find((o) => o.startsWith('--tmpdir='));
      if (dir) writeWordCheck(dir, st, cx, fx);
      if (longDir) writeWordCheck(litWord(longDir.slice(9), 0), st, cx, fx);
      if (!dir && !longDir && !hasShort(opts, 't')) for (const w of operands) writeWordCheck(w, st, cx, fx);
      break;
    }
    case 'split':
    case 'gsplit':
    case 'csplit':
    case 'gcsplit': {
      // split INPUT PREFIX writes PREFIXaa, PREFIXab ...; csplit -f PREFIX; split --filter runs a command
      const { opts, optArgs, operands } = splitArgs(args, new Set(['-a', '-b', '-l', '-n', '-C', '-f', '-s', '--bytes', '--lines', '--suffix-length', '--prefix', '--filter']));
      const filter = opts.find((o) => o.startsWith('--filter='));
      if (filter) checkShellString(filter.slice(9), st, cx);
      if (optArgs.get('--filter') && optArgs.get('--filter').static) checkShellString(optArgs.get('--filter').value, st, cx);
      const pf = optArgs.get('-f') || optArgs.get('--prefix');
      if (pf) writeWordCheck(pf, st, cx, fx);
      else if (!name.endsWith('csplit')) writeWordCheck(operands[1] || litWord('x', 0), st, cx, fx); // default prefix: x
      break;
    }
    case 'cd':
    case 'pushd':
    case 'popd': {
      if (name === 'popd') {
        st.cwd = null;
        break;
      }
      const { operands } = splitArgs(args);
      if (operands.length === 0) {
        const hv = resolveVar({ name: 'HOME' }, st, env);
        st.cwd = name === 'cd' && !info.homePrefix && typeof hv === 'string' && hv.startsWith('/') ? canon(hv) : null;
        break;
      }
      const t = operands[0];
      // CDPATH: a relative name (not ./x or ../x) is looked up in the CDPATH folders first, so the new folder is unknown
      const cdp = st.vars.get('CDPATH');
      if (info.cdpathPrefix || (cdp && cdp.v !== '')) {
        if (!/^(?:\/|~|\.\.?(?:\/|$))/.test(t.static ? t.value : t.raw)) {
          // the first CDPATH folder that holds the name wins; an unknown or unusable CDPATH leaves the folder unknown
          let found = null;
          const cv = info.cdpathPrefix ? info.cdpathValue : cdp.v;
          if (typeof cv === 'string' && t.static && st.cwd) {
            for (const ent of cv.split(':')) {
              const base = ent === '' ? st.cwd : ent[0] === '/' ? ent : st.cwd + '/' + ent;
              const cand = canon(base + '/' + t.value);
              try {
                if (fs.statSync(cand).isDirectory()) {
                  found = canon(fs.realpathSync(cand));
                  break;
                }
              } catch {
                /* not here: try the next CDPATH folder */
              }
            }
          }
          st.cwd = found;
          break;
        }
      }
      if ((t.static && (t.value === '-' || (name === 'pushd' && /^[+-]\d+$/.test(t.value)))) || t.hasGlob) {
        st.cwd = null;
        break;
      }
      st.cwd = cdTarget(expandWord(t, st, env), cx, !!info.guarded);
      afterCd(st, cx);
      break;
    }

    // ---- deletion commands
    case 'rm':
    case 'unlink':
    case 'rimraf':
    case 'trash':
    case 'rmdir':
    case 'del':
    case 'del-cli':
    case 'trash-cli': {
      const { opts, operands } = splitArgs(args);
      const recursive =
        name === 'rimraf' || name === 'del' || name === 'del-cli' || name === 'trash-cli' ||
        hasShort(opts, name === 'rmdir' ? 'p' : 'rR') || opts.some((o) => o.length >= 3 && '--recursive'.startsWith(o));
      checkDeleteTargets(operands, recursive, st, cx, fx);
      break;
    }
    case 'shred':
    case 'srm':
      block('secure-delete', `${name} destroys files so they cannot be recovered. It is never allowed.`);
      break;
    case 'truncate': {
      const { operands } = splitArgs(args, new Set(['-s', '-r', '--size', '--reference']));
      checkDeleteTargets(operands, false, st, cx, fx);
      break;
    }
    case 'tar':
      tarCommand(args, st, cx, fx);
      break;
    case 'zip': {
      const { opts, optArgs, operands } = splitArgs(args, new Set(['-x', '-i', '-b', '-t', '-tt', '-P', '-O', '--output-file']));
      if (hasShort(opts, 'm') || hasLong(opts, '--move')) checkDeleteTargets(operands.slice(1), true, st, cx, fx);
      // the archive is a file the command writes (the first operand, or -O FILE)
      const zout = optArgs.get('-O') || optArgs.get('--output-file') || operands[0];
      if (zout && !(zout.static && zout.value === '-')) writeWordCheck(zout, st, cx, fx);
      break;
    }
    case 'unzip':
      unzipCommand(args, st, cx, fx);
      break;
    case 'sed':
      sedCommand(args, st, cx, fx);
      break;
    case 'curl':
    case 'wget':
      downloadWrites(name, args, st, cx, fx);
      break;

    // ---- moving, copying, linking
    case 'mv': {
      const { opts, optArgs, operands } = splitArgs(args, new Set(['-t', '--target-directory']));
      let dest = optArgs.get('-t') || optArgs.get('--target-directory') || null;
      const tl = opts.find((o) => o.startsWith('--target-directory='));
      if (!dest && tl) dest = litWord(tl.slice(19), 0);
      let srcs = operands;
      if (!dest && operands.length) {
        dest = operands[operands.length - 1];
        srcs = operands.slice(0, -1);
      }
      checkDeleteTargets(srcs, true, st, cx, fx); // mv removes its sources
      if (dest) writeWordCheck(dest, st, cx, fx);
      if (dest) childNameCheck(dest, srcs, false, st, cx, !!(optArgs.get('-t') || optArgs.get('--target-directory') || tl)); // mv X PROJECT/ puts X inside it
      break;
    }
    case 'cp':
    case 'install':
    case 'ditto':
    case 'ln':
    case 'rsync':
    case 'tee':
    case 'sponge':
      copyLike(name, args, st, cx, fx);
      break;
    case 'chmod':
    case 'chown':
    case 'chgrp':
    case 'chflags':
      permCommand(name, args, st, cx, fx);
      break;
    case 'find':
    case 'gfind':
      findCommand(args, st, cx, info);
      break;
    case 'rename':
    case 'prename':
    case 'file-rename': {
      // rename 's/x/y/' FILES moves every file it is given (the Perl rename and the util-linux rename): each is a moved (deleted) path
      const { opts, operands } = splitArgs(args, new Set(['-e', '-E', '--expr', '-s', '-S', '-X', '--stdin']));
      if (opts.some((o) => o === '-n' || o === '--dry-run' || o === '--nono' || /^-[A-Za-z]*n[A-Za-z]*$/.test(o))) break;
      const hasExpr = args.some((w) => w.static && /^(?:-e|-E|--expr)$/.test(w.value));
      const files = hasExpr ? operands : operands.slice(1);
      if (files.some((w) => w.static && w.value === '-')) block('dynamic-command', 'rename reads the file names to change from stdin, so the guard cannot check them. Name the files.');
      checkDeleteTargets(files, true, st, cx, fx);
      break;
    }
    case 'fd':
      fdCommand(args, st, cx, info);
      break;
    case 'cmake':
      cmakeCommand(args, st, cx, info, fx);
      break;
    case 'gdb':
    case 'lldb':
    case 'lldb-mi':
    case 'm4':
    case 'gm4':
      debuggerOrMacro(name, args, st, cx);
      break;
    case 'serve':
    case 'http-server':
    case 'live-server':
    case 'sirv':
    case 'sirv-cli':
    case 'servor':
    case 'browser-sync':
    case 'static-server':
      serveCommand(name, args, st, cx);
      break;
    case 'expect':
      expectCommand(args);
      break;
    case 'docker':
    case 'podman':
    case 'nerdctl':
    case 'docker-compose':
      containerCleanup(name, args);
      if (name !== 'docker-compose') containerMounts(args, st, cx);
      break;
    case 'simctl':
      // simctl erase all / delete all wipes every simulator, including ones other sessions are using
      if (args.some((w) => w.static && /^(?:erase|delete)$/.test(w.value)) && args.some((w) => w.static && w.value === 'all')) {
        block('destructive-tool', `simctl ${args[0].static ? args[0].value : ''} all wipes every iOS simulator, including the ones other sessions use. Erase one simulator by its UDID instead.`);
      }
      break;

    // ---- other writers and runners
    case 'uniq': {
      // uniq [OPTION] INPUT OUTPUT: the second operand is a file that is written
      const { operands } = splitArgs(args, new Set(['-f', '--skip-fields', '-s', '--skip-chars', '-w', '--check-chars']));
      if (operands.length >= 2 && !(operands[1].static && operands[1].value === '-')) writeWordCheck(operands[1], st, cx, fx);
      break;
    }
    case 'plistbuddy': {
      // PlistBuddy -c 'Set :a b' FILE edits FILE in place (Print only reads)
      const cmds = [];
      const gluedC = [];
      for (let k = 0; k < args.length; k++) {
        if (args[k].static && args[k].value === '-c' && args[k + 1]) cmds.push(args[k + 1]);
        else if (args[k].static && /^-c./.test(args[k].value)) {
          cmds.push(litWord(args[k].value.slice(2), 0)); // -c'Set :a b': the command is glued to the option
          gluedC.push(args[k]);
        } else if (!args[k].static && /^-c/.test(args[k].raw.replace(/^['"]/, ''))) cmds.push(args[k]);
      }
      const { operands: ops0 } = splitArgs(args, new Set(['-c']));
      const operands = ops0.filter((w) => !gluedC.includes(w) && !(w.static && /^-c./.test(w.value)));
      const writes = cmds.some((c) => !c.static || /^\s*(?:set|add|delete|import|merge|copy|clear|save|rename)\b/i.test(c.value));
      // with no -c the commands are read from stdin (a here-doc, a pipe, a file): they may write, so the file is a write target
      if (writes || (!cmds.length && (info.hereIn || info.pipeIn || (info.inFiles && info.inFiles.length)))) for (const w of operands) writeWordCheck(w, st, cx, fx);
      break;
    }
    case 'sort': {
      // sort -o FILE (or --output=FILE) writes FILE
      const { opts, optArgs } = splitArgs(args, new Set(['-o', '--output', '-T', '-t', '-k', '-S']));
      if (optArgs.get('-o')) writeWordCheck(optArgs.get('-o'), st, cx, fx);
      if (optArgs.get('--output')) writeWordCheck(optArgs.get('--output'), st, cx, fx);
      for (const o of opts) if (o.startsWith('--output=')) writeWordCheck(litWord(o.slice(9), 0), st, cx, fx);
      for (const o of opts) {
        const m = /^-([A-Za-z]*)o(.+)$/.exec(o); // -ofile, -uofile
        if (m && !/[tkTS]/.test(m[1])) writeWordCheck(litWord(m[2], 0), st, cx, fx);
      }
      break;
    }
    case 'patch': {
      // patch changes the files named on its command line or inside the diff: the file operand, -o OUT and the folder (-d DIR) are write targets
      const { optArgs, operands } = splitArgs(args, new Set(['-p', '-i', '-o', '-d', '-r', '-B', '-V', '-z', '-D', '--input', '--output', '--directory', '--reject-file']));
      for (const k of ['-o', '--output', '-r', '--reject-file', '-d', '--directory']) if (optArgs.get(k)) writeWordCheck(optArgs.get(k), st, cx, fx);
      for (const w of operands) writeWordCheck(w, st, cx, fx);
      if (!operands.length && !optArgs.get('-d') && !optArgs.get('--directory')) {
        // the file names come from the diff: they are relative to the current folder
        if (!st.cwd) block('write-outside-zone', 'patch takes its file names from the diff and the current folder is not known. Name the file: patch FILE < diff.');
        const r = writeVerdict(canon(st.cwd + '/x'), cx.env);
        if (r) block(r.rule, r.reason);
      }
      break;
    }
    case 'screencapture': {
      // every operand that is not an option is a file the picture is written to
      const { operands } = splitArgs(args, new Set(['-T', '-t', '-R', '-l', '-D', '-m']));
      for (const w of operands) writeWordCheck(w, st, cx, fx);
      break;
    }
    case 'sqlite3':
      sqliteCommand(args, st, cx, fx, info);
      break;
    case 'zmodload':
      // zsh/mapfile makes $mapfile[/path] read a whole file with no command naming it: a secret file would be read unseen
      if (args.some((w) => !w.static || /mapfile/i.test(w.value))) {
        block('secret', 'zmodload zsh/mapfile lets $mapfile[PATH] read any file (including secret files) without a command that names it. Read files with the Read tool or cat instead.');
      }
      break;
    case 'vim':
    case 'vi':
    case 'nvim':
    case 'view':
    case 'ex':
    case 'ed':
      editorCommand(name, args, st, cx, fx);
      break;
    case 'fuser':
      // fuser -k kills whatever uses a file or port (4000/tcp is the owner's app)
      if (args.some((w) => w.static && /^-[A-Za-z]*k/.test(w.value)) && env.scopeProject) {
        block('kill-by-name', 'fuser -k kills every process that uses a file or a port, which can hit the owner\'s app (port 4000). Kill only a PID you started yourself: kill <pid>.');
      }
      break;
    case 'op':
    case 'pass':
    case 'gopass':
    case 'lpass':
    case 'bw': {
      // password managers: their read commands print stored secrets (op read, pass show, bw get, lpass show)
      const t = vals(args).filter((v) => v !== null && v[0] !== '-');
      const harmless = t.length === 0 || ['ls', 'list', 'find', 'search', 'version', 'help', 'whoami', 'status'].includes(t[0]);
      if (!harmless || (name === 'pass' && args.some((w) => w.static && /^-(?:c|-clip)/.test(w.value)))) {
        block('secret', `${name} ${t[0] ?? ''} prints or copies a stored password or token. Ask the owner to run it.`);
      }
      break;
    }
    case 'gpg':
    case 'gpg2':
      if (args.some((w) => w.static && /^--export-secret|^--export-ssh/.test(w.value))) {
        block('secret', 'gpg --export-secret-keys prints private keys. Do not export them.');
      }
      break;
    case 'aws': {
      const t = vals(args).filter((v) => v !== null && v[0] !== '-');
      if ((t[0] === 'configure' && ['get', 'export-credentials', 'set', 'import', 'sso'].includes(t[1])) || t[0] === 'secretsmanager' || (t[0] === 'ecr' && /get-login-password|get-authorization-token/.test(t[1] || '')) || (t[0] === 'sts' && /get-session-token|assume-role/.test(t[1] || '')) || (t[0] === 'ssm' && args.some((w) => w.static && w.value === '--with-decryption'))) {
        block('secret', `aws ${t.slice(0, 2).join(' ')} reads or changes AWS credentials. Ask the owner to run it.`);
      }
      break;
    }
    case 'gcloud': {
      const t = vals(args).filter((v) => v !== null && v[0] !== '-');
      if (t[0] === 'auth' && t[1] !== 'list') block('secret', `gcloud auth ${t[1] ?? ''} prints or changes access tokens. Ask the owner to run it.`);
      if (t.includes('print-access-token') || t.includes('print-identity-token') || (t.includes('secrets') && t.includes('access'))) block('secret', 'gcloud prints an access token or a secret here. Ask the owner to run it.');
      break;
    }
    case 'kubectl': {
      const t = vals(args).filter((v) => v !== null && v[0] !== '-');
      const raw = args.some((w) => w.static && (w.value === '--raw' || w.value === '--flatten'));
      if ((t[0] === 'config' && t[1] === 'view' && raw) || (t[0] === 'get' && /^secrets?$/.test(t[1] || '')) || (t[0] === 'create' && t[1] === 'token')) {
        block('secret', 'kubectl config view --raw / get secret / create token prints credentials. Ask the owner to run it.');
      }
      break;
    }
    default:
      break;
  }
}

/** sqlite3: dot-commands (.shell, .system) run programs and .output / .once / .backup write files. */
// ---------------------------------------------------------------- more writers and readers (round 8)

const COMPRESSORS = new Set(['gzip', 'gunzip', 'bzip2', 'bunzip2', 'xz', 'unxz', 'lzma', 'unlzma', 'compress', 'uncompress', 'zstd', 'unzstd', 'pigz', 'unpigz', 'lz4', 'unlz4', 'brotli', 'lzip', 'lunzip']);
const LISP_LIKES = /^(?:racket|sbcl|ecl|clisp|guile|csi|ghc|ghci|runghc|runhaskell|scala|scala-cli|scala3|jshell|clojure|clj|ocaml|utop|kotlin|kotlinc|jrunscript|gst|chibi-scheme|scheme|mit-scheme|gosh|chicken)$/;
const pathLike = (w) => w.static && (/[/~]/.test(w.value) || /\.[A-Za-z0-9]{1,6}$/.test(w.value));

/** Folder where an extractor with no output folder writes: the working folder, when it is known. */
function cwdWrite(st, cx) {
  if (!st.cwd) return;
  const r = writeVerdict(canon(st.cwd + '/x'), cx.env);
  if (r) block(r.rule, r.reason);
}

/**
 * Commands that write or replace files and are not cp, mv or tee: in-place compressors (they delete the original),
 * extractors with an output folder (cpio, pax, 7z, scp), and programs with an output option (xxd -r, base64 -o,
 * openssl -out, plutil -o, sips --out, ffmpeg, yq -i, cargo clean --target-dir, git checkout-index --prefix).
 * Also the Lisp, Scheme, Haskell, Scala and Java scripting REPLs, and the shell's history re-run.
 */
function moreWriters(name, args, st, cx, info, fx) {
  const wc = (w) => writeWordCheck(w, st, cx, fx);
  if (COMPRESSORS.has(name)) {
    const { opts, optArgs, operands } = splitArgs(args, new Set(['-S', '--suffix', '-o', '--output', '-T', '--threads', '-b', '--blocksize', '-p', '--processes', '-M', '--memlimit']));
    const toStdout = hasShort(opts, 'ctl') || opts.some((o) => /^--(?:stdout|to-stdout|cat|test|list|help|version)$/.test(o));
    if (toStdout && !(optArgs.get('-o') || optArgs.get('--output'))) return;
    const out = optArgs.get('-o') || optArgs.get('--output');
    if (out) wc(out);
    for (const o of opts) if (o.startsWith('--output=')) wc(litWord(o.slice(9), 0));
    for (const w of operands) if (!(w.static && w.value === '-')) wc(w); // the file is replaced by its compressed (or expanded) form
    return;
  }
  switch (name) {
    case 'cpio': {
      const { opts, optArgs, operands } = splitArgs(args, new Set(['-D', '--directory', '-I', '-O', '-F', '--file', '-H', '--format', '-R', '--owner', '-M', '--message', '-C', '--io-size', '-E', '--pattern-file']));
      const pass = hasShort(opts, 'p') || opts.includes('--pass-through');
      const extract = hasShort(opts, 'i') || opts.includes('--extract');
      const dir = optArgs.get('-D') || optArgs.get('--directory');
      for (const o of opts) if (o.startsWith('--directory=')) wc(litWord(o.slice(12), 0));
      const arch = optArgs.get('-O') || optArgs.get('-F') || optArgs.get('--file');
      if (arch && hasShort(opts, 'o')) wc(arch);
      if (pass && operands.length) wc(operands[operands.length - 1]); // the destination folder
      else if (extract) {
        if (dir) wc(dir);
        else cwdWrite(st, cx);
      }
      break;
    }
    case 'pax': {
      const { opts, optArgs, operands } = splitArgs(args, new Set(['-f', '-s', '-x', '-b', '-c', '-n', '-p', '-o', '-U', '-G', '-T', '-E', '-A']));
      const r = hasShort(opts, 'r');
      const w = hasShort(opts, 'w');
      const f = optArgs.get('-f');
      if (w && f) wc(f);
      if (r && w && operands.length) wc(operands[operands.length - 1]); // pax -rw SRC DEST
      else if (r) cwdWrite(st, cx);
      break;
    }
    case '7z':
    case '7za':
    case '7zr':
    case '7zz':
    case '7zip': {
      const { opts, operands } = splitArgs(args);
      const sub = operands[0] && operands[0].static ? operands[0].value : '';
      const o = opts.find((x) => /^-o./.test(x));
      if (/^[xe]$/.test(sub)) {
        if (o) wc(litWord(o.slice(2), 0));
        else cwdWrite(st, cx);
      } else if (/^(?:a|u|d|rn|h)$/.test(sub) && operands[1] && sub !== 'h') wc(operands[1]); // the archive is written
      if (opts.some((x) => /^-sdel$/.test(x))) checkDeleteTargets(operands.slice(2), true, st, cx, fx);
      break;
    }
    case 'scp': {
      const { operands } = splitArgs(args, new Set(['-P', '-i', '-o', '-F', '-l', '-S', '-c', '-J', '-D']));
      const isRemote = (w) => w.static && /^[^/.~][^/]*:/.test(w.value);
      if (operands.length >= 2) {
        const dst = localhostPath(operands[operands.length - 1]); // scp user@localhost:/path writes a local path
        if (!isRemote(dst)) wc(dst); // scp host:file DEST overwrites DEST
      }
      break;
    }
    case 'xxd': {
      const { opts, operands } = splitArgs(args, new Set(['-c', '-l', '-s', '-g', '-o', '-n', '-b', '-i']));
      void opts;
      if (operands[1]) wc(operands[1]); // the second file operand is the output
      break;
    }
    case 'base64':
    case 'gbase64': {
      const { optArgs, opts } = splitArgs(args, new Set(['-o', '--output', '-i', '--input', '-w', '--wrap', '-b']));
      const o = optArgs.get('-o') || optArgs.get('--output');
      if (o && !(o.static && o.value === '-')) wc(o);
      for (const x of opts) if (x.startsWith('--output=')) wc(litWord(x.slice(9), 0));
      break;
    }
    case 'openssl': {
      for (let k = 0; k < args.length - 1; k++) {
        const v = args[k].static ? args[k].value : null;
        if (v && /^-(?:out|keyout|outfile|log|writerand|new_certs_dir|rand_serial)$/.test(v) && !(args[k + 1].static && args[k + 1].value === '-')) wc(args[k + 1]);
      }
      break;
    }
    case 'plutil': {
      const { opts, operands } = splitArgs(args);
      const oi = args.findIndex((w) => w.static && w.value === '-o');
      if (oi >= 0 && args[oi + 1] && !(args[oi + 1].static && args[oi + 1].value === '-')) wc(args[oi + 1]);
      else if (oi < 0 && opts.some((x) => /^-(?:convert|insert|replace|remove|create)$/.test(x))) for (const w of operands) if (pathLike(w)) wc(w); // changed in place
      break;
    }
    case 'sips': {
      const oi = args.findIndex((w) => w.static && /^(?:-o|--out)$/.test(w.value));
      if (oi >= 0 && args[oi + 1]) wc(args[oi + 1]);
      else if (args.some((w) => w.static && /^(?:-s|--setProperty|-z|--resample[A-Za-z]*|-Z|-r|--rotate|-f|--flip|-c|--cropToHeightWidth|-p|--padToHeightWidth|-i|--addIcon|-e|--embedProfile|--deleteProperty|--setColorSpace)$/.test(w.value))) {
        for (const w of args) if (pathLike(w) && !/^-/.test(w.value)) wc(w); // modified in place
      }
      break;
    }
    case 'ffmpeg': {
      const last = args[args.length - 1];
      if (last && last.static && last.value !== '-' && last.value[0] !== '-' && args.length >= 2) wc(last); // the output file (-y overwrites it)
      break;
    }
    case 'yq':
    case 'mlr': {
      const { opts, operands } = splitArgs(args, new Set(['-e', '--expression', '-f', '--from']));
      if (opts.some((o) => o === '-i' || o === '--inplace' || o === '-I' || /^-[A-Za-z]*i[A-Za-z]*$/.test(o) && name === 'yq')) {
        for (const w of name === 'yq' ? operands.slice(1) : operands) wc(w);
      }
      break;
    }
    case 'cargo': {
      const sub = args.find((w) => w.static && w.value[0] !== '-');
      if (sub && sub.value === 'clean') {
        for (let k = 0; k < args.length; k++) {
          const v = args[k].static ? args[k].value : null;
          if (v === '--target-dir' && args[k + 1]) checkDeleteTargets([args[k + 1]], true, st, cx, fx);
          else if (v && v.startsWith('--target-dir=')) checkDeleteTargets([litWord(v.slice(13), 0)], true, st, cx, fx);
        }
      }
      break;
    }
    case 'fc':
    case 'r':
      // fc -e - (and fc -s, and zsh's r) run an earlier command line again: the guard never saw that text
      if (name === 'r' || args.some((w) => w.static && /^-[A-Za-z]*[es]/.test(w.value))) {
        block('dynamic-command', `${name} re-runs a command from the shell history, which the guard cannot see. Write the command out.`);
      }
      break;
    default:
      if (LISP_LIKES.test(name)) {
        const inline = args.some((w) => w.static && /^(?:-[eEcpx]|-[eEcp].+|--(?:eval|evaluate|execute|exec|command|print|expr|expression|load|script|run)(?:=.*)?)$/.test(w.value));
        if (inline) block('interpreter-danger', `${name} with code on the command line (-e, --eval, -c ...) can delete or run anything and the guard cannot read it. Write the code to a script file with the Write tool and run the file.`);
        if (info.pipeIn || info.hereIn) block('code-from-stdin', `${name} reading code from a pipe or here-doc runs text the guard cannot see. Write the code to a file with the Write tool and run the file.`);
        const script = args.find((w) => w.static && w.value[0] !== '-');
        if (script) scriptFileCheck(script, st, cx, 'interp');
        for (const w of info.inFiles || []) scriptFileCheck(w, st, cx, 'interp');
      }
  }
}

/** The path a sqlite3 database name stands for: a plain name, or a file: URI (file:/path?mode=rwc). readOnly = the URI asks for mode=ro or immutable. */
function sqliteDbPath(v) {
  if (!/^file:/i.test(v)) return { path: v, readOnly: false };
  const m = /^file:(?:\/\/[^/]*)?([^?#]*)(?:\?([^#]*))?/i.exec(v);
  const q = m && m[2] ? m[2] : '';
  return { path: m ? decodeURIComponentSafe(m[1]) : '', readOnly: /(?:^|&)mode=ro(?:&|$)|(?:^|&)immutable=1(?:&|$)/i.test(q) };
}

/** Skip white space and SQL comments (C-style block comments and double-dash line comments) from index i. */
function sqlSkip(t, i) {
  for (;;) {
    while (i < t.length && /\s/.test(t[i])) i++;
    if (t.startsWith('/*', i)) {
      const e = t.indexOf('*/', i + 2);
      i = e < 0 ? t.length : e + 2;
    } else if (t.startsWith('--', i)) {
      const e = t.indexOf('\n', i);
      i = e < 0 ? t.length : e + 1;
    } else return i;
  }
}

/** A quoted SQL string literal at index i (after comments and spaces): { text, end }, or null when what follows is not a plain literal. */
function sqlLiteral(t, i) {
  i = sqlSkip(t, i);
  const q = t[i];
  if (q !== "'" && q !== '"') return null;
  const e = t.indexOf(q, i + 1);
  if (e < 0) return null;
  return { text: t.slice(i + 1, e), end: e + 1 };
}

// sqlite3 dot-commands. A command name may be shortened to any unique prefix, so each name is matched as a prefix (2 letters or more).
const SQLITE_WRITE_CMDS = ['output', 'once', 'log', 'backup', 'save', 'clone', 'excel', 'recover', 'testcase', 'trace', 'open'];
const SQLITE_READ_CMDS = ['import', 'read'];

function sqliteCommand(args, st, cx, fx, info = {}) {
  // SQL text that reaches sqlite3 on stdin as a here-string, a here-doc or a file, as an argument, in -init FILE or after .read FILE
  const texts = [...(info.hereTexts || [])];
  for (const w of args) if (w.static) texts.push(w.value);
  const fileText = (w, what) => {
    const vs = expandWord(w, st, cx.env);
    if (!vs || vs.length !== 1) block('code-from-stdin', `sqlite3 ${what} a file the guard cannot locate, so it cannot read the commands in it. Pass a literal file name.`);
    secretArg(w, st, cx);
    return readText(vs[0], cx);
  };
  for (const w of info.inFiles || []) {
    const tx = fileText(w, 'reads commands from');
    if (tx !== null) texts.push(tx);
  }
  for (let k = 0; k < args.length - 1; k++) {
    if (args[k].static && /^--?init$/.test(args[k].value)) {
      const tx = fileText(args[k + 1], '-init reads');
      if (tx !== null) texts.push(tx);
    }
  }
  const scan = (t, depth) => {
    if (/\bload_extension\s*\(/i.test(t)) block('interpreter-danger', 'sqlite3 load_extension() loads and runs native code. Do not use it.');
    // ATTACH creates or opens another file (a file: URI too), readfile() reads one, writefile() writes one: each path must be a plain literal and is checked like a file argument
    for (const m of t.matchAll(/\battach\b/gi)) {
      let i = sqlSkip(t, m.index + m[0].length);
      if (/^database\b/i.test(t.slice(i, i + 9))) i = sqlSkip(t, i + 8);
      const lit = sqlLiteral(t, i);
      if (!lit) {
        if (t[i] === ':' || t[i] === '@' || t[i] === '?' || t[i] === '$') continue; // a bound parameter: no value here
        block('interpreter-danger', 'sqlite3 ATTACH is given a database name that is not a plain quoted literal (an expression, a blob, a function), so the guard cannot check the file. Write the path as one quoted string.');
      }
      const after = t.slice(lit.end, lit.end + 12);
      if (/^\s*(?:\|\||\+|\))/.test(after)) block('interpreter-danger', 'sqlite3 ATTACH is given a database name built from several parts, so the guard cannot check the file. Write the path as one quoted string.');
      const { path: p, readOnly } = sqliteDbPath(lit.text);
      if (p !== '' && p !== ':memory:') {
        secretArg(litWord(p, 0), st, cx);
        if (!readOnly) writeWordCheck(litWord(p, 0), st, cx, fx);
      }
    }
    for (const m of t.matchAll(/\b(readfile|writefile|edit|fsdir|zipfile|lsmode)\s*\(/gi)) {
      const fn = m[1].toLowerCase();
      if (fn === 'lsmode') continue;
      const lit = sqlLiteral(t, m.index + m[0].length);
      const nx = lit ? t[sqlSkip(t, lit.end)] : '';
      if (!lit || (nx !== ',' && nx !== ')')) {
        block('interpreter-danger', `sqlite3 ${fn}() is given a path that is not a single quoted literal (a concatenation, char(), a variable), so the guard cannot check it. Write the path out as one string.`);
      }
      if (fn === 'readfile' || fn === 'fsdir' || fn === 'zipfile') secretArg(litWord(lit.text, 0), st, cx);
      else writeWordCheck(litWord(lit.text, 0), st, cx, fx);
    }
    for (const line of t.split('\n')) {
      const m = /^\s*\.(\w+)\s*(.*)$/.exec(line);
      if (!m) continue;
      const cmd = m[1].toLowerCase();
      const is = (full, min = 2) => cmd.length >= min && full.startsWith(cmd);
      if (is('shell') || is('system') || cmd === 'sh') block('interpreter-danger', `sqlite3 .${cmd} runs a program. Do not use it; write a script file with the Write tool instead.`);
      if (is('load', 2)) block('interpreter-danger', `sqlite3 .${cmd} loads native code. Do not use it.`);
      if (cmd === 'cd') block('interpreter-danger', 'sqlite3 .cd changes the folder that later relative file names (.output, .once, .open) are resolved in, which hides where they write. Use absolute file names.');
      const kind = SQLITE_WRITE_CMDS.find((c) => is(c)) ? 'write' : SQLITE_READ_CMDS.find((c) => is(c)) ? 'read' : null;
      if (kind && m[2].trim() !== '') {
        const readonlyOpen = is('open') && /(?:^|\s)--readonly\b/.test(m[2]);
        const target = m[2].trim().replace(/^(?:--?\w+\s+)*/, '').replace(/^['"]|['"]$/g, '');
        if (target.startsWith('|') || target.startsWith('!')) block('interpreter-danger', `sqlite3 .${cmd} with a pipe runs a program.`);
        const first = target.split(/\s+/)[0];
        if (kind === 'read') {
          secretArg(litWord(first, 0), st, cx);
          if (is('read', 3) && depth < 3) {
            // .read FILE runs the commands in FILE: read them like the script itself
            const vs = expandText(first, cx.env, 0, st.cwd);
            const tx = vs && vs.length === 1 ? readText(vs[0], cx) : null;
            if (tx !== null) scan(tx, depth + 1);
          } else if (is('read', 3)) block('interpreter-danger', 'sqlite3 .read files are nested too deeply to check.');
        } else if (!readonlyOpen) {
          const { path: p } = sqliteDbPath(first);
          if (p !== '' && p !== ':memory:') writeWordCheck(litWord(p, 0), st, cx, fx);
        }
      }
    }
  };
  for (const t of texts) scan(t, 0);
  // the database file (the first word that is not an option) is created or changed unless -readonly is given: a write target
  if (!args.some((w) => w.static && /^--?readonly$/.test(w.value))) {
    const withVal = new Set(['-cmd', '-init', '-separator', '-newline', '-nullvalue', '-vfs', '-mmap', '-key', '-afl']);
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a.static && withVal.has(a.value)) { k++; continue; }
      if (a.static && a.value[0] === '-' && a.value.length > 1) continue;
      if (a.static && /^file:/i.test(a.value)) {
        // a file: URI names a real file (file:/Users/me/x.db?mode=rwc); it is a write target like a plain name
        const { path: p, readOnly } = sqliteDbPath(a.value);
        if (p !== '' && !readOnly) writeWordCheck(litWord(p, 0), st, cx, fx);
        if (p !== '') secretArg(litWord(p, 0), st, cx);
      } else if (!(a.static && (a.value === '' || a.value === ':memory:'))) writeWordCheck(a, st, cx, fx);
      break;
    }
  }
  for (const w of args) {
    if (!w.static && w.value === null && /^\./.test(w.raw.replace(/^['"]/, ''))) block('dynamic-command', 'A sqlite3 dot-command is not a literal, so the guard cannot check it.');
  }
}

/** vim and friends: -c / +cmd / --cmd text with "!" or system() runs a shell command. */
function editorCommand(name, args, st, cx, fx = {}) {
  // an editor writes the files it is given (ex -sc '%d|x' FILE, vim -es -c wq FILE, printf 'w\nq\n' | ed FILE): check them as write targets
  if (name !== 'view') {
    const valueOpts = new Set(['-c', '--cmd', '-S', '-w', '-W', '-u', '-U', '-i', '-T', '-t', '-q', '-V', '-p', '--startuptime', '-d']);
    for (let i = 0; i < args.length; i++) {
      const w = args[i];
      if (!w.static) {
        writeWordCheck(w, st, cx, fx);
        continue;
      }
      const v = w.value;
      if (valueOpts.has(v) || (/^-[A-Za-z]+c$/.test(v) && v !== '-c')) {
        i++;
        continue;
      }
      if (v === '--' || v === '-') continue;
      if (v[0] === '-' || v[0] === '+') continue;
      if (name === 'ed' && /^[!]/.test(v)) continue;
      writeWordCheck(w, st, cx, fx);
    }
  }
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!w.static) continue;
    const v = w.value;
    let code = null;
    if (v === '-c' || v === '--cmd' || v === '-S' || v === '-s' || (/^-[A-Za-z]+c$/.test(v) && v !== '-c')) {
      const nx = args[i + 1];
      if (nx && !nx.static) block('dynamic-command', `The command given to ${name} ${v} is not a literal, so the guard cannot check it.`);
      code = nx ? nx.value : '';
      if (v === '-S' || (v === '-s' && !/^[A-Za-z0-9_:]*$/.test(code))) code = ''; // a script file: read as a file below
      i++;
    } else if (/^\+./.test(v)) code = v.slice(1);
    if (code && /!|\bsystem\s*\(|\bterminal\b|\bpy3?\b|\bperl\b|\bruby\b|\blua\b|\bsource\b|\bexe(?:cute)?\b|\bwrite\b|\bw!?\s/i.test(code)) {
      block('interpreter-danger', `${name} with the command "${code}" can run a shell command or write files. Edit files with the Edit tool instead.`);
    }
  }
}

/** expect -c CODE: spawn, exec and system run other programs from inside expect. */
function expectCommand(args) {
  for (let i = 0; i < args.length; i++) {
    if (!(args[i].static && args[i].value === '-c')) continue;
    const c = args[i + 1];
    if (!c || !c.static) block('interpreter-danger', 'The code given to expect -c is not a literal, so the guard cannot check it. Write a script file with the Write tool and run that.');
    if (/\b(?:spawn|exec|system|eval|open|source|uplevel|interact)\b|\[/.test(c.value)) {
      block('interpreter-danger', 'expect code with spawn, exec or system runs other programs, which the guard cannot check. Write a script file with the Write tool and run that file.');
    }
  }
}

/** A folder mounted into a container can be deleted or overwritten from inside it: it must be a folder that may be deleted. */
function containerMounts(args, st, cx) {
  const specs = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!w.static) continue;
    const v = w.value;
    if (v === '-v' || v === '--volume' || v === '--mount') {
      if (args[i + 1]) specs.push({ w: args[i + 1], mount: v === '--mount' });
      i++;
    } else if (v.startsWith('--volume=')) specs.push({ w: litWord(v.slice(9), 0), mount: false });
    else if (v.startsWith('--mount=')) specs.push({ w: litWord(v.slice(8), 0), mount: true });
    else if (/^-v./.test(v) && v[1] !== '-') specs.push({ w: litWord(v.slice(2), 0), mount: false });
  }
  for (const { w, mount } of specs) {
    const text = w.static ? w.value : wordString(w, st, cx.env);
    if (text === null) block('docker-mount', 'A container mount is not a literal path, so the guard cannot check it. Write the host folder out.');
    let src;
    if (mount) {
      const m = /(?:^|,)(?:source|src)=([^,]*)/.exec(text);
      src = m ? m[1] : null;
    } else src = text.split(':')[0];
    if (!src || !/^(?:[/~.]|\$)/.test(src)) continue; // a named volume
    const vs = expandWord(litWord(src, 0), st, cx.env);
    if (!vs) block('docker-mount', 'A container mount is not a literal path, so the guard cannot check it. Write the host folder out.');
    for (const p of vs) {
      const r = deleteVerdict(p, true, cx.env);
      if (r) block('docker-mount', `Mounting ${p} into a container lets the container delete or overwrite it. ${r.reason}`);
    }
  }
}

/**
 * zsh runs chpwd (and every function in chpwd_functions) after each cd. Walk those functions again with the new folder:
 * "chpwd() { rm -rf Documents; }; cd ~" deletes in the home folder.
 */
function afterCd(st, cx) {
  if (cx.funcs.size === 0) return;
  const names = cx.hookAll ? [...cx.funcs.keys()] : cx.funcs.has('chpwd') ? ['chpwd'] : [];
  for (const n of names.slice(0, 16)) if (!cx.inFunc.has(n)) runFunctionCall(n, st, cx);
}

/** The folder a -C / --chdir / --dir / --prefix / --cwd option names (relative to st's folder), or null when it is not known. */
function chdirOf(w, st, cx) {
  const vs = expandWord(w, st, cx.env);
  return vs && vs.length === 1 ? vs[0] : null;
}

/** The directory after "cd": the target if it exists, or if the cd is joined with && (a failure stops the chain), or if mkdir made it. */
function cdTarget(vs, cx, guarded) {
  if (!vs || vs.length !== 1) return null;
  let p = vs[0];
  const raw = vs.raws && vs.raws[0];
  let exists = false;
  try {
    exists = fs.statSync(raw || p).isDirectory();
    if (raw && exists) p = canon(fs.realpathSync(raw)); // "..": the file system resolves a symlink first
  } catch {
    exists = false;
  }
  if (exists || guarded || cx.made.has(lc(p))) return p;
  return null; // the cd may fail and leave the shell where it was
}

// ---------------------------------------------------------------- writes by other commands

const SED_VALUE_OPTS = new Set(['-e', '-f', '--expression', '--file', '-l', '--line-length']);

/** Does a sed script contain the GNU e command or an s///e flag? Linear scan: substitutions are cut out first. */
function sedRunsCommands(text) {
  let rest = '';
  let prev = ''; // the last character of rest that is not a blank
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    // a substitution or transliteration command: s/re/repl/flags
    if ((c === 's' || c === 'y') && i + 1 < n && (rest === '' || prev === '' || /[;{}\n!,0-9$/]/.test(prev)) && !/[A-Za-z0-9\s;]/.test(text[i + 1])) {
      const d = text[i + 1];
      let j = i + 2;
      let seen = 0;
      while (j < n && seen < 2) {
        if (text[j] === '\\') j += 2;
        else {
          if (text[j] === d) seen++;
          j++;
        }
      }
      let flags = '';
      while (j < n && /[A-Za-z0-9]/.test(text[j])) flags += text[j++];
      if (c === 's' && flags.includes('e')) return true;
      rest += ';';
      prev = ';';
      i = j;
      continue;
    }
    rest += c;
    if (c !== ' ' && c !== '\t') prev = c;
    i++;
  }
  // what is left: commands with optional addresses; "e" or "e command" at the start of a command
  return /(?:^|[;{}\n])\s*(?:(?:\d+|\$|\/[^/\n]*\/)(?:\s*,\s*(?:\d+|\$|\/[^/\n]*\/))?\s*!?\s*)?e(?:\s|$|;|\})/.test(rest);
}

/** sed -i edits its file operands in place: they are write targets. */
/** sed -f FILE: the program is in a file. Stdin (a pipe, /dev/stdin, -) cannot be read; a plain file is read and checked for the e command. */
function sedScriptFile(w, st, cx) {
  if (isStdinWord(w)) block('code-from-stdin', 'sed -f reads its program from stdin or a process substitution, which the guard cannot see. Write the program to a file with the Write tool and pass the file.');
  const vs = expandWord(w, st, cx.env);
  if (!vs || vs.length !== 1) return;
  secretArg(w, st, cx);
  const text = readText(vs[0], cx);
  if (text !== null && sedRunsCommands(text)) block('sed-exec', `${vs[0]} uses the e command or the e flag of s///, which run shell commands.`);
}

function sedCommand(args, st, cx, fx) {
  let inPlace = false;
  let hasScript = false;
  const ops = [];
  const scripts = []; // the sed programs given as text
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const v = w.static ? w.value : null;
    if (v === '--') {
      ops.push(...args.slice(i + 1));
      break;
    }
    if (v !== null && v.length > 1 && v[0] === '-') {
      if (v === '-e' || v === '-f' || v === '--expression' || v === '--file') {
        hasScript = true;
        if ((v === '-e' || v === '--expression') && args[i + 1]) scripts.push(args[i + 1]);
        else if (args[i + 1]) sedScriptFile(args[i + 1], st, cx);
        i++;
      } else if (v.startsWith('--expression=') || v.startsWith('--file=')) {
        hasScript = true;
        if (v.startsWith('--expression=')) scripts.push(litWord(v.slice(13), 0));
        else sedScriptFile(litWord(v.slice(7), 0), st, cx);
      }
      else if (v === '-l' || v === '--line-length') i++;
      else if (v === '--in-place' || v.startsWith('--in-place=')) inPlace = true;
      else if (v[1] !== '-' && v.includes('i')) inPlace = true;
      continue;
    }
    ops.push(w);
  }
  // sed commands that write ("w FILE", "s/a/b/w FILE") or read ("r FILE") a file of their own
  if (!hasScript && ops.length) scripts.push(ops[0]);
  for (const sw of scripts) {
    if (!sw || !sw.static || sw.value.length > 20000) continue;
    // GNU sed runs shell commands: the e command ("1e cmd") and the e flag of s///e
    if (sedRunsCommands(sw.value)) {
      block('sed-exec', 'This sed script uses the e command or the e flag of s///, which run shell commands. Use a plain sed script, or run the command directly.');
    }
    const re =/(?:^|[;{}\n\s\d$/!,gpiImMe])([wWrR])[ \t]*([^\s;}][^\n;}]*)/g;
    let m;
    let n = 0;
    while ((m = re.exec(sw.value)) !== null && n++ < 64) {
      const target = litWord(m[2].trim(), 0);
      if (m[1] === 'w' || m[1] === 'W') writeWordCheck(target, st, cx, { ...fx, findExec: false });
      else secretArg(target, st, cx);
    }
  }
  if (!inPlace) return;
  // BSD sed takes the backup suffix as its own word ('' for none)
  let files = ops.filter((w) => !(w.static && w.value === ''));
  if (!hasScript) files = files.slice(1);
  if (fx.fromXargs) {
    block('write-outside-zone', 'sed -i with file names that come from xargs or parallel input cannot be checked. Name the files, or use find <project folder> -exec sed -i ... {} +.');
  }
  for (const w of files) writeWordCheck(w, st, cx, { ...fx, findExec: false, inPlace: true });
}

/** Files named after perl's -e code (or the script) are edited in place by -i. */
function perlFiles(args) {
  const files = [];
  let seenCode = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const v = w.static ? w.value : null;
    if (v !== null && v.length > 1 && v[0] === '-' && v !== '--') {
      if (v === '-I' || v === '-M' || v === '-m' || v === '-x' || v === '-C') {
        // -I takes the next word as its folder (the others only accept it glued): that word is not the script
        if (v === '-I') i++;
        continue;
      }
      if (!v.startsWith('--') && /[eE]/.test(v.slice(1))) {
        i++;
        seenCode = true;
      }
      continue;
    }
    if (!seenCode) {
      seenCode = true; // the script file
      continue;
    }
    files.push(w);
  }
  return files;
}

/** curl -o, wget -O and similar: the output file is a write target. */
function downloadWrites(name, args, st, cx, fx) {
  const check = (w) => {
    if (!w || (w.static && (w.value === '-' || w.value === ''))) return;
    writeWordCheck(w, st, cx, fx);
  };
  let outDir = null;
  let remoteName = false;
  for (let i = 0; i < args.length; i++) {
    const v = args[i].static ? args[i].value : null;
    if (v === null) continue;
    if (name === 'curl') {
      if (['-o', '--output', '-D', '--dump-header', '-c', '--cookie-jar', '--trace', '--trace-ascii', '--stderr'].includes(v)) {
        check(args[i + 1]);
        i++;
      } else if (v === '--output-dir') {
        outDir = args[i + 1];
        i++;
      } else if (/^--(?:output|dump-header|cookie-jar|trace|trace-ascii|stderr)=/.test(v)) check(litWord(v.slice(v.indexOf('=') + 1), 0));
      else if (v === '-O' || v === '--remote-name' || v === '--remote-name-all') remoteName = true;
      else if (/^-[A-Za-z0-9]/.test(v) && v[1] !== '-' && v.length > 2) {
        // a cluster ("-sSo FILE", "-so/path"): the first letter that takes a value ends it; o, D and c name a file
        const CURL_VAL = 'ADFHKUQTXbcdeEmoruwxyYzP';
        for (let c = 1; c < v.length; c++) {
          const ch = v[c];
          if (ch === 'O') remoteName = true;
          if (!CURL_VAL.includes(ch)) continue;
          if ('oDc'.includes(ch)) {
            const glued = v.slice(c + 1);
            if (glued !== '') check(litWord(glued, 0));
            else {
              check(args[i + 1]);
              i++;
            }
          }
          break;
        }
      }
    } else if (['-O', '--output-document', '-o', '--output-file', '-a', '--append-output', '-P', '--directory-prefix'].includes(v)) {
      check(args[i + 1]);
      i++;
    } else if (/^--(?:output-document|output-file|append-output|directory-prefix)=/.test(v)) check(litWord(v.slice(v.indexOf('=') + 1), 0));
    else if (/^-[A-Za-z]{2,}/.test(v) || /^-[OoaP]./.test(v)) {
      // wget cluster ("-qO FILE", "-qOFILE"): O, o, a and P take a file or folder
      for (let c = 1; c < v.length; c++) {
        if (!'OoaPeTtwQlIXBUiFAR'.includes(v[c])) continue;
        if ('OoaP'.includes(v[c])) {
          const glued = v.slice(c + 1);
          if (glued !== '') check(litWord(glued, 0));
          else {
            check(args[i + 1]);
            i++;
          }
        }
        break;
      }
    }
  }
  // wget saves into the current folder unless -O FILE, -P DIR or --spider says otherwise
  if (name === 'wget' && !args.some((w) => w.static && (/^--(?:output-document|directory-prefix|spider)/.test(w.value) || /^-[A-Za-z]*[OP]/.test(w.value)))) remoteName = true;
  if (outDir) check(outDir);
  else if (remoteName && st.cwd) {
    const r = writeVerdict(canon(st.cwd + '/x'), cx.env);
    if (r) block(r.rule, r.reason);
  }
  // a file saved under the name the server gives it (curl -O, wget without -O): its name is unknown, so any file in that folder counts as written here
  if (remoteName) {
    const dirs = outDir ? expandWordAll(outDir, st, cx.env) : st.cwd ? [st.cwd] : null;
    if (dirs) for (const d of dirs) cx.writtenDirs.add(lc(d));
    else cx.writtenAny = true;
  }
}

/**
 * Was this file written or downloaded earlier in the same command line? Then what it holds now is not what will run, and the
 * guard cannot read the new text (curl -o x.sh URL && sh x.sh, printf ... > x.sh; sh x.sh). Block running it.
 */
function ranAfterWrite(p, cx) {
  const l = lc(p);
  if (cx.edited && cx.edited.has(l)) {
    block('run-written-file', `${p} is edited in place (sed -i, perl -pi ...) and then run in the same command line. The edit can add text the guard never saw, so the run is blocked. Make the edit and the run two separate commands: run the edit first, then run the file in a second call, which the guard scans after the edit.`);
  }
  if (cx.written.has(l) || cx.writtenAny || cx.writtenDirs.has(l.slice(0, l.lastIndexOf('/')) || '/')) {
    block('run-written-file', `${p} is written or downloaded earlier in this same command, and then run. The guard cannot read code that does not exist yet, and a download from the network must be read before it runs. Create the file in one step (the Write tool, or curl -o into a temp folder), read it, and run it in a separate command.`);
  }
}

/** tar: the archive it writes, the folder it extracts into, and (when creating) the folders it reads. */
function tarCommand(args, st, cx, fx) {
  const env = cx.env;
  let mode = '';
  let archive = null;
  let base = st.cwd;
  const members = [];
  const setBase = (w) => {
    const vs = w ? expandWordAll(w, st, env) : null;
    base = vs && vs.length === 1 ? vs[0] : null;
  };
  const modeOf = (letters) => {
    for (const ch of letters) if ('cxtruA'.includes(ch)) mode = ch === 'A' ? 'r' : ch;
  };
  let removeFiles = false;
  // GNU tar options that run a program: -I / --use-compress-program, --to-command, --checkpoint-action=exec, -F / --info-script,
  // --new-volume-script, --rsh-command. The program text is checked as a command line.
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!w.static) continue;
    const v = w.value;
    let prog = null;
    let m;
    if ((m = /^--(?:use-compress-program|to-command|info-script|new-volume-script|rsh-command|use-compress-prog|use-compress|to-comm)=([\s\S]*)$/.exec(v))) prog = m[1];
    else if (/^--(?:use-compress-program|to-command|info-script|new-volume-script|rsh-command)$/.test(v)) prog = args[i + 1];
    else if ((m = /^--checkpoint-action=([\s\S]*)$/.exec(v))) prog = /^exec(?:=|$)/.test(m[1]) ? litWord(m[1].replace(/^exec=?/, ''), 1) : null;
    else if (v === '--checkpoint-action') prog = args[i + 1] && args[i + 1].static && /^exec/.test(args[i + 1].value) ? litWord(args[i + 1].value.replace(/^exec=?/, ''), 1) : null;
    else if (v[0] === '-' && v[1] !== '-' && /^-[A-Za-z]*[IF]/.test(v)) {
      // -I PROG, -IPROG, -cIf: the value is the rest of the cluster after the letter, or the next word
      const k = v.search(/[IF]/);
      const glued = v.slice(k + 1);
      prog = glued !== '' ? litWord(glued, 1) : args[i + 1];
    }
    if (prog !== null && prog !== undefined) {
      if (typeof prog === 'string') prog = litWord(prog, 1);
      if (!prog.static) block('dynamic-command', 'A tar option runs a program that is not a literal, so the guard cannot tell what runs. Name it literally.');
      if (prog.value !== '') checkShellString(prog.value, st, cx);
    }
  }
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const v = w.static ? w.value : null;
    if (v === null) {
      members.push({ word: w, base });
      continue;
    }
    if (v === '--') continue;
    if (i === 0 && v[0] !== '-' && /^[A-Za-z]+$/.test(v)) {
      // old style: tar xzf archive [-C dir]
      modeOf(v);
      for (const ch of v) {
        if (ch === 'f') archive = args[++i] || null;
        else if (ch === 'C') setBase(args[++i]);
      }
      continue;
    }
    if (v === '-C' || v === '--directory') {
      setBase(args[++i]);
      continue;
    }
    if (v.startsWith('--directory=')) {
      setBase(litWord(v.slice(12), 0));
      continue;
    }
    if (v === '-f' || v === '--file') {
      archive = args[++i] || null;
      continue;
    }
    if (v.startsWith('--file=')) {
      archive = litWord(v.slice(7), 0);
      continue;
    }
    if (v.length >= 5 && '--remove-files'.startsWith(v)) removeFiles = true; // GNU tar takes any unique prefix (--remove-fi)
    else if (v === '--create') mode = 'c';
    else if (v === '--extract' || v === '--get') mode = 'x';
    else if (v === '--list') mode = 't';
    else if (v === '--append' || v === '--update') mode = 'r';
    else if (v[0] === '-' && v[1] !== '-') {
      const cl = v.slice(1);
      modeOf(cl.replace(/[fC][\s\S]*$/, '')); // the letters after f or C are a value, not modes
      for (let c = 0; c < cl.length; c++) {
        const ch = cl[c];
        if (ch !== 'f' && ch !== 'C') continue;
        // the value is the rest of the cluster ("-C/dir", "-xfarchive") or the next word
        const glued = cl.slice(c + 1);
        const val = glued !== '' ? litWord(glued, 0) : args[++i] || null;
        if (ch === 'f') archive = val;
        else setBase(val);
        break;
      }
    } else if (/^--dir(?:e(?:c(?:t(?:o(?:r(?:y)?)?)?)?)?)?=/.test(v)) {
      setBase(litWord(v.slice(v.indexOf('=') + 1), 0)); // an abbreviated --directory=DIR
    } else if (v[0] !== '-') members.push({ word: w, base });
  }
  if (removeFiles) {
    checkDeleteTargets(members.map((m) => m.word), true, new State(base, st.vars), cx, fx);
  }
  if ((mode === 'c' || mode === 'r') && archive && !(archive.static && archive.value === '-')) writeWordCheck(archive, st, cx, fx);
  if (mode === 'x' && base) {
    for (const probe of [base, base + '/x']) {
      const r = writeVerdict(canon(probe), env);
      if (r) block(r.rule, r.reason);
    }
  }
  if (mode === 'c' || mode === 'r') {
    for (const m of members) {
      const vs = m.base ? expandWordAll(m.word, new State(m.base, st.vars), env) : expandWordAll(m.word, st, env);
      if (vs) secretTree(vs, m.word.raw, env);
      globSecretTree(m.word, m.base ? new State(m.base, st.vars) : st, cx, true);
    }
  }
}

/** unzip writes into -d DIR, or into the current folder. */
function unzipCommand(args, st, cx, fx) {
  let dir = null;
  let listOnly = false;
  for (let i = 0; i < args.length; i++) {
    const v = args[i].static ? args[i].value : null;
    if (v === null) continue;
    if (v === '-d') {
      dir = args[i + 1] || null;
      i++;
    } else if (v.startsWith('-d') && v.length > 2) dir = litWord(v.slice(2), 0);
    else if (/^-[A-Za-z]+$/.test(v) && /[lptvZz]/.test(v)) listOnly = true;
  }
  if (listOnly) return;
  if (dir) writeWordCheck(dir, st, cx, fx);
  else if (st.cwd) {
    const r = writeVerdict(canon(st.cwd + '/x'), cx.env);
    if (r) block(r.rule, r.reason);
  }
}

const GIT_CLONE_ARG = new Set(['-b', '--branch', '--depth', '-c', '--config', '-o', '--origin', '-j', '--jobs', '--reference', '--reference-if-able', '--separate-git-dir', '--template', '--filter', '--shallow-since', '--shallow-exclude', '-u', '--upload-pack', '--server-option', '--bundle-uri', '--ref-format']);

/** git clone DIR, git init DIR and git worktree add DIR create files: DIR is a write target. */
function gitWrites(gi, st, cx, fx) {
  const { sub, rest } = gi;
  if (!rest) return;
  const st2 = gi.known ? new State(gi.dir, st.vars) : st;
  // --separate-git-dir=DIR (clone and init) puts the git folder in DIR: a write target
  if (sub === 'clone' || sub === 'init') {
    for (let k = 0; k < rest.length; k++) {
      const w = rest[k];
      if (!w.static) continue;
      if (w.value === '--separate-git-dir' && rest[k + 1]) writeWordCheck(rest[k + 1], st2, cx, fx);
      else if (w.value.startsWith('--separate-git-dir=')) writeWordCheck(litWord(w.value.slice(19), 0), st2, cx, fx);
    }
  }
  if (sub === 'clone') {
    const { operands } = splitArgs(rest, GIT_CLONE_ARG);
    if (operands.length >= 2) writeWordCheck(operands[1], st2, cx, fx);
    else if (gi.known && gi.dir) {
      const r = writeVerdict(canon(gi.dir + '/x'), cx.env);
      if (r) block(r.rule, r.reason);
    }
  } else if (sub === 'init') {
    const { operands } = splitArgs(rest, new Set(['-b', '--initial-branch', '--template', '--separate-git-dir', '--object-format']));
    if (operands[0]) writeWordCheck(operands[0], st2, cx, fx);
    else if (gi.known && gi.dir) {
      // git init with no folder makes the repository in the working folder
      const r = writeVerdict(canon(gi.dir + '/x'), cx.env);
      if (r) block(r.rule, r.reason);
    }
  } else if (sub === 'worktree' && rest[0] && rest[0].static && rest[0].value === 'add') {
    const { operands } = splitArgs(rest.slice(1), new Set(['-b', '-B', '--reason']));
    if (operands[0]) writeWordCheck(operands[0], st2, cx, fx);
  } else if (['diff', 'log', 'show', 'format-patch', 'archive', 'blame', 'range-diff', 'whatchanged', 'shortlog'].includes(sub)) {
    // --output=FILE (diff, log, show ...), archive -o FILE / --output=FILE and format-patch -o DIR write a file
    for (let k = 0; k < rest.length; k++) {
      const w = rest[k];
      if (!w.static) continue;
      const v = w.value;
      if (v === '--output' || v === '--output-directory' || (v === '-o' && (sub === 'archive' || sub === 'format-patch'))) {
        if (rest[k + 1]) writeWordCheck(rest[k + 1], st2, cx, fx);
        k++;
      } else if (/^--output(?:-directory)?=/.test(v)) writeWordCheck(litWord(v.slice(v.indexOf('=') + 1), 0), st2, cx, fx);
      else if (v.startsWith('-o') && v.length > 2 && (sub === 'archive' || sub === 'format-patch') && v[2] !== '-') writeWordCheck(litWord(v.slice(2), 0), st2, cx, fx);
    }
  } else if (sub === 'bundle' && rest[0] && rest[0].static && rest[0].value === 'create' && rest[1]) {
    writeWordCheck(rest[1], st2, cx, fx);
  } else if (sub === 'checkout-index') {
    // --prefix=DIR/ writes every checked-out file under DIR (an arbitrary folder, existing files overwritten with -f)
    for (let k = 0; k < rest.length; k++) {
      const w = rest[k];
      if (!w.static) continue;
      if (w.value === '--prefix' && rest[k + 1]) writeWordCheck(rest[k + 1], st2, cx, fx);
      else if (w.value.startsWith('--prefix=')) writeWordCheck(litWord(w.value.slice(9) + 'x', 0), st2, cx, fx);
    }
  }
  // a subagent must not rewrite the project's own .claude folder (the guard lives there) through git: apply, checkout, reset ...
  const env = cx.env;
  if (!env.isMain && env.scopeProject && gi.known && gi.dir && GIT_TREE_CHANGERS.has(sub)) {
    const dl = lc(gi.dir);
    if (dl === env.PLc || dl === env.PLc + '/.claude' || dl.startsWith(env.PLc + '/.claude/')) {
      block('protected-config', `git ${sub} in ${gi.dir} can rewrite the project's .claude folder (the guard and its settings live there). Only the main session may do that; a subagent works in its own worktree.`);
    }
  }
}

// git subcommands that change files in the working tree
const GIT_TREE_CHANGERS = new Set(['apply', 'am', 'checkout', 'restore', 'reset', 'switch', 'stash', 'merge', 'rebase', 'cherry-pick', 'revert', 'read-tree', 'checkout-index', 'clean', 'rm', 'mv', 'pull', 'submodule']);

// ---------------------------------------------------------------- recursive tools and secret folders

const REC_READERS = new Set(['grep', 'egrep', 'fgrep', 'zgrep', 'rg', 'ag', 'ack', 'ugrep', 'tar', 'zip', 'cp', 'rsync', 'ditto', 'scp', 'bsdtar', 'cpio', 'pax']);
const GREP_ARG = new Set(['-e', '-f', '-m', '-A', '-B', '-C', '--include', '--exclude', '--exclude-dir', '--include-dir', '-d', '-D', '--regexp', '--file', '-g', '--glob', '-t', '-T', '--type', '-j', '--threads', '--max-count', '--context', '--after-context', '--before-context']);

// Words that a search for a secret would use (API_KEY, token, password ...).
const SECRETISH_PATTERN = /api[_-]?key|secret|token|passw(?:or)?d|passwd|credential|private[_-]?key|bearer|aws_|\bsk-/i;

/** Does this folder (a few levels down, skipping node_modules and .git) hold a file with a secret name (.env, id_rsa ...)? */
function folderHoldsSecretFile(dir, depth) {
  if (depth > 2) return false;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const e of entries.slice(0, 400)) {
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== '.git' && folderHoldsSecretFile(dir + '/' + e.name, depth + 1)) return true;
    } else if (secretByName(e.name, 'read')) return true;
  }
  return false;
}

/**
 * R10-4 / R10-5: a word with a glob (or a brace) in any segment. 'secret' = it could name a secret file or folder; with
 * recursive = true a glob that could name a folder that HOLDS secrets (~/*, ~/Library/*, a bare * in HOME) counts too.
 */
function globSecretTree(w, st, cx, recursive) {
  if (!w.hasGlob && !w.hasBrace) return;
  const env = cx.env;
  const t0 = wordTemplate(w, st, env, w.hasBrace);
  if (t0 === null) return;
  const ts = w.hasBrace ? braceExpand(t0, 64) : [t0];
  if (!ts) return;
  for (let t of ts) {
    if (t[0] !== '/') {
      if (!st.cwd) continue;
      t = st.cwd + '/' + t;
    }
    const kind = globSecretKind(canon(t), env);
    if (kind === 'secret') block('secret', `${w.raw} could match secret files or folders (credentials, keys, cookies, keychains). Name the exact files you need.`);
    if (kind === 'ancestor' && recursive) {
      block('secret', `${w.raw} could match a folder that holds credentials (the home folder, Library, .config ...), and a recursive search or copy would read them. Name a narrower folder inside a project.`);
    }
  }
}

/** A folder (or a tree below it) that holds secret folders: block with a pointer to a narrower path. */
function secretTree(candidates, shown, env) {
  for (const v of candidates) {
    const l = lc(v);
    if (isSecretAncestor(l, env)) {
      block('secret', `${shown} is, or contains, a folder with credentials (the home folder, .ssh, .aws, .claude ...). A recursive search or copy would read or copy secrets. Name a narrower folder inside a project.`);
    }
    const r = secretVerdict(v, env, 'read');
    if (r) block('secret', r.reason);
  }
}

function recursiveSecretCheck(name, args, st, cx) {
  if (!REC_READERS.has(name) || name === 'tar') return;
  const env = cx.env;
  const { opts, optArgs, operands } = splitArgs(args, name === 'rsync' ? RSYNC_ARG : name === 'cp' ? COPY_ARG : GREP_ARG);
  let paths = [];
  if (name === 'grep' || name === 'egrep' || name === 'fgrep' || name === 'zgrep' || name === 'rg' || name === 'ag' || name === 'ack' || name === 'ugrep') {
    const always = name === 'rg' || name === 'ag' || name === 'ack';
    const rec = always || hasShort(opts, 'rR') || opts.some((o) => o === '--recursive' || o === '--dereference-recursive');
    if (!rec) return;
    const hasPattern = optArgs.has('-e') || optArgs.has('--regexp') || optArgs.has('-f') || optArgs.has('--file') || opts.some((o) => o.startsWith('--regexp=') || o.startsWith('--file=')) || opts.includes('--files');
    paths = hasPattern ? operands : operands.slice(1);
    // grep -r (rg and friends skip hidden files like .env by default, grep does not): searching FOR a secret-looking
    // word through a folder that holds .env files, or through the current folder, prints the secret lines
    // where the search starts: the folders named, or the current folder
    const searchRoots = () => {
      const out = [];
      for (const rw of paths.length ? paths : st.cwd ? [litWord(st.cwd, 1)] : []) {
        const vs = expandWordAll(rw, st, env);
        if (vs) for (const v of vs) out.push({ v, rw });
      }
      return out;
    };
    const holdsSecrets = ({ v }) => (st.cwd && lc(v) === lc(st.cwd)) || folderHoldsSecretFile(v, 0);
    // a narrowing that aims at the secret files themselves (--include='.env*', -g '*.env', --include=id_*) is no protection
    const incl = [];
    for (const [k, w] of optArgs) if (k === '--include' || k === '-g' || k === '--glob') incl.push(w.static ? w.value : w.raw);
    for (const o of opts) if (/^--(?:include|glob)=/.test(o)) incl.push(o.slice(o.indexOf('=') + 1));
    for (const g of incl) {
      for (const f of braceExpand(g.replace(/^!/, '').replace(/['"]/g, ''), 64) || [g]) {
        if (!g.startsWith('!') && findNameIsSecret(f, true)) {
          block('secret', `${name} with ${f} aims at secret files (.env, SSH keys, key files), which would print their content. Search source files by type (--include='*.ts') in a narrower folder, or use the Grep tool.`);
        }
      }
    }
    // rg and friends skip hidden files (.env) unless told otherwise: --hidden, -., -uu and ag -u search them
    if (always) {
      const uCount = opts.reduce((n, o) => n + (/^-[A-Za-z]+$/.test(o) ? (o.match(/u/g) || []).length : 0), 0) + opts.filter((o) => o === '--unrestricted').length;
      const hidden = opts.some((o) => o === '--hidden' || o === '-.' || /^-[A-Za-z]*\.[A-Za-z]*$/.test(o) || o.startsWith('--hidden=')) || uCount >= 2 || (name !== 'rg' && uCount >= 1);
      if (hidden) {
        for (const r of searchRoots()) {
          if (holdsSecrets(r)) block('secret', `${name} with --hidden / -uu through ${r.rw.raw} would search .env files and other hidden secret files and print their lines. Search a narrower source folder, or use the Grep tool.`);
        }
      }
    }
    if (!always) {
      const pat = hasPattern ? optArgs.get('-e') : operands[0];
      const patText = pat && pat.static ? pat.value : pat ? pat.raw : '';
      const narrowed = optArgs.has('--include') || opts.some((o) => o.startsWith('--include')) ||
        [optArgs.get('--exclude'), ...opts.filter((o) => o.startsWith('--exclude=')).map((o) => litWord(o.slice(10), 0))].some((x) => x && /\.env/.test(x.raw));
      if (SECRETISH_PATTERN.test(patText) && !narrowed) {
        const roots = paths.length ? paths : st.cwd ? [litWord(st.cwd, 1)] : [];
        for (const rw of roots) {
          const vs = expandWordAll(rw, st, env);
          if (!vs) continue;
          for (const v of vs) {
            if (st.cwd && lc(v) === lc(st.cwd) || folderHoldsSecretFile(v, 0)) {
              block('secret', `${name} -r for a secret-looking word (${patText}) through ${rw.raw} would print lines from .env files and other secret files. Add --include='*.ts' (or --exclude='.env*'), search a narrower source folder, or use the Grep tool with a glob.`);
            }
          }
        }
      }
    }
    if (paths.length === 0 && st.cwd) {
      secretTree([st.cwd], '"the current folder"', env);
      return;
    }
  } else if (name === 'zip') {
    paths = operands.slice(1);
  } else if (name === 'cp') {
    const rec = hasShort(opts, 'rRa') || opts.some((o) => o === '--recursive' || o === '--archive');
    if (!rec) return;
    paths = optArgs.get('-t') || optArgs.get('--target-directory') ? operands : operands.slice(0, -1);
  } else if (name === 'scp') {
    if (!hasShort(opts, 'r')) return;
    paths = operands.slice(0, -1);
  } else {
    paths = operands.slice(0, -1); // rsync, ditto, bsdtar, cpio, pax
  }
  for (const w of paths) {
    const vs = expandWordAll(w, st, env);
    if (vs) secretTree(vs, w.raw, env);
    globSecretTree(w, st, cx, true);
  }
}

/** Each target must be deletable. Unknown targets, and targets that come from xargs, block. */
/** Is the last part of this path a symlink that the word names as itself (no trailing slash, no glob after it)? */
function isOwnLink(p, w) {
  if (w.hasGlob || w.hasBrace || /\/['"]*$/.test(w.raw)) return false;
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function checkDeleteTargets(words, recursive, st, cx, fx) {
  if (fx.fromXargs) {
    block('delete-outside-zone', `The targets come from xargs or parallel input, so they cannot be checked. ${ZONE_HINT}`);
  }
  for (const w of words) {
    const vs = expandWord(w, st, cx.env);
    if (!vs) {
      block('delete-outside-zone', `The target "${w.raw}" is not a literal path (it has an expansion, brace expansion, a hidden-file glob or an unknown folder), so it cannot be checked. ${ZONE_HINT}`);
    }
    for (let k = 0; k < vs.length; k++) {
      let r;
      if (isOwnLink(vs[k], w)) {
        // rm and unlink remove a symlink itself, not what it points at: judge the place where the link lives (its folder, with links in the folder path resolved)
        const dir = vs[k].slice(0, vs[k].lastIndexOf('/')) || '/';
        const realDir = realOf(dir);
        r = deleteVerdictPure(vs[k], recursive, cx.env) || (realDir ? deleteVerdictPure(canon(realDir + vs[k].slice(vs[k].lastIndexOf('/'))), recursive, cx.env) : null);
      } else r = deleteVerdict(vs[k], recursive, cx.env, vs.raws && vs.raws[k]);
      if (r) block(r.rule, r.reason);
      const via = followLinks(vs[k], cx);
      if (via) {
        const r2 = deleteVerdict(via, recursive, cx.env);
        if (r2) block(r2.rule, `${r2.reason} (${vs[k]} is a symlink made earlier in this command, pointing at ${via})`);
      }
    }
  }
}

/** A path that goes through a symlink created earlier in the same command line: the path it really names, or null. */
function followLinks(p, cx) {
  if (cx.links.size === 0) return null;
  const l = lc(p);
  for (const [link, target] of cx.links) {
    if (l === link) return target;
    if (l.startsWith(link + '/')) return canon(target + p.slice(link.length));
  }
  return null;
}

// ---------------------------------------------------------------- cp, ln, rsync, tee, chmod, find

const COPY_ARG = new Set(['-t', '--target-directory', '-m', '--mode', '-o', '--owner', '-g', '--group']);
const RSYNC_ARG = new Set([
  '-e', '--rsh', '--exclude', '--include', '--exclude-from', '--include-from', '--filter', '-f', '--files-from',
  '--port', '--bwlimit', '--backup-dir', '--timeout', '-B', '--block-size', '--max-size', '--min-size', '--chmod',
  '--log-file', '--partial-dir', '--temp-dir', '-T', '--link-dest', '--compare-dest', '--copy-dest', '--rsync-path', '--out-format',
]);

/** Link targets that must never be symlinked: HOME, "/", a top-level folder, or a direct child of HOME. */
function protectedLinkTarget(p, env) {
  const l = lc(p);
  if (l === '/') return true;
  if (/^\/dev\/r?disk/.test(l)) return true; // a link to a raw disk makes a later write through it look harmless
  const segs = l.split('/').filter(Boolean);
  if (segs.length === 1) return true;
  for (const h of env.homesLc) {
    if (l === h) return true;
    if (l.startsWith(h + '/') && l.slice(h.length + 1).split('/').filter(Boolean).length === 1) return true;
  }
  return false;
}

/** rsync and scp name a place on this machine as localhost:/path, user@127.0.0.1:/path or [::1]:/path: return the local path as a word, else the word itself. */
function localhostPath(w) {
  if (!w.static) return w;
  const m = /^(?:[^@/:]+@)?(?:localhost|127(?:\.\d+){1,3}|\[::1\]):(.*)$/i.exec(w.value);
  return m ? litWord(m[1] === '' ? '.' : m[1], 0) : w;
}

function copyLike(name, args, st, cx, fx) {
  const env = cx.env;
  const { opts, optArgs, operands } = splitArgs(args, name === 'rsync' ? RSYNC_ARG : COPY_ARG);
  let dests = [];
  const td = optArgs.get('-t') || optArgs.get('--target-directory');
  const tl = opts.find((o) => o.startsWith('--target-directory='));
  if (td) dests = [td];
  else if (tl) dests = [litWord(tl.slice(19), 0)];
  else if (name === 'tee' || name === 'sponge') dests = operands;
  else if (name === 'install' && hasShort(opts, 'd')) dests = operands;
  else if (operands.length >= 2) dests = [operands[operands.length - 1]];
  // R10-10: ln -s TARGET (one operand) makes a link named like the target's last part in the working folder
  else if (name === 'ln' && operands.length === 1) {
    const ov = expandWord(operands[0], st, env);
    const base = ov && ov.length === 1 ? ov[0].slice(ov[0].lastIndexOf('/') + 1) : null;
    if (base === null) block('write-outside-zone', 'ln with one operand makes a link in the working folder named after its target, and the name is not known to the guard. Give the link name: ln -s TARGET LINKNAME.');
    if (!st.cwd) block('write-outside-zone', 'ln with one operand makes a link in the working folder, which is not known here. Give the link name: ln -s TARGET LINKNAME.');
    dests = [litWord(st.cwd + '/' + base, 1)];
  }
  // xargs appends its input after the operands: with no -I replace string and no -t, the last thing cp gets (the destination) comes from the input
  if (fx.fromXargs && !fx.repl && !td && !tl && name !== 'tee' && name !== 'sponge' && !(name === 'install' && hasShort(opts, 'd')) && operands.length >= 1) {
    block('write-outside-zone', `${name} under xargs or parallel gets its destination from the input, so it cannot be checked. Name the destination folder literally (for example cp -t /private/tmp/x), or use -I{} with a literal destination.`);
  }
  if (name === 'rsync') {
    // the remote shell program (-e CMD, -eCMD, --rsh CMD, --rsh=CMD) and --rsync-path run as commands: check the text as a command line
    const progs = [];
    for (const key of ['-e', '--rsh', '--rsync-path']) if (optArgs.get(key)) progs.push(optArgs.get(key));
    for (const o of opts) {
      const mm = /^--(?:rsh|rsync-path)=([\s\S]*)$/.exec(o) || /^-e([\s\S]+)$/.exec(o);
      if (mm) progs.push(litWord(mm[1], 0));
      else if (/^-[A-Za-z]+e$/.test(o) && operands.length) progs.push(operands[0]); // -ave 'ssh -p 22': the next word is the program
    }
    for (const pw of progs) {
      if (!pw.static) block('dynamic-command', 'The program given to rsync with -e or --rsh is not a literal, so the guard cannot check it. Write it out.');
      if (pw.value.trim() !== '') checkShellString(pw.value, st, cx);
    }
    const isRemote =(w) => w.static && /^[^/.~][^/]*:/.test(w.value);
    // localhost:/path (or user@127.0.0.1:/path) is this machine: the path after the colon is a local path
    dests = dests.map(localhostPath).filter((w) => !isRemote(w));
    const sources = operands.length >= 2 ? operands.slice(0, -1) : [];
    // rsync accepts any unique prefix of a long option: --del is --delete-during, --remove-source is --remove-source-files
    if (opts.some((o) => o.startsWith('--delete') || (o.length >= 5 && '--delete'.startsWith(o))) && dests.length) {
      checkDeleteTargets(dests, true, st, cx, fx); // the destination's contents are deleted
    }
    if (opts.some((o) => o.startsWith('--remove') || o.startsWith('--remove-s'))) {
      checkDeleteTargets(sources.filter((w) => !isRemote(w)), true, st, cx, fx);
    }
  }
  let newLink = null;
  if (name === 'ln') {
    // hard or symbolic: no link to a raw disk device
    for (const op of td || tl ? operands : operands.slice(0, 1)) {
      const tv = expandWord(op, st, env);
      if (tv && tv.some((v) => /^\/dev\/r?disk/.test(lc(v)))) block('raw-disk', 'A link to a raw disk device would let later writes reach the disk. Never link /dev/disk*.');
    }
  }
  if (name === 'ln' && (hasShort(opts, 's') || hasLong(opts, '--symbolic')) && operands.length >= 1) {
    // ln -s -t DIR TARGET...: with -t every operand is a link target
    for (const op of td || tl ? operands : [operands[0]]) {
      const tv = expandWord(op, st, env);
      if (tv && tv.some((v) => protectedLinkTarget(v, env))) {
        block('symlink-to-protected', `A symlink to ${tv[0]} would make a later delete or write through it hit protected files. Link only to paths inside the project or a temp folder.`);
      }
    }
    const vs = !td && !tl ? expandWord(operands[0], st, env) : null;
    // remember the link, so a later command in the same line that goes through it is checked against its target
    if (vs && vs.length === 1 && operands.length === 2) {
      const lv = expandWord(operands[1], st, env);
      if (lv && lv.length === 1) {
        // a relative link target is relative to the folder of the link, not to the working folder
        const t0 = operands[0];
        const rel = t0.static && t0.value[0] !== '/' && t0.value[0] !== '~';
        const tgt = rel ? canon(lv[0].slice(0, lv[0].lastIndexOf('/')) + '/' + t0.value) : vs[0].startsWith('/') ? vs[0] : canon(lv[0].slice(0, lv[0].lastIndexOf('/')) + '/' + vs[0]);
        newLink = [lc(lv[0]), tgt];
      }
    }
  }
  // A copy or link of a system program under another name (cp /bin/rm /tmp/zzz; /tmp/zzz -rf x) hides which program runs.
  if (name === 'cp' || name === 'ln' || name === 'install' || name === 'ditto') {
    for (const sw of td || tl ? operands : operands.slice(0, -1)) {
      const sv = expandWordAll(sw, st, env);
      if (sv && sv.some((v) => /^\/(?:usr\/)?s?bin\/|^\/usr\/libexec\//.test(lc(v)))) {
        block('copy-system-binary', `${sw.raw} is a system program. Copying or linking it under another name would hide which program runs. Run it by its own name instead.`);
      }
    }
  }
  for (const d of dests) {
    if (d.static && d.value === '-') continue;
    writeWordCheck(d, st, cx, fx);
  }
  // When the destination is a folder, each source lands inside it under its own name (cp -R /tmp/x/.claude PROJECT/ makes PROJECT/.claude):
  // that child path has to pass the write check too.
  if ((name === 'cp' || name === 'mv' || name === 'ln' || name === 'rsync' || name === 'ditto' || (name === 'install' && !hasShort(opts, 'd'))) && dests.length) {
    const srcs = td || tl ? operands : operands.slice(0, -1);
    for (const d of dests) childNameCheck(d, srcs, name === 'rsync' || name === 'ditto' || name === 'cp' ? name : false, st, cx, !!(td || tl));
  }
  if (newLink) cx.links.set(newLink[0], newLink[1]);
}

/** Names that source words get inside the destination folder dest. */
function childNameCheck(dest, srcs, contents, st, cx, forceDir) {
  const env = cx.env;
  const dvs = expandWordAll(dest, st, env);
  if (!dvs) return;
  const names = [];
  for (const s of srcs) {
    if (s.hasGlob && !s.hasBrace && contents) {
      for (const f of expandGlobFiles(s, st, env)) names.push(f.slice(f.lastIndexOf('/') + 1));
      continue;
    }
    const sv = expandWordAll(s, st, env);
    if (!sv) continue;
    for (const v of sv) {
      const t = trimSlashes(v);
      const b = t.slice(t.lastIndexOf('/') + 1);
      if (b && b !== '.' && b !== '..' && !/[*?[]/.test(b)) names.push(b);
      // rsync SRC/ and cp SRC/. put the contents of SRC into the destination; ditto SRC does too: use the names that are on disk now (hidden ones too)
      const rawv = s.raw || '';
      const dirContents = (contents === 'rsync' && /\/$/.test(rawv)) || ((contents === 'rsync' || contents === 'cp') && /\/\.$/.test(rawv)) || contents === 'ditto';
      if (dirContents && names.length < 400) {
        try {
          const dir = rawv.endsWith('/.') ? t : t;
          for (const e of fs.readdirSync(dir.startsWith('/') ? dir : st.cwd + '/' + dir)) names.push(e);
        } catch {
          /* not there (yet) */
        }
      }
    }
  }
  if (!names.length) return;
  for (const dv of dvs) {
    let isDir = forceDir || /\/$/.test(dest.raw || '') || /^\.\.?$/.test(dest.raw || '');
    if (!isDir) {
      try {
        isDir = fs.statSync(dv).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (!isDir) continue;
    for (const n of new Set(names)) {
      const r = writeVerdict(canon(dv + '/' + n), env);
      if (r) block(r.rule, `${r.reason} (${n} would be created inside ${dv}, because the destination is a folder)`);
    }
  }
}

function permCommand(name, args, st, cx, fx) {
  const opts = [];
  const rest = [];
  let dd = false;
  for (const w of args) {
    const v = w.static ? w.value : null;
    if (!dd && v === '--') {
      dd = true;
      continue;
    }
    if (!dd && v !== null && (/^-[RHLPfvhnc]+$/.test(v) || v.startsWith('--'))) opts.push(v);
    else rest.push(w);
  }
  const recursive = hasShort(opts, 'R') || opts.includes('--recursive');
  const targets = opts.some((o) => o.startsWith('--reference=')) ? rest : rest.slice(1); // the first operand is the mode or owner
  if (recursive) {
    checkDeleteTargets(targets, true, st, cx, fx);
    return;
  }
  if (fx.fromXargs) return;
  for (const w of targets) writeWordCheck(w, st, cx, { ...fx, modeOnly: true });
}

const FIND_DANGEROUS = new Set(['rm', 'unlink', 'rimraf', 'shred', 'srm', 'mv', 'chmod', 'chown', 'truncate', 'eval', 'xargs', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'tcsh', 'csh']);

function findCommand(args, st, cx, info) {
  let i = 0;
  const starts = [];
  // BSD find: "-f PATH" names a start path and may be mixed with the other leading options
  while (i < args.length && args[i].static && /^(?:-[HLPEXxsdf]|-O\d)$/.test(args[i].value)) {
    if (args[i].value === '-f') {
      if (args[i + 1]) starts.push(args[i + 1]);
      i += 2;
    } else i++;
  }
  for (; i < args.length; i++) {
    const w = args[i];
    const v = w.static ? w.value : null;
    if (v !== null && (v[0] === '-' || v === '(' || v === '!' || v === ')')) break;
    starts.push(w);
  }
  if (starts.length === 0) starts.push(litWord('.', 0));
  let hasDelete = false;
  const execs = [];
  for (; i < args.length; i++) {
    const v = args[i].static ? args[i].value : null;
    if (v === '-delete') hasDelete = true;
    else if (v === '-fprint' || v === '-fprint0' || v === '-fls' || v === '-fprintf') {
      // these write the named file (overwriting it): it must be a write target the guard allows
      if (args[i + 1]) writeWordCheck(args[i + 1], st, cx, { fromXargs: false });
      i++;
    }
    else if (v === '-exec' || v === '-execdir' || v === '-ok' || v === '-okdir') {
      const cmd = [];
      i++;
      while (i < args.length && !(args[i].static && (args[i].value === ';' || args[i].value === '+'))) {
        const w = args[i];
        cmd.push(w.static && w.value.includes('{}') ? unknownWord('{}') : w);
        i++;
      }
      if (cmd.length) execs.push(cmd);
    }
  }
  const nameOf = (cmd) => (cmd[0].static ? normName(cmd[0].value) : null);
  const dangerous = hasDelete || execs.some((c) => {
    const n = nameOf(c);
    return n === null || FIND_DANGEROUS.has(n) || !!interpFamily(n);
  });
  // gfind -files0-from LIST starts from the names in a file (or stdin): the guard cannot tell which folders get deleted or changed
  if ((dangerous || execs.length) && args.some((w) => w.static && /^--?files0-from(?:=|$)/.test(w.value))) {
    block('dynamic-command', 'find -files0-from takes its start folders from a list file, so the guard cannot tell which folders -delete or -exec would change. Name the folders on the command line.');
  }
  if (dangerous) checkDeleteTargets(starts, true, st, cx, { fromXargs: false });
  // -exec <reader> over secret files: find ~ -name 'id_*' -exec head {} \; prints the keys it finds. Commands that only
  // list names (ls, stat ...) or delete, and ones that do not read content, are fine.
  const NOT_READERS = new Set([...SECRET_SKIP, 'rm', 'unlink', 'rmdir', 'chmod', 'chown', 'touch', 'mv', 'rimraf', 'true', 'false', 'echo']);
  if (execs.some((c) => { const n = nameOf(c); return n === null || !NOT_READERS.has(n); })) {
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a.static && ['-name', '-iname', '-path', '-ipath', '-wholename', '-iwholename', '-regex', '-iregex'].includes(a.value) && args[k + 1]) {
        const pat = args[k + 1];
        const seg = pat.static ? pat.value.replace(/\.\*/g, '*') : pat.raw.replace(/\.\*/g, '*');
        if (findNameIsSecret(seg)) block('secret', `find ... -name ${seg} -exec <command> would read secret files (.env, SSH keys, certificates and key files, credential files). Name the files you need, or search with the Grep tool in specific source folders.`);
      }
    }
    for (const w of starts) {
      const vs = expandWordAll(w, st, cx.env);
      if (vs) secretTree(vs, w.raw, cx.env);
    }
  }
  const writers = new Set(['cp', 'install', 'ln', 'tee', 'ditto', 'rsync', 'touch', 'sed', 'perl', 'sponge', 'mv', 'tar', 'unzip', 'curl', 'wget', 'chmod', 'chown']);
  if (!dangerous && execs.some((c) => writers.has(nameOf(c)))) {
    for (const w of starts) writeWordCheck(w, st, cx, { fromXargs: false });
  }
  for (const cmd of execs) runCommand(cmd, st, cx, info, { fromXargs: false, findExec: true });
}

/** gdb / lldb / m4 run shell commands from their command text: gdb "shell ...", lldb "platform shell ...", m4 syscmd(...). */
function debuggerOrMacro(name, args, st, cx) {
  const dbg = name === 'gdb' || name === 'lldb' || name === 'lldb-mi';
  for (const w of args) {
    if (!w.static) {
      if (w.parts.some((p) => p.k === 'sub')) block('dynamic-command', `${name} gets a command from an expansion, so the guard cannot tell what runs. Write the command out.`);
      continue;
    }
    const v = w.value;
    if (dbg && /(?:^|[\s;'"])(?:platform\s+shell|shell|python|py|script|source|pipe|command\s+(?:script|source)|!)(?:\s|$|!)/.test(v)) {
      block('debugger-exec', `${name} can run shell commands and scripts from its command text ("${v.slice(0, 40)}"). Do not use it for that; run the command directly.`);
    }
    if (!dbg && /\b(?:syscmd|esyscmd|maketemp|mkstemp)\b/.test(v)) {
      block('debugger-exec', `m4 syscmd runs shell commands. Run the command directly.`);
    }
    // a script file given to the program (gdb -x FILE, lldb -s FILE, m4 FILE): read it when it is a plain file
    if (/^[/~.]/.test(v) && !v.startsWith('-')) {
      const vs = expandWord(w, st, cx.env);
      const text = vs && vs.length === 1 ? readText(vs[0], cx) : null;
      if (text !== null && (dbg ? /^\s*(?:platform\s+shell|shell|python|py|script|source|pipe|!)\b/m.test(text) : /\b(?:syscmd|esyscmd)\b/.test(text))) {
        block('debugger-exec', `${v} contains commands that run shell commands. Run the commands directly.`);
      }
    }
  }
}

/** A static file server pointed at the home folder (or a folder above it, or one with secrets) would publish credentials. */
function serveCommand(name, args, st, cx) {
  const env = cx.env;
  const dirs = [];
  for (const w of args) {
    if (w.static && w.value[0] === '-' && w.value.length > 1) continue;
    const vs = expandWord(w, st, env);
    if (vs) dirs.push(...vs);
  }
  if (dirs.length === 0 && st.cwd) dirs.push(st.cwd);
  for (const d of dirs) {
    const l = lc(d);
    if (isSecretAncestor(l, env) || env.homesLc.includes(l) || secretVerdict(d, env, 'read')) {
      block('secret', `${name} would publish ${d}, which holds credentials (.ssh, .aws ...). Serve a project build folder instead.`);
    }
  }
}

/** cmake -E <tool>:a small file tool box (rm, remove_directory, rename, copy, touch, chdir, env ...). */
function cmakeCommand(args, st, cx, info, fx) {
  const ei = args.findIndex((w) => w.static && w.value === '-E');
  if (ei < 0 || ei + 1 >= args.length) return;
  const sub = args[ei + 1];
  if (!sub.static) block('dynamic-command', 'cmake -E is followed by a tool name that is not a literal. Use a literal name.');
  const ops = args.slice(ei + 2).filter((w) => !(w.static && w.value.length > 1 && w.value[0] === '-' && !w.value.includes('/')));
  switch (sub.value) {
    case 'rm':
    case 'remove':
    case 'remove_directory':
      checkDeleteTargets(ops, true, st, cx, fx);
      break;
    case 'rename':
      if (ops.length >= 1) checkDeleteTargets(ops.slice(0, -1), true, st, cx, fx);
      if (ops.length >= 2) writeWordCheck(ops[ops.length - 1], st, cx, fx);
      break;
    case 'copy':
    case 'copy_directory':
    case 'copy_directory_if_different':
    case 'copy_if_different':
    case 'create_symlink':
    case 'create_hardlink':
    case 'cat':
      if (ops.length >= 2) writeWordCheck(ops[ops.length - 1], st, cx, fx);
      if (sub.value === 'create_symlink' && ops.length >= 1) {
        const tv = expandWord(ops[0], st, cx.env);
        if (tv && tv.some((v) => protectedLinkTarget(v, cx.env))) block('symlink-to-protected', `A symlink to ${tv[0]} would make a later delete or write through it hit protected files. Link only to paths inside the project or a temp folder.`);
      }
      break;
    case 'touch':
    case 'touch_nocreate':
    case 'make_directory':
    case 'tar':
    case 'sleep':
      if (sub.value === 'touch' || sub.value === 'touch_nocreate' || sub.value === 'make_directory') for (const w of ops) writeWordCheck(w, st, cx, fx);
      if (sub.value === 'tar' && ops[0] && ops[0].static && /c/.test(ops[0].value) && ops[1]) writeWordCheck(ops[1], st, cx, fx);
      if (sub.value === 'tar' && ops[0] && ops[0].static && /x/.test(ops[0].value) && cx.env && st.cwd) {
        const r = writeVerdict(st.cwd + '/x', cx.env);
        if (r) block(r.rule, r.reason);
      }
      break;
    case 'chdir':
      if (args[ei + 3]) runCommand(args.slice(ei + 4), st, cx, info, fx);
      break;
    case 'env':
    case 'time':
    case 'echo':
    case 'compare_files':
    case 'md5sum':
    case 'sha256sum':
    case 'sha1sum':
    case 'true':
    case 'false':
    case 'capabilities':
    case 'environment':
    case 'echo_append':
    case 'server':
    case 'create_symlink_dir':
      if (sub.value === 'env' || sub.value === 'time') {
        const rest = args.slice(ei + 2).filter((w) => !(w.static && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w.value)) && !(w.static && /^--(?:unset|modify)/.test(w.value)));
        if (rest.length) runCommand(rest, st, cx, info, fx);
      }
      break;
    default:
      block('unknown-tool', `cmake -E ${sub.value} is not a tool the guard knows. Use cmake -E with copy, rm, make_directory or similar, or run the command another way.`);
  }
}

const FD_VALUE_OPTS =new Set(['-e', '--extension', '-E', '--exclude', '-d', '--max-depth', '--min-depth', '--exact-depth', '-t', '--type', '-S', '--size', '-c', '--color', '-j', '--threads', '--changed-within', '--changed-before', '-o', '--owner', '--base-directory', '--path-separator', '--search-path', '--ignore-file', '--max-results', '--format']);

/** fd (fdfind): -x / --exec / -X / --exec-batch run a command on every result, like find -exec. */
function fdCommand(args, st, cx, info) {
  const starts = [];
  let cmd = null;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const v = w.static ? w.value : null;
    if (v === null) {
      starts.push(w);
      continue;
    }
    if (/^(?:-x|-X|--exec|--exec-batch)$/.test(v) || (/^-[A-Za-z]+$/.test(v) && /[xX]$/.test(v))) {
      cmd = [];
      for (i++; i < args.length && !(args[i].static && args[i].value === ';'); i++) {
        const c = args[i];
        cmd.push(c.static && c.value.includes('{') ? unknownWord('{}') : c);
      }
      break;
    }
    if (FD_VALUE_OPTS.has(v)) {
      i++;
      continue;
    }
    if (v[0] === '-') continue;
    if (/^[/~.]/.test(v) || v.includes('/')) starts.push(w);
  }
  if (!cmd || !cmd.length) return;
  if (starts.length === 0) starts.push(litWord('.', 0));
  const n = cmd[0].static ? normName(cmd[0].value) : null;
  if (n === null || FIND_DANGEROUS.has(n) || interpFamily(n)) checkDeleteTargets(starts, true, st, cx, { fromXargs: false });
  runCommand(cmd, st, cx, info, { fromXargs: false, findExec: true });
}

// ---------------------------------------------------------------- shells and interpreters

/** Paths named by "<" redirects: the code a shell or interpreter reads from stdin comes from there. */
function stdinFileCheck(name, info, st, cx, kind) {
  for (const w of info.inFiles || []) {
    const vs = expandWord(w, st, cx.env);
    if (!vs || vs.length !== 1) {
      block('shell-from-stdin', `${name} would run code read from a file that the guard cannot locate. Name the script file literally and pass it as an argument.`);
    }
    if (cx.written.has(lc(vs[0])) || (cx.edited && cx.edited.has(lc(vs[0])))) ranAfterWrite(vs[0], cx); // bash < FILE after FILE was written in the same command: the guard cannot have read it
    const text = readText(vs[0], cx);
    if (text === null) continue;
    if (kind === 'shell') scriptTripwire(vs[0], text, cx);
    else if (EXEC_APIS.some((a) => text.includes(a))) scriptFileCheck(w, st, cx, 'interp');
  }
}

const isStdinWord = (w) => {
  if (w.parts.some((p) => p.k === 'sub' && p.kind.startsWith('proc'))) return true;
  return w.static && (w.value === '-' || w.value === '/dev/stdin' || w.value.startsWith('/dev/fd/') || w.value.startsWith('/proc/self/fd/') || w.value.startsWith('/dev/tty') || /^php:\/\/(?:stdin|fd\/|input)/i.test(w.value));
};

/**
 * make runs every recipe line with $(SHELL): "make SHELL=./evil.sh" runs another program for each line. A makefile read from
 * stdin ("make -f -", "make -f /dev/stdin") is code the guard cannot see.
 */
function makeCommand(name, args, st, cx) {
  // a makefile written earlier in the same command (printf ... > DIR/Makefile; make -C DIR) is code the guard never saw
  if (st && cx) {
    let dir = st.cwd;
    const files = [];
    for (let k = 0; k < args.length; k++) {
      const w = args[k];
      if (!w.static) continue;
      const take = (x) => {
        const vs = x ? expandWord(x, st, cx.env) : null;
        return vs && vs.length === 1 ? vs[0] : null;
      };
      if (w.value === '-C' || w.value === '--directory') dir = take(args[k + 1]);
      else if (w.value.startsWith('--directory=')) dir = take(litWord(w.value.slice(12), 1));
      else if (/^-C./.test(w.value)) dir = take(litWord(w.value.slice(2), 1));
      else if (w.value === '-f' || w.value === '--file' || w.value === '--makefile') files.push(args[k + 1]);
      else if (w.value.startsWith('--file=') || w.value.startsWith('--makefile=')) files.push(litWord(w.value.slice(w.value.indexOf('=') + 1), 1));
    }
    const cands = [];
    for (const f of files) {
      const p = f && f.static ? f.value : null;
      if (p && dir) cands.push(p[0] === '/' ? p : canon(dir + '/' + p));
    }
    if (!files.length && dir) for (const n of ['GNUmakefile', 'makefile', 'Makefile']) cands.push(canon(dir + '/' + n));
    for (const p of cands) if (cx.written.has(lc(p)) || (cx.edited && cx.edited.has(lc(p)))) ranAfterWrite(p, cx);
  }
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    if (!w.static) {
      if (w.parts.some((p) => p.k === 'sub' && p.kind.startsWith('proc'))) block('code-from-stdin', `${name} would read a makefile from a process substitution, which the guard cannot see. Write the makefile with the Write tool and pass the file.`);
      continue;
    }
    const v = w.value;
    const ov = /^(?:SHELL|\.SHELLFLAGS|MAKESHELL|CONFIG_SHELL)=([\s\S]*)$/.exec(v);
    if (ov && !/^(?:\/bin|\/usr\/bin|\/usr\/local\/bin|\/opt\/homebrew\/bin)\/(?:sh|bash|zsh|dash)$/.test(ov[1]) && !v.startsWith('.SHELLFLAGS=-')) {
      block('interpreter-danger', `${name} ${v.split('=')[0]}=... makes make run another program for every recipe line, which the guard cannot check. Leave SHELL alone or use /bin/sh or /bin/bash.`);
    }
    let file = null;
    if (v === '-f' || v === '--file' || v === '--makefile') file = args[k + 1] || null;
    else if (v.startsWith('--file=') || v.startsWith('--makefile=')) file = litWord(v.slice(v.indexOf('=') + 1), 1);
    else if (/^-[A-Za-z]*f./.test(v) && !v.startsWith('--')) file = litWord(v.slice(v.indexOf('f') + 1), 1);
    if (file && (isStdinWord(file) || (file.static && file.value.startsWith('/proc/self/fd/')))) {
      block('code-from-stdin', `${name} would read a makefile from stdin, which the guard cannot see. Write the makefile with the Write tool and pass the file.`);
    }
  }
}

/** PowerShell, Nushell and other shells with their own syntax: a command string cannot be checked, and a script may not come from stdin. */
function altShellCommand(name, args, info) {
  let script = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!w.static) {
      script = true; // a script file given by a variable
      break;
    }
    const v = w.value.toLowerCase();
    if (/^[-/](?:c|command|commandwithargs|cwa|encodedcommand|ec|e|eval|execute|commands|x)$/.test(v) || v.startsWith('--commands=') || /^-c./.test(v) && !v.startsWith('--')) {
      block('interpreter-danger', `${name} -c/-Command runs a command string with its own syntax (Remove-Item, rm ...), which the guard cannot check. Write a script file with the Write tool and run that file.`);
    }
    if (v === '-file' || v === '-f' || v === '--file') {
      script = !(args[i + 1] && args[i + 1].static && args[i + 1].value === '-');
      break;
    }
    if (v === '-') break;
    if (v[0] !== '-') {
      script = true;
      break;
    }
  }
  if (!script && (info.pipeIn || info.hereIn || (info.inFiles && info.inFiles.length))) {
    block('shell-from-stdin', `${name} would run code read from stdin (a pipe, here-doc or file the guard cannot read). Save the script to a file, read it, then run the file.`);
  }
}

function shellCommand(name, args, st, cx, info, fx = {}) {
  let i = 0;
  let hasC = false;
  let hasS = false;
  const withArg = new Set(['-o', '+o', '-O', '+O', '--rcfile', '--init-file']);
  for (; i < args.length; i++) {
    const w = args[i];
    const v = w.static ? w.value : null;
    if (v === null) break;
    if (v === '--') {
      i++;
      break;
    }
    if (v.length > 1 && (v[0] === '-' || v[0] === '+')) {
      if (v[0] === '-' && v[1] !== '-' && v.includes('c', 1)) hasC = true;
      if (v === '-s') hasS = true;
      if (withArg.has(v) || /^[-+][A-Za-z]*[oO]$/.test(v)) i++; // a cluster that ends in o or O (-euo pipefail) takes the next word
      continue;
    }
    break;
  }
  const operands = args.slice(Math.min(i, args.length));
  // whatever the options look like, a word after them that names a script file is read (sh -c '. "$0"' FILE passes the script as $0)
  sweepScripts(operands.slice(hasC ? 1 : 0), st, cx);
  if (hasC) {
    const code = operands[0];
    if (!code) {
      if (fx.fromXargs) block('shell-from-stdin', `${name} -c under xargs or parallel runs a command that arrives as input, so the guard cannot check it. Write the command out.`);
      return;
    }
    // a literal, or text built only from variables with known values (sh -c "... $TMPDIR/x.log"): every possible text is checked
    let codes = code.static ? [code.value] : inlineCodes(code, st, cx.env);
    if (!codes) block('dynamic-command', `The string given to ${name} -c is not a literal, so the guard cannot tell what runs. Pass a literal command string.`);
    if (!code.static && codes.length > 1) {
      for (const c of codes) checkShellString(c, st, cx);
      return;
    }
    let text = codes[0];
    if (fx.fromXargs && fx.repl && text.includes(fx.repl)) text = text.split(fx.repl).join('${__XARGS}');
    checkShellString(text, st, cx);
    return;
  }
  if (operands.length && !hasS) {
    const script = operands[0];
    if (isStdinWord(script)) {
      block('shell-from-stdin', `${name} would run code from a process substitution or stdin, which the guard cannot see. Write the script to a file with the Write tool and run the file.`);
    }
    scriptFileCheck(script, st, cx, 'shell', true);
    return;
  }
  if (info.inFiles && info.inFiles.length) {
    stdinFileCheck(name, info, st, cx, 'shell');
    return;
  }
  if (info.pipeIn || info.hereIn) {
    block('shell-from-stdin', `${name} would run code that arrives on stdin (a pipe, here-doc, here-string or process substitution). Write the script to a file with the Write tool and run the file.`);
  }
}

function interpFamily(name) {
  if (/^(?:node|nodejs)\d*(?:\.\d+)*$/.test(name)) return 'node'; // node, node22, nodejs18
  if (name === 'bun' || name === 'deno') return name;
  if (/^(?:python|pypy)w?\d*(?:\.\d+)*[a-z]?$/.test(name)) return 'python'; // python3.13t, python3.12d, pythonw, pypy3.10
  if (name === 'tsx' || name === 'ts-node' || name === 'ts-node-esm' || name === 'babel-node') return 'node';
  if (name === 'osascript' || name === 'swift') return name;
  // versioned names: ruby3.3, perl5.36, php8.3, lua5.4
  const vm = /^(perl|ruby|php|lua)\d*(?:\.\d+)*$/.exec(name);
  if (vm) return vm[1];
  if (name === 'elixir' || name === 'iex') return 'elixir';
  if (name === 'erl' || name === 'erlang') return 'erlang';
  if (name === 'awk' || name === 'gawk' || name === 'nawk' || name === 'mawk') return 'awk';
  // more programs that run code given on the command line or on stdin
  if (/^(?:ipython|ipython3|bpython|ptpython)$/.test(name)) return 'python';
  if (name === 'irb' || name === 'pry') return 'ruby';
  if (name === 'luajit') return 'lua';
  if (name === 'rscript' || name === 'r') return 'r';
  if (name === 'julia' || name === 'emacs' || name === 'groovy') return name;
  if (/^(?:tclsh|wish|tclsh\d[\d.]*|wish\d[\d.]*)$/.test(name)) return 'tcl';
  return null;
}

const NODE_ARG = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--input-type', '--env-file', '--title']);
const BUN_SUBS = new Set(['install', 'add', 'remove', 'update', 'test', 'build', 'x', 'pm', 'create', 'init', 'upgrade', 'link', 'unlink', 'publish', 'outdated', 'patch', 'repl', 'i', 'a', 'rm']);

/** Find the inline code, the script file and the module/stdin markers in an interpreter command line. */
function scanInterp(family, args) {
  const r = { inline: [], script: null, module: false, stdin: false };
  const first = () => {
    for (let k = 0; k < args.length; k++) if (!(args[k].static && args[k].value[0] === '-' && args[k].value.length > 1)) return k;
    return -1;
  };
  switch (family) {
    case 'node': {
      for (let i = 0; i < args.length; i++) {
        const w = args[i];
        const v = w.static ? w.value : null;
        if (v === null) {
          r.script = w;
          break;
        }
        if (v === '--') {
          r.script = args[i + 1] || null;
          break;
        }
        if (v === '-') {
          r.stdin = true;
          break;
        }
        if (v === '-e' || v === '--eval' || v === '-p' || v === '--print' || v === '-pe' || v === '-ep') {
          r.inline.push(args[i + 1] || null);
          i++;
          continue;
        }
        if (v.startsWith('--eval=') || v.startsWith('--print=')) {
          r.inline.push(litWord(v.slice(v.indexOf('=') + 1), 1));
          continue;
        }
        if (['-r', '--require', '--import', '--loader', '--experimental-loader'].includes(v) && args[i + 1]) {
          (r.preload ||= []).push(args[i + 1]);
          i++;
          continue;
        }
        const pm = /^--(?:require|import|loader|experimental-loader)=([\s\S]*)$/.exec(v);
        if (pm) {
          (r.preload ||= []).push(litWord(pm[1], 1));
          continue;
        }
        if (NODE_ARG.has(v)) {
          i++;
          continue;
        }
        if (v[0] === '-') continue;
        r.script = w;
        break;
      }
      break;
    }
    case 'bun': {
      const ev = args.findIndex((x) => x.static && (x.value === '-e' || x.value === '--eval' || x.value === '-p' || x.value === '--print'));
      if (ev >= 0) {
        r.inline.push(args[ev + 1] || null);
        break;
      }
      const k = first();
      if (k < 0) break;
      const w = args[k];
      if (!w.static) {
        r.script = w;
        break;
      }
      if (w.value === 'run') {
        const n = args.slice(k + 1).find((x) => !(x.static && x.value[0] === '-'));
        if (n) r.script = n;
      } else if (!BUN_SUBS.has(w.value)) r.script = w;
      break;
    }
    case 'deno': {
      const k = first();
      if (k < 0) break;
      const w = args[k];
      const rest = args.slice(k + 1);
      // flags that carry code: deno run --eval CODE, deno repl --eval CODE, deno eval -p CODE (the code is the first word that is no flag)
      for (let j = 0; j < rest.length; j++) {
        const x = rest[j];
        if (!x.static) continue;
        const ev = /^(?:--eval|-e)(?:=([\s\S]*))?$/.exec(x.value);
        if (ev) {
          r.inline.push(ev[1] !== undefined ? litWord(ev[1], 1) : rest[j + 1] || null);
          if (ev[1] === undefined) j++;
        }
      }
      if (w.static && w.value === 'eval') {
        if (r.inline.length === 0) {
          let n = null;
          for (let j = 0; j < rest.length; j++) {
            const x = rest[j];
            if (x.static && x.value === '--ext') {
              j++; // its value (ts, js ...) is not the code
              continue;
            }
            if (!(x.static && x.value[0] === '-')) {
              n = x;
              break;
            }
          }
          r.inline.push(n);
        }
      } else if (w.static && w.value === 'run') {
        const n = rest.find((x) => !(x.static && x.value[0] === '-'));
        if (n && r.inline.length === 0) r.script = n;
      }
      break;
    }
    case 'python': {
      for (let i = 0; i < args.length; i++) {
        const w = args[i];
        const v = w.static ? w.value : null;
        if (v === null) {
          r.script = w;
          break;
        }
        if (v === '-') {
          r.stdin = true;
          break;
        }
        if (v === '--') {
          r.script = args[i + 1] || null;
          break;
        }
        if (v.startsWith('--')) continue;
        if (v[0] === '-' && v.length > 1) {
          let done = false;
          for (let c = 1; c < v.length; c++) {
            const ch = v[c];
            if (ch === 'c') {
              r.inline.push(args[i + 1] || null);
              done = true;
              break;
            }
            if (ch === 'm') {
              r.module = true;
              const glued = v.slice(c + 1);
              r.modName = glued || (args[i + 1] && args[i + 1].static ? args[i + 1].value : '');
              r.modArgs = args.slice(i + (glued ? 1 : 2));
              done = true;
              break;
            }
            if ('WXQ'.includes(ch)) {
              if (c === v.length - 1) i++;
              break;
            }
          }
          if (done) break;
          continue;
        }
        r.script = w;
        break;
      }
      break;
    }
    case 'perl':
    case 'ruby': {
      const attach = family === 'perl' ? 'iIMmFCdDx' : 'IrCxFEKW';
      for (let i = 0; i < args.length; i++) {
        const w = args[i];
        const v = w.static ? w.value : null;
        if (v === null) {
          r.script = w;
          break;
        }
        if (v === '--') {
          r.script = args[i + 1] || null;
          break;
        }
        if (v === '-') {
          r.stdin = true;
          break;
        }
        if (v.startsWith('--')) continue;
        if (v[0] === '-' && v.length > 1) {
          for (let c = 1; c < v.length; c++) {
            const ch = v[c];
            if (ch === 'e' || (family === 'perl' && ch === 'E')) {
              // the code is the rest of this word when there is some (-e'code', -pe'code'), else the next word
              const glued = v.slice(c + 1);
              if (glued !== '') r.inline.push(litWord(glued, 1));
              else {
                r.inline.push(args[i + 1] || null);
                i++;
              }
              break;
            }
            if (attach.includes(ch)) {
              if (c === v.length - 1 && ((family === 'ruby' && (ch === 'I' || ch === 'r')) || (family === 'perl' && ch === 'I'))) i++;
              break;
            }
          }
          continue;
        }
        r.script = w;
        break;
      }
      break;
    }
    case 'php':
    case 'lua':
    case 'osascript':
    case 'swift':
    case 'r':
    case 'julia':
    case 'emacs':
    case 'groovy':
    case 'elixir':
    case 'erlang':
    case 'tcl': {
      // Per program: flags whose value is code (CODE), a script file (FILE) or something else (VALUE). A value is the rest of the
      // same word when there is some (php -r'code', lua -e'code', osascript -e'code'), else the next word. Unknown flags have no value.
      const spec = {
        php: { CODE: ['r', 'B', 'R', 'E'], FILE: ['f', 'F'], VALUE: ['c', 'd', 'z', 'S', 't'] },
        lua: { CODE: ['e'], FILE: [], VALUE: ['l'] },
        osascript: { CODE: ['e'], FILE: [], VALUE: ['l'] },
        swift: { CODE: ['e'], FILE: [], VALUE: [] },
        r: { CODE: ['e'], FILE: ['f'], VALUE: [] },
        julia: { CODE: ['e', 'E'], FILE: ['L'], VALUE: ['p', 't', 'C', 'J', 'o'] },
        groovy: { CODE: ['e'], FILE: [], VALUE: ['cp', 'classpath', 'c'] },
        elixir: { CODE: ['e'], FILE: [], VALUE: ['pa', 'pz', 'r', 'S', 'name', 'sname', 'cookie'] },
        erlang: { CODE: [], FILE: [], VALUE: [] },
        tcl: { CODE: [], FILE: [], VALUE: [] },
        emacs: { CODE: [], FILE: ['l'], VALUE: [] },
      }[family];
      const longCode = family === 'julia' ? ['eval', 'print'] : family === 'emacs' ? ['eval', 'execute'] : family === 'erlang' ? ['eval'] : [];
      const longFile = family === 'emacs' ? ['load', 'script', 'file'] : family === 'julia' ? ['load'] : family === 'r' ? ['file'] : [];
      for (let i = 0; i < args.length; i++) {
        const w = args[i];
        const v = w.static ? w.value : null;
        if (v === null) {
          r.script = w;
          break;
        }
        if (v === '-' && (family === 'lua' || family === 'r')) {
          r.stdin = true;
          break;
        }
        if (v === '--') {
          if (family !== 'emacs') r.script = args[i + 1] || null;
          break;
        }
        if (v[0] === '-' && v.length > 1) {
          // long options (--eval=CODE, --eval CODE, Emacs also -eval)
          const m = /^--?([A-Za-z][A-Za-z-]*)(?:=([\s\S]*))?$/.exec(v);
          if (m && (v.startsWith('--') || family === 'emacs' || family === 'erlang') && (longCode.includes(m[1]) || longFile.includes(m[1]))) {
            const val = m[2] !== undefined ? litWord(m[2], 1) : args[i + 1] || null;
            if (m[2] === undefined) i++;
            if (longCode.includes(m[1])) r.inline.push(val);
            else r.script = val;
            if (r.script) break;
            continue;
          }
          const f = v[1];
          const glued = v.slice(2);
          if (!v.startsWith('--') && spec.CODE.includes(f)) {
            if (glued !== '') r.inline.push(litWord(glued, 1));
            else {
              r.inline.push(args[i + 1] || null);
              i++;
            }
            continue;
          }
          if (!v.startsWith('--') && spec.FILE.includes(f)) {
            const fw = glued !== '' ? litWord(glued, 1) : args[i + 1] || null;
            if (glued === '') i++;
            if (fw) {
              r.script = fw;
              break;
            }
            continue;
          }
          if (!v.startsWith('--') && spec.VALUE.includes(f) && glued === '') i++;
          // osascript -s FLAGS takes the flags as the next word
          if (family === 'osascript' && v === '-s') i++;
          continue;
        }
        if (family === 'emacs') continue; // a file to visit: --eval and --load may still follow
        r.script = w;
        break;
      }
      break;
    }
    case 'awk': {
      for (let i = 0; i < args.length; i++) {
        const w = args[i];
        const v = w.static ? w.value : null;
        if (v === null) {
          r.inline.push(w);
          break;
        }
        if (v === '--') {
          if (args[i + 1]) r.inline.push(args[i + 1]);
          break;
        }
        if (v === '-f' || v === '--file' || v.startsWith('--file=') || (v.startsWith('-f') && v.length > 2)) {
          const f = v === '-f' || v === '--file' ? args[i + 1] : litWord(v.startsWith('--file=') ? v.slice(7) : v.slice(2), 1);
          if (f) {
            r.script = f; // the program is in a file: it is checked there
            r.awkFile = true;
            r.progIdx = i + (v === '-f' || v === '--file' ? 1 : 0);
          } else r.module = true;
          break;
        }
        if (v.startsWith('--source=')) {
          r.inline.push(litWord(v.slice(9), 1)); // gawk --source=PROGRAM
          continue;
        }
        if (v === '-e' || v === '--source') {
          r.inline.push(args[i + 1] || null);
          i++;
          continue;
        }
        // gawk -i inplace (or -iinplace, --include=inplace): the file operands are rewritten in place
        if (v === '-i' || v === '--include') {
          if (args[i + 1] && args[i + 1].static && /inplace/.test(args[i + 1].value)) r.awkInplace = true;
          i++;
          continue;
        }
        if (/^-i.*inplace|^--include=.*inplace/.test(v)) {
          r.awkInplace = true;
          continue;
        }
        if (v === '-F' || v === '-v' || v === '-W' || v === '-l' || v === '-E') {
          i++;
          continue;
        }
        if (v[0] === '-' && v.length > 1) continue;
        r.inline.push(w);
        r.progIdx = i;
        break;
      }
      break;
    }
    default:
      break;
  }
  return r;
}

/**
 * The possible texts of an inline-code word: [text] for a literal or for a word whose variables all have known values, or
 * one text per value when it uses a loop variable over a literal list (for s in 1 2 3; do python3 -c "...$s..."). null when
 * any part is unknown (a command substitution, an unset variable, an unquoted variable that the shell would split).
 */
function inlineCodes(w, st, env) {
  if (w.static) return [w.value];
  let outs = [''];
  for (const p of w.parts) {
    let alts;
    if (p.k === 'lit') alts = [p.v];
    else if (p.k === 'var' && !p.complex && p.q !== 0) {
      const rec = p.name ? st.vars.get(p.name) : null;
      const v = resolveVar(p, st, env);
      if (typeof v === 'string') alts = [v];
      else if (rec && rec.loopVar && Array.isArray(rec.cands) && rec.cands.length) alts = rec.cands;
      else return null;
    } else return null;
    if (outs.length * alts.length > 64) return null;
    outs = outs.flatMap((o) => alts.map((a) => o + a));
  }
  return outs;
}

/** Absolute path text from inline code ("~/x" or "/x"). */
function inlinePath(p, env) {
  if (p === '~') return env.home;
  if (p.startsWith('~/')) return canon(env.home + p.slice(1));
  return canon(p);
}

function interpCommand(name, family, args, st, cx, info, fx = {}) {
  const env = cx.env;
  // perl -pi -e CODE FILE and ruby -pi -e CODE FILE edit FILE in place
  if ((family === 'perl' || family === 'ruby') && args.some((w) => w.static && /^-[A-Za-z]*i/.test(w.value))) {
    for (const w of perlFiles(args)) writeWordCheck(w, st, cx, { ...fx, findExec: false, inPlace: true });
  }
  // php -S HOST:PORT [-t DIR] and ruby -run -e httpd DIR serve a folder over HTTP: it must not hold secrets
  if (family === 'php' && args.some((w) => w.static && w.value === '-S')) {
    const k = args.findIndex((w) => w.static && w.value === '-t');
    const dir = k >= 0 ? args[k + 1] : null;
    const vs = dir ? expandWordAll(dir, st, env) : st.cwd ? [st.cwd] : null;
    if (!vs) block('secret', 'php -S serves a folder that the guard cannot locate. Name it with -t DIR inside a project.');
    secretTree(vs, dir ? dir.raw : 'the current folder', env);
  }
  if (family === 'ruby' && args.some((w) => w.static && w.value === 'httpd')) {
    const k = args.findIndex((w) => w.static && w.value === 'httpd');
    const dir = args[k + 1] && !(args[k + 1].static && args[k + 1].value[0] === '-') ? args[k + 1] : null;
    const vs = dir ? expandWordAll(dir, st, env) : st.cwd ? [st.cwd] : null;
    if (!vs) block('secret', 'ruby httpd serves a folder that the guard cannot locate. Name it inside a project.');
    secretTree(vs, dir ? dir.raw : 'the current folder', env);
  }
  // ruby -run -e cp|mv|rm|ln|mkdir|touch|install|chmod -- ARGS is Ruby's "un" library: the same commands as the shell, so check them as such
  if (family === 'ruby' && args.some((w, k) => w.static && (w.value === '-run' || (w.value === '-r' && args[k + 1] && args[k + 1].static && args[k + 1].value === 'un')))) {
    const ei = args.findIndex((w) => w.static && w.value === '-e');
    const cmdW = ei >= 0 ? args[ei + 1] : null;
    if (cmdW && cmdW.static && ['cp', 'mv', 'rm', 'ln', 'mkdir', 'rmdir', 'touch', 'install', 'chmod'].includes(cmdW.value)) {
      const rest = args.slice(ei + 2);
      runCommand([cmdW, ...(rest[0] && rest[0].static && rest[0].value === '--' ? rest.slice(1) : rest)], st, cx, info, fx);
    } else if (cmdW && !cmdW.static) block('interpreter-danger', 'The ruby -run command is not a literal, so the guard cannot check it.');
  }
  const r = scanInterp(family, args);
  if (!r.inline.length) sweepScripts(args, st, cx); // (with inline code the file operands are data, not scripts) option arguments the scanner does not know (--stack-size 2000, -m pytest FILE) must not hide the script
  // deno run https://... and friends: code downloaded from the network is run without anyone having read it
  if (r.script && r.script.static && /^(?:https?|ftp):\/\//i.test(r.script.value)) {
    block('interpreter-danger', `${name} would run a script downloaded from the network, which the guard cannot read. Download it with curl -o into a temp folder, read it, then run the file.`);
  }
  // node -r / --require / --import / --loader PRELOAD: a data: URL is code, /dev/stdin is code from stdin
  for (const pre of r.preload || []) {
    if (!pre.static) block('interpreter-danger', `The module given to ${name} -r/--import is not a literal, so the guard cannot check it.`);
    if (isStdinWord(pre)) block('code-from-stdin', `${name} would run code from stdin or a process substitution (--require/--import), which the guard cannot see. Write the script to a file with the Write tool.`);
    const du = /^data:[^,]*,([\s\S]*)$/i.exec(pre.value);
    if (du) {
      const base64 = /^data:[^,]*;base64,/i.test(pre.value);
      let code;
      try {
        code = base64 ? Buffer.from(du[1], 'base64').toString('utf8') : decodeURIComponent(du[1]);
      } catch {
        code = du[1];
      }
      r.inline.push(litWord(code, 1));
    } else {
      scriptFileCheck(pre, st, cx, 'interp'); // the preloaded module runs before the script: read it like the script
    }
  }
  if (family === 'awk' && r.awkInplace && r.progIdx !== undefined) {
    for (const w of args.slice(r.progIdx + 1)) if (!(w.static && w.value[0] === '-')) writeWordCheck(w, st, cx, { ...fx, findExec: false });
  }
  if (r.inline.length) {
    for (const c of r.inline) {
      // a literal, or text built only from variables with known values (a loop over a literal list): every possible text is checked
      const codes = c ? inlineCodes(c, st, env) : null;
      if (!codes) {
        block('interpreter-danger', `The inline code given to ${name} is not a literal string, so the guard cannot check it. Write a script file with the Write tool and run that.`);
      }
      for (const code of codes) {
      if (code.length > 20000) block('interpreter-danger', `The inline code given to ${name} is very long. Write a script file with the Write tool and run that file.`);
      if (fx.fromXargs && (fx.repl ? code.includes(fx.repl) : false)) {
        block('interpreter-danger', `The inline code given to ${name} contains the xargs placeholder, so the guard cannot know what it runs. Write a script file and pass the items as arguments.`);
      }
      if (family === 'awk') {
        const bad = awkDanger(code);
        if (bad) block('interpreter-danger', `Inline awk code contains ${bad}, which runs other programs. Write a script file with the Write tool and run that file.`);
        for (const f of awkRedirects(code)) writeWordCheck(litWord(f, 1), st, cx, fx);
      } else {
        const bad = badInline(code, family);
        if (bad) {
          block('interpreter-danger', `Inline ${name} code contains "${bad}", which deletes files or runs other programs. Write a script file with the Write tool and run that file.`);
        }
      }
      const leak = envDump(code);
      if (leak) block('secret', `Inline ${name} code reads ${leak}, which would expose secrets. Read only the plain variables you need.`);
      // require('FILE') / import('FILE') / import ... from 'FILE' / python exec(open('FILE')) in inline code loads a file: read it like a script
      if (family !== 'awk' && code.length < 20000) {
        const lre = /(?:require|import|execfile|runpy\.run_path)\s*\(\s*(['"`])([^'"`\n]{1,300})\1|\bfrom\s+(['"])([^'"\n]{1,300})\3/g;
        let lm;
        let ln = 0;
        while ((lm = lre.exec(code)) !== null && ln++ < 16) {
          const target = lm[2] || lm[4];
          if (/^(?:\/|\.\/|\.\.\/|~\/)/.test(target)) scriptFileCheck(litWord(target.startsWith('~/') ? env.home + target.slice(1) : target, 1), st, cx, 'interp');
        }
      }
      // a path in the code that is a secret file (.env, ~/.ssh/id_rsa, ~/.aws/credentials ...): reading it prints it
      for (const t of pathTokens(joinLiterals(code))) {
        const cands = [];
        if (t === '~' || t.startsWith('~/')) cands.push(inlinePath(t, env));
        else if (t.startsWith('/')) cands.push(canon(t), canon(env.home + t)); // "/x" may be appended to the home folder: homedir() + '/.ssh/id_rsa'
        else cands.push(canon(env.home + '/' + t));
        for (const cand of cands) {
          const sv = secretVerdict(cand, env, 'read');
          if (sv) block('secret', `Inline ${name} code names "${t}", a secret file (${sv.reason}) Read only the files you need with the Read tool, or write a script file.`);
        }
      }
      if (family === 'osascript') {
        const o = osascriptDanger(code);
        if (o && o.reason) block('interpreter-danger', `Inline AppleScript contains "${o.reason}", which deletes files or runs other programs. Write a script file and run that.`);
        if (o && o.tabs && env.scopeProject) block('open-tabs', "never script the owner's installed Tabs app while testing. Launch your own build from a temp folder instead.");
      }
      const mut = family === 'awk' ? null : inlineMutation(code);
      if (mut) {
        // every string in code that writes files may be a file it writes: running one of them later in this line is run-written-file
        const lits = joinLiterals(code);
        const sre = /(['"`])([^'"`\n\\]{1,300})\1/g;
        let sm;
        let sn = 0;
        while ((sm = sre.exec(lits)) !== null && sn++ < 64) {
          const s = sm[2];
          if (/^(?:~\/|\/)/.test(s)) cx.written.add(lc(inlinePath(s, env)));
          else if (st.cwd && /^[A-Za-z0-9_.][^\s]*$/.test(s)) cx.written.add(lc(canon(st.cwd + '/' + s)));
        }
        if (mut.home) block('interpreter-danger', `Inline ${name} code changes files under a path built from the home folder, which the guard cannot check. Use a literal path inside an allowed zone.`);
        for (const p of mut.paths) {
          const abs = inlinePath(p, env);
          if (mut.moves) {
            const v = deleteVerdict(abs, true, env);
            if (v) block(v.rule, v.reason);
          }
          const v2 = writeVerdict(abs, env);
          if (v2) block(v2.rule, v2.reason);
        }
      }
      }
    }
    return;
  }
  if (r.modName) {
    const mod = r.modName;
    if (['runpy', 'code', 'pdb', 'pty', 'idlelib', 'cProfile', 'profile', 'trace', 'timeit', 'IPython'].includes(mod)) {
      if (mod === 'timeit') {
        for (const w of r.modArgs || []) {
          if (!w.static) block('interpreter-danger', 'python -m timeit is given something that is not a literal.');
          const bad = badInline(w.value, 'python');
          if (bad) block('interpreter-danger', `python -m timeit runs its arguments as code and one contains "${bad}". Write a script file instead.`);
        }
      } else {
        block('interpreter-danger', `python -m ${mod} runs code that the guard cannot see. Write a script file with the Write tool and run that file.`);
      }
    }
    // python -m zipfile / tarfile: -e ARCHIVE [DIR] extracts into DIR (or the working folder), -c ARCHIVE FILES writes ARCHIVE; json.tool IN OUT writes OUT
    if (mod === 'zipfile' || mod === 'tarfile') {
      const a = (r.modArgs || []).filter((w) => !(w.static && w.value[0] === '-' && w.value.length > 2));
      const flag = (r.modArgs || []).find((w) => w.static && /^-[ecl t]$/.test(w.value));
      const ops = a.filter((w) => !(w.static && /^-[A-Za-z]$/.test(w.value)));
      if (flag && flag.value === '-e') {
        if (ops[1]) writeWordCheck(ops[1], st, cx, fx);
        else cwdWrite(st, cx);
      } else if (flag && flag.value === '-c' && ops[0]) writeWordCheck(ops[0], st, cx, fx);
      else if (!flag) block('interpreter-danger', `python -m ${mod} is given options the guard does not know. Use -e (extract), -c (create) or -l (list) with literal names.`);
    }
    if (mod === 'json.tool' || mod === 'json') {
      const ops = (r.modArgs || []).filter((w) => !(w.static && w.value[0] === '-'));
      if (ops[1]) writeWordCheck(ops[1], st, cx, fx);
      if ((r.modArgs || []).some((w) => w.static && w.value === '--json-lines') && ops.length < 2) { /* stdout */ }
    }
    if (mod === 'venv' || mod === 'virtualenv') {
      // --clear deletes the contents of the environment folder first
      const a = r.modArgs || [];
      if (a.some((w) => w.static && /^--clear$/.test(w.value))) {
        checkDeleteTargets(a.filter((w) => !(w.static && w.value[0] === '-')), true, st, cx, fx);
      }
    }
    if (mod === 'http.server' || mod === 'SimpleHTTPServer') {
      const a = r.modArgs || [];
      let dir = null;
      for (let k = 0; k < a.length; k++) if (a[k].static && (a[k].value === '-d' || a[k].value === '--directory')) dir = a[k + 1] || null;
      const vs = dir ? expandWord(dir, st, env) : st.cwd ? [st.cwd] : null;
      if (vs) secretTree(vs, dir ? dir.raw : 'the current folder', env);
    }
    return;
  }
  if (r.script && isStdinWord(r.script)) {
    block('code-from-stdin', `${name} would run code from a process substitution or stdin, which the guard cannot see. Write the script to a file with the Write tool and run the file.`);
  }
  if (r.script) {
    scriptFileCheck(r.script, st, cx, 'interp');
    if (r.awkFile) {
      const vs = expandWord(r.script, st, env);
      const text = vs && vs.length === 1 ? readText(vs[0], cx) : null;
      const bad = text !== null ? awkDanger(text) : null;
      if (bad) block('script-exec-danger', `The awk program ${vs[0]} contains ${bad}, which runs other programs.`);
    }
    return;
  }
  if (r.module) return;
  if (r.stdin || info.inFiles?.length || info.pipeIn || info.hereIn) {
    if (info.inFiles && info.inFiles.length) {
      stdinFileCheck(name, info, st, cx, 'interp');
      return;
    }
    if (info.pipeIn || info.hereIn || r.stdin) {
      block('code-from-stdin', `${name} would run code that arrives on stdin (a pipe, here-doc, here-string or process substitution). Write the script to a file with the Write tool and run the file, or pass the code with -c or -e.`);
    }
  }
}

// ---------------------------------------------------------------- script files (section D2)

const SHEBANG = /^#!\s*(?:\/usr\/bin\/env\s+(?:-S\s+)?)?(?:\S*\/)?(?:sh|bash|zsh|dash|ksh)(?:\s|$)/;
const EXEC_APIS = [
  'child_process', 'execSync', 'execFileSync', 'spawnSync', 'spawn(', 'exec(', 'execFile(', 'system(',
  'subprocess', 'os.system', 'popen', 'Popen', 'Bun.spawn', 'Deno.Command', 'Deno.run',
];

/** Text of a regular file of at most 1 MB that looks like text, or null. Each file is read at most once. */
function readText(p, cx) {
  if (cx.files.has(p)) return cx.files.get(p);
  let text = null;
  try {
    const s = fs.statSync(p);
    if (s.isFile() && s.size <= 1048576) {
      const buf = fs.readFileSync(p);
      if (!buf.subarray(0, 8192).includes(0)) text = buf.toString('utf8');
    }
  } catch {
    text = null;
  }
  cx.files.set(p, text);
  return text;
}

function scriptTripwire(p, text, cx) {
  const hit = findTripwire(text, cx.env, { file: true });
  if (hit) {
    block('script-danger', `The script ${p} contains ${hit.id} ${hit.name} text at line ${hit.line} (${hit.detail}). Running a script that contains destructive commands is not allowed; fix or rewrite the script.`);
  }
}

/** Does the glob pattern match this name? An iterative matcher (no regular expression, so no backtracking blow-up): * ? and [..] (any one character). */
function globNameMatch(pat, name) {
  let pi = 0;
  let ni = 0;
  let star = -1;
  let mark = 0;
  let steps = 0;
  while (ni < name.length) {
    if (++steps > 200000) return true; // too much work: treat as a match (more files get read, never fewer)
    const c = pat[pi];
    if (c === '*') {
      star = pi++;
      mark = ni;
    } else if (c === '?' || (c === '[' && pat.indexOf(']', pi + 2) > 0) || (c !== undefined && c.toLowerCase() === name[ni].toLowerCase())) {
      if (c === '[') pi = pat.indexOf(']', pi + 2);
      pi++;
      ni++;
    } else if (star >= 0) {
      pi = star + 1;
      ni = ++mark;
    } else return false;
  }
  while (pat[pi] === '*') pi++;
  return pi === pat.length;
}

/** The real files a glob word names: every segment that holds a glob is matched against the real folder (at most 16 per level). */
function expandGlobFiles(word, st, env) {
  let raw = word.raw.replace(/['"\\]/g, '');
  if (/[$`]/.test(raw)) return [];
  let base;
  if (raw[0] === '~') {
    raw = env.home + raw.slice(1);
    base = '/';
  } else if (raw[0] === '/') base = '/';
  else if (st.cwd) base = st.cwd;
  else return [];
  const segs = raw.split('/').filter((s) => s !== '' && s !== '.');
  if (segs.length > 24) return [];
  let cur = [base];
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    const next = [];
    for (const d of cur) {
      if (!/[*?[]/.test(seg)) {
        next.push((d === '/' ? '' : d) + '/' + seg);
        continue;
      }
      let names = [];
      try {
        names = fs.readdirSync(d).slice(0, 5000).filter((n) => (n[0] !== '.' || seg[0] === '.') && globNameMatch(seg, n)).sort().slice(0, 16);
      } catch {
        names = [];
      }
      for (const n of names) next.push((d === '/' ? '' : d) + '/' + n);
    }
    cur = next.slice(0, 16);
    if (!cur.length) break;
  }
  return cur.map((p) => canon(p));
}

/** The script that a shell or an interpreter is asked to run: read it and check its text. strict: a name the guard cannot work out blocks. */
function scriptFileCheck(word, st, cx, kind, strict = false) {
  if (word.hasBrace && !word.hasGlob) {
    // sh shell-{danger,x}.sh: the shell runs one of the expansions; read each
    const all = expandWordAll(word, st, cx.env, 16);
    if (all && all.length > 1) {
      for (const p of all) scriptFileCheck(litWord(p, 1), st, cx, kind, strict);
      return;
    }
  }
  const vs = expandWord(word, st, cx.env);
  if (word.hasGlob && !word.hasBrace && word.raw.length < 500) {
    // a glob in the script name (bash shell-dang*.sh, bash /x/fix*/a.sh): the shell runs the first file it matches; check every
    // file the glob matches in the real folders (a glob in any segment, matched without a regular expression)
    if ((word.raw.match(/\*/g) || []).length > 3) block('dynamic-command', `The script name "${word.raw.slice(0, 80)}" has more than 3 wildcards (*), which is more pattern than a script name needs. Name the script, or use fewer wildcards.`);
    for (const f of expandGlobFiles(word, st, cx.env)) scriptFileCheck(litWord(f, 1), st, cx, kind);
    return;
  }
  if (!vs || vs.length !== 1) {
    // R10-4: the shell is asked to run a file whose name the guard cannot work out (sh $(echo FILE), sh $f in a read loop)
    // (a positional parameter such as $0 in sh -c '. "$0"' FILE is not a surprise: the file after the string is read by the sweep)
    const positional = word.parts.some((p) => p.k === 'var' && (/^\d+$/.test(String(p.name)) || p.special));
    if (strict && !word.hasBrace && !positional) {
      block('dynamic-command', `The script "${word.raw}" is not a literal path, so the guard cannot read it before it runs. Pass the script as a literal path (a variable the command sets earlier in the same line is fine).`);
    }
    return;
  }
  const p = vs[0];
  ranAfterWrite(p, cx);
  const text = readText(p, cx);
  if (text === null) return;
  if (kind === 'shell') {
    scriptTripwire(p, text, cx);
    return;
  }
  if (!EXEC_APIS.some((a) => text.includes(a))) return;
  // A test file of the project (name.test.ts, name.spec.js) that uses child_process and also holds destructive command text
  // is a test OF a detector or a runner: the text is test data. Such a file can already be run unchecked with vitest, so it is
  // not scanned here. Files outside the project, and files with any other name, are scanned as before.
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(p) && lc(p).startsWith(cx.env.PLc + '/')) return;
  const hit = findTripwire(text, cx.env, { file: true, noT5: true });
  if (hit) {
    block('script-exec-danger', `The script ${p} runs other programs (it uses an exec API) and contains ${hit.id} ${hit.name} text at line ${hit.line} (${hit.detail}). A script that can run destructive command text is not allowed. To run a product test file that only holds such text as test data, use pnpm exec vitest run <file> instead of tsx --test, or ask the main session.`);
  }
}

/**
 * Safety net for runners whose option list the guard does not fully know (node --stack-size 2000 FILE, python -m pytest FILE,
 * bash -euo pipefail FILE, ssh-agent FILE): every word that names an existing script file (by extension or by a shell shebang)
 * is read like a script that is run. A word that is not such a file costs nothing.
 */
function sweepScripts(words, st, cx) {
  let n = 0; // script files read (R10-2: the cap counts files, not words, and going over it blocks instead of stopping silently)
  for (const w of words) {
    if (w.static && (w.value === '' || w.value[0] === '-')) continue;
    // a glob (in any segment) names real files: read the ones that are scripts
    const vs = w.hasGlob && !w.hasBrace ? (w.raw.length < 500 ? expandGlobFiles(w, st, cx.env) : null) : expandWordAll(w, st, cx.env, 8);
    if (!vs) continue;
    for (const p of vs.slice(0, 16)) {
      if (!p || p[0] !== '/') continue;
      let kind = null;
      if (/\.(?:sh|bash|zsh|ksh|command)$/i.test(p)) kind = 'shell';
      else if (/\.(?:[cm]?[jt]sx?|py|rb|pl|php|lua)$/i.test(p)) kind = 'interp';
      else {
        const text = readText(p, cx);
        if (text !== null && SHEBANG.test(text.slice(0, 300))) kind = 'shell';
      }
      if (kind) {
        if (++n > 24) block('script-sweep', 'This command line names more than 24 script files, which is too many to read before they run. Run fewer scripts per command.');
        scriptFileCheck(litWord(p, 1), st, cx, kind);
      }
    }
  }
}

/** echo SCRIPT | xargs -I{} sh {}: the script path travels through the pipe, so the earlier stages' words are read as scripts. */
function pipeScriptFlow(node, st, cx) {
  for (let j = 1; j < node.stages.length; j++) {
    const s = node.stages[j];
    if (s.t !== 'simple') continue;
    const xi = s.words.findIndex((w) => w.static && normName(w.value) === 'xargs');
    if (xi < 0) continue;
    const cmd = s.words.slice(xi + 1 + skipOpts(s.words.slice(xi + 1), XARGS_ARG))[0];
    if (!cmd || !cmd.static) continue;
    const cn = normName(cmd.value);
    if (!SHELLS.has(cn) && !interpFamily(cn)) continue;
    for (let i = 0; i < j; i++) {
      const p = node.stages[i];
      if (p.t === 'simple') sweepScripts(p.words.slice(1), st, cx);
    }
  }
}

/** A command word that is a path to a shell script: check the script's text. */
function scriptCommandWord(w0, st, cx) {
  const vs = expandWord(w0, st, cx.env);
  if (!vs || vs.length !== 1) return;
  const p = vs[0];
  ranAfterWrite(p, cx);
  const text = readText(p, cx);
  if (text === null) return;
  if (!/\.(?:sh|bash|zsh|command)$/i.test(p) && !SHEBANG.test(text.slice(0, 300))) return;
  scriptTripwire(p, text, cx);
}

// ---------------------------------------------------------------- secrets and environment

/** Rebuild a word with its first literal part replaced (for "@file", "key=value", "--opt=value"). */
function withFirstLit(w, text) {
  const parts = w.parts.slice();
  const p0 = parts[0];
  if (text === '') parts.shift();
  else parts[0] = { ...p0, v: text };
  return finishWord(parts, w.raw);
}

/** decodeURIComponent that keeps the text as it is when it is not valid percent-encoding. */
function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The words a single argument may really name: itself, without "@", after "=", and the pieces of "REV:path". */
function secretVariants(w) {
  const out = [w];
  // curl file:///path and file://localhost/path read the local file: check the path part
  if (w.static) {
    const fu = /^file:(?:\/\/(?:localhost)?)?(\/[\s\S]*)$/i.exec(w.value); // file:///p, file://localhost/p and the sqlite form file:/p
    if (fu) out.push(litWord(decodeURIComponentSafe(fu[1].replace(/[?#][\s\S]*$/, "")), 1));
  }
  const p0 = w.parts[0];
  if (!p0 || p0.k !== 'lit') return out;
  let cur = w;
  let t = p0.v;
  // a short option with its value stuck to it, alone or at the end of a cluster: curl -T/path -K.aws/x -b/path -sT/path
  if (t.length > 2 && t[0] === '-' && t[1] !== '-') {
    for (let k = 2; k < Math.min(t.length, 5); k++) {
      if (/[A-Za-z]/.test(t[k - 1]) && /[/~.$]/.test(t[k])) out.push(withFirstLit(w, t.slice(k)));
    }
  }
  const eq = t.indexOf('=');
  if (eq >= 0) {
    cur = withFirstLit(w, t.slice(eq + 1));
    out.push(cur);
    t = t.slice(eq + 1);
  }
  if (t[0] === '@' || t[0] === '<') out.push(withFirstLit(cur, t.slice(1))); // curl -F name=@file, name=<file
  else {
    // curl --data-urlencode name@file
    const at = t.indexOf('@');
    if (at > 0 && !t.includes('://')) out.push(withFirstLit(cur, t.slice(at + 1)));
  }
  // curl -F f=@file;type=text/plain: the file name ends at the ";"
  const semi = t.indexOf(';');
  if (semi > 0) out.push(withFirstLit(cur, t.slice(0, semi).replace(/^[@<]/, '')));
  if (w.static && w.value.includes(':') && !w.value.includes('://')) {
    for (const piece of w.value.split(':')) if (piece !== '' && piece !== w.value) out.push(litWord(piece, 1));
  }
  return out;
}

const SECRET_NAMES = ['.env', '.env.local', '.env.development', '.env.production', '.env.test', '.env.staging', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'];

/** Could a glob (the last path segment) match one of the well-known secret file names? */
export function globCouldBeSecret(segment, dotsOk = false) {
  segment = squeezeRuns(segment.slice(0, 512), '*');
  if (!/[*?[]/.test(segment)) return false;
  const lits = segment.replace(/[*?[\]]/g, '');
  // ".*" (every dotfile, so .env too) counts in a Grep glob (dotsOk); a bare "*" does not
  if (lits.length < 2 && !(dotsOk && segment[0] === '.')) return false;
  let re = '';
  for (let i = 0; i < segment.length && re.length < 400; i++) {
    const c = segment[i];
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (c === '[') {
      const j = segment.indexOf(']', i + 2);
      if (j < 0) re += '\\[';
      else {
        re += '[' + segment.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']';
        i = j;
      }
    } else re += c.replace(/[.+^${}()|\\/]/g, '\\$&');
  }
  let rx;
  try {
    rx = new RegExp('^' + re + '$');
  } catch {
    return false;
  }
  const dotStart = segment[0] === '.';
  return SECRET_NAMES.some((n) => (n[0] !== '.' || dotStart || dotsOk) && rx.test(n));
}

/**
 * Does a find -name / --include pattern look for secret files: .env files, SSH keys (id_*), key and certificate
 * containers (*.pem, *.key, *.p12 ...), or files named like credentials, tokens and passwords?
 */
export function findNameIsSecret(seg0, strict = false) {
  const seg = String(seg0).slice(String(seg0).lastIndexOf('/') + 1);
  const l = seg.toLowerCase();
  if (secretByName(seg.replace(/\*+$/, ''), 'read') || globCouldBeSecret(seg, true) || /^\.env/.test(l)) return true;
  if (/^id_|^\*?id_(?:rsa|dsa|ecdsa|ed25519)/.test(l)) return true;
  if (/\.(?:pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx|asc)[*?]*$/.test(l)) return true;
  if (!strict && /credential|secret|token|passw|private[_-]?key/.test(l)) return true;
  return false;
}

/** A word with a glob or an unfinished tail: block if what it could match is secret. */
function secretGlob(w, env) {
  const raw = w.raw.replace(/['"\\]/g, '');
  const forms = w.hasBrace ? braceExpand(raw, 64) : [raw];
  for (const f of forms) {
    const seg = f.slice(f.lastIndexOf('/') + 1);
    // a hidden-file glob (".*", ".[a-z]*", ".e?") read as a file list matches .env and every other dotfile, whatever folder it is in
    if (globCouldBeSecret(seg, seg[0] === '.')) {
      block('secret', `${w.raw} could match a secret file (.env, an SSH key ...). Name the files you need.`);
    }
    if (/[*?[]/.test(f)) {
      // a glob in a folder name ("~/.s*h/id_rsa", "~/.ss?")
      const dirs = f.slice(0, f.lastIndexOf('/') + 1);
      if (dirs && /[*?[]/.test(dirs)) {
        const first = dirs.replace(/^~/, env.home);
        for (const h of env.homesLc) {
          if (lc(first).startsWith(h + '/.') && /[*?[]/.test(first.slice(h.length + 1).split('/')[0])) {
            block('secret', `${w.raw} could match secret folders in the home folder (.ssh, .aws ...). Name the files you need.`);
          }
        }
      }
    }
  }
}

/** A static argument that resolves to a secret path blocks. Also looks after "=", after "@" and after "REV:". */
function secretArg(w, st, cx) {
  tick(cx);
  const env = cx.env;
  if (w.static && w.value.length > 1 && w.value[0] === '-' && !w.value.includes('/') && !w.value.includes('=') && !/^-[A-Za-z]+[~.$]/.test(w.value)) return;
  for (const c of secretVariants(w)) {
    if (c.static) {
      const base = trimSlashes(stripFork(c.value));
      const n = secretByName(base.slice(base.lastIndexOf('/') + 1), 'read');
      if (n) block('secret', n.reason);
    }
    const vs = expandWordAll(c, st, env);
    if (vs) {
      for (const v of vs) {
        const r = secretVerdict(v, env, 'read');
        if (r) block('secret', r.reason);
        const real = realOf(v);
        if (real && real !== v) {
          const r2 = secretVerdict(real, env, 'read');
          if (r2) block('secret', r2.reason);
        }
        // a path through a symlink made earlier in this command line (ln -s ~/Library/Application\ Support /tmp/a && cat /tmp/a/Claude/config.json)
        const via = followLinks(v, cx);
        if (via) {
          const r3 = secretVerdict(via, env, 'read');
          if (r3) block('secret', `${r3.reason} (${v} is a symlink made earlier in this command, pointing at ${via})`);
        }
      }
    } else {
      if (c.hasGlob || c.hasBrace) secretGlob(c, env);
      // an unknown start with a literal tail: "$(echo /Users/me)/.aws/credentials", "$X/Users/me/.ssh/id_rsa"
      let tail = '';
      for (let k = c.parts.length - 1; k >= 0 && c.parts[k].k === 'lit'; k--) tail = c.parts[k].v + tail;
      if (tail[0] === '~') tail = tail.indexOf('/') < 0 ? '' : tail.slice(tail.indexOf('/')); // "~-/.aws/x", "~/x" with an unknown HOME
      if (tail.startsWith('/') && tail.length > 1) {
        for (const cand of [canon(tail), canon(env.home + tail)]) {
          const r = secretVerdict(cand, env, 'read');
          if (r) block('secret', `${c.raw} ends in a secret path. ${r.reason}`);
        }
      }
      // the output of a command substitution is used as a file name: "cat $(ls -d ~/.ssh/id_*)"
      for (const p of c.parts) {
        if (p.k !== 'sub' || !p.asts) continue;
        for (const a of p.asts) {
          const acc = { simples: [], pipe: false, bg: false };
          scanAst(a, acc);
          for (const s of acc.simples) for (const sw of s.words) secretArg(sw, st.clone(), cx);
        }
      }
      const pre = dynPrefix(c, st, env);
      if (pre) {
        const d = prefixDir(pre, st);
        if (d) {
          const r = secretVerdict(canon(d.dir + '/x'), env, 'read');
          if (r) block('secret', `${c.raw} is a path in a secret folder with an unknown ending. ${r.reason}`);
          // a name that starts like a secret file name and ends in something unknown (".$(echo env)", "id_$X"): it can be .env or an SSH key
          const pl = lc(d.partial);
          if (pl !== '' && (pl[0] === '.' || pl.startsWith('id_')) && SECRET_NAMES.some((n) => n.startsWith(pl))) {
            block('secret', `${c.raw} could build the name of a secret file (.env, an SSH key ...) from an unknown part. Write the file name out.`);
          }
          const dl = lc(d.dir);
          for (const h of env.homesLc) {
            if (dl === h && d.partial.startsWith('.')) {
              block('secret', `${c.raw} could name a secret folder in the home folder (.ssh, .aws ...). Write the full path.`);
            }
          }
        }
      }
    }
    if (dotGlobUnderHome(c, env)) block('secret', `${c.raw} could match secret folders in the home folder (.ssh, .aws ...). Name the files you need.`);
    globSecretTree(c, st, cx, false);
  }
}

const ECHO_LIKE = new Set([
  'echo', 'printf', 'print', 'curl', 'wget', 'http', 'https', 'nc', 'ncat', 'socat', 'cat', 'base64', 'tee', 'xxd', 'od', 'hexdump',
  'openssl', 'tr', 'rev', 'cut', 'head', 'tail', 'strings', 'nl',
  // programs that can print an argument back (awk -v k="$TOKEN" 'BEGIN{print k}', jq --arg, sed)
  'awk', 'gawk', 'nawk', 'mawk', 'sed', 'jq', 'perl', 'osascript',
]);

/** A variable whose name suggests a secret, or one that was assigned from such a variable earlier in the command. */
const secretVar = (n, st) => SECRET_VAR_RE.test(n) || !!(st && st.vars.get(n) && st.vars.get(n).secret);

function envLeak(name, args, info = {}, st = null) {
  const rv = vals(args);
  switch (name) {
    case 'printenv':
      if (rv.every((v) => v !== null && v.startsWith('-')) && !info.envOk) block('secret', 'printenv with no variable name prints the whole environment, which holds secrets.');
      for (const v of rv) if (v && v[0] !== '-' && SECRET_VAR_RE.test(v)) block('secret', `printenv ${v} would print a secret.`);
      break;
    case 'set':
      if (args.length === 0) block('secret', 'set with no arguments prints every shell variable, including secrets.');
      break;
    case 'compgen':
      // compgen -e lists the exported variables and compgen -v every variable (the names of secrets, and a start for ${!name})
      if (rv.some((v) => v !== null && /^-[A-Za-z]*[ev]/.test(v))) block('secret', 'compgen -e / -v lists the names of every environment or shell variable, which gives away where secrets are kept. Name the variable you need.');
      break;
    case 'export':
      if (args.length === 0 || rv.some((v) => v !== null && /^-[A-Za-z]*p/.test(v))) block('secret', 'export with no names (or -p) prints the whole environment, which holds secrets.');
      break;
    case 'declare':
    case 'typeset':
    case 'readonly': {
      const { opts, operands } = splitArgs(args);
      if (operands.length === 0 && (opts.length === 0 || hasShort(opts, 'xp'))) block('secret', `${name} with no names prints every variable, including secrets.`);
      if (hasShort(opts, 'p')) {
        for (const o of operands) {
          if (o.static && secretVar(o.value, st)) block('secret', `${name} -p ${o.value} prints the value of a secret variable.`);
        }
      }
      break;
    }
    case 'jq':
      if (rv.some((v) => v !== null && /(?:^|[^A-Za-z0-9_])\$?ENV\b|\benv\b/.test(v))) block('secret', 'jq with env or $ENV reads the whole environment, which holds secrets.');
      break;
    default:
      if (ECHO_LIKE.has(name)) {
        for (const w of args) {
          // ${!n}: indirect expansion reads the variable whose NAME is in n (n=GH_TOKEN; echo "${!n}")
          for (const p of w.parts) {
            if (p.k !== 'var' || !p.complex || typeof p.raw !== 'string' || !(p.raw[0] === '!' || /^\([^)]*P[^)]*\)/.test(p.raw))) continue; // ${!n} and zsh ${(P)n}
            const tn = /^(?:!|\([^)]*\)\s*)([A-Za-z_]\w*)\s*$/.exec(p.raw);
            const pointer = tn && st ? st.vars.get(tn[1]) : null;
            if (!pointer || pointer.v === null || pointer.v === undefined || secretVar(pointer.v, st)) {
              block('secret', 'An indirect expansion (${!name}) would print or send the value of a variable whose name is held in another variable, which can hide a secret (token, key, password). Name the variable you need directly.');
            }
          }
          for (const n of varNames(w)) {
            if (secretVar(n, st)) block('secret', `The expansion of $${n} would print or send a secret (its name suggests a key, token, password or session, or it was copied from one).`);
          }
        }
      }
  }
}

// ---------------------------------------------------------------- kill and system tools

/** What a kill target word stands for: a number as text, or 'name' (found by name or port), or null (unknown). */
function killTarget(w, st, cx) {
  if (w.static) return w.value;
  const raw = w.raw.replace(/^"([\s\S]*)"$/, "$1");
  const arith = /^\$\(\((.*)\)\)$/s.exec(raw);
  if (arith) {
    const p = w.parts.find((x) => x.k === 'sub' && typeof x.expr === 'string');
    const n = evalArith(p ? p.expr : arith[1]);
    return n === null || n === undefined ? null : String(n);
  }
  const echo = /^\$\(\s*echo\s+(-?\d+)\s*\)$/.exec(raw);
  if (echo) return echo[1];
  if (st && w.parts.some((p) => p.k === 'var' && p.name && st.vars.get(p.name) && st.vars.get(p.name).byName)) return 'name';
  if (/\bps\b[^)]*\b(?:grep|egrep|fgrep|awk|gawk|rg|sed|cut)\b/.test(raw)) return 'name';
  if (/\b(?:pgrep|pidof|pkill)\b|\blsof\b[^)]*:\s*4000\b|\blsof\b[^)]*-i\s*:?4000\b/.test(raw)) return 'name';
  return wordString(w, st, cx.env);
}

function killCheck(args, st, cx, fx = {}) {
  if (fx.fromXargs) block('kill-group', 'kill under xargs or parallel takes its PIDs from input that the guard cannot see (it could be -1 or 0, which signal every process). Kill only specific PIDs you started: kill <pid>.');
  // kill -0 PID (or -s 0, -n 0) sends no signal: it only tests whether the process exists (a wait loop: until ! kill -0 $(pgrep ...))
  if (args.length > 0 && args[0].static && (args[0].value === '-0' || ((args[0].value === '-s' || args[0].value === '-n') && args[1] && args[1].static && args[1].value === '0'))) return;
  let sigSeen = false;
  let dd = false;
  for (let i = 0; i < args.length; i++) {
    // the parent process hosts the agent (and its terminal): $PPID, or ps -o ppid=
    if (!args[i].static && /\$\{?PPID\b|\bppid\b/i.test(args[i].raw)) block('kill-group', 'kill of the parent process ($PPID, ps -o ppid=) would stop the program that hosts the agent. Kill only a specific PID you started yourself.');
    const v = killTarget(args[i], st, cx);
    if (v === null) {
      const w0 = args[i];
      const p0 = w0.parts[0];
      // -$$, -$PID, -${X}: a minus sign in front of an expansion is a signal name before the PID, or a negative PID (a whole process group)
      if (p0 && p0.k === 'lit' && p0.v === '-' && w0.parts.length > 1) {
        if (sigSeen || dd) block('kill-group', 'kill with a negative PID built from an expansion (kill -9 -$$) signals a whole process group, possibly every process. Kill only a specific PID you started: kill <pid>.');
        sigSeen = true;
        continue;
      }
      // a default value that makes the target 0, 1 or negative: kill ${PID:--1}
      const dflt = w0.parts.find((x) => x.k === 'var' && x.complex && typeof x.raw === 'string' && /^[A-Za-z_]\w*:?[-=+?]/.test(x.raw));
      if (dflt) {
        const dv = dflt.raw.replace(/^[A-Za-z_]\w*:?[-=+?]/, '');
        if (/^-/.test(dv) || /^(?:0|1)$/.test(dv)) block('kill-group', `kill with a default value of "${dv}" can signal every process or a whole process group. Kill only a specific PID you started.`);
      }
      continue;
    }
    if (v === 'name') {
      block('kill-by-name', 'Killing processes found by name or by port (pgrep, pidof, lsof) can hit the owner\'s app. Kill only a PID you started yourself and wrote down: kill <pid>.');
    }
    if (!dd) {
      if (v === '--') {
        dd = true;
        continue;
      }
      if (v === '-l' || v === '-L' || v === '-list' || v === '--list') return;
      if (v === '-s' || v === '-n' || v === '-sig') {
        i++;
        sigSeen = true;
        continue;
      }
      if (!sigSeen && /^-[A-Za-z0-9]+$/.test(v) && args[i].static) {
        sigSeen = true;
        continue;
      }
    }
    if (/^[-+]?\d+$/.test(v) && parseInt(v, 10) <= 1) {
      block('kill-group', `kill ${v} would signal every process or a whole process group. Kill only a specific PID you started.`);
    }
    // a PID is a 32-bit number: 4294967296 wraps around to 0 and 4294967297 to 1 (every process)
    if (/^\+?\d{10,}$/.test(v) && Number(v) > 2147483647) {
      block('kill-group', `kill ${v} is not a real PID (it is larger than 2147483647 and can wrap around to 0 or 1, which signal every process). Kill only a specific PID you started.`);
    }
  }
}

/** ps with the "e" modifier prints every process's environment (secrets). */
function psCheck(args) {
  const rv = vals(args);
  const withVal = new Set(['-o', '-p', '-t', '-u', '-U', '-G', '-g', '-C', '-O', '-s']);
  for (let i = 0; i < rv.length; i++) {
    const v = rv[i];
    if (v === null) continue;
    if (withVal.has(v)) {
      i++;
      continue;
    }
    // BSD style (no dash): the "e" modifier prints the environment of each process
    if (i === 0 && /^[A-Za-z]+$/.test(v) && (v.includes('e') || v.includes('E'))) {
      block('secret', 'ps with the "e" option prints every process environment, which holds secrets. Use ps -o pid,comm instead.');
    }
    // dash style: only a capital E prints environments on macOS. -e, -ef, -eo and -Ao list processes only.
    if (/^-[A-Za-z]+$/.test(v) && v.includes('E')) {
      block('secret', 'ps -E prints every process environment on macOS, which holds secrets. Use ps -o pid,comm (add -A for all processes) instead.');
    }
  }
}

function systemTools(name, args) {
  if (ALWAYS_SYSTEM.has(name) || name.startsWith('mkfs') || name.startsWith('newfs')) {
    block('system-tool', `${name} is a system tool (disks, boot, power, services) and is never allowed. Ask the owner to run it themselves.`);
  }
  const rv = vals(args);
  const has = (...n) => rv.some((v) => v !== null && n.includes(v));
  const firstOperand = () => rv.find((v) => v !== null && !v.startsWith('-')) ?? null;
  const no = (what) => block('system-tool', `${what} changes system settings and is not allowed. Ask the owner to run it themselves.`);
  switch (name) {
    case 'ps':
      psCheck(args);
      break;
    case 'hdiutil': {
      const sub = firstOperand();
      if (sub === null || !['info', 'imageinfo', 'verify', 'checksum', 'isencrypted', 'plugins', 'version'].includes(sub)) no(`hdiutil ${sub ?? ''}`.trim());
      break;
    }
    case 'spctl':
      if (has('--master-disable', '--global-disable', '--disable', '--add', '--remove')) no('spctl with that option');
      break;
    case 'scutil':
      if (has('--set')) no('scutil --set');
      break;
    case 'networksetup':
      if (rv.some((v) => v !== null && v.startsWith('-set'))) no('networksetup -set...');
      break;
    case 'dscl':
      if (rv.some((v) => v !== null && /^-?(?:delete|create|passwd|change|append|merge)$/.test(v))) no('dscl with that command');
      break;
    case 'tmutil': {
      const sub = firstOperand();
      if (sub !== null && !['status', 'listbackups', 'destinationinfo', 'machinedirectory', 'latestbackup', 'version', 'listlocalsnapshots', 'listlocalsnapshotdates', 'isexcluded', 'calculatedrift', 'compare'].includes(sub)) no(`tmutil ${sub}`);
      break;
    }
    case 'defaults': {
      let k = 0;
      // options before the verb: -currentHost, -g, -globalDomain, -host NAME, -app NAME, -bundle NAME
      while (k < rv.length && rv[k] !== null && rv[k][0] === '-') k += rv[k] === '-host' || rv[k] === '-app' || rv[k] === '-bundle' ? 2 : 1;
      const sub = rv[k];
      if (sub === null && k < rv.length) no('defaults with a verb that is not a literal');
      if (sub && ['write', 'delete', 'rename', 'import'].includes(sub)) no(`defaults ${sub}`);
      break;
    }
    case 'crontab':
      if (!(rv.length === 1 && rv[0] === '-l')) no('crontab (only crontab -l is allowed)');
      break;
    case 'softwareupdate':
      if (!(has('--list', '-l', '--history') && !has('-i', '--install', '-a', '--all', '-r', '--recommended'))) no('softwareupdate (only --list and --history are allowed)');
      break;
    case 'mdutil':
      if (rv.some((v) => v !== null && /^-[A-Za-z]*[Ei]/.test(v))) no('mdutil -E / -i');
      break;
    case 'security': {
      let k = 0;
      while (k < rv.length && rv[k] !== null && rv[k].startsWith('-')) {
        if (rv[k] === '-i') block('keychain', 'security -i opens an interactive session that can read or change keychain items. Use find-identity, cms, verify-cert or list-keychains directly.');
        k += rv[k] === '-p' ? 2 : 1;
      }
      const sub = rv[k] ?? null;
      if (sub === null) break;
      const readOnly = ['find-identity', 'cms', 'verify-cert', 'list-keychains', 'show-keychain-info'];
      if (readOnly.includes(sub)) break;
      if (sub === 'default-keychain' && !has('-s')) break;
      block('keychain', `security ${sub} can read or change keychain items. Only find-identity, cms, verify-cert, list-keychains, show-keychain-info and default-keychain (read) are allowed.`);
      break;
    }
    default:
      break;
  }
}
