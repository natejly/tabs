import { existsSync } from 'node:fs'
import { hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import type { Backend, JoinResult, PairBack, PairBackOffer, PairGrant, TailnetComputer } from '@tabs/protocol'
import { machineId, syncDaemonServers } from './daemon'
import { addBackend, addRemovedComputer, dropRevoked, getBackendState, getEndLater, getRemovedComputers, keepOutLists, letServe, renameBackend, setBackendMachine, setBackendOneWay, setBackendRoutes, setEndLater } from './local-settings'
import { mintJoinBundle, parseJoin, phoneThatPaired, type PhoneWatch } from './join'
import { checkedToken, localToken, serverUrl } from './server'
import { dropDeadJoin, dropJoin, heldPairing, joinedInTerminal, reusablePairing } from './handoff'
import { dataRoot } from './paths'
import { AutoPair, type Answer, type At } from './autopair'
import { withNames } from '@tabs/protocol/access'
import { endedHere, instanceNameOf, MAX_ROUTES, namesOf, nameForUrl, refusedBefore, sharesId, signInsOf, signInsWith } from './backends'
import { deviceProof } from './connection'
import { endAll, fullControl, keepAddress, localComputers, ownPairing, toldOwner, vouch, type Own, type ServingDeps } from './localserving'
import { nativeNote } from './notify'
import { claimOffers, pairBack } from './pairback'
import * as tailscale from './tailscale'
import { removeBackendAndSwitch, switchBackend } from './workspaceMain'
import { pairRequestText } from './pairtext'
import { alreadyPaired, isOwnAddress, pairFailure, pairTarget } from './pairaddress'
import { isPairableUrl, LOCAL_URL } from './remote'
import { machineOf, provenAddress, smallJson } from '@tabs/protocol/proof'
import { t, tn } from '../shared/i18n'

/** Native yes/no before this computer is paired with another server; the renderer cannot answer it. What the code grants is not known until it is redeemed, so the result says it afterwards. */
export async function confirmServerSwitch(url: string): Promise<boolean> {
  let host = url
  try { host = new URL(url).host } catch { /* show raw */ }
  const opts = { type: 'question' as const, message: `Pair this computer with ${host}?`, detail: `${url}\n\nThe two computers can then use each other: each can run Bots, commands and coding sessions on the other. It can open this computer's own server only while "Let other computers use this server" is on here. Only continue if you set this up yourself.`, buttons: ['Pair', 'Cancel'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  return (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
}

/** What a 409 to a code means here (pairaddress.ts), after a look whether the address is this computer's own server. */
async function taken(url: string, said?: string): Promise<string> {
  const ips = Object.values(networkInterfaces()).flatMap((l) => l ?? []).map((a) => a.address)
  const { serveUrl } = await tailscale.status().catch(() => ({ serveUrl: undefined }))
  const mine = isOwnAddress(url, { localUrl: LOCAL_URL, ips, ...(serveUrl ? { serveUrl } : {}) }) && (await localToken().then(() => true, () => false)) // a tunnel can hold the port
  return alreadyPaired(said, mine)
}
/** Why a server did not take a code, for the owner. */
const refusal = async (url: string, r: Refused): Promise<string> => (r.status !== 409 ? r.error : r.had ? alreadyPaired(r.error, false, true) : taken(url, r.error))

let last: Promise<void> = Promise.resolve()
/** One pairing at a time, from asking to saved: the owner's press, an offer and pairing by itself may reach for the same computer at once, and the later one then finds what the earlier one saved. Resolves to what ends the turn. */
function turn(): Promise<() => void> {
  let done!: () => void
  const before = last
  last = new Promise<void>((r) => { done = r })
  return before.then(() => done)
}

/** The servers named in a question the owner has not answered yet: pairing by itself waits for the answer. */
const questions = new Set<string[]>()
async function asking<T>(urls: readonly string[], ask: () => Promise<T>): Promise<T> {
  const names = urls.flatMap((url) => namesOf({ url }))
  questions.add(names)
  try { return await ask() } finally { questions.delete(names) }
}

/** `id`: the entry in the list whose sign-in it is, or replaces. */
interface Got { token: string; grant: PairGrant; secrets: boolean; id?: string }
/** `had`: the sign-in this computer has there all the same. */
interface Refused { error: string; status: number; reason?: string; had?: () => Promise<Got> }
/** This computer's sign-in at the server at `url`: the one it holds already (then nothing is spent), else what `proof` gets there: a code, or a nonce that says Tabs here asks (devices/vouch.ts). A code does replace one that was made without. `keep`: a limited pairing stays as it is (nobody pressed anything, or it is about something else). `apart`: it is another computer than the one in the list with its id. */
async function redeem(url: string, proof: string | (() => Promise<{ nonce: string }>), { keep = false, apart = false } = {}): Promise<Got | Refused> {
  const reuse = await reusablePairing(dataRoot(), url, machineId()), held = reuse ? undefined : await heldPairing(getBackendState().backends, url, machineId())
  const id = held && !apart ? { id: held.id } : {}
  const got = reuse ? { token: reuse.token, grant: reuse.grant, secrets: false } : held && (keep || held.grant === 'owner') ? { token: held.token, grant: held.grant ?? 'device' as const, secrets: held.secrets === true, ...id } : undefined // the server takes one pairing per computer; a limited one asks, so the answer says why it stays limited
  const had = got && (async (): Promise<Got> => (apart ? { ...got, token: await anew(url, got.token) } : got))
  if (had && !(typeof proof === 'string' && (reuse ?? held)!.alone)) return had()
  const p = typeof proof === 'string' ? { code: proof } : await proof()
  const r = await fetch(`${url}/pair/${'nonce' in p ? 'tailnet' : 'complete'}`, {
    method: 'POST',
    ...('nonce' in p ? { redirect: 'error' as const } : {}),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...p, label: hostname(), platform: process.platform, machineId: machineId() }),
    signal: AbortSignal.timeout(20_000), // that server asks Tailscale, then this computer, before it answers
  })
  const j = (await smallJson(r)) as { deviceToken?: string; error?: string; message?: string; reason?: string; grant?: PairGrant; secrets?: boolean } | null
  if (!r.ok || !j?.deviceToken) return { error: j?.error ?? j?.message ?? (r.ok ? 'Pairing failed' : `Pairing failed (${r.status})`), status: r.status, ...(j?.reason ? { reason: j.reason } : {}), ...(had ? { had } : {}) }
  await dropDeadJoin(dataRoot(), url, j.deviceToken, fetch, apart ? undefined : reuse?.token)
  return { token: j.deviceToken, grant: j.grant === 'owner' ? 'owner' : 'device', secrets: j.secrets === true, ...id } // the grant is the server's answer, shown after the fact; the code's minter chose it
}

/** A copied data folder has this computer's sign-in too, so one token works at both. The copy gives a new one for it: then each has its own, and the one in the list stays as it is. */
async function anew(url: string, token: string): Promise<string> {
  const r = await fetch(`${url}/api/devices/me/refresh`, { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) })
  const j = (await smallJson(r)) as { deviceToken?: string; error?: string } | null
  if (!r.ok || !j?.deviceToken) throw new Error(j?.error ?? `Pairing failed (${r.status})`)
  return j.deviceToken
}
/** Which entry a new sign-in at `url` is for. A server keeps one sign-in per computer: one that is listed with this id and still takes its own is another server, so it keeps its entry (`apart`); so does one that is off, on a computer that is still there. */
async function entryAt(url: string, id?: string): Promise<{ id?: string; machineId?: string; apart?: true }> {
  const at = auto.known(url), machineId = id ?? at.machineId
  if (at.id || at.apart || !machineId) return { ...at, ...(machineId ? { machineId } : {}) }
  const b = getBackendState().backends.find((x) => x.kind === 'remote' && x.machineId === machineId)
  return { machineId, ...(b && !namesOf(b).includes(new URL(url).hostname) && ((await deviceProof(b.url, b.token)) === 'proved' || (await auto.held(b, url))) ? { apart: true as const } : {}) }
}

/** Saves a sign-in before anything uses it (a server gives it once). The daemon then serves that server too, no relaunch. */
function save(url: string, got: Got, name: string, more: { id?: string; noServe?: boolean; oneWay?: boolean; machineId?: string; apart?: boolean } = {}): string {
  const id = addBackend({ url, name, ...more, ...got })
  void syncDaemonServers().catch(() => {})
  return id
}
/** Gives a server that was just saved as `name` the name it has for itself, unless the owner's list had one for it. */
async function callIt(id: string, url: string, token: string, name: string): Promise<string> {
  const its = await nameOf(url, token)
  if (its === new URL(url).host) return name // it did not say
  if (its !== name && getBackendState().backends.find((b) => b.id === id)?.name === name) renameBackend(id, its)
  return its
}

/** Redeems a pairing code; on success the server is added to the backends list with this desktop's own device token (the same URL updates its token), then the owner is asked whether to switch to it now. */
export async function pairWithHome(s: { url: string; code?: string }): Promise<{ ok: boolean; error?: string; grant?: PairGrant; secrets?: boolean; backendId?: string; name?: string; back?: PairBack }> {
  const n = await pairTarget(String(s?.url ?? ''), tailscale.ipOf), { code } = s
  if ('error' in n) return { ok: false, error: n.error }
  if (code === undefined && !(await own())?.open) return { ok: false, error: 'Turn on "Let other computers use this server" here first, or use a code.' } // that server asks this one whether Tabs asked
  if (!(await asking([n.url], () => confirmServerSwitch(n.url)))) return { ok: false, error: 'Cancelled' }
  const free = await turn()
  try {
    const at = await entryAt(n.url), got = await redeem(n.url, code === undefined ? () => vouch(serving, n.url, machineId()) : String(code).trim(), { apart: at.apart })
    if ('error' in got) return { ok: false, error: await refusal(n.url, got) }
    const { grant, secrets } = got, host = new URL(n.url).host
    const backendId = save(n.url, got, host, { noServe: false, oneWay: false, ...at }) // the question above said both ways, so an earlier no (an unticked join link, or Revoke) no longer holds
    free() // the questions below take as long as the owner does
    const name = await callIt(backendId, n.url, got.token, host)
    const back = letItUseThis(backendId) // the other direction, while the question below is open
    await offerSwitch(name, backendId)
    return { ok: true, grant, secrets, backendId, name, back: await back }
  } catch (e) { return { ok: false, error: pairFailure(e, n.url) } } finally { free() }
}

/** The address of a pair link the owner said yes to, for the form to start from. The code in the link is dropped: it is typed by hand. */
let linkAddress: string | null = null
export const offerPairAddress = (url: string): void => { linkAddress = url }
export const takePairAddress = (): string | null => { const u = linkAddress; linkAddress = null; return u }

/** What that server calls itself: its /health says nothing over a network, so it is asked with the token it just gave. */
async function nameOf(url: string, token: string): Promise<string> {
  const ask = (path: string, headers: Record<string, string> = {}) => fetch(`${url}${path}`, { headers, signal: AbortSignal.timeout(3000) }).then((r) => smallJson(r)).catch(() => null)
  return instanceNameOf(await ask('/api/instance', { authorization: `Bearer ${token}` })) ?? nameForUrl(url, await ask('/health'))
}

/** This computer's own server, whichever one is active. */
export const serving: ServingDeps = { localUrl: LOCAL_URL, localToken, fetch, tailscaleIp: tailscale.tailscaleIp, reachable: (ip) => tailscale.reachable(ip, new URL(LOCAL_URL).port || String(process.env.PORT ?? 4000)) }

/** "Pair both ways" pressed on a paired computer: it hands over full control of this one's server, so main asks. (Pairing by code asked already, and calls letItUseThis itself.) */
export async function askPairBack(backendId: string): Promise<PairBack | 'cancelled'> {
  const b = getBackendState().backends.find((x) => x.id === backendId && x.kind === 'remote')
  if (!b) return 'failed'
  const opts = { type: 'question' as const, message: `Give ${b.name} full control of this computer?`, detail: `${b.url}\n\nIt can then open this computer's Tabs server as you: run Bots, commands and coding sessions, and read your chats. Only continue if it is your own computer.`, buttons: ['Pair both ways', 'Cancel'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  if ((await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response !== 0) return 'cancelled'
  if (letServe(backendId)) void syncDaemonServers().catch(() => {}) // the question says what it can run here, so an earlier no is over
  return letItUseThis(backendId)
}

/** Lets a paired computer use this one as well (pairback.ts). Remembers which computer it is, and its name when the list only has an address. */
export async function letItUseThis(backendId: string): Promise<PairBack> {
  const b = getBackendState().backends.find((x) => x.id === backendId && x.kind === 'remote')
  if (!b) return 'failed'
  const r = await pairBack({ ...serving, machineId: machineId(), name: hostname().replace(/\.local$/i, ''), sleep: (ms) => new Promise((f) => setTimeout(f, ms)) }, b)
  if (r.machineId) setBackendMachine(backendId, r.machineId)
  const now = remote(backendId), same = r.back === 'both' && !!now && sharesId(now, getBackendState().backends) && !(await insideAs(now))?.length // it is the other one that is in
  setBackendOneWay(backendId, same || r.back === 'asked') // its owner is asked there first when that computer removed or refused this one
  void own() // it is in, or not yet: the owner's yes has done its work once it is (backends.ts letIn)
  if (same) return 'same'
  if (r.back === 'ended') auto.recheck()
  if (b.name === new URL(b.url).host) { const n = await nameOf(b.url, b.token); if (n !== b.name) renameBackend(backendId, n) }
  return r.back
}

/** The offers other computers left at this one's server: a computer the owner's own Tailscale switch already lets in is added at once, any other after a question. The owner is told either way. */
let taking = false
export async function takeOffers(): Promise<void> {
  if (taking) return
  taking = true
  try { for (const o of await claimOffers(serving)) await takeOffer(o) } finally { taking = false }
}
async function takeOffer(o: PairBackOffer): Promise<void> {
  if (!isPairableUrl(o.url)) return
  const say = (title: string, body: string) => nativeNote({ title, body }).show()
  const at = await entryAt(o.url, o.machineId), before = refusedBefore(getBackendState().backends, o), its = namesOf(o), ask = o.ask || at.apart || before === 'unsure' || getRemovedComputers().some((r) => r.some((x) => its.includes(x))) // the owner said no to a server that may be this one, or removed it: the switch alone does not overrule that. Nor does it for one with the id of another
  if (ask) {
    const opts = { type: 'question' as const, message: `Let this computer and ${o.name} use each other?`, detail: `${o.url}\n\n${o.name} is paired with this computer. Say yes and this one can use ${o.name} too, and ${o.name} can run Bots, commands and coding sessions here. Only continue if you set this up yourself.`, buttons: ['Pair', 'Cancel'], defaultId: 1, cancelId: 1 }
    const win = BrowserWindow.getFocusedWindow()
    if ((await asking([o.url], () => (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts)))).response !== 0) return
  }
  const free = await turn()
  try {
    const held = at.apart ? undefined : await heldPairing(getBackendState().backends, o.url, machineId()) // its code replaces a sign-in made without one
    const r = await fetch(`${o.url}/pair/complete`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: o.code, label: hostname(), platform: process.platform, machineId: machineId() }), signal: AbortSignal.timeout(15_000) })
    const j = (await smallJson(r)) as { deviceToken?: string; error?: string; grant?: PairGrant } | null
    if (!r.ok || !j?.deviceToken) { if (r.status !== 409) say(`Could not pair with ${o.name}`, j?.error ?? `It answered ${r.status}.`); return } // 409: already paired, nothing to do
    await dropDeadJoin(dataRoot(), o.url, j.deviceToken)
    addBackend({ url: o.url, token: j.deviceToken, name: o.name, grant: j.grant === 'owner' ? 'owner' : 'device', ...at, ...(held ? { id: held.id } : {}), oneWay: false, ...(ask ? { noServe: false } : before === 'no' && { noServe: true }) }) // a yes to the question above replaces an earlier no
    void syncDaemonServers().catch(() => {})
    say(`Paired with ${o.name}`, `${before === 'no' && !ask ? `This computer can now use ${o.name}. It still may not run commands here, as you chose before.` : `This computer and ${o.name} can now use each other.`} Remove it in Settings > Serving.`)
    if (!ask) await saidPaired(namesOf({ url: o.url })) // the name is Tailscale's then, and the address is the one it called from
  } catch { say(`Could not pair with ${o.name}`, "Its server can't be reached from here.") } finally { free() }
}
/** Offers go to this computer's own server, which may not be the one the app is using, so it is asked rather than listened to. */
export function watchOffers(): void { setInterval(() => void takeOffers().catch(() => {}), 4000).unref() }

/** Without its machine id where another one in the list has the same: only addresses tell the two apart. */
const apartOf = (b: Backend): Backend => (sharesId(b, getBackendState().backends) ? { ...b, machineId: undefined } : b)
/** What each server in the list may run here follows its access: over when that was ended, wherever that was pressed, and back when the owner let it in again with a code for full control. True: something changed. */
async function inStep(said: Own): Promise<boolean> {
  const full = said.ended?.length || getBackendState().backends.some((b) => b.ended) ? await fullControl(serving).catch(() => undefined) : []
  if (!full) return false // who is back is not known: the next look tells
  const now = { ...said, full }
  const lost = dropRevoked(now) ?? [], list = getBackendState().backends
  for (const token of lost) try { dropJoin(dataRoot(), token) } catch { /* the list of the terminal is not readable: left as it is */ }
  const back = list.filter((b) => b.ended && endedHere(b, list, now) === undefined && signInsOf(apartOf(b), now.inside).some((id) => full.includes(id)))
  for (const b of back) letServe(b.id)
  if (!lost.length && !back.length) return false
  void syncDaemonServers().catch(() => {})
  return true
}
/** The computers taken off the list while this computer's own server did not answer: their access ends now, unless the owner paired one again since. One that no sign-in matches may be any of those here: the owner hears of it once, and it stays as long as one of those does, as its address can turn up. True: some ended. */
async function endLate(now: Own): Promise<boolean> {
  const late = getEndLater()
  if (!late.length) return false
  let did = false
  const list = new Set(getBackendState().backends.filter((b) => b.kind === 'remote').flatMap(namesOf)), due = late.filter((b) => !namesOf(b).some((n) => list.has(n)))
  const left = (await Promise.all(due.map(async (b) => {
    const here = now.inside.filter((g) => b.among?.includes(g[0]!) ?? true), its = signInsOf(b, here)
    if (its.length) { did = true; return (await endAll(serving, its)).length ? [b] : [] } // tried again at the next look
    if (here.length && !b.among) nativeNote({ title: t('Check who can still use this computer'), body: unmatched(b) }).show()
    return here.length ? [{ ...b, among: here.map((g) => g[0]!) }] : []
  }))).flat()
  if (JSON.stringify(left) !== JSON.stringify(late)) setEndLater(left)
  return did
}
const unmatched = (b: { url: string; name?: string }): string => t('You removed {name}, but Tabs can\'t tell which sign-in here is its. If it is under Paired devices in Settings > Serving, press Revoke next to it.', { name: b.name ?? nameForUrl(b.url) })
let saying: Promise<unknown> = Promise.resolve()
/** What Tailscale calls each computer that is or was in goes with its sign-in (protocol access.ts): one made with a code may hold an address only, and the list its name. */
async function asIs(): Promise<Own | undefined> {
  const now = await ownPairing(serving, keepOutLists)
  if (!now || !(now.inside.length || now.ended?.length) || !(getEndLater().length || getBackendState().backends.some((b) => b.kind === 'remote'))) return now
  return withNames(now, (await tailscale.computers([], { answers: async () => false })).map((c) => c.names ?? []))
}
/** This computer's own server, told on the way which computers to keep out, and what it says is taken over (inStep). One at a time: an earlier call must not put back what a later one just changed. */
function own(): Promise<Own | undefined> {
  const r = saying.then(async () => {
    let now = await asIs()
    if (now && (await endLate(now))) now = await asIs()
    return now && (await inStep(now)) ? asIs() : now // a computer that lost it is among those to keep out now
  })
  saying = r.catch(() => undefined)
  return r
}
const auto = new AutoPair({
  readdress: () => keepAddress(serving), own, identify, check, follow, tell, cameIn,
  computers: (removed) => tailscale.computers(getBackendState().backends.filter((b) => b.kind === 'remote').map((b) => ({ id: b.id, urls: [b.url, ...(b.routes ?? [])], ...(b.machineId ? { machineId: b.machineId } : {}) })), { removed, self: machineId() }),
  backends: () => getBackendState().backends, removed: getRemovedComputers, remember: addRemovedComputer, pair: pairAlone, now: Date.now,
})
/** The owner's computers on Tailscale, with what happens to each by itself. */
export const nearby = (): Promise<TailnetComputer[]> => auto.look()
/** The owner just changed something it goes by (a switch, the list): look now, not at the next minute. */
export const autoPairNow = (): Promise<void> => auto.now()
export function watchAutoPair(): void {
  void keepAddress(serving).catch(() => {}) // the others look for this computer from now on
  setTimeout(() => void auto.run(), 10_000).unref() // the daemon first says which computer this is
  setInterval(() => void auto.run(), 60_000).unref()
}
/** Pairs with one of the owner's computers with no question: that computer's server checks whose this one is and that Tabs asks. */
async function pairAlone(c: TailnetComputer & { url: string }, still: () => Promise<boolean>): Promise<Answer> {
  const free = await turn(), names = [...(c.names ?? []), ...namesOf(c)]
  try {
    if ([...questions].some((q) => q.some((x) => names.includes(x))) || !(await still())) return 'later'
    const got = await redeem(c.url, () => vouch(serving, c.url, machineId()), { keep: true })
    if ('error' in got) return { error: got.status === 409 ? alreadyPaired(got.error, false) : got.error, removed: got.reason === 'removed' }
    if (!(await still())) return 'later' // turned off meanwhile. The token stays unused, so that computer gives another one when it is asked again
    const had = !!c.backendId || getBackendState().backends.some((b) => b.token === got.token) // a new sign-in for one in the list, or the same pairing under another address
    const id = save(c.url, got, c.name, { ...(c.backendId ? { id: c.backendId } : {}), ...(c.machineId ? { machineId: c.machineId } : {}) }) // an earlier "no commands here" for it stays
    free()
    const name = await callIt(id, c.url, got.token, c.name)
    if (!had) {
      nativeNote({ title: t('Paired with {name}', { name: c.name }), body: `${t('Both computers are on your Tailscale account, so Tabs paired them: each can run commands on the other. Remove it in Settings > Serving.')}${name === c.name ? '' : ` ${t('It is listed there as {name}.', { name })}`}` }).show() // Tailscale's name first: the other one is that computer's own word
      await saidPaired((c.names ?? []).filter((n) => n !== c.machineId)) // Tailscale's only: that computer chose the id, and it could be another one's address
    }
    return 'paired'
  } catch (e) { return { error: pairFailure(e, c.url) } } finally { free() }
}
const nextAsk = new Map<string, number>()
/** Most servers say which computer they are on when they are paired; an older entry is asked once more, ten minutes apart. */
async function identify(): Promise<void> {
  await Promise.all(getBackendState().backends.filter((b) => b.kind === 'remote' && !b.machineId && (nextAsk.get(b.id) ?? 0) <= Date.now()).map(async (b) => {
    nextAsk.set(b.id, Date.now() + 600_000)
    const id = await machineOf(b.url, b.token, fetch)
    if (id) setBackendMachine(b.id, id)
  }))
}
async function check(c: At, b: Backend) {
  const said = await deviceProof(c.url, b.token, fetch, 3000, c.auto === true) // each Tabs that pairs by itself says where it was asked
  if (said === 'stranger' && !c.moved && b.url !== c.url && (await deviceProof(b.url, b.token)) === 'proved') return 'proved' // that computer has two servers, and the list has the other one
  if (said === 'stranger') { // `tabs-daemon join` with a code replaced the sign-in this app has: there is one per computer
    const its = await reusablePairing(dataRoot(), c.url, machineId())
    if (its && its.token !== b.token) { save(c.url, { ...its, secrets: false, id: b.id }, b.name); return 'proved' }
  }
  if (said === 'proved' && c.auto) { const id = await machineOf(c.url, b.token, fetch); if (id && !b.machineId) setBackendMachine(b.id, id) } // the call also tells that server where this computer is now. What it said first stays (protocol access.ts)
  return said
}
/** That server is at `c.url` too: first when its old address does not answer as it any more. */
async function follow(c: At, b: Backend): Promise<void> {
  const [first, ...rest] = [b.url, ...(b.routes ?? [])].filter((u) => u !== c.url), stays = first !== undefined && (await deviceProof(first, b.token)) === 'proved'
  setBackendRoutes(b.id, [...(stays ? [first, c.url] : [c.url, ...(first ? [first] : [])]), ...rest].slice(0, MAX_ROUTES + 1))
  void syncDaemonServers().catch(() => {})
}
async function tell(): Promise<void> {
  nativeNote({ title: 'Your computers now pair by themselves', body: 'Your other computers on the same Tailscale account pair with this one, and each can run commands on the other. To stop that, open Settings > Serving.' }).show()
  await toldOwner(serving, { told: true })
}
/** "Paired with ..." says that the other one can use this computer too, so its sign-in here is not told of again. Not lost when this fails: then it is told twice. */
const saidPaired = (names: string[]): Promise<unknown> => toldOwner(serving, { paired: names }).catch(() => {})
/** Notices shown already: the server here may not have heard that. */
const shown = new Set<string>()
/** Every sign-in this computer gave without a question, also to one in the list: any program there may have asked. */
async function cameIn(news: Own['news']): Promise<void> {
  for (const { id, name, times = 1, gone } of news) if (!shown.has(id) && shown.add(id)) nativeNote({
    title: gone ? t('{name} used this computer', { name }) : t('{name} can now use this computer', { name }),
    body: `${gone ? t('It is on your Tailscale account, so Tabs let it in. Its access has ended since. Not expected? Check that computer, and turn off "Pair my computers automatically" in Settings > Serving.')
      : t('It is on your Tailscale account, so Tabs let it in: it can run Bots and commands here. Not expected? Revoke it in Settings > Serving.')}${times > 1 ? ` ${tn(times, 'It came in {n} time.', 'It came in {n} times.')}` : ''}`,
  }).show()
  await toldOwner(serving, { seen: news.map((n) => n.id) })
}

/** The sign-ins (device ids) on this computer's own server of the computer a server in the list is on. Undefined while that server does not answer. */
async function insideAs(b: Backend): Promise<string[] | undefined> {
  const inside = (await own())?.inside
  if (!inside?.length) return inside && []
  const hit = signInsOf(apartOf(b), inside)
  if (hit.length || b.machineId) return hit
  const id = await machineOf(b.url, b.token, fetch)
  return id ? signInsWith(id, inside) : []
}
const remote = (id: string) => getBackendState().backends.find((b) => b.id === id && b.kind === 'remote')
/** `unknown`: this computer's own server does not answer, and one ran here before, so that computer may be in. */
export const canUseThis = async (id: string): Promise<boolean | 'unknown'> => {
  const b = remote(id), its = b ? await insideAs(b) : []
  return its ? its.length > 0 : existsSync(join(dataRoot(), 'server.json')) && 'unknown'
}
/** Ends these sign-ins here, as Revoke does, and answers the names of those that still work. */
async function endSignIns(ids: readonly string[]): Promise<string[]> {
  const no = await endAll(serving, ids), now = await own(), left = no.filter((id) => !now || now.inside.some((g) => g[0] === id)) // its answer may be all that was lost
  const all = left.length ? await localComputers(serving).catch(() => []) : []
  return left.map((id) => all.find((x) => x.id === id)?.label ?? id)
}
/** "End its access" on a row: every sign-in of that computer, not only the one that was found. */
export async function endAccessOf(id: string): Promise<{ ok: boolean; error?: string }> {
  const inside = (await own())?.inside ?? [], left = await endSignIns([...new Set([id, ...signInsWith(id, inside)])])
  return left.length ? { ok: false, error: t('It can still use this computer. Press Revoke under Paired devices next to: {names}.', { names: left.join(', ') }) } : { ok: true }
}
/** Takes a server off the list. This computer's server hears it at once, since that computer may be asking it now; then its access here ends (`end`) with what its server runs here, and that server forgets this computer. */
export async function removeServer(id: string, end: boolean): Promise<{ ok: boolean; error?: string }> {
  const b = remote(id), active = getBackendState().activeId === id, its = b && end ? await insideAs(b) : []
  if (b && !its) { const { machineId = await machineOf(b.url, b.token, fetch) } = b; setEndLater([...getEndLater(), apartOf({ ...b, ...(machineId ? { machineId } : {}) })]) }
  let left: string[] | undefined, unsure = false // unknown until the server here said it
  const r = await removeBackendAndSwitch(id, async () => {
    if (b && end) try { dropJoin(dataRoot(), b.token) } catch { /* the list of the terminal is not readable: left as it is */ }
    const now = await own()
    if (its) left = await endSignIns(its)
    else if (now && b) { const late = getEndLater().find((x) => x.url === b.url); unsure = !!late?.among; if (!late || unsure) left = [] } // it answers again, and has ended it
    const gone = b ? leave(b) : undefined
    if (active) await gone // the app restarts after this
    void autoPairNow()
  })
  if (r.ok && b && unsure) return { ok: false, error: unmatched(b) }
  if (!r.ok || !end || left?.length === 0) return r
  return { ok: false, error: left ? t('It is off the list, but it can still use this computer. Press Revoke under Paired devices next to: {names}.', { names: left.join(', ') }) : t("It is off the list. This computer's own server is not running, so its access here, if it has any, ends when that server starts again.") }
}
/** So a code from it pairs again at once. Not while something else here has the same sign-in; an older server, or one that is off, keeps this computer until it is revoked there. */
async function leave(b: Backend): Promise<void> {
  if (joinedInTerminal(dataRoot(), b.token) || getBackendState().backends.some((x) => x.token === b.token)) return
  try {
    const at = await provenAddress([b.url, ...(b.routes ?? []).filter(isPairableUrl)], b.token)
    await fetch(`${at.replace(/\/+$/, '')}/api/devices/me/leave`, { method: 'POST', redirect: 'error', headers: { authorization: `Bearer ${b.token}` }, signal: AbortSignal.timeout(4000) })
  } catch { /* the owner is told what to do there when a code is refused */ }
}

async function offerSwitch(name: string, backendId: string): Promise<void> {
  const win = BrowserWindow.getFocusedWindow()
  const ask = { type: 'question' as const, message: `Paired with ${name}`, detail: 'Switch to it now? Tabs restarts to connect to it. You can switch any time from the backend menu.', buttons: ['Switch now', 'Not now'], defaultId: 1, cancelId: 1 }
  const now = (await (win ? dialog.showMessageBox(win, ask) : dialog.showMessageBox(ask))).response === 0
  if (now) setTimeout(() => switchBackend(backendId), 300) // after the reply reaches the renderer
}

/** "Add a phone" QR content: a code for every node this computer can reach. Tokens stay here. */
const watch: PhoneWatch = { servers: new Map(), told: null }
export const mintJoin = (first = false) => { if (first) { watch.servers = new Map(); watch.told = null } return mintJoinBundle({ watch, backends: getBackendState().backends, localUrl: LOCAL_URL, localToken, fetch, serveUrl: async () => { const s = await tailscale.status(); return s.funnel ? undefined : s.serveUrl } }) }
export const phonePaired = () => phoneThatPaired(watch, fetch)

/** What a server in a join link may do here before the question: run commands (`yes`), the same because it was joined with `tabs-daemon join` (`terminal`: the box cannot change that), or nothing. */
type Now = 'yes' | 'terminal' | undefined
async function mayNow(url: string): Promise<Now> {
  if (auto.known(url).apart) return undefined // what the one with the same id may do says nothing about it
  if (await reusablePairing(dataRoot(), url, machineId())) return 'terminal'
  const held = await heldPairing(getBackendState().backends, url, machineId())
  return held && (joinedInTerminal(dataRoot(), held.token) ? 'terminal' : held.noServe ? undefined : 'yes')
}

/** What the join dialog says: the origins, that a joined server can run commands and read files here, and which of them can already. Exported for its test. */
export const joinDetail = (nodes: readonly { name: string; url: string }[], now: readonly Now[] = []): string => {
  const names = (w: Now) => nodes.filter((_, i) => now[i] === w).map((n) => n.name).join(', '), yes = names('yes'), hand = names('terminal'), others = nodes.some((_, i) => !now[i]), one = nodes.length === 1
  const said = [
    others && `This computer will be able to use ${one ? 'this server. It' : 'these servers. They'} can run commands and read and write files here only if you tick the box below.`,
    yes && (others ? `${yes} can do that already and keeps it: the box is for the others.` : `${yes} can run commands and read and write files here now. If you clear the box, that ends, and what is running here for it stops.`),
    hand && `${hand} was joined in the terminal and can run commands here whatever you choose below.`,
    'Only continue if you made this link yourself.',
  ]
  return `${nodes.map((n) => `${n.name}\n${new URL(n.url).origin}`).join('\n\n')}\n\n${said.filter(Boolean).join(' ')}`
}

/** The join dialog. The "run commands and access files" box is ticked in advance only when every server in the link may do that now: a `.ts.net` name proves nothing (anyone can publish a Funnel host under one), so for a new one the owner ticks it. Exported for its test. */
export const joinPrompt = (nodes: readonly { name: string; url: string }[], now: readonly Now[] = []) => ({ type: 'question' as const, message: `Join ${nodes.length} server${nodes.length === 1 ? '' : 's'}?`, detail: joinDetail(nodes, now), buttons: ['Join', 'Cancel'], defaultId: 1, cancelId: 1, checkboxLabel: 'Let these servers run commands and access files on this computer', checkboxChecked: nodes.every((_, i) => now[i]) })

/** Redeems a join link: pairs this computer with every node in it (one confirmation for all), adding each to the list (the same URL updates its token). Only a one-server link offers to switch to it. */
export async function joinNodes(link: string): Promise<{ ok: boolean; error?: string; results?: JoinResult[] }> {
  const nodes = parseJoin(String(link))
  if (!nodes) return { ok: false, error: 'That is not a complete join link. Copy it again from Add a computer on the other computer.' }
  const now = await Promise.all(nodes.map((n) => mayNow(n.url))), opts = joinPrompt(nodes, now) // what the question shows is what its answer is about, whatever changes while it is open
  const win = BrowserWindow.getFocusedWindow()
  const ans = await asking(nodes.map((n) => n.url), () => (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts)))
  if (ans.response !== 0) return { ok: false, error: 'Cancelled' }
  const results: JoinResult[] = []
  let only: { name: string; id: string } | undefined
  for (const [i, n] of nodes.entries()) { // one at a time: each node has one live code and a rate limit
    const r = { name: n.name, url: n.url }, free = await turn()
    try {
      const j = await redeem(n.url, n.code, { keep: true, apart: auto.known(n.url).apart }), why = 'error' in j ? { error: await refusal(n.url, j) } : {} // joined before: only what it may do here changes, unless the code gives it more
      const got = 'error' in j ? await j.had?.() : j
      if (!got) { results.push({ ...r, ok: false, ...why }); continue }
      const noServe = !ans.checkboxChecked && (opts.checkboxChecked || !now[i] || undefined) // an empty box takes nothing from one the question did not offer it for
      const health = await fetch(`${n.url}/health`, { signal: AbortSignal.timeout(3000) }).then((h) => smallJson(h)).catch(() => null)
      const name = instanceNameOf(health) ?? n.name
      const its = got.grant === 'owner' ? await machineOf(n.url, got.token, fetch) : undefined // so a "no" here is found again when it offers itself from another address
      only = { name, id: save(n.url, got, name, { ...(noServe === undefined ? {} : { noServe }), ...(!got.id && { oneWay: true }), ...(await entryAt(n.url, its)) }) }
      results.push({ ...r, ok: true, ...why, backendId: only.id, serves: !noServe || joinedInTerminal(dataRoot(), got.token) }) // one joined from the terminal is served whatever the box says
    } catch (e) { results.push({ ...r, ok: false, error: pairFailure(e, n.url) }) } finally { free() }
  }
  await own() // a no goes to this computer's server at once: that computer may be asking it to pair
  if (nodes.length === 1 && only) await offerSwitch(only.name, only.id) // a one-server link is "use that server": offer it, as a code does
  return { ok: results.some((x) => x.ok), results }
}

/** A `tabs` command asked for a pairing code. It stays inert until this dialog says yes: the command's own token cannot answer it. Deny is the default. */
const asked = new Set<string>() // a request is asked once, whether the live event or the catch-up read finds it first
export async function askPairRequest(raw: unknown): Promise<void> {
  const r = raw as { requestId?: unknown; grant?: unknown; label?: unknown; tag?: unknown } | null
  if (!r || typeof r.requestId !== 'string' || !/^[0-9a-f]{16}$/.test(r.requestId) || (r.grant !== 'owner' && r.grant !== 'device') || asked.has(r.requestId)) return
  asked.add(r.requestId)
  const t = pairRequestText({ grant: r.grant, ...(typeof r.label === 'string' ? { label: r.label.slice(0, 100) } : {}), ...(typeof r.tag === 'string' && /^\d{3}$/.test(r.tag) ? { tag: r.tag } : {}) })
  const opts = { type: 'warning' as const, ...t, buttons: ['Approve', 'Deny'], defaultId: 1, cancelId: 1 }
  const win = BrowserWindow.getFocusedWindow()
  const yes = (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
  try { await fetch(`${serverUrl()}/api/devices/pair/requests/${r.requestId}`, { method: 'POST', headers: { authorization: `Bearer ${await checkedToken()}`, 'content-type': 'application/json' }, body: JSON.stringify({ approve: yes }), signal: AbortSignal.timeout(10_000) }) } catch { /* expired or the server went away: the code was never usable */ }
}
