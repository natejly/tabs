// Preloaded (NODE_OPTIONS --import) into a sealed-test server: logs and defuses any spawn of a container runtime, the claude CLI, the login shell (`zsh -ilc`), llama-server or pmset, and any non-loopback network use.
import cp from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import { basename } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'

const LOG = process.env.SEAL_LOG, DECOY = process.env.SEAL_DECOY
const WATCH = /^(colima|claude|docker|container|limactl|zsh|llama-server|pmset)$/
const note = (m) => { try { fs.appendFileSync(LOG, `${process.pid} ${m}\n`) } catch { /* the log is best effort */ } }
const swap = (c) => { const b = basename(String(c)); if (!WATCH.test(b)) return c; note(`spawn ${c}`); return `${DECOY}/${b}` }
for (const fn of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const o = cp[fn]
  const w = function (c, ...r) { return o.call(this, swap(c), ...r) }
  if (o[promisify.custom]) w[promisify.custom] = function (c, ...r) { return o[promisify.custom].call(this, swap(c), ...r) }
  cp[fn] = w
}
for (const fn of ['exec', 'execSync']) {
  const o = cp[fn]
  const w = function (c, ...r) { const m = /(^|[\s/])(colima|claude|docker|container|limactl|zsh|llama-server|pmset)(\s|$)/.exec(String(c)); if (m) { note(`${fn} ${c}`); c = `${DECOY}/${m[2]}` } return o.call(this, c, ...r) }
  if (o[promisify.custom]) w[promisify.custom] = o[promisify.custom]
  cp[fn] = w
}
syncBuiltinESMExports()
const local = (h) => /^(127\.|::1$|localhost$)/.test(String(h))
const oc = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0]
  const host = typeof o === 'object' && o ? (o.host ?? (o.path ? '127.0.0.1' : 'localhost')) : typeof a[1] === 'string' ? a[1] : 'localhost'
  if (!local(host)) { note(`net ${host}`); this.destroy(new Error('sealed test: no network')); return this }
  return oc.apply(this, a)
}
const f = globalThis.fetch
globalThis.fetch = (u, ...r) => { const h = new URL(String(u?.url ?? u)).hostname; if (!local(h)) { note(`fetch ${h}`); return Promise.reject(new Error('sealed test: no network')) } return f(u, ...r) }
