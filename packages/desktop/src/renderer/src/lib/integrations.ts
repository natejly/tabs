import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { msg, t } from '../../../shared/i18n'

/** What a card on Settings > Integrations is showing. "Unverified" is a badge on the card, not a state. */
export type CardState = 'available' | 'connecting' | 'connected' | 'needs-signin' | 'review' | 'unreachable' | 'vendor-app' | 'unavailable'
export type CardAction = 'connect' | 'signin' | 'retry' | 'review' | 'setup'

/** True when the catalog entry can be connected from here (a bring-your-own-app entry counts; other `needs` entries are listed with their blocker only). */
export const connectable = (item: IntegrationItem): boolean => !item.needs || (item.needs === 'vendor-app' && item.byo === true)

/** The state of one card from the catalog item and the app row that carries its connection (absent when the row is not loaded). `connecting` is UI-local. */
export function cardState(item: IntegrationItem, row?: AppRow, connecting = false): CardState {
  if (connecting) return 'connecting'
  if (item.state === 'connected') {
    if (row?.state === 'needs_connection') return 'needs-signin'
    if (row?.state === 'needs_review') return 'review'
    if (row?.reachable === false) return 'unreachable'
    return 'connected'
  }
  if (item.needs === 'vendor-app' && item.byo) return 'vendor-app'
  if (item.needs || item.state === 'needs') return 'unavailable'
  return 'available'
}

const REACH: Record<NonNullable<AppRow['reachClass']>, string> = { network: msg('the network connection failed'), timeout: msg('it took too long to answer'), '5xx': msg('its server reported an error') }
/** The plain-words reason a service did not answer, from the row's `reachClass`. */
export const reachWords = (c: AppRow['reachClass']): string => (c ? t(REACH[c]) : t('it did not answer'))

/** Pill label and tone for a state; the card test and the page both read it. Connected shows no pill beyond its own label. */
export function pillOf(state: CardState, item: IntegrationItem): { label: string; tone: 'ok' | 'warn' | 'muted' | '' } {
  switch (state) {
    case 'connected': return { label: t('Connected'), tone: 'ok' }
    case 'connecting': return { label: t('Connecting'), tone: 'muted' }
    case 'needs-signin': return { label: t('Sign in again'), tone: 'warn' }
    case 'review': return { label: t('Review changes'), tone: 'warn' }
    case 'unreachable': return { label: t('Cannot reach {name}', { name: item.name }), tone: 'warn' }
    case 'unavailable': return { label: t('Not available yet'), tone: 'muted' }
    case 'vendor-app':
    case 'available': return { label: t('Not connected'), tone: 'muted' }
  }
}

/** The one button a card offers in a state (null: none), with its label. */
export function actionOf(state: CardState): { action: CardAction; label: string } | null {
  switch (state) {
    case 'available': return { action: 'connect', label: t('Connect') }
    case 'vendor-app': return { action: 'setup', label: t('Set up with your own app') }
    case 'needs-signin': return { action: 'signin', label: t('Sign in again') }
    case 'unreachable': return { action: 'retry', label: t('Retry') }
    case 'review': return { action: 'review', label: t('Review changes') }
    default: return null
  }
}

/** Heading order on the page: the design's Work, Developer, Data; any other category follows under its own title. */
const CATEGORY_ORDER = ['work', 'dev', 'data'] as const
const CATEGORY_TITLE: Record<string, string> = { work: msg('Work'), dev: msg('Developer'), data: msg('Data'), comms: msg('Messaging'), design: msg('Design'), other: msg('Other') }
export const categoryTitle = (c: string): string => t(CATEGORY_TITLE[c] ?? (c ? c[0]!.toUpperCase() + c.slice(1) : 'Other'))

/** Items grouped by category in page order, after the Settings search narrows names and descriptions. */
export function groupItems(items: IntegrationItem[], q: string): { category: string; title: string; items: IntegrationItem[] }[] {
  const needle = q.toLowerCase().trim()
  const shown = needle ? items.filter((i) => `${i.name} ${i.description}`.toLowerCase().includes(needle)) : items
  const cats = [...new Set(shown.map((i) => i.category))]
  const rank = (c: string) => { const i = (CATEGORY_ORDER as readonly string[]).indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i }
  cats.sort((a, b) => rank(a) - rank(b)) // stable: unknown categories keep their catalog order
  return cats.map((category) => ({ category, title: categoryTitle(category), items: shown.filter((i) => i.category === category) }))
}

/** The app row that carries a catalog item's connection (or its not-connected placeholder). */
export const rowOf = (item: IntegrationItem, rows: AppRow[]): AppRow | undefined => rows.find((r) => r.integration === item.id)

// ---- the Connect dialog's request sequence (pure: the dialog passes `window.desktop` and `api`) ----

export interface ConnectDeps {
  connectApp(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>>
  oauthListen(ports?: number[]): Promise<{ redirectUri: string }>
  oauthResult(url: string): Promise<{ code: string; state: string; iss?: string; error?: string }>
}
export interface ReviewTool { name: string; description: string; class?: 'read' | 'write' | 'send' | 'delete' }
export interface ReviewView { name: string; tools: ReviewTool[]; hash: string; ticket?: string; scopes?: string[] }
export interface ConnectChoice { variant?: string; clientId?: string; clientSecret?: string }

export const pluginIdOf = (item: Pick<IntegrationItem, 'id'>): string => `mcp:${item.id}`
const asReview = (r: Record<string, unknown>): ReviewView => {
  if (r.step !== 'review' || typeof r.hash !== 'string' || !Array.isArray(r.tools)) throw new Error(t('The service sent an answer Tabs does not understand. Try again.'))
  return r as unknown as ReviewView
}
/** True when the entry signs in (the dialog shows "Sign in"); an entry with no sign-in goes straight to the tool review. */
export const signsIn = (item: IntegrationItem): boolean => item.auth?.kind === 'oauth'

/**
 * Whether "Try again" may run the sign-in again. A bring-your-own app's secret is cleared after each attempt, so a retry without it would
 * open a loopback listener and send `start` with the client id only (the server answers 400 needs_client). Retry waits until it is retyped.
 */
export const canRetrySignIn = (item: Pick<IntegrationItem, 'byo'>, c: ConnectChoice): boolean => !item.byo || (!!c.clientId?.trim() && !!c.clientSecret)

/** An entry that needs no sign-in: one call lists the tools. */
export async function reviewTools(d: ConnectDeps, item: IntegrationItem, c: ConnectChoice): Promise<ReviewView> {
  return asReview(await d.connectApp(pluginIdOf(item), { ...(c.variant ? { variant: c.variant } : {}) }))
}

/**
 * The sign-in round trip: listen on the entry's pinned ports (the browser page and loopback live in the desktop main process), start, wait for the redirect, finish. Finish returns the review.
 * The client id and secret of a bring-your-own app travel in `start` only, and only for an entry that is one.
 */
export async function signInForReview(d: ConnectDeps, item: IntegrationItem, c: ConnectChoice): Promise<ReviewView> {
  const id = pluginIdOf(item)
  const v = c.variant ? { variant: c.variant } : {}
  const { redirectUri } = await d.oauthListen(item.redirectPorts)
  const byo = item.byo && c.clientId ? { clientId: c.clientId.trim(), ...(c.clientSecret ? { clientSecret: c.clientSecret } : {}) } : {}
  const started = await d.connectApp(id, { ...v, ...byo, step: 'start', redirectUri })
  if (typeof started.url !== 'string') throw new Error(t('The service did not start a sign-in. Try again.'))
  const { code, state, iss, error } = await d.oauthResult(started.url)
  if (error) throw new Error(t('Sign-in failed: {error}', { error }))
  return asReview(await d.connectApp(id, { ...v, step: 'finish', code, state, ...(iss ? { iss } : {}) }))
}

/** Add: only what the owner reviewed (the hash, and the ticket that parks the tokens). */
export async function approveReview(d: ConnectDeps, item: IntegrationItem, c: ConnectChoice, r: ReviewView): Promise<void> {
  await d.connectApp(pluginIdOf(item), { ...(c.variant ? { variant: c.variant } : {}), step: 'approve', hash: r.hash, ...(r.ticket ? { ticket: r.ticket } : {}) })
}

/** "Sign in again" for a connection that lapsed: start, wait, finish. No review; the tools were approved before. */
export async function signInAgain(d: ConnectDeps, item: IntegrationItem): Promise<void> {
  const id = pluginIdOf(item)
  const { redirectUri } = await d.oauthListen(item.redirectPorts)
  const started = await d.connectApp(id, { step: 'start', redirectUri })
  if (typeof started.url !== 'string') throw new Error(t('The service did not start a sign-in. Try again.'))
  const { code, state, iss, error } = await d.oauthResult(started.url)
  if (error) throw new Error(t('Sign-in failed: {error}', { error }))
  await d.connectApp(id, { step: 'finish', code, state, ...(iss ? { iss } : {}) })
}

/** The class labels of the review step. Anything the server did not class (a hand-added server) shows no badge. */
export const CLASS_LABEL: Record<NonNullable<ReviewTool['class']>, string> = { read: msg('Read'), write: msg('Change'), send: msg('Always asks'), delete: msg('Always asks') }
export const classLabel = (c: ReviewTool['class']): string => (c ? t(CLASS_LABEL[c]) : '')

/** An https URL the owner may open in the browser (the vendor's own app page); anything else is refused. */
export const safeExternal = (u: string | undefined): string | null => { try { const x = new URL(u ?? ''); return x.protocol === 'https:' ? x.toString() : null } catch { return null } }
