// Assign parity fix and test packages to build waves (main session tool, 2026-12-20). Read-only except the output file.
//
// Usage: node waves.mjs <plan.json> <inflight-files.json> <out.json> [--cap 14]
//
// plan.json:      { softFiles: [{ path, why }], packages: [{ id, group, kind, size, files: [], waitsFor: [] , ... }] }
// inflight.json:  output of inflight.mjs: { <pkgId>: { branch, state: 'in-flight'|'merged'|'no-branch'|'no-own-commits', files: [] } }
//
// Rules, in order:
//  1. A package comes after every plan package it waits for (an earlier wave).
//  2. A package that waits for, or shares a hard file with, an outside package that has not merged yet is gated on it:
//     it cannot be in wave 0, and the main session launches it only once its gates have merged (re-run this tool then).
//  3. Two packages in one wave never share a hard file. Soft files (softFiles, locale catalogs, *.baseline.json) may be shared.
//  4. At most --cap packages per wave.
// Order inside the greedy pass: precursors first, then packages that unblock the most others, then larger first, then id.
import { readFileSync, writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const capAt = argv.indexOf('--cap');
const CAP = capAt !== -1 ? Number(argv[capAt + 1]) : 14;
const [planPath, inflightPath, outPath] = argv.filter((a, i) => !a.startsWith('--') && (capAt === -1 || i !== capAt + 1));
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const inflight = JSON.parse(readFileSync(inflightPath, 'utf8'));

const pkgs = plan.packages || [];
const ids = new Set(pkgs.map((p) => p.id));
if (ids.size !== pkgs.length) { console.error('duplicate package ids'); process.exit(2); }
const softList = new Set((plan.softFiles || []).map((f) => f.path));
const isSoft = (f) => softList.has(f) || /\/locales\/[^/]+\.json$/.test(f) || /\.baseline\.json$/.test(f);
const hard = (p) => new Set((p.files || []).filter((f) => !isSoft(f)));

const outside = Object.fromEntries(Object.entries(inflight).filter(([id, v]) => !ids.has(id) && v.state !== 'merged' && v.state !== 'no-own-commits'));
const unknownWaits = [];
const byId = {};
for (const p of pkgs) {
  const deps = (p.waitsFor || []).filter((w) => ids.has(w));
  const gates = new Set((p.waitsFor || []).filter((w) => outside[w]));
  for (const w of p.waitsFor || []) if (!ids.has(w) && !inflight[w]) unknownWaits.push(p.id + ' -> ' + w);
  const h = hard(p);
  const autoGates = [];
  for (const [oid, o] of Object.entries(outside)) {
    if (o.state !== 'in-flight') continue;
    const shared = (o.files || []).filter((f) => h.has(f));
    if (shared.length && !gates.has(oid)) { gates.add(oid); autoGates.push(oid + ' (' + shared.slice(0, 3).join(', ') + (shared.length > 3 ? ', …' : '') + ')'); }
  }
  byId[p.id] = { p, deps, gates: [...gates], autoGates, hard: h, dependents: 0 };
}
for (const n of Object.values(byId)) for (const d of n.deps) byId[d].dependents++;

// cycle check and topological order
const state = {};
const topo = [];
function visit(id, stack) {
  if (state[id] === 2) return;
  if (state[id] === 1) { console.error('dependency cycle: ' + stack.concat([id]).join(' -> ')); process.exit(2); }
  state[id] = 1;
  for (const d of byId[id].deps) visit(d, stack.concat([id]));
  state[id] = 2;
  topo.push(id);
}
const sizeRank = { L: 0, M: 1, S: 2 };
const pri = (n) => [n.p.kind === 'precursor' ? 0 : 1, -n.dependents, sizeRank[n.p.size] ?? 1, n.p.id];
const cmp = (a, b) => { const x = pri(byId[a]), y = pri(byId[b]); for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0; };
for (const id of [...ids].sort(cmp)) visit(id, []);

const waves = [];
const waveOf = {};
const pending = new Set(topo);
// place in priority order, but only once every dep is placed
while (pending.size) {
  const ready = [...pending].filter((id) => byId[id].deps.every((d) => waveOf[d] !== undefined)).sort(cmp);
  for (const id of ready) {
    const n = byId[id];
    let w = Math.max(0, ...n.deps.map((d) => waveOf[d] + 1));
    if (n.gates.length) w = Math.max(w, 1);
    for (;;) {
      const wave = waves[w] || (waves[w] = []);
      const clash = wave.find((q) => [...byId[q].hard].some((f) => n.hard.has(f)));
      if (!clash && wave.length < CAP) break;
      w++;
    }
    waves[w].push(id);
    waveOf[id] = w;
    pending.delete(id);
  }
}

const out = {
  cap: CAP,
  waves: waves.map((w, i) => ({ wave: i, packages: w.map((id) => ({ id, kind: byId[id].p.kind, size: byId[id].p.size, deps: byId[id].deps, gates: byId[id].gates, autoGates: byId[id].autoGates })) })),
  unknownWaits,
};
writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log('packages ' + pkgs.length + ', waves ' + waves.length + ' (cap ' + CAP + ')');
for (const w of out.waves) console.log('wave ' + w.wave + ': ' + w.packages.length + ' — ' + w.packages.map((x) => x.id + (x.gates.length ? '*' : '')).join(' '));
const gated = out.waves.flatMap((w) => w.packages).filter((x) => x.gates.length);
console.log('gated on outside packages (*): ' + gated.length + '; gates: ' + [...new Set(gated.flatMap((x) => x.gates))].join(' '));
if (unknownWaits.length) console.log('waitsFor ids not found anywhere: ' + unknownWaits.join('; '));
