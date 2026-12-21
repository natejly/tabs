// Coverage check for the parity fix plan (main session tool, 2026-12-20). Read-only.
// Every parity row whose final status is PARTIAL, MISSING, DONE_RED or DONE_UNTESTED, and every T3 change item, must be
// covered by a plan package or by one of the plan's other lists (notApplicable, alreadyFixed, handedToMOS, ownerOptions).
//
// Usage: node plancov.mjs <plan.json> <merged-rows-3.json> <t3-drift-final.json>
// Keys: a row is matched by a key that starts with its row id ("providers-28" or "providers-28: sub-item").
//       A change item is matched by a key with the same chunk and at least one of its commit hashes ("mobile:5b8ded7516").
import { readFileSync } from 'node:fs';

const [planPath, rowsPath, driftPath] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const rows = JSON.parse(readFileSync(rowsPath, 'utf8'));
const drift = JSON.parse(readFileSync(driftPath, 'utf8'));
const NEED = new Set(['PARTIAL', 'MISSING', 'DONE_RED', 'DONE_UNTESTED']);
const need = rows.filter((r) => NEED.has(r.final)).map((r) => r.row);
const hashes = (s) => new Set((String(s).match(/\b[0-9a-f]{10}\b/g) || []));
const chunkOf = (s) => { const m = String(s).match(/^([a-z0-9-]+):/); return m ? m[1] : null; };
const items = drift.map((d) => ({ key: d.chunk + ':' + d.commits, chunk: d.chunk, hs: hashes(d.commits) }));

const rowCover = new Map();
const itemCover = new Map();
const addRow = (id, how) => { const a = rowCover.get(id) || []; a.push(how); rowCover.set(id, a); };
const addItem = (k, how) => { const a = itemCover.get(k) || []; a.push(how); itemCover.set(k, a); };
const rowIdOf = (k) => { const m = String(k).match(/^([a-z]+(?:-[a-z]+)*-\d+)/); return m ? m[1] : null; };
function claim(key, how) {
  const r = rowIdOf(key);
  if (r) { addRow(r, how); return true; }
  const c = chunkOf(key);
  const hs = hashes(key);
  let hit = false;
  for (const it of items) if (it.chunk === c && [...hs].some((h) => it.hs.has(h))) { addItem(it.key, how); hit = true; }
  return hit;
}
const stray = [];
for (const p of plan.packages || []) {
  for (const k of p.rows || []) if (!claim(k, 'pkg ' + p.id)) stray.push(p.id + ' row ' + k);
  for (const k of p.drift || []) if (!claim(k, 'pkg ' + p.id)) stray.push(p.id + ' drift ' + k);
}
for (const list of ['notApplicable', 'alreadyFixed', 'handedToMOS', 'ownerOptions']) for (const x of plan[list] || []) if (!claim(x.key, list)) stray.push(list + ' ' + x.key);

const missRows = need.filter((r) => !rowCover.has(r));
const missItems = items.filter((it) => !itemCover.has(it.key)).map((it) => it.key);
const naOnly = [...rowCover.entries(), ...itemCover.entries()].filter(([, v]) => v.every((h) => !h.startsWith('pkg '))).map(([k, v]) => k + ' (' + [...new Set(v)].join(', ') + ')');
const kinds = (plan.packages || []).reduce((a, p) => ((a[p.kind] = (a[p.kind] || 0) + 1), a), {});
console.log('packages ' + (plan.packages || []).length + ' ' + JSON.stringify(kinds));
console.log('required rows ' + need.length + ', not covered ' + missRows.length + (missRows.length ? ': ' + missRows.join(' ') : ''));
console.log('change items ' + items.length + ', not covered ' + missItems.length + (missItems.length ? ': ' + missItems.join(' | ') : ''));
console.log('covered only by a non-package list: ' + naOnly.length + (naOnly.length ? '\n  ' + naOnly.join('\n  ') : ''));
console.log('keys that match nothing: ' + stray.length + (stray.length ? '\n  ' + stray.slice(0, 20).join('\n  ') : ''));
process.exit(missRows.length || missItems.length ? 1 : 0);
