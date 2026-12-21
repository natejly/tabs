// waitpass.mjs: wait until a package passes review. Read-only: it writes nothing and runs only git rev-parse.
//
// Usage: node waitpass.mjs [--minutes N] ID [ID ...]
//
// A package counts as passed when its newest numbered review file (<ID>-<n>.md in its review folder,
// from the resume-r1.js PKGS entry) has the line "Verdict: pass." and the head named on its first line,
// "# <ID> review <N> (<branch>, <head sha>)", matches the branch head now.
//
// Checks every 60 seconds. Prints "PASSED <id> <head> <file>" for each id that has passed and exits 0 as
// soon as at least one has. After N minutes (default 9) with none passed, prints "WAITING <ids>" and exits 3.
// Prints "ERROR <id> <reason>" for an id it cannot check (not in PKGS); such ids are left out of the wait.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const P = '/Users/natejly/Desktop/personal-agent';
const DIRS = {
  QR: P + '/audit-1219/qa/reviews/',
  NR: P + '/audit-1219/native-mac/reviews/',
  IR: P + '/audit-1219/i18n/reviews/',
};
const PKGS_FILE = P + '/audit-1219/recovery/workflows/resume-r1.js';

const argv = process.argv.slice(2);
let minutes = 9;
const ids = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--minutes') { minutes = Number(argv[++i]); continue; }
  ids.push(argv[i]);
}
if (!ids.length || !(minutes > 0) || minutes > 9.5) {
  console.log('ERROR usage: node waitpass.mjs [--minutes N, at most 9.5] ID [ID ...]');
  process.exit(2);
}

function entry(id) {
  const src = readFileSync(PKGS_FILE, 'utf8');
  const esc = id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  const m = src.match(new RegExp("\\{ id: '" + esc + "'[^}]*\\}"));
  if (!m) return null;
  const b = m[0].match(/branch: '([^']*)'/);
  const d = m[0].match(/reviewDir: (QR|NR|IR)/);
  return b && d ? { branch: b[1], dir: DIRS[d[1]] } : null;
}

function check(id) {
  const e = entry(id);
  if (!e) return { error: 'not in PKGS or no branch or reviewDir' };
  let head;
  try {
    head = execFileSync('git', ['-C', P + '/app', 'rev-parse', 'refs/heads/' + e.branch], { encoding: 'utf8' }).trim();
  } catch {
    return { passed: false, why: 'no branch yet' };
  }
  if (!existsSync(e.dir)) return { passed: false, why: 'no review folder' };
  const re = new RegExp('^' + id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&') + '-(\\d+)\\.md$');
  const files = readdirSync(e.dir).map((f) => ({ f, m: f.match(re) })).filter((x) => x.m).sort((a, b) => Number(a.m[1]) - Number(b.m[1]));
  if (!files.length) return { passed: false, why: 'no review yet' };
  const last = files[files.length - 1].f;
  const lines = readFileSync(e.dir + last, 'utf8').split('\n');
  const verdict = (lines[1] || '').trim();
  const shas = (lines[0] || '').match(/[0-9a-f]{7,40}/g) || [];
  const reviewed = shas.length ? shas[shas.length - 1] : '';
  if (!/^Verdict:\s*pass\b/i.test(verdict)) return { passed: false, why: last + ': ' + verdict.slice(0, 40) };
  if (!reviewed || !head.startsWith(reviewed)) return { passed: false, why: last + ': pass, but for ' + (reviewed || 'no head') + ' while the branch is at ' + head.slice(0, 9) };
  return { passed: true, head: head.slice(0, 9), file: last };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deadline = Date.now() + minutes * 60000;
let live = ids.slice();
for (;;) {
  const passed = [];
  const why = [];
  for (const id of live) {
    const r = check(id);
    if (r.error) { console.log('ERROR ' + id + ' ' + r.error); live = live.filter((x) => x !== id); continue; }
    if (r.passed) passed.push('PASSED ' + id + ' ' + r.head + ' ' + r.file);
    else why.push(id + ' (' + r.why + ')');
  }
  if (passed.length) { console.log(passed.join('\n')); process.exit(0); }
  if (!live.length) { console.log('WAITING none left to check'); process.exit(3); }
  if (Date.now() + 60000 > deadline) { console.log('WAITING ' + why.join('; ')); process.exit(3); }
  await sleep(60000);
}
