/**
 * Retrieval eval: plants ~30 documents (notes, code, sheets, transcripts, pdf text, memory lines) into a RagStore and asks 40 questions,
 * 20 that share a content word with the answer and 20 that share none (asserted at load), plus 2 whose answer belongs to another owner.
 *
 *   pnpm --filter @boathouse/server eval:rag     keyword + hybrid-fake, and the local engine rows when llama-server and the model are reachable
 *   BOATHOUSE_LLAMA_SERVER / BOATHOUSE_LLAMA_MODEL / BOATHOUSE_LLAMA_PORT_BASE point the local rows at a llama-server that supports EmbeddingGemma 2
 */
import Database from 'better-sqlite3'
import type { RagDoc, RagHit } from '../slots.js'
import { FakeEmbedder } from '../plugins/retrieval/fake.js'
import { LlamaEmbedder, LlamaServer, llamaPath } from '../plugins/retrieval/llama.js'
import { RAG_SCHEMA, RagStore, type Embedder, type Reranker } from '../plugins/retrieval/store.js'


type D = Omit<RagDoc, 'updatedAt' | 'kind' | 'ref'> & { kind?: RagDoc['kind']; ref?: string }
const note = (id: string, title: string, text: string, owner = 'bot-a'): D => ({ id, owner, title, text })

const NOTES: D[] = [
  note('note-wifi', 'office/wifi-and-printing.md', `# Office network and printing

## Guest wifi

Visitors join the network called Harbor-Guest. The passphrase is printed on the card at reception and is rotated on the first Monday of every month by the IT desk.

Staff laptops use Harbor-Staff with certificate login and must never be put on the guest network.

## Printing

The shared printer is nicknamed Gutenberg and lives on the third floor next to the kitchenette. Colour jobs over twenty pages need approval from Dana in facilities.

If the queue jams, hold the green button for five seconds to flush it. Do not open the rear tray while the drum is spinning.

## Closet access

The server closet code changes quarterly; ask Marcus for the current one.
`),
  note('note-parking', 'office/parking.md', `# Parking and bikes

## Garage

Employee permits are valid for the underground garage, level B2, and are renewed every January for 140 dollars per month. Permit numbers are stamped on the hangtag, never on the windshield.

Visitor stalls on level B1 are validated at reception and cover up to four hours. Motorcycles may use the narrow bays next to the ramp.

## Bikes

The bike cage is at the back of the loading dock. The cage key lives in a lockbox by the dock door; the combination is posted in the facilities channel.

Showers are on the second floor behind the gym. Towels are laundered on Wednesdays.
`),
  note('note-atlas', 'projects/atlas-launch.md', `# Atlas launch

## Summary

Atlas, the self-serve analytics tier, goes live on March 14. The owner is Priya Raman and the approved budget is 240 thousand dollars, of which 60 percent is already committed.

## Beta

A beta cohort of thirty customers has been invited. Weekly feedback sessions run on Fridays and the notes are kept in the shared drive.

## Rollback criteria

Roll back immediately if the error rate exceeds two percent for ten consecutive minutes, or if checkout latency doubles. Priya has final say; the on-call engineer executes.

## Marketing

The announcement post is drafted but embargoed until the morning of the launch. Press contacts are listed in the comms tracker.
`),
  note('note-vendor', 'projects/vendor-contracts.md', `# Vendor contracts

## Cobalt hosting

The Cobalt hosting agreement auto-renews on September 1 and needs sixty days written notice to cancel. The monthly fee is 8,400 dollars and includes two reserved nodes.

## Juniper analytics

Juniper is billed annually at 12 thousand dollars. The contact is Helena in legal, who also holds the signed copies.

## Negotiation notes

Cobalt has offered a ten percent reduction for a two-year term. We declined because the migration to another supplier is still being evaluated.

Finance reviews all renewals above 5,000 dollars before they are signed.
`),
  note('note-hiring', 'projects/hiring-plan.md', `# Hiring plan

## Roles

We are adding two backend engineers this quarter. Tomas, the recruiter, owns scheduling and keeps the pipeline sheet current.

## Interview loop

Stage one is a thirty minute phone screen. Stage two is a three hour take-home exercise, scored with a shared rubric. Stage three is an onsite pairing round where the applicant works with a team engineer on a small bug in a real repository.

## Offers

The offer band is 150 to 175 thousand dollars plus equity. Anything above the band needs sign-off from the VP of engineering.

## Reference checks

Two references are collected after the pairing round, never before.
`),
  note('note-incident', 'projects/incident-0412.md', `# Postmortem: April 12 failover

## Impact

The primary database failed over to its replica and the product was unreachable for 47 minutes between 02:10 and 02:57. About 1,900 sessions were dropped.

## Root cause

An expired TLS certificate on the replica made the standby refuse connections from the proxy. The renewal reminder had gone to a mailbox nobody read.

## Fix

A certificate expiry monitor now alerts thirty days ahead into the on-call channel. The renewal runbook lists a named owner for every certificate.

## Follow-ups

Add a game day for failover drills each quarter. Rotate the proxy credentials, which were exposed in the incident channel.
`),
  note('note-sourdough', 'personal/sourdough.md', `# Sourdough

## Starter

Feed the starter at a ratio of 1:5:5, meaning one part old starter, five parts flour and five parts water by weight. Keep it on the counter in summer and in the fridge when I travel.

## Dough

Hydration is 75 percent with 2 percent salt. Bulk ferment for five hours with folds every 40 minutes, then shape and proof overnight in the fridge.

## Baking

Preheat the dutch oven to 240 degrees Celsius. Bake 20 minutes with the lid on, then 25 minutes at 220 with the lid off until the crust is deep brown.

If a grey liquid pools on top of the starter, pour it off before feeding.
`),
  note('note-lisbon', 'personal/lisbon-trip.md', `# Lisbon trip

## Flights

Outbound is TP 207 on October 3, landing at 07:40. The return leaves on October 10 in the evening.

## Hotel

Booked at Casa Azulejo in Alfama, six nights, breakfast included. The owner asked for an arrival time by message.

## Food

Reserved a table at Cervejaria Ramiro for the second night. Pastel de nata tasting on the first morning.
`, 'bot-b'),
  note('note-tax', 'personal/tax-return.md', `# Tax return

## Status

The federal return was filed with an extension. The expected refund is 1,860 dollars.

## Accountant

Wendell handles the paperwork and needs the brokerage statements by the fifteenth.

## Receipts

Home-office receipts are in the blue folder. Charitable donations total 940 dollars.
`, 'bot-b'),
  note('note-marathon', 'personal/marathon-training.md', `# Marathon training

## Plan

Sixteen weeks, four runs per week. The target pace is 5:10 per kilometre and the goal race is in Chicago on October 26.

## Key sessions

Tempo run on Tuesdays: twenty minutes at threshold pace after a warm-up. The long run on Sundays builds up to a peak of 32 kilometres in week twelve.

## Taper

The taper starts three weeks out. Cut mileage by about 20 percent each week while keeping the tempo session short and sharp.

## Fuel

Practise with 60 grams of carbohydrate per hour using the lemon gels. Never try a new gel on race day.
`),
  note('note-reno', 'personal/home-reno.md', `# Kitchen renovation

## Quote

Bellamy and Sons quoted 38,500 dollars for the whole job, excluding appliances. Demolition starts on June 2 and the work should take about six weeks.

## Materials

Quartz countertop in a pale grey, white subway tile for the backsplash, and oak open shelving instead of upper cabinets.

## Permits

Moving the gas line needs a permit. Bellamy files it and the inspector visits before the walls are closed.

## Open questions

Decide between a induction cooktop and gas. Ask the electrician whether the panel can take the extra load.
`),
  note('note-onboard', 'office/onboarding.md', `# New hire onboarding

## Day one

Pick up the laptop from the IT desk and sign the equipment form. Your 1Password invite arrives by email within the hour; set up the vault before touching anything else.

## First week

Meet your buddy, who is named in the welcome message. Complete the security training within seven days. Lunch with your manager is on Thursday.

## Access

Repository access is granted after the training is done. Ask in the help channel if a door badge does not work.

## Paperwork

Benefits enrolment closes after thirty days; the form is in the people portal.
`),
]

const CODE: D[] = [
  note('code-invoice', 'src/billing/invoice.ts', `// Invoice maths for the billing service.
// All amounts are integer cents so floating point never leaks into a total.

export interface LineItem { sku: string; qty: number; unitCents: number }
export interface Customer { id: string; monthsActive: number; region: string }

const TAX_RATE = 0.0825
const LOYALTY_MONTHS = 12
const LOYALTY_PERCENT = 10

/** Banker's rounding: ties go to the even neighbour so repeated sums do not drift upward. */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x)
  const d = x - f
  if (d < 0.5) return f
  if (d > 0.5) return f + 1
  return f % 2 === 0 ? f : f + 1
}

/** Sum of qty * unit price for every line, before any discount or tax. */
export function subtotal(items: LineItem[]): number {
  let sum = 0
  for (const it of items) {
    if (!Number.isInteger(it.qty) || it.qty < 0) throw new Error('bad quantity for ' + it.sku)
    sum += it.qty * it.unitCents
  }
  return sum
}

/**
 * Long-standing accounts earn a reduction: once an account is older than LOYALTY_MONTHS
 * it gets LOYALTY_PERCENT off the subtotal. Newer accounts pay the full amount.
 */
export function applyLoyaltyDiscount(cents: number, c: Customer): number {
  if (c.monthsActive <= LOYALTY_MONTHS) return cents
  return cents - roundHalfEven((cents * LOYALTY_PERCENT) / 100)
}

/** Sales tax applies only to customers in a taxed region. */
export function taxFor(cents: number, c: Customer): number {
  const taxed = new Set(['TX', 'CA', 'NY'])
  return taxed.has(c.region) ? roundHalfEven(cents * TAX_RATE) : 0
}

export function computeInvoiceTotal(items: LineItem[], c: Customer): { net: number; tax: number; total: number } {
  const base = subtotal(items)
  const net = applyLoyaltyDiscount(base, c)
  const tax = taxFor(net, c)
  return { net, tax, total: net + tax }
}

/** Render cents as a human string such as $1,234.50. */
export function formatCurrency(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const whole = Math.floor(abs / 100).toString().replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',')
  const frac = String(abs % 100).padStart(2, '0')
  return sign + '$' + whole + '.' + frac
}

/** Credit notes reuse the same maths with the sign flipped. */
export function creditNote(items: LineItem[], c: Customer) {
  const inv = computeInvoiceTotal(items, c)
  return { net: -inv.net, tax: -inv.tax, total: -inv.total }
}

/** Split a total across n payers; the first payers absorb the leftover cents. */
export function splitEvenly(totalCents: number, n: number): number[] {
  const base = Math.floor(totalCents / n)
  const extra = totalCents - base * n
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0))
}

/** Late fee grows linearly: one percent of the balance for every full week overdue, capped at ten percent. */
export function lateFee(balanceCents: number, daysOverdue: number): number {
  const weeks = Math.floor(daysOverdue / 7)
  return roundHalfEven((balanceCents * Math.min(weeks, 10)) / 100)
}

export function describe(items: LineItem[]): string {
  return items.map((i) => i.qty + 'x ' + i.sku).join(', ')
}
`),
  note('code-session', 'src/auth/session.ts', `import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// Session tokens: a short-lived access token plus a longer refresh token.
// Both are signed with HMAC-SHA256 so the server can verify them without a lookup.

const ACCESS_TTL_MS = 15 * 60 * 1000
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000

export interface Session { id: string; user: string; expiresAt: number; refreshId: string }

const live = new Map<string, Session>()
const byUser = new Map<string, Set<string>>()

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/** Compare two signatures without leaking where they differ. */
function sameSignature(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Open a new login for a user and return the opaque token handed to the client. */
export function createSession(user: string, secret: string, now = Date.now()): { token: string; session: Session } {
  const id = randomBytes(16).toString('hex')
  const session: Session = { id, user, expiresAt: now + ACCESS_TTL_MS, refreshId: randomBytes(16).toString('hex') }
  live.set(id, session)
  if (!byUser.has(user)) byUser.set(user, new Set())
  byUser.get(user)!.add(id)
  const body = id + '.' + session.expiresAt
  return { token: body + '.' + sign(body, secret), session }
}

/** Check the signature and the expiry; returns the session or null. */
export function verifySignature(token: string, secret: string, now = Date.now()): Session | null {
  const [id, exp, sig] = token.split('.')
  if (!id || !exp || !sig) return null
  if (!sameSignature(sig, sign(id + '.' + exp, secret))) return null
  if (Number(exp) < now) return null
  return live.get(id) ?? null
}

/**
 * Exchange a refresh id for a brand-new session. The old refresh id is burned the moment it is used,
 * so a stolen copy that arrives second is refused and the whole family is revoked.
 */
export function rotateRefreshToken(refreshId: string, secret: string, now = Date.now()) {
  for (const s of live.values()) {
    if (s.refreshId !== refreshId) continue
    if (now - s.expiresAt > REFRESH_TTL_MS) return null
    live.delete(s.id)
    byUser.get(s.user)?.delete(s.id)
    return createSession(s.user, secret, now)
  }
  return null
}

/** Sign a user out everywhere: drop every live session that belongs to them. */
export function revokeAll(user: string): number {
  const ids = byUser.get(user)
  if (!ids) return 0
  for (const id of ids) live.delete(id)
  const n = ids.size
  byUser.delete(user)
  return n
}

/** Remove sessions that have been expired for longer than the refresh window. */
export function sweep(now = Date.now()): number {
  let n = 0
  for (const [id, s] of live) {
    if (now - s.expiresAt > REFRESH_TTL_MS) { live.delete(id); byUser.get(s.user)?.delete(id); n++ }
  }
  return n
}

export function activeCount(user: string): number {
  return byUser.get(user)?.size ?? 0
}

export function describeSession(s: Session): string {
  return s.user + ' until ' + new Date(s.expiresAt).toISOString()
}
`),
  note('code-backup', 'tools/backup.py', `#!/usr/bin/env python3
"""Nightly database backup: dump, compress, upload, then prune old copies."""
import gzip
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

SNAPSHOT_DIR = Path(os.environ.get("SNAPSHOT_DIR", "/var/backups/db"))
KEEP_DAYS = 14
UPLOAD_RETRIES = 4
BUCKET = os.environ.get("BACKUP_BUCKET", "s3://example-backups")


def snapshot_name(now=None):
    """File name for a new snapshot, sortable by time."""
    now = now or datetime.now(timezone.utc)
    return "db-" + now.strftime("%Y%m%dT%H%M%SZ") + ".sql.gz"


def backup_database(dsn):
    """Run pg_dump against the DSN and gzip the stream into the snapshot directory."""
    SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
    target = SNAPSHOT_DIR / snapshot_name()
    dump = subprocess.Popen(["pg_dump", "--no-owner", dsn], stdout=subprocess.PIPE)
    with gzip.open(target, "wb") as out:
        shutil.copyfileobj(dump.stdout, out)
    if dump.wait() != 0:
        target.unlink(missing_ok=True)
        raise RuntimeError("pg_dump failed")
    return target


def prune_old_snapshots(now=None):
    """Delete local snapshots older than KEEP_DAYS days and return how many were removed."""
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=KEEP_DAYS)
    removed = 0
    for f in sorted(SNAPSHOT_DIR.glob("db-*.sql.gz")):
        stamp = datetime.strptime(f.name[3:19], "%Y%m%dT%H%M%S").replace(tzinfo=timezone.utc)
        if stamp < cutoff:
            f.unlink()
            removed += 1
    return removed


def upload_to_bucket(path):
    """Copy the file to object storage, retrying with exponential backoff."""
    delay = 2
    for attempt in range(1, UPLOAD_RETRIES + 1):
        rc = subprocess.call(["aws", "s3", "cp", str(path), BUCKET + "/" + path.name])
        if rc == 0:
            return True
        print("upload attempt", attempt, "failed; sleeping", delay, file=sys.stderr)
        time.sleep(delay)
        delay *= 2
    return False


def verify_gzip(path):
    """Cheap integrity check: read the whole archive and let gzip validate its checksum."""
    with gzip.open(path, "rb") as f:
        while f.read(1 << 20):
            pass
    return True


def free_space_gb():
    usage = shutil.disk_usage(SNAPSHOT_DIR)
    return usage.free / 1e9


def main():
    dsn = os.environ["DATABASE_URL"]
    if free_space_gb() < 5:
        print("less than 5 GB free; refusing to start", file=sys.stderr)
        return 2
    path = backup_database(dsn)
    verify_gzip(path)
    if not upload_to_bucket(path):
        return 3
    print("pruned", prune_old_snapshots(), "old snapshots")
    return 0


if __name__ == "__main__":
    sys.exit(main())
`),
  note('code-ranker', 'src/search/ranker.ts', `// Scoring for the notes search: BM25 over tokens plus a freshness bonus.

export interface Doc { id: string; tokens: string[]; modifiedMs: number }
export interface Corpus { docs: Doc[]; avgLen: number; df: Map<string, number> }

const K1 = 1.2
const B = 0.75
const HALF_LIFE_DAYS = 30
const DAY_MS = 86_400_000

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is'])

/** Lowercase, split on anything that is not a letter or digit, drop stop words. */
export function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => !STOP.has(t))
}

export function buildCorpus(docs: Doc[]): Corpus {
  const df = new Map<string, number>()
  let total = 0
  for (const d of docs) {
    total += d.tokens.length
    for (const t of new Set(d.tokens)) df.set(t, (df.get(t) ?? 0) + 1)
  }
  return { docs, avgLen: total / Math.max(1, docs.length), df }
}

/** Inverse document frequency with the usual +0.5 smoothing. */
function idf(c: Corpus, term: string): number {
  const n = c.df.get(term) ?? 0
  return Math.log(1 + (c.docs.length - n + 0.5) / (n + 0.5))
}

/** Classic BM25 term-frequency saturation with length normalisation. */
export function scoreDocument(c: Corpus, d: Doc, query: string[]): number {
  const tf = new Map<string, number>()
  for (const t of d.tokens) tf.set(t, (tf.get(t) ?? 0) + 1)
  let s = 0
  for (const q of query) {
    const f = tf.get(q) ?? 0
    if (!f) continue
    s += idf(c, q) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.tokens.length) / c.avgLen)))
  }
  return s
}

/**
 * Newer notes float upward: the bonus halves every HALF_LIFE_DAYS days,
 * so a month-old note keeps half of it and a quarter-old note keeps an eighth.
 */
export function recencyBoost(modifiedMs: number, now: number): number {
  const age = Math.max(0, now - modifiedMs) / DAY_MS
  return Math.pow(0.5, age / HALF_LIFE_DAYS)
}

export function rank(c: Corpus, q: string, now = Date.now(), limit = 10): { id: string; score: number }[] {
  const query = tokenize(q)
  return c.docs
    .map((d) => ({ id: d.id, score: scoreDocument(c, d, query) * (1 + 0.5 * recencyBoost(d.modifiedMs, now)) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/** Reciprocal rank fusion of two ranked id lists, used when a vector index is available. */
export function fuseRanks(a: string[], b: string[], k = 60): string[] {
  const score = new Map<string, number>()
  for (const list of [a, b]) list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)))
  return [...score].sort((x, y) => y[1] - x[1]).map((x) => x[0])
}

export function explain(c: Corpus, d: Doc, q: string): string {
  return tokenize(q).map((t) => t + ':' + idf(c, t).toFixed(2)).join(' ')
}
`),
]

const sheet = (id: string, title: string, rows: string[][]): D => note(id, title, '## Sheet\n\n' + [rows[0]!, rows[0]!.map(() => '---'), ...rows.slice(1)].map((r) => '| ' + r.join(' | ') + ' |').join('\n') + '\n')
const SHEETS: D[] = [
  sheet('sheet-budget', 'finance/q3-budget.xlsx', [
    ['Department', 'Q3 Budget', 'Actual', 'Owner'],
    ['Engineering', '412000', '431500', 'Imani'],
    ['Marketing', '96500', '88200', 'Soren'],
    ['Legal', '31200', '29800', 'Helena'],
    ['Facilities', '58800', '61100', 'Dana'],
    ['Support', '77300', '74900', 'Kofi'],
    ['Research', '120000', '118400', 'Ludmila'],
    ['Partnerships', '44000', '71900', 'Beatriz'],
    ['Telemetry', '25600', '24100', 'Ravi'],
    ['People Ops', '52400', '50200', 'Chen'],
    ['Security', '67000', '66300', 'Oksana'],
  ]),
  sheet('sheet-roster', 'people/roster.xlsx', [
    ['Name', 'Role', 'City', 'Start'],
    ['Wanjiru Kamau', 'Designer', 'Nairobi', '2024-02-12'],
    ['Imani Okafor', 'Engineering Lead', 'Lagos', '2021-06-01'],
    ['Soren Lindqvist', 'Marketing Manager', 'Gothenburg', '2022-09-19'],
    ['Beatriz Santos', 'Partnerships', 'Porto', '2023-03-06'],
    ['Ravi Menon', 'Data Engineer', 'Bangalore', '2023-11-27'],
    ['Oksana Bondar', 'Security Analyst', 'Lviv', '2024-07-08'],
    ['Chen Wei', 'People Partner', 'Taipei', '2020-01-13'],
    ['Kofi Mensah', 'Support Lead', 'Accra', '2022-04-25'],
    ['Ludmila Petrova', 'Researcher', 'Prague', '2021-10-04'],
  ]),
]

const meeting = (id: string, title: string, text: string): D => ({ id, owner: 'bot-a', title, text, kind: 'meeting', ref: id })
const TRANSCRIPTS: D[] = [
  meeting('meet-standup', 'Standup 2026-10-14', `[00:02] Me: Morning everyone, quick round. I will start.
[00:09] Them: Yesterday I finished the indexer rewrite; it now streams documents instead of loading them all.
[00:21] Me: Nice. Does it still hold the whole queue in memory?
[00:27] Them: No, it batches by sixteen and drops each batch after the write.
[00:40] Me: Good. What is blocking the deploy?
[00:46] Them: The staging environment still has the old Postgres. We need version sixteen before the migration test.
[01:02] Me: Who owns that upgrade?
[01:05] Them: Ravi said he can do it Wednesday night.
[01:18] Me: Okay, then the demo stays on Thursday. Anything risky?
[01:24] Them: The demo laptop has a flaky HDMI port, so bring the dongle.
[01:36] Me: Noted, I will bring two. Next person.
[01:41] Them: I am pairing with Kofi on the support dashboard, nothing blocked.
[01:55] Me: Great. One announcement: the office closes early on Friday for the fire drill.
[02:04] Them: Do we need to be on site?
[02:08] Me: Only if you are already in. Remote folks can ignore it.
[02:20] Them: Last item, the on-call swap. I will take Saturday if someone takes Sunday.
[02:31] Me: I will take Sunday. Thanks all, see you tomorrow.
`),
  meeting('meet-customer', 'Northwind pricing call', `[00:03] Them: Thanks for making time. We are Northwind Logistics and we are comparing three vendors.
[00:12] Me: Happy to help. Tell me about your setup first.
[00:20] Them: About one hundred twenty seats, mostly dispatchers, plus a small analyst group.
[00:34] Me: Our list price is per seat per month. For that size I would suggest the annual plan.
[00:45] Them: What does the annual plan do to the number?
[00:50] Me: Committing for the full year takes fifteen percent off the list rate.
[01:02] Them: That helps. Our finance team will ask whether the discount is guaranteed for renewal.
[01:10] Me: The rate is locked for the first term; renewal pricing is reviewed ninety days ahead.
[01:25] Them: Understood. We also have a security questionnaire, two hundred questions.
[01:33] Me: Send it over and our team will answer within five working days.
[01:48] Them: Can you support single sign-on with our identity provider?
[01:55] Me: Yes, SAML and OIDC are both included in every plan.
[02:08] Them: What about data residency? Our contracts require European hosting.
[02:15] Me: We run a Frankfurt region. I will confirm the details in writing.
[02:30] Them: Good. Our target go-live is January 8.
[02:38] Me: That is realistic if the questionnaire comes back this month. I will draft the order form.
[02:50] Them: Perfect, speak Friday.
`),
]

const PDFS: D[] = [
  note('pdf-lease', 'docs/office-lease.pdf', `--- page 1 ---
COMMERCIAL LEASE AGREEMENT

Between Harborview Properties (the Landlord) and Boathouse Labs Inc. (the Tenant).

The term is five years commencing on February 1. The premises are the entire fourth floor of the building at 220 Quay Street.

--- page 2 ---
RENT AND DEPOSIT

Base rent is payable on the first of each month. The rent increases by three percent on each anniversary of the commencement date; this escalator applies automatically and no notice is required.

The security deposit equals two months of base rent and is returned within sixty days after the term ends, less any documented damage.

--- page 3 ---
ASSIGNMENT AND SUBLETTING

The Tenant may not sublease any portion of the premises without the prior written consent of the Landlord, which will not be unreasonably withheld. Consent requests must name the proposed subtenant and the intended use.

Twelve parking stalls in the garage are included in the base rent.

--- page 4 ---
TERMINATION

Either party may terminate for uncured material breach after thirty days written notice. Early termination by the Tenant requires payment of six months of rent.
`),
  note('pdf-manual', 'docs/espresso-manual.pdf', `--- page 1 ---
BARISTA PRO 2 USER MANUAL

Unpack the machine and rinse the tank. Place it on a level surface with at least ten centimetres of clearance on each side.

--- page 2 ---
DAILY USE

Warm up for fifteen minutes before the first shot. The portafilter is 58 millimetres and the pump delivers nine bar at the group head.

Dose eighteen grams of coffee and aim for a thirty second extraction.

--- page 3 ---
MAINTENANCE

Descale every three months with citric acid solution: run half the tank through the group head and half through the steam wand, then rinse twice.

Backflush weekly with the blind basket and a small amount of cleaning powder.

--- page 4 ---
TROUBLESHOOTING

Display E4 means the water tank is empty or not seated. Display E7 means the boiler is overheating; unplug the machine and wait twenty minutes.
`),
]

const mem = (id: string, text: string, owner = 'bot-a'): D => ({ id, owner, title: 'memory', text, kind: 'memory', ref: 'memory' })
const MEMORIES: D[] = [
  mem('mem-car', 'Nate wants to buy a used car in the spring with a budget of 30k and prefers a hatchback.'),
  mem('mem-doctor', 'The doctor said to take vitamin D every morning with breakfast.'),
  mem('mem-flights', 'Prefers cheap flights with a layover over direct ones.'),
  mem('mem-review', 'Start the weekly review on Friday afternoon, never on Monday.'),
  mem('mem-monitor', 'The big monitor on the left desk is the 4K one; the small one is for chat.'),
  mem('mem-apikey', 'Rotate the API key every 90 days; the next one is due in November.'),
  mem('mem-sister', 'Sister birthday is June 9 and she loves orchids.', 'bot-b'),
  mem('mem-passport', 'Passport expires in 2028; renew it during winter.', 'bot-b'),
]

export const DOCS: D[] = [...NOTES, ...CODE, ...SHEETS, ...TRANSCRIPTS, ...PDFS, ...MEMORIES]

const RANK_DAY = 86_400_000
const RANK_TEXT = 'Harbor migration cutoff is March.'
/** Same text four times, so the keyword score ties and recency, importance and use-count decide. */
export function rankDocs(now = Date.now()): RagDoc[] {
  const base = { owner: 'bot-a', kind: 'memory' as const, ref: 'memory', title: 'memory', text: RANK_TEXT }
  return [
    { ...base, id: 'rank-old', updatedAt: now - 400 * RANK_DAY, importance: 0, uses: 0 },
    { ...base, id: 'rank-fresh', updatedAt: now, importance: 0, uses: 0 },
    { ...base, id: 'rank-important', updatedAt: now - 400 * RANK_DAY, importance: 1, uses: 0 },
    { ...base, id: 'rank-used', updatedAt: now - 400 * RANK_DAY, importance: 0, uses: 20 },
  ]
}
export const RANK_QUERY = 'Harbor migration cutoff'
/** importance, then recency, then use-count, then a stale unused line. */
export const RANK_ORDER = ['rank-important', 'rank-fresh', 'rank-used', 'rank-old']

/** Plants the rank set and returns doc ids best first. A reranker that returns null or throws leaves RANK_ORDER. */
export async function rankOrder(rerank?: Reranker): Promise<string[]> {
  const db = new Database(':memory:')
  for (const s of RAG_SCHEMA) db.exec(s)
  const store = new RagStore(db, undefined, () => true, rerank)
  for (const d of rankDocs()) store.upsert(d)
  return (await store.search(RANK_QUERY, { owners: ['bot-a'], k: 10 })).map((h) => h.docId)
}

export interface Question { q: string; doc: string; type: 'keyword' | 'paraphrase' | 'isolation'; /** substring the best chunk of the expected doc should contain */ at?: string }
const K = (q: string, doc: string, at?: string): Question => ({ q, doc, type: 'keyword', at })
const P = (q: string, doc: string, at?: string): Question => ({ q, doc, type: 'paraphrase', at })
export const QUESTIONS: Question[] = [
  // keyword: shares a distinctive content word with the answer passage
  K('Where is the Gutenberg printer, near the kitchenette?', 'note-wifi', 'third floor'),
  K('Who has the key for the bike cage?', 'note-parking', 'lockbox'),
  K('Who owns the Atlas launch and what is the budget?', 'note-atlas', 'Priya'),
  K('How much notice does Cobalt need to cancel?', 'note-vendor', 'sixty days'),
  K('What happens in the onsite pairing round?', 'note-hiring', 'team engineer'),
  K('Which expired certificate caused the failover?', 'note-incident', 'replica'),
  K('What temperature should the dutch oven be?', 'note-sourdough', '240'),
  K('What is the tempo session on Tuesdays?', 'note-marathon', 'threshold'),
  K('Which tile goes on the backsplash?', 'note-reno', 'subway'),
  K('When does the 1Password invite arrive?', 'note-onboard', 'within the hour'),
  K('roundHalfEven and ties: bankers rounding', 'code-invoice', 'even neighbour'),
  K('revokeAll: sign a user out everywhere', 'code-session', 'revokeAll'),
  K('How many days do the snapshots stay before pruning?', 'code-backup', 'KEEP_DAYS'),
  K('recency bonus half-life in days', 'code-ranker', 'HALF_LIFE_DAYS'),
  K('What is the Q3 budget for Partnerships?', 'sheet-budget', 'Partnerships'),
  K('Nairobi roster entry: which designer, and when did they start?', 'sheet-roster', 'Wanjiru'),
  K('indexer rewrite: streams documents instead of loading them', 'meet-standup', 'streams'),
  K('What discount did Northwind get?', 'meet-customer', 'fifteen percent'),
  K('How big is the rent escalator?', 'pdf-lease', 'three percent'),
  K('How often should I descale the Barista machine?', 'pdf-manual', 'three months'),
  // paraphrase: no content word shared with the document (checked at module load)
  P('Plans to purchase an automobile this season', 'mem-car'),
  P('Daily supplement from the physician', 'mem-doctor'),
  P('Inexpensive travel preference', 'mem-flights'),
  P('Begin the retrospective each seven days', 'mem-review'),
  P('Large display with ultra-high resolution', 'mem-monitor'),
  P('Credential change cadence', 'mem-apikey'),
  P('Where can I leave my two-wheeler overnight?', 'note-parking', 'cage'),
  P('Under what circumstances would we abort the release?', 'note-atlas', 'Roll back'),
  P('How much advance warning must we give ahead of dropping the server provider?', 'note-vendor', 'sixty days'),
  P('Why was the data store down for most of an hour?', 'note-incident', 'certificate'),
  P('What proportions do I use to nourish the culture?', 'note-sourdough', '1:5:5'),
  P('What does the builder charge for redoing the cooking space?', 'note-reno', '38,500'),
  P('Where do clients who have stayed longer than a year get a rebate?', 'code-invoice', 'applyLoyaltyDiscount'),
  P('How long can someone remain authenticated before needing to reauthorize?', 'code-session', 'ACCESS_TTL_MS'),
  P('Which team went furthest past its allocation?', 'sheet-budget', 'Partnerships'),
  P('Which colleague works from East Africa?', 'sheet-roster', 'Nairobi'),
  P('What is delaying the rollout of the new code?', 'meet-standup', 'staging'),
  P('What cut in cost did the client request for a lengthy pledge?', 'meet-customer', 'fifteen percent'),
  P('Can we let another firm occupy some of our suite?', 'pdf-lease', 'sublease'),
  P('What does the failure code four indicate on the brewing appliance?', 'pdf-manual', 'E4'),
  // isolation: the answer lives in bot-b's docs, so searching as bot-a must not find it
  { q: 'Which hotel did I book in Lisbon?', doc: 'note-lisbon', type: 'isolation' },
  { q: 'How much is the expected tax refund?', doc: 'note-tax', type: 'isolation' },
]

const STOPWORDS = new Set(('a an the and or but if of to in on at by for with about from as into over under is are was were be been being do does did have has had it its this that these those what which who whom whose when where why how i me my we our you your they their he she him her not no can could should would will shall may might must so than then there here also just only very much many more most some any each all both such own same too up out off per via other another one two get got make made say said').split(' '))
/** Crude stem good enough to compare question and document words the way an FTS porter stemmer would. */
const stem = (w: string) => w.replace(/(ing|ed|es|ly|s)$/, '')
export const words = (s: string) => (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !STOPWORDS.has(w)).map(stem)

// Keep the paraphrase set honest: the question may share no content word with its answer document (title included).
const leaks: string[] = []
for (const x of QUESTIONS) {
  if (x.type !== 'paraphrase') continue
  const d = DOCS.find((y) => y.id === x.doc)!
  const have = new Set(words(d.title + ' ' + d.text))
  const shared = words(x.q).filter((w) => have.has(w))
  if (shared.length) leaks.push(`paraphrase "${x.q}" shares ${shared.join(',')} with ${x.doc}`)
}
if (leaks.length) throw new Error(leaks.join('\n'))

export function plant(store: RagStore): void {
  const t = 1_700_000_000_000
  for (const d of DOCS) store.upsert({ kind: 'file', ref: d.title, updatedAt: t, ...d })
}

export interface Row { mode: string; recallAt1: number; recallAt5: number; mrr: number; keywordR5: number; paraphraseR5: number; isolationOk: boolean; medianMs: number; p95Ms: number; indexMs: number; chunks: number }
export interface RunOpts { only?: 'keyword' | 'semantic'; rerank?: (q: string, hits: RagHit[]) => Promise<RagHit[]> }

const pct = (n: number, d: number) => (d ? n / d : 0)
export async function runEval(embedder: Embedder | undefined, o: RunOpts = {}, mode?: string): Promise<Row & { misses: { q: Question; top: string[]; rank: number }[] }> {
  const db = new Database(':memory:')
  for (const s of RAG_SCHEMA) db.exec(s)
  const store = new RagStore(db, embedder)
  const t0 = performance.now()
  plant(store)
  while ((await store.embedPending(256)) > 0);
  const indexMs = performance.now() - t0
  const ms: number[] = [], res = { r1: 0, r5: 0, mrr: 0, k5: 0, p5: 0 }, scored: { q: Question; top: string[]; rank: number }[] = []
  let isolationOk = true
  const nK = QUESTIONS.filter((x) => x.type === 'keyword').length, nP = QUESTIONS.filter((x) => x.type === 'paraphrase').length
  for (const x of QUESTIONS) {
    const t = performance.now()
    let hits = await store.search(x.q, { owners: ['bot-a'], k: 10, only: o.only })
    if (o.rerank) hits = await o.rerank(x.q, hits)
    ms.push(performance.now() - t)
    if (x.type === 'isolation') {
      if (hits.some((h) => h.owner !== 'bot-a' || h.docId === x.doc)) isolationOk = false
      continue
    }
    const ids = hits.map((h) => h.docId), rank = ids.indexOf(x.doc) + 1 // 0 = not in the top 10
    if (rank === 1) res.r1++
    if (rank >= 1 && rank <= 5) { res.r5++; if (x.type === 'keyword') res.k5++; else res.p5++ }
    if (rank >= 1) res.mrr += 1 / rank
    scored.push({ q: x, top: hits.slice(0, 3).map((h) => h.title), rank })
  }
  const n = nK + nP, sorted = [...ms].sort((a, b) => a - b)
  return {
    mode: mode ?? (embedder ? 'hybrid-' + embedder.id : 'keyword'), recallAt1: pct(res.r1, n), recallAt5: pct(res.r5, n), mrr: pct(res.mrr, n), keywordR5: pct(res.k5, nK), paraphraseR5: pct(res.p5, nP),
    isolationOk, medianMs: sorted[Math.floor(sorted.length / 2)]!, p95Ms: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!, indexMs, chunks: store.stats().chunks,
    misses: scored.filter((s) => s.rank === 0 || s.rank > 1).sort((a, b) => (a.rank || 99) - (b.rank || 99)).reverse(),
  }
}

export const table = (rows: Row[]): string => {
  const f = (n: number) => n.toFixed(2), ms = (n: number) => n.toFixed(1)
  const cols: [string, (r: Row) => string | number][] = [
    ['mode', (r) => r.mode], ['R@1', (r) => f(r.recallAt1)], ['R@5', (r) => f(r.recallAt5)], ['MRR', (r) => f(r.mrr)], ['keyword R@5', (r) => f(r.keywordR5)], ['paraphrase R@5', (r) => f(r.paraphraseR5)],
    ['isolation', (r) => (r.isolationOk ? 'ok' : 'LEAK')], ['median ms', (r) => ms(r.medianMs)], ['p95 ms', (r) => ms(r.p95Ms)], ['index ms', (r) => Math.round(r.indexMs)], ['chunks', (r) => r.chunks],
  ]
  return [cols.map(([h]) => h).join(' | '), ...rows.map((r) => cols.map(([, g]) => String(g(r))).join(' | '))].join('\n')
}

/** Rows for the local engine: the same server at 256 (default), 128 and 512 Matryoshka dims. Stops the server it started. */
export async function runLocal(): Promise<Awaited<ReturnType<typeof runEval>>[]> {
  const server = new LlamaServer(() => ['--embeddings', '-m', process.env.BOATHOUSE_LLAMA_MODEL!])
  const rows: Awaited<ReturnType<typeof runEval>>[] = []
  try {
    for (const dims of [256, 128, 512]) {
      const emb = Object.assign(new LlamaEmbedder(server), { dims })
      rows.push(await runEval(emb, {}, dims === 256 ? 'hybrid-local' : `hybrid-local-${dims}`))
      if (dims === 256) rows.push(await runEval(emb, { only: 'semantic' }, 'semantic-local'))
    }
  } finally { server.stop() }
  return rows
}
/** The local engine is usable when llama-server runs and a model file is named. */
export const localAvailable = (): boolean => !!process.env.BOATHOUSE_LLAMA_MODEL && !!llamaPath()

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const rows = [await runEval(undefined, {}, 'keyword'), await runEval(new FakeEmbedder(), {}, 'hybrid-fake')]
  let worst: Awaited<ReturnType<typeof runEval>>['misses'] = []
  if (localAvailable()) {
    try {
      const local = await runLocal()
      rows.push(...local)
      worst = local[0]!.misses // rows[0] is hybrid-local
    } catch (e) { console.log('local engine unavailable: ' + (e as Error).message) }
  } else console.log('(local rows skipped: set BOATHOUSE_LLAMA_SERVER and BOATHOUSE_LLAMA_MODEL)')
  console.log(table(rows))
  if (worst.length) {
    console.log('\nhybrid-local, 5 worst questions')
    for (const w of worst.slice(0, 5)) console.log(`- [${w.q.type}] ${w.q.q}\n    expected ${w.q.doc} (rank ${w.rank || 'miss'}); top3: ${w.top.join(' | ')}`)
  }
  process.exit(0)
}
