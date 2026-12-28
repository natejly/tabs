import type { Backend, TailnetComputer } from '@tabs/protocol'
import type { DeviceProof } from '@tabs/protocol/proof'
import { t } from '../shared/i18n'
import { namesOf, refusedBefore, type Entry } from './backends'
import type { Own } from './localserving'
// The owner's own computers pair by themselves: each that is open to others looks for the rest every minute and asks for its own direction, so both appear and no code is made (that would end one the
// owner is looking at). It also keeps those pairings working. Pure (everything injected) so it can be unit-tested; pairing.ts has the asking itself, the server decides who may (devices/index.ts, vouch.ts).

/** `later`: something changed here meanwhile, so nothing came of it. */
export type Answer = 'paired' | 'later' | { error: string; removed?: boolean }
export type At = TailnetComputer & { url: string }
export interface AutoPairDeps {
  /** Keeps this computer's own server at its Tailscale address, which can change. */
  readdress(): Promise<void>
  /** This computer's own server; undefined while it does not answer. */
  own(): Promise<Own | undefined>
  computers(removed: readonly string[][]): Promise<TailnetComputer[]>
  backends(): readonly Entry[]
  /** The computers not to pair with again, each by its names (backends.ts namesOf). */
  removed(): string[][]
  /** Keeps that one of them removed this computer. */
  remember(names: string[]): void
  /** Learns which computer a server in the list is on, for those that never said. */
  identify(): Promise<void>
  /** Whether a paired server still takes this computer's sign-in, asked where its computer is now. */
  check(c: At, b: Backend): Promise<DeviceProof>
  /** It proved to be that server at an address the list does not have. */
  follow(c: At, b: Backend): Promise<void>
  /** `still`: may it pair with that one now? Asked again after anything that takes time. */
  pair(c: At, still: () => Promise<boolean>): Promise<Answer>
  /** Tells the owner that pairing by itself starts: this server was opened by a version from before it. */
  tell(): Promise<void>
  /** Tells the owner which computers came in by themselves. */
  cameIn(news: Own['news']): Promise<void>
  now(): number
}

const MIN = 60_000
/** How long one that said no is left alone, by how often it did. */
const WAITS = [50_000, 5 * MIN, 15 * MIN, 60 * MIN]
/** How long the other direction is expected by itself: the other computer looks every minute. */
const SOON = 3 * MIN
/** How old an answer about a sign-in may be: for a round, and for the owner, who is looking. */
const TEND = 10 * MIN, LOOK = 5000
const OVER = 'That server does not know this computer any more. Press Pair to connect it again.'
const UNSURE = "Tabs can't tell if this is a computer you said no to, so it waits for you. Press Pair if it is not."
const meet = (a: readonly string[], b: readonly string[]): boolean => a.some((x) => b.includes(x))
const called = (c: TailnetComputer): string[] => [...new Set([...(c.names ?? []), ...(c.url ? namesOf({ url: c.url, machineId: c.machineId }) : [])])]
const signKey = (c: TailnetComputer, b: Backend): string => `${b.id}\n${c.url}\n${b.token}`

export class AutoPair {
  private no = new Map<string, { error: string; times: number; until: number }>()
  /** What each paired server last said about this computer's sign-in, and when. */
  private sign = new Map<string, DeviceProof>()
  private asked = new Map<string, number>()
  private seen: readonly TailnetComputer[] = []
  private busy: Promise<void> | null = null
  private more = false
  constructor(private d: AutoPairDeps) {}

  /** The owner's computers, each with what happens by itself. */
  async look(): Promise<TailnetComputer[]> {
    const own = await this.d.own()
    let list = await this.computers(own)
    if ((await Promise.all(list.map((c) => this.tend(c, LOOK)))).some(Boolean)) list = await this.computers(own)
    return list.map((c) => this.plan(c, own))
  }

  /** One round. Called while one runs, that one goes round once more, since it may have looked before the change. */
  run(): Promise<void> {
    this.more = true
    return (this.busy ??= (async () => {
      while (this.more) { this.more = false; try { await this.round() } catch { /* the next one tries again */ } }
    })().finally(() => { this.busy = null }))
  }

  /** The owner just changed what it goes by: earlier answers may be about how it was before. */
  now(): Promise<void> { this.no.clear(); this.asked.clear(); return this.run() }

  /** A server just refused this computer's sign-in: what it said before is old. */
  recheck(): void { this.asked.clear() }

  /** The entry in the list and the id that the computer last seen at this address belongs to, so pairing with it by hand makes no second entry. `apart`: it only shares its id with the one in the list, which keeps its own. */
  known(url: string): { id?: string; machineId?: string; apart?: true } {
    const c = this.seen.find((x) => x.url === url)
    return { ...(c?.backendId ? { id: c.backendId } : {}), ...(c?.machineId ? { machineId: c.machineId } : {}), ...(c?.twin !== undefined ? { apart: true as const } : {}) }
  }

  /** Another of the owner's computers has an address of this server, also while it is off: one that gives its machine id from elsewhere is not it. */
  async held(b: Backend, url: string): Promise<boolean> {
    const its = namesOf({ url: b.url, ...(b.routes ? { routes: b.routes } : {}) })
    return (await this.computers(await this.d.own())).some((c) => c.url !== url && !called(c).includes(new URL(url).hostname) && meet((c.names ?? []).filter((n) => n !== c.machineId), its))
  }

  private away = (own?: Own): string[][] => [...this.d.removed(), ...(own?.revoked ?? [])]
  private computers = async (own?: Own): Promise<readonly TailnetComputer[]> => (this.seen = await this.d.computers(this.away(own)))
  private entry = (c: TailnetComputer): Entry | undefined => (c.paired ? this.d.backends().find((b) => b.id === c.backendId) : undefined)

  /** Its sign-in here, by any of its names. The machine id does not count for one that comes from another computer in the list: two may have the same, and one may give another's address as its own id. */
  private inside(c: TailnetComputer, names: readonly string[], own?: Own): string[] | undefined {
    const from = (g: readonly string[], x: TailnetComputer) => meet(g.slice(1), called(x).filter((n) => n !== x.machineId)), g = own?.inside.find((x) => from(x, c)) ?? own?.inside.find((x) => meet(x, names))
    return g && !from(g, c) && this.seen.some((x) => x !== c && from(g, x)) ? undefined : g
  }
  private plan(c: TailnetComputer, own?: Own): TailnetComputer {
    const b = this.entry(c), names = [...called(c), ...(b ? namesOf(b) : [])], here = this.inside(c, names, own), on = !!own?.open && own.on && !own.wait
    const whole = this.inside(c, names, own && { ...own, inside: own.inside.filter((g) => !own.parts?.includes(g[0]!)) }) // a link for coding sessions does not open this server to its Bots
    if (c.paired) {
      const sign = b && this.sign.get(signKey(c, b)), { paired: _p, moved: _m, ...not } = c, over = { ...not, ...(own?.open ? {} : { alone: 'closed' as const }) }
      if (sign === 'revoked') return { ...not, removed: true, ...(here ? { inside: here[0]! } : {}) }
      // Only a sign-in that ran out is replaced by itself: whoever else is at that address cannot say so, and the old one may still work.
      const ended = !!own?.revoked.some((g) => meet(g, names)) // the owner took its access here away: it stays out until a code
      if (sign === 'expired' && on && c.auto && b?.grant === 'owner' && !b.noServe && !ended) return this.asking(not)
      if (sign === 'expired' || sign === 'stranger' || c.moved) return { ...over, said: OVER }
      if (b?.noServe) return { ...c, ...this.oneWay(here, !!b.ended, !!whole) }
      if (!own) return { ...c, alone: 'down' }
      if (whole) return { ...c, both: true }
      return on && !ended && c.auto && b && !b.oneWay && this.d.now() - b.pairedAt < SOON ? { ...c, alone: 'soon' } : c
    }
    if (c.removed) return here ? { ...c, inside: here[0]! } : c
    if (!c.auto || !c.url) return c
    if (!own?.open) return { ...c, alone: 'closed' }
    if (!on || c.twin !== undefined) return c
    if (refusedBefore(this.d.backends(), { url: c.url, machineId: c.machineId ?? '' })) return { ...c, said: UNSURE } // only a press pairs it
    return this.asking(c)
  }
  /** What a paired one whose server may run nothing here can still do. */
  private oneWay(here: string[] | undefined, ended: boolean, whole: boolean): { said: string; inside?: string } {
    if (whole && !ended) return { said: t('Each can use the other\'s server, but it may not run commands directly here, as you chose.') }
    if (here && ended) return { inside: here[0]!, said: t('This computer can use it. Its access here was ended and it can run no commands here, but it still has a sign-in for part of this computer, such as coding sessions.') }
    if (here) return { said: t('This computer can use it. It may not run commands directly here, as you chose, but it has a sign-in for part of this computer, such as coding sessions.') }
    return { said: ended ? t('This computer can use it. Its access here was ended, so it can neither use this computer nor run anything here.') : t('This computer can use it. It may not run anything here, as you chose.') }
  }
  private asking(c: TailnetComputer): TailnetComputer {
    const no = this.no.get(c.url!)
    return no && no.until > this.d.now() ? { ...c, said: no.error } : { ...c, alone: 'soon' }
  }

  private async still(c: At): Promise<boolean> {
    const own = await this.d.own(), names = called(c), other = (b: Entry) => !!c.machineId && !!b.machineId && b.machineId !== c.machineId // it is not that one, though that one was at its address (tailscale.ts computers)
    const taken = [...(c.backendId ? [] : this.d.backends().filter((b) => b.kind === 'remote').map((b) => namesOf(other(b) ? { url: b.url } : b))), ...this.away(own)]
    return !!own?.open && own.on && !own.wait && !taken.some((t) => meet(t, names))
  }

  /** Looks now and then whether a paired one still takes this computer's sign-in, and adds the address it moved to. True when it did that. */
  private async tend(c: TailnetComputer, old = TEND): Promise<boolean> {
    const b = this.entry(c)
    if (!b || !c.url) return false
    const k = signKey(c, b)
    if (this.d.now() - (this.asked.get(k) ?? -Infinity) < old) return false
    const at = { ...c, url: c.url }, said = await this.d.check(at, b)
    if (said === 'silent') return false
    this.asked.set(k, this.d.now())
    if (said === 'stranger' && !c.auto) this.sign.delete(k) // it may be a Tabs from before the proof
    else this.sign.set(k, said)
    if (said !== 'proved' || !c.moved) return false
    await this.d.follow(at, b)
    return true
  }

  private async round(): Promise<void> {
    await this.d.readdress().catch(() => {}) // also with the switch off: those paired already look for it
    const own = await this.d.own()
    try {
      if (!own?.open || !own.on) return // before Tailscale is asked anything: this is every minute on every computer
      if (own.wait) return await this.d.tell()
      await this.d.identify()
      for (const c of await this.computers(own)) await this.one(c, own)
    } finally { // whatever went wrong before
      const news = own?.news.length ? (await this.d.own())?.news : undefined // asked again: "Paired with ..." may just have said it
      if (news?.length) await this.d.cameIn(news)
    }
  }
  private async one(c: TailnetComputer, own: Own): Promise<void> {
    if (!c.url) return
    await this.tend(c)
    const now = this.plan(c, own)
    if (now.paired || now.alone !== 'soon') return
    const at = { ...c, url: c.url }, r = await this.d.pair(at, () => this.still(at))
    if (r === 'later') return
    if (r === 'paired') { this.no.delete(c.url); return }
    if (r.removed) this.d.remember(namesOf({ url: c.url })) // where it was asked, not the id it gave: that may be another computer's
    const times = this.no.get(c.url)?.times ?? 0
    this.no.set(c.url, { error: r.error, times: times + 1, until: this.d.now() + WAITS[Math.min(times, WAITS.length - 1)]! })
  }
}
