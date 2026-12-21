// tool-guard: checks on the TEXT of inline interpreter code (node -e, python -c, perl -e, ruby -e,
// php -r, lua -e, awk programs, osascript -e). Pure string functions: they never touch the file
// system and never run anything. The rules in rules.mjs decide what to do with the answers.
//
// Inline code cannot be fully analysed, so the policy is "when in doubt, block, and say how to
// do it safely": write a script file with the Write tool and run that file instead.

import { SECRET_VAR_RE } from './common.mjs';

/** Join adjacent string literals ('a'+'b', "a" . "b", 'a' 'b') so hidden names show up. */
export function joinLiterals(code) {
  return code.replace(/['"`]\s*(?:\+|\.\.|\.|&|<>)?\s*['"`]/g, '');
}

// Names that delete files, run other programs, kill processes or build code from text.
const BAD_NAMES = [
  'rmSync', 'rmdirSync', 'unlink', 'rimraf', 'rmtree', 'remove_tree', 'rm_rf', 'rm_r', 'File.delete',
  'os.remove', 'os.unlink', 'os.rmdir', 'os.removedirs', 'shutil', 'truncate(', 'truncateSync', 'os.truncate', 'child_process', 'execSync',
  'execFile', 'spawn', 'system(', 'subprocess', 'os.system', 'popen', 'Popen', 'Bun.spawn', 'Deno.Command',
  'Deno.run', 'with administrator privileges', 'execv', 'execl', 'posix_spawn', 'passthru', 'shell_exec',
  'proc_open', 'pcntl_exec', 'os.execute', 'Kernel.', 'Open3', 'Process.exec', '__import__', 'importlib',
  'fromCharCode', 'atob(', 'b64decode', 'unhexlify', 'fromhex', 'trashItem', 'removeItem', 'NSTask',
  'NSFileManager', 'NSAppleScript', 'doShellScript', 'os.kill', 'killpg', 'process.kill', 'Process.kill',
  'posix_kill', 'process.binding', 'process.dlopen', 'mainModule', 'ctypes', 'instance_eval', 'class_eval',
  'FileUtils.rm', 'FileUtils.remove', 'FileUtils.mv', 'FileUtils.move', 'FileUtils.rmdir',
  'Deno.remove', 'Deno.rename', 'Deno.symlink', 'Deno.link', 'Deno.truncate',
  'Dir.rmdir', 'Dir.delete', 'Dir.unlink',
  // code built or fetched at run time (node vm), and the deleting or running calls of Emacs Lisp, R, Julia and Tcl
  'runInThisContext', 'runInNewContext', 'runInContext', 'vm.Script', 'compileFunction',
  'delete-directory', 'delete-file', 'rename-file', 'copy-file', 'shell-command', 'call-process', 'start-process', 'make-process', 'process-lines',
  'Runtime.getRuntime', 'ProcessBuilder', 'removeItem', 'moveItem', 'replaceItem', 'createSymbolicLink', 'FileManager',
  'file.remove', 'file.rename', 'file.copy', 'file.symlink', 'system2', 'download.file', 'unlink(', 'Sys.chmod',
  // Elixir, Erlang, Groovy: delete and command calls
  'File.rm', 'File.rename', 'File.cp_r', 'System.cmd', 'System.shell', 'Port.open', ':os.cmd', 'os:cmd', 'del_dir', 'file:delete', 'file:rename',
  'file:make_symlink', 'deleteDir', 'deleteOnExit', 'Remove-Item',
];

const BAD_RES = [
  // a bare or spaced call to a deleting or executing function: rm( rmdir( exec( the dynamic-code call, system ( exec "x" system 'x'
  // (the character before the name may be any operator or bracket: an arrow function body, a ternary branch or an array item; a dot or a name character in front means a method or a longer name)
  [/(?:^|[^A-Za-z0-9_.$])(?:rm|rmdir|exec|eval|system|passthru|Function)\s*(?:\(|["'`$@])/, 'a call that runs or deletes (rm, exec, eval, system ...)'],
  // fs.rm(...), fs.promises.rm(...), fs.rmdir(...), fsp.rm(...) with or without await or a callback
  [/\.\s*(?:rm|rmdir)\s*\(/, 'a recursive delete call (fs.rm, fs.rmdir)'],
  // Bun shell: $`rm -rf x` runs a shell command from inside Bun
  [/(?:^|[^A-Za-z0-9_$])\$\s*`/, 'a Bun shell template ($`...`)'],
  // import('https://...') / import('data:...') loads and runs code from the network or from text
  [/\bimport\s*\(\s*['"`](?:https?|data|ftp|file):/i, 'import() of a network or data: URL'],
  [/(?:^|[^A-Za-z0-9_.])(?:qx|fork)\b/, 'qx or fork'],
  [/\bkill\s*\(/, 'kill('],
  [/(?:^|[\s;{(])kill\s+(?:-?\d|\$|[A-Z'"])/, 'kill'],
  [/\bfrom\s+os\s+import\b[^;\n]*\b(?:system|popen|exec\w*|spawn\w*|kill\w*|remove|unlink|rmdir|removedirs|rename|replace)/, 'an import of a deleting or executing function'],
  [/(?:getattr|globals|locals|vars)\s*\(/, 'getattr/globals (dynamic lookup)'],
  [/\brequire\s*\(\s*(?![`'"][^`'"+]*[`'"]\s*\))/, 'require() with a computed name'],
  [/\bimport\s*\(\s*(?![`'"][^`'"+]*[`'"]\s*\))/, 'import() with a computed name'],
  // a name built from an array of letters: obj[['r','m','S'].join('')](...) hides the called method
  [/\]\s*\.\s*join\s*\(\s*(?:''|""|``)\s*\)/, 'a name built with join("")'],
  // Swift: Process() runs a program; Groovy: "cmd".execute() and Runtime.getRuntime()
  [/\bProcess\s*\(\s*\)|\bexecutableURL\b|\bexecutableFile\b/, 'Process() (runs a program)'],
  [/\.\s*execute\s*\(\s*(?:\)|["'\[])/, '.execute() (runs a command)'],
  [/\bconstructor\s*\.\s*constructor|\bFunction\s*\(/, 'code built from text'],
  // a path or code hidden in base64 or hex: Buffer.from('L1Vz...', 'base64'), pack/unpack of base64
  [/\bBuffer\s*\.\s*from\s*\([^)]*['"`](?:base64|base64url|hex)['"`]|\.unpack1?\s*\(\s*['"]m|\bbase64\s*\.\s*(?:b64)?decode/, 'text hidden in base64 or hex (Buffer.from(..., "base64"))'],
  // Bun.file(path).delete() / .unlink()
  [/Bun\s*\.\s*file\s*\([^)]*\)\s*\.\s*(?:delete|unlink)\b/, 'Bun.file(...).delete()'],
  // obj[key + 'Sync'](...) or obj[name](...): the name of the called method is built at run time
  [/[A-Za-z0-9_$)\]]\s*\[\s*(?!['"`]|\d+\s*\])[^\]\n]+\]\s*\(/, 'a method called by a computed name (obj[name](...))'],
];

/** Does inline interpreter code contain something that deletes, executes, kills or hides? Returns a short name or null. */
export function badInline(code, family) {
  const joined = joinLiterals(code);
  for (const text of joined === code ? [code] : [code, joined]) {
    for (const s of BAD_NAMES) if (text.includes(s)) return s;
    for (const [re, name] of BAD_RES) if (re.test(text)) return name;
    // escape sequences that hide text: \x6d, m, \155 spell letters, digits or path characters (an escape for a quote, a space or a line break is only formatting)
    for (const m of text.matchAll(/\\x([0-9a-fA-F]{2})|\\u([0-9a-fA-F]{4})|\\([0-7]{3})/g)) {
      const code = m[1] ? parseInt(m[1], 16) : m[2] ? parseInt(m[2], 16) : parseInt(m[3], 8);
      if (code > 127 || /[A-Za-z0-9/.~$_\\-]/.test(String.fromCharCode(code))) return 'escape sequences that hide text';
    }
  }
  // venv.create(path, clear=True) empties the folder first
  if (family === 'python' && /\bvenv\b/.test(code) && /\bclear\s*=\s*True\b/.test(code)) return 'venv.create(clear=True) (it deletes the folder)';
  if (/`/.test(code) && (family === 'perl' || family === 'ruby' || family === 'php' || family === 'julia' || family === 'r' || family === 'groovy')) return 'a backtick command';
  // Kernel#open("|cmd") in Ruby runs a command (Perl's two-argument open is checked below)
  if (family === 'ruby' && /\bopen\s*\(?\s*["'`]?\s*["']\s*\|/.test(code)) return 'open with a pipe';
  // Tcl and Emacs Lisp run programs with exec / call-process; R and Julia with system / run
  if (family === 'tcl' && /\b(?:exec|open\s+["']?\||eval|source|file\s+delete|file\s+rename|file\s+copy)\b/.test(code)) return 'a Tcl command that runs or deletes';
  if (family === 'julia' && /\b(?:run|read|readchomp|pipeline|mv|cp|rm|touch|mkpath|download)\s*\(/.test(code)) return 'a Julia call that runs or changes files';
  if (family === 'r' && /\b(?:system|system2|unlink|file\.remove|file\.rename|file\.copy|file\.create|writeLines|sink|download\.file|source|eval|parse)\s*\(/.test(code)) return 'an R call that runs or changes files';
  if (family === 'emacs' && /\((?:shell-command|delete|rename|copy|write|make-directory|call-process|start-process|make-process|process-lines|load|eval|byte-compile|url-)/.test(code)) return 'an Emacs Lisp call that runs or changes files';
  if (family === 'ruby' && /%x[\[({<!|\/]/.test(code)) return '%x command';
  if (family === 'groovy' && /\.\s*delete\s*\(/.test(code)) return 'File.delete()';
  if (family === 'php' && /\b(?:exec|shell_exec|system|passthru|proc_open|popen|pcntl_exec)\b/i.test(code)) return 'a PHP command-running function';
  if (family === 'lua' && /\b(?:os\.(?:execute|remove|rename|exit)|io\.popen)\b/.test(code)) return 'os.execute / io.popen';
  if (family === 'perl' && /(?:^|[\s;{(])(?:system|exec|rename|symlink|syscall|readpipe)\b/.test(code)) return 'a Perl command-running function';
  if (family === 'perl' && /\bopen\s*\(?[^;]*['"][^'"]*\|\s*['"]|['"]\s*\|[^'"]*['"]\s*\)?\s*(?:or|\|\||;|$)/.test(code) && /open/.test(code)) return 'open with a pipe';
  // open(FH, "|-", "rm", ...) / open(FH, "-|", ...) / open(FH, "|cmd") / open(FH, "cmd|"): the mode string names a pipe
  if (family === 'perl' && /\bopen\b/.test(code) && /['"]\s*(?:\|-?|-\|)|\|\s*['"]/.test(code)) return 'open with a pipe';
  return null;
}

// ------------------------------------------------------------------ writes, moves and environment

// a call with parentheses, or Ruby style with the first argument right after the name: File.rename "a", "b"
const MOVE_RE = /(?:^|[^A-Za-z0-9_])(?:rename|renameSync|rename_file|move|mv)\s*\(|os\.(?:rename|replace)\s*\(|\.(?:rename|move|mv)\s*(?:\(|(?=["']))|FileUtils\.(?:mv|move)/;
const WRITE_RE = /\.\s*cp\s*\(|\b(?:writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|copyFileSync|copyFile|cpSync|symlinkSync|symlink|linkSync|mkdirSync|chmodSync|chownSync|utimesSync|write_text|write_bytes|file_put_contents|binwrite|writeTextFileSync|writeTextFile|writeFileSync|writeSync|writeAll|copyFileSync|truncateSync)\b|\bBun\s*\.\s*(?:write|file)\b|File\.(?:write|symlink|chmod|chown|utime)|IO\.(?:write|copy_stream)|FileUtils\.(?:cp|cp_r|copy|mkdir|mkdir_p|touch|ln|ln_s|install|chmod|chown)|os\.(?:makedirs|mkdir|symlink|link|chmod|chown|utime)\b/;
// open(path, 'w') where path may itself be a call: open(os.path.expanduser('~/x'), 'w')
const OPEN_W_RE = /(?:^|[^A-Za-z0-9_])(?:open|fopen|openSync)\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\)){0,300}?,\s*(?:mode\s*=\s*)?['"][rwxabt]*[wax+][a-z+]*['"]|(?:^|[^A-Za-z0-9_])open\s*\(?\s*[A-Za-z_$]*\s*,\s*['"]\s*\+?>/;
const HOME_RE = /homedir\s*\(|expanduser|Dir\.home|ENV\s*\[\s*['"]HOME|getenv\s*\(\s*['"]HOME|process\.env\.HOME|environ\s*\[\s*['"]HOME|\$ENV\{HOME\}|\$HOME|USERPROFILE/;

/**
 * Does the code write or move files? paths = the absolute ("/x", "~/x") string literals in it
 * (after joining 'a'+'b'), home = it builds the home folder path dynamically.
 */
export function inlineMutation(code) {
  const text = joinLiterals(code);
  // pathlib.Path(x).replace(y) moves x to y (str.replace is common, so it counts only in code that uses pathlib or Path)
  const moves = MOVE_RE.test(text) || (/\bpathlib\b|\bPath\s*\(/.test(text) && /\.\s*replace\s*\(/.test(text));
  const writes = WRITE_RE.test(text) || OPEN_W_RE.test(text);
  if (!moves && !writes) return null;
  const paths = [];
  const re = /(['"])(?:[+<>|]+\s*)?((?:\/|~\/)[^'"\n]*|~)\1/g; // perl's two-argument open: open(F, ">/path")
  let m;
  while ((m = re.exec(text)) !== null && paths.length < 64) paths.push(m[2]);
  return { moves, writes, paths, home: HOME_RE.test(text) };
}

const NAMED_ENV = [
  /environ\s*\[\s*['"]([A-Za-z0-9_]+)['"]/g,
  /environ\s*\.\s*get\s*\(\s*['"]([A-Za-z0-9_]+)['"]/g,
  /process\.env\s*\.\s*([A-Za-z0-9_]+)/g,
  /process\.env\s*\[\s*['"]([A-Za-z0-9_]+)['"]/g,
  /\bENV\s*\[\s*['"]([A-Za-z0-9_]+)['"]/g,
  /\$ENV\s*\{\s*['"]?([A-Za-z0-9_]+)/g,
  /ENVIRON\s*\[\s*"([A-Za-z0-9_]+)"/g,
  /getenv\s*\(\s*['"]([A-Za-z0-9_]+)['"]/g,
];

/** Does inline code print the whole environment, or a secret variable? Returns a reason or null. */
export function envDump(code) {
  const whole = [
    [/os\.environ(?!\s*\[|\s*\.\s*get\s*\()/, 'os.environ'],
    [/process\.env(?!\s*\.\s*[A-Za-z_]|\s*\[\s*['"])/, 'process.env'],
    [/(?:^|[^A-Za-z0-9_$@])ENV(?!\s*\[|\s*\.\s*fetch\s*\()(?![A-Za-z0-9_])/, 'ENV'],
    [/%ENV\b/, '%ENV'],
    [/ENVIRON(?!\s*\[\s*")/, 'ENVIRON'],
    [/ProcessInfo|processInfo\s*\.\s*environment/, 'ProcessInfo (the whole environment)'],
    [/\$_ENV|\$_SERVER|getenv\s*\(\s*\)|phpinfo|\bos\.getenv\s*\(\s*\)|\benviron\b(?!\s*\[|\s*\.\s*get)/, 'the environment'],
  ];
  for (const [re, name] of whole) if (re.test(code)) return `${name} (the whole environment)`;
  for (const re of NAMED_ENV) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(code)) !== null) if (SECRET_VAR_RE.test(m[1])) return `${m[1]} (a secret variable)`;
  }
  // any other way to look a variable up (process['env']['GH_TOKEN'], Deno.env.get('GH_TOKEN'), system attribute "GH_TOKEN"):
  // an UPPER_CASE string literal with a secret-looking name in code that touches the environment
  if (/env|getenv|environ|attribute/i.test(code)) {
    const re = /(['"`])([A-Z][A-Z0-9_]{2,60})\1/g;
    let m;
    while ((m = re.exec(code)) !== null) if (SECRET_VAR_RE.test(m[2])) return `${m[2]} (a secret variable)`;
  }
  return null;
}

/**
 * Word-like tokens of inline code that could be file paths ("/Users/me/.ssh/id_rsa", "~/.aws/credentials", ".env",
 * "</Users/me/.npmrc" gives "/Users/me/.npmrc"). Quotes are not parsed: any run of path characters counts.
 */
export function pathTokens(code) {
  const out = new Set();
  const re = /[A-Za-z0-9_.\/~@+%-]{3,300}/g;
  let m;
  while ((m = re.exec(code)) !== null && out.size < 300) out.add(m[0]);
  return [...out];
}

// ------------------------------------------------------------------ awk

/**
 * Look for the dangerous parts of an awk program: system(), a pipe to or from a command (print | cmd,
 * cmd | getline, |&). Strings, regex literals, comments and || are skipped. Returns a reason or null.
 */
export function awkDanger(code) {
  // print "x" > (ENVIRON["HOME"] "/.zshrc"): a path built at run time from the environment cannot be checked
  if (/\bprintf?\b[^;}\n]*?>>?[^;}\n]*\bENVIRON\b/.test(code)) return 'a redirect to a path built from the environment (ENVIRON)';
  // print "x" > f with f set earlier: the variable must hold one plain string (checked as the file by awkRedirects), nothing built at run time
  for (const m of code.matchAll(/\bprintf?\b[^;}\n]*?>>?\s*([A-Za-z_]\w*)\s*(?=[;}\n]|$)/g)) {
    const v = m[1];
    const as = [...code.matchAll(new RegExp('(?:^|[^\\w$.])' + v + '\\s*=(?!=)\\s*([^;}\\n]*)', 'g'))];
    if (!as.length || as.some((a) => !/^"[^"]*"\s*$/.test(a[1].trim()))) return `a redirect to the variable ${v}, whose value is not one plain quoted string`;
  }
  const n = code.length;
  let i = 0;
  let prev = ''; // the last significant character, to tell a regex literal from a division
  const REGEX_AFTER = '(,;{}!~=&|<>+-*%^?:\n';
  while (i < n) {
    const c = code[i];
    if (c === '#') {
      while (i < n && code[i] !== '\n') i++;
      continue;
    }
    if (c === '"') {
      i++;
      while (i < n && code[i] !== '"') i += code[i] === '\\' ? 2 : 1;
      i++;
      prev = '"';
      continue;
    }
    if (c === '/' && (prev === '' || REGEX_AFTER.includes(prev))) {
      i++;
      let cls = false;
      while (i < n && (cls || code[i] !== '/')) {
        if (code[i] === '\\') i++;
        else if (code[i] === '[') cls = true;
        else if (code[i] === ']') cls = false;
        i++;
      }
      i++;
      prev = '/';
      continue;
    }
    if (c === '|') {
      if (code[i + 1] === '|') {
        i += 2;
        prev = '|';
        continue;
      }
      return 'a pipe to or from a command';
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(code[j])) j++;
      const id = code.slice(i, j);
      if (id === 'system') return 'system()';
      i = j;
      prev = 'a';
      continue;
    }
    if (c !== ' ' && c !== '\t') prev = c;
    i++;
  }
  return null;
}

/** Write targets in an awk program: print > "file", print >> "file" (string literals only). */
export function awkRedirects(code) {
  const out = [];
  const re = /\bprintf?\b[^;}\n]*?>>?\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(code)) !== null && out.length < 32) out.push(m[1]);
  // print "x" > f, with f = "literal" set earlier (awkDanger already refused any other kind of value)
  for (const mm of code.matchAll(/\bprintf?\b[^;}\n]*?>>?\s*([A-Za-z_]\w*)\s*(?=[;}\n]|$)/g)) {
    for (const a of code.matchAll(new RegExp('(?:^|[^\\w$.])' + mm[1] + '\\s*=(?!=)\\s*"([^"]*)"', 'g'))) if (out.length < 32) out.push(a[1]);
  }
  return out;
}

// ------------------------------------------------------------------ osascript

/** What an AppleScript or JXA program may do that is not allowed. Returns { reason } or { tabs: true } or null. */
export function osascriptDanger(code) {
  const l = code.toLowerCase().replace(/\s+/g, ' ');
  const bad = [
    'do shell script', 'doshellscript', 'with administrator privileges', 'run script', 'nstask', 'nsfilemanager',
    'nsapplescript', 'removeitem', 'trashitem', 'moveitem', 'copyitem', 'shut down', 'restart', 'log out', 'logout',
    'empty the trash', 'empty trash', 'objc.import', 'ev' + 'al(', 'system(',
    // typing or running text in another app (Terminal, iTerm, System Events) is a shell outside the guard; system attribute reads an environment variable
    // login items, the login window and Apple events that restart, shut down or log out (aevtrsdn, aevtrrst, aevtrlgo)
    'login item', 'loginitem', 'loginwindow', 'aevt',
    'do script', 'write text', 'keystroke', 'key code', 'system attribute', 'open for access', 'set the clipboard',
  ];
  for (const b of bad) if (l.includes(b)) return { reason: b };
  if (/\bdelete\b/.test(l)) return { reason: 'delete' };
  if (l.includes('finder') && /\b(?:move|duplicate|empty|trash)\b/.test(l)) return { reason: 'Finder move/trash' };
  // the owner's Tabs app by any spelling: application "Tabs", app "Tabs", process "Tabs" (quit app "Tabs", tell process "Tabs" to quit)
  if (/\b(?:application|app|process)\s+(?:id\s+)?["']?(?:tabs|com\.[a-z0-9.-]*tabs[a-z0-9.-]*)["']?(?:\s|$)/.test(l) || /app(?:lication)?\(\s*["']tabs["']/.test(l)) return { tabs: true };
  return null;
}
