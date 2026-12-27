import type { AppRow, IntegrationItem, PackageDiff, PackageOrigin, PackagePreview, RecommendedItem, StageResponse } from '@boathouse/protocol'
import { integrationTarget } from './nav'

export const kindLabel = (r: AppRow): 'Built in' | 'Package' | 'MCP' => (r.package || r.id.startsWith('pkg:') ? 'Package' : r.kind === 'mcp' ? 'MCP' : 'Built in')

const match = (r: AppRow, q: string) => !q || `${r.name} ${r.description} ${r.id}`.toLowerCase().includes(q.toLowerCase().trim())

/** Plugin groups: Boathouse features (built in) and installed packages. Accounts and MCP servers live under Settings > Apps. */
export function groupPlugins(rows: AppRow[], query = ''): { builtin: AppRow[]; packages: AppRow[] } {
  const out = { builtin: [] as AppRow[], packages: [] as AppRow[] }
  for (const r of rows) {
    if (!match(r, query)) continue
    const k = kindLabel(r)
    if (k === 'Package') out.packages.push(r)
    else if (r.kind === 'builtin' && !r.app) out.builtin.push(r)
  }
  return out
}

/** Settings > Apps groups: apps and MCP servers. */
export function groupSettingsApps(rows: AppRow[], query = ''): { accounts: AppRow[]; mcp: AppRow[] } {
  const hit = rows.filter((r) => !r.id.startsWith('pkg:') && !r.package && match(r, query))
  return { accounts: hit.filter((r) => r.kind === 'account' || (r.app && r.kind !== 'mcp')), mcp: hit.filter((r) => r.kind === 'mcp') }
}

/** Settings > Apps page: apps (accounts, Claude Code, MCP servers) and plugins (built in + packages). Without Dev mode, packages that are off stay hidden; built-in plugins always show. */
export function groupPage(rows: AppRow[], query = '', dev = false): { apps: AppRow[]; plugins: AppRow[] } {
  const a = groupSettingsApps(rows, query), p = groupPlugins(rows, query)
  return { apps: [...a.accounts, ...a.mcp], plugins: [...p.builtin, ...p.packages.filter((r) => dev || r.enabledGlobally)] }
}

/** A Bot's "Apps this Bot can use" list: apps and servers, plus every built-in connection. A catalog service nobody connected is not listed. */
export function botApps(rows: AppRow[]): AppRow[] {
  const { apps } = groupPage(rows)
  return [...apps, ...rows.filter((r) => r.everyBot && !apps.includes(r))].filter((r) => !r.alwaysOn && !(r.integration && r.state === 'needs_connection' && !r.tools.length))
}

/** The Apps page Plugins group: folded plugins have no card of their own, so a search that matches one shows the Core card instead. `groupPage` stays untouched because the More menu still lists Memory. */
export function pluginCards(rows: AppRow[], plugins: AppRow[], query = ''): AppRow[] {
  const inCore = (r: AppRow) => r.partOfCore || r.coreSection // always-on or with a per-Bot switch: either way it is listed inside Core
  const keep = plugins.filter((r) => !inCore(r))
  const core = rows.find((r) => r.includes)
  return core && !keep.includes(core) && query.trim() && rows.some((r) => inCore(r) && match(r, query)) ? [core, ...keep] : keep
}

const MORE_ACTIONS = [{ id: 'new-bot', label: 'New bot' }, { id: 'new-crew', label: 'New crew' }, { id: 'routines', label: 'Routines' }, { id: 'new-routine', label: 'New routine' }] as const

export type MoreRow = { id: string; label: string; pluginId?: string; to?: string }

/** Drop a desktop plugin's apps-list row while that plugin is off. Other rows stay. */
export function rowsForMore(rows: AppRow[], registered: readonly string[], enabled: readonly string[]): AppRow[] {
  const desk = new Set(registered)
  const on = new Set(enabled)
  return rows.filter((r) => !desk.has(r.id) || on.has(r.id))
}

/** More menu rows: installed plugins (same list as Settings > Apps), then a desktop plugin's own row while it is enabled, then New bot and New crew. With no query only Memory, New bot and New crew show. */
export function moreEntries(rows: AppRow[], query = '', dev = false, extra: MoreRow[] = [], crews = true): MoreRow[] {
  const q = query.trim().toLowerCase()
  // A plugin's own `to` (its More contribution) beats opening its app page; Memory's remembered list is its settings page.
  const to = new Map(extra.flatMap((e) => (e.to ? [[e.id, e.to] as const] : [])))
  const plugins = groupPage(rows, query, dev).plugins.filter((r) => q || r.id === 'memory').map((r): MoreRow => ({ id: r.id, label: r.name, pluginId: r.id, ...(r.id === 'memory' ? { to: 'settings:memory' } : to.has(r.id) ? { to: to.get(r.id)! } : {}) }))
  const have = new Set(plugins.map((p) => p.id))
  const added = extra.filter((e) => q && !have.has(e.id) && (e.label.toLowerCase().includes(q)))
  const actions = MORE_ACTIONS.filter((a) => (crews || a.id !== 'new-crew') && (!q || a.label.toLowerCase().includes(q))).map((a) => ({ id: a.id, label: a.label }))
  return [...plugins, ...added, ...actions]
}

export const originLabel = (o: PackageOrigin): string =>
  o.kind === 'catalog' ? `the catalog (${o.value})` : o.kind === 'url' ? (() => { try { return new URL(o.value).host } catch { return o.value } })() : `your computer (${o.value})`

export const formatSize = (n: number): string => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
export const shortHash = (h: string): string => h.slice(0, 12)

/** One plain sentence per thing a reviewer must not miss in an update. */
export function summarizeDiff(d: PackageDiff): string[] {
  const out: string[] = []
  if (d.version) out.push(`Version ${d.version.from} to ${d.version.to}.`)
  for (const m of d.mcp.changed) out.push(`MCP server "${m.id}" now points at ${m.to} (it was ${m.from}).`)
  for (const m of d.mcp.added) out.push(`New MCP server "${m.id}" at ${m.url}.`)
  for (const m of d.mcp.removed) out.push(`MCP server "${m.id}" was removed.`)
  for (const s of d.skills.added) out.push(`New skill: ${s}.`)
  for (const s of d.skills.removed) out.push(`Skill removed: ${s}.`)
  if (d.guideChanged) out.push('The guide text your Bot is told changed.')
  const n = (k: number, w: string) => (k ? [`${k} file${k === 1 ? '' : 's'} ${w}`] : [])
  const files = [...n(d.added.length, 'added'), ...n(d.removed.length, 'removed'), ...n(d.changed.length, 'changed')]
  if (files.length) out.push(`${files.join(', ')}.`)
  return out
}

/** Warnings above the Install button, in plain language. */
export function reviewWarnings(p: PackagePreview, update?: StageResponse['update']): string[] {
  const w: string[] = []
  if (p.guide || p.skills.length) w.push('This package can change what your Bot is told to do.')
  if (p.mcp.length) w.push(`It points your Bots at ${p.mcp.length === 1 ? 'a server' : `${p.mcp.length} servers`} run by the publisher. Anything a Bot sends there leaves this computer.`)
  const d = update?.diff
  if (d && (d.mcp.changed.length || d.mcp.added.length)) w.push('An MCP server address is new or changed. Check it below before you accept.')
  if (update && !update.upToDate) w.push('Until you accept, the version you have now keeps working.')
  return w
}

/** Classes for one line of a unified patch. */
export const patchLineClass = (l: string): string => (l.startsWith('+') ? 'diff add' : l.startsWith('-') ? 'diff del' : 'diff')

/**
 * The Connections page lists each service once: connected (an app row, or a catalog service) or still to add, never both.
 * A catalog service's row (and its not-connected placeholder) is shown by its catalog card; a service you added by hand under the same id wins over the catalog.
 */
export function splitConnections(rows: AppRow[], items: IntegrationItem[], query = ''): { apps: AppRow[]; services: IntegrationItem[]; addApps: AppRow[]; catalog: IntegrationItem[] } {
  const ids = new Set(items.map((i) => i.id))
  const { apps } = groupPage(rows, query)
  // A placeholder whose catalog did not load is still not a connection.
  const own = apps.filter((r) => !(r.integration && (ids.has(r.integration) || (r.state === 'needs_connection' && !r.tools.length))))
  const waiting = (r: AppRow) => r.kind !== 'mcp' && r.state === 'needs_connection' && !r.account
  const needle = query.toLowerCase().trim()
  const hit = items.filter((i) => (!needle || `${i.name} ${i.description}`.toLowerCase().includes(needle)) && !rows.some((r) => r.id === `mcp:${i.id}` && !r.integration))
  return { apps: own.filter((r) => !waiting(r)), addApps: own.filter(waiting), services: hit.filter((i) => i.state === 'connected'), catalog: hit.filter((i) => i.state !== 'connected') }
}

/** Suggestions are a tag on a card, not a list of their own. Plan sign-ins belong to Settings > Models, so they are not offered here. */
export function suggestions(recs: RecommendedItem[]): { forApp(id: string): RecommendedItem | undefined; forService(id: string): RecommendedItem | undefined; extra: RecommendedItem[] } {
  const here = recs.filter((r) => !(r.how.kind === 'navigate' && r.how.target === 'settings:models'))
  const service = (r: RecommendedItem) => (r.how.kind === 'navigate' ? integrationTarget(r.how.target) : null)
  return {
    forApp: (id) => here.find((r) => r.how.kind === 'app' && r.how.pluginId === id),
    forService: (id) => here.find((r) => service(r) === id),
    extra: here.filter((r) => r.how.kind !== 'app' && !service(r)), // no card of their own yet: a preset server, or a Settings page
  }
}

/** The one "Add a custom server" button asks who it is for; the coding-session dialog belongs to its plugin, which registers it here. */
let codingDialog: (() => void) | null = null
export function registerCodingServerDialog(open: () => void): () => void {
  codingDialog = open
  return () => { if (codingDialog === open) codingDialog = null }
}
export const openCodingServerDialog = (): void => codingDialog?.()

/** The app page a Connections row is drawn on; '' for a row on the list itself. */
export const connectionApp = (id: string): string => (id.startsWith('apps.view.') ? id.slice('apps.view.'.length) : '')
