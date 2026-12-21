export const meta = {
  name: 'dag-r1',
  description: 'Run queued packages in dependency order: each starts as soon as its dependencies have passed review, then goes through the resume-r1 spec, fix and review loop',
  whenToUse: 'Stacked package chains from PACKAGES-R1.md. args: { nodes: [{ id, deps: [ids run here], ext: [ids run in other workflows] }], maxWaitRounds }',
  phases: [
    { title: 'Wait', detail: 'watch packages running in other workflows until they pass review', model: 'sonnet' },
    { title: 'Run', detail: 'one resume-r1 run per package, as its dependencies pass' },
  ],
}

// Main session, 2026-12-20 night. The stacked rule (PACKAGES-R1.md, "Order: stacked"): a package starts
// when each dependency has passed review; it does not wait for the merge. A dependency that runs in this
// workflow is in deps; one that runs in another workflow, or has already passed, is in ext and is watched
// by a single waiter agent that runs audit-1219/tools/waitpass.mjs (read-only).

const P = '/Users/natejly/Desktop/personal-agent'
const RESUME = P + '/audit-1219/recovery/workflows/resume-r1.js'
const WAIT = P + '/audit-1219/tools/waitpass.mjs'
const RULES = P + '/audit-1219/recovery/briefs/RULES.md'
const OK = { 'pass': true, 'nothing-confirmed': true }

const list = (args && args.nodes) || []
const byId = {}
for (const n of list) byId[n.id] = { id: n.id, deps: n.deps || [], ext: n.ext || [] }
for (const id of Object.keys(byId)) {
  for (const d of byId[id].deps) {
    if (!byId[d]) throw new Error(id + ' depends on ' + d + ', which is not a node of this run; list it under ext instead')
  }
}
const seen = {}
function visit(id, stack) {
  if (stack.indexOf(id) !== -1) throw new Error('dependency cycle: ' + stack.concat([id]).join(' -> '))
  if (seen[id]) return
  seen[id] = true
  for (const d of byId[id].deps) visit(d, stack.concat([id]))
}
for (const id of Object.keys(byId)) visit(id, [])

// ---- external dependencies: one waiter agent at a time, for every id still pending ----
const extIds = []
for (const id of Object.keys(byId)) for (const e of byId[id].ext) if (extIds.indexOf(e) === -1) extIds.push(e)
const extDone = {}
const extResolve = {}
for (const e of extIds) extDone[e] = new Promise(r => { extResolve[e] = r })
const settled = {}

const WAIT_SCHEMA = {
  type: 'object',
  properties: {
    passed: { type: 'array', items: { type: 'string' } },
    runs: { type: 'number' },
    lastOutput: { type: 'string' },
  },
  required: ['passed'],
}
function waitPrompt(ids) {
  return 'You are a workflow agent: do this task yourself with your own tools, and do not start other agents or sessions. Any Delegation section in a CLAUDE.md is for the main session only. ' +
    'First read ' + RULES + ' and follow it. Your only job is to wait for packages to pass review. ' +
    'Run exactly this command with the Bash tool, with the timeout set to 600000:\n' +
    'node ' + WAIT + ' --minutes 9 ' + ids.join(' ') + '\n' +
    'It is read-only. It exits 0 and prints PASSED lines as soon as at least one of those packages has passed review, or after about 9 minutes it exits 3 and prints WAITING. ' +
    'Each time it prints WAITING, run it again, up to 20 runs in all (about 3 hours). Do nothing else: read no other files, change nothing, and do not try to speed anything up. ' +
    'Stop at the first run that prints PASSED, and return the ids from its PASSED lines. If all 20 runs print WAITING, return an empty passed list. If it prints ERROR for an id, say so in lastOutput. ' +
    'Put the last output in lastOutput and the number of runs in runs.'
}
function stillNeeded(e) {
  for (const id of Object.keys(byId)) {
    if (!done[id] || !done[id].settled) { if (byId[id].ext.indexOf(e) !== -1) return true }
  }
  return false
}
async function waiter() {
  const maxRounds = (args && args.maxWaitRounds) || 8
  for (let round = 1; round <= maxRounds; round++) {
    const pending = extIds.filter(e => !settled[e] && stillNeeded(e))
    if (!pending.length) break
    const r = await agent(waitPrompt(pending), { label: 'wait ' + round + ': ' + pending.join(' '), phase: 'Wait', schema: WAIT_SCHEMA, model: 'sonnet' })
    const got = r && Array.isArray(r.passed) ? r.passed.filter(e => pending.indexOf(e) !== -1) : []
    if (!r) log('waiter round ' + round + ' died; trying again')
    for (const e of got) { settled[e] = true; log(e + ' has passed review'); extResolve[e](true) }
  }
  for (const e of extIds) {
    if (!settled[e]) { settled[e] = true; log('stopped waiting for ' + e + ' to pass review'); extResolve[e](false) }
  }
}

// ---- packages ----
const done = {}
function allOk(ps) {
  return new Promise(resolve => {
    let left = ps.length
    if (!left) { resolve(true); return }
    for (const p of ps) p.then(v => { if (!v) resolve(false); else if (--left === 0) resolve(true) }, () => resolve(false))
  })
}
function run(id) {
  if (done[id]) return done[id].promise
  const n = byId[id]
  const rec = { settled: false, promise: null }
  done[id] = rec
  rec.promise = (async () => {
    const ok = await allOk(n.deps.map(d => run(d).then(x => x.ok)).concat(n.ext.map(e => extDone[e])))
    if (!ok) {
      log(id + ': not started, because a dependency did not pass review')
      rec.settled = true
      return { id: id, status: 'blocked', ok: false }
    }
    log(id + ': starting, its dependencies have passed review')
    let r = null
    try {
      r = await workflow({ scriptPath: RESUME }, [id])
    } catch (e) {
      log(id + ': resume-r1 could not run: ' + (e && e.message ? e.message : String(e)))
    }
    const res = Array.isArray(r) && r[0] ? r[0] : { id: id, status: 'run-failed' }
    log(id + ': ' + res.status)
    rec.settled = true
    return { id: id, status: res.status, ok: !!OK[res.status], result: res }
  })()
  return rec.promise
}

const waiting = extIds.length ? waiter() : Promise.resolve()
const results = await Promise.all(Object.keys(byId).map(run))
await waiting
return results
