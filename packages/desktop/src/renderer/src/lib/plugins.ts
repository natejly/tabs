import type { AppRow, PackageDiff, PackageOrigin, PackagePreview, StageResponse } from '@grokbot/protocol'

export const kindLabel = (r: AppRow): 'Built in' | 'Package' | 'MCP' => (r.package || r.id.startsWith('pkg:') ? 'Package' : r.kind === 'mcp' ? 'MCP' : 'Built in')

const match = (r: AppRow, q: string) => !q || `${r.name} ${r.description} ${r.id}`.toLowerCase().includes(q.toLowerCase().trim())

/** Plugin groups: Boathouse features (built in) and installed packages. Accounts and MCP servers live under Settings > Apps. */
export function groupPlugins(rows: AppRow[], query = ''): { builtin: AppRow[]; packages: AppRow[] } {
  const out = { builtin: [] as AppRow[], packages: [] as AppRow[] }
  for (const r of rows) {
    if (!match(r, query)) continue
    const k = kindLabel(r)
    if (k === 'Package') out.packages.push(r)
    else if (r.kind === 'builtin') out.builtin.push(r)
  }
  return out
}

/** Settings > Apps groups: connected accounts and MCP servers. */
export function groupSettingsApps(rows: AppRow[], query = ''): { accounts: AppRow[]; mcp: AppRow[] } {
  const hit = rows.filter((r) => !r.id.startsWith('pkg:') && !r.package && match(r, query))
  return { accounts: hit.filter((r) => r.kind === 'account'), mcp: hit.filter((r) => r.kind === 'mcp') }
}

/** Settings > Apps page: apps (accounts, Claude Code, MCP servers) and plugins (built in + packages). Without Tweaker mode, packages that are off stay hidden; built-in plugins always show. */
export function groupPage(rows: AppRow[], query = '', tweaker = false): { apps: AppRow[]; plugins: AppRow[] } {
  const a = groupSettingsApps(rows, query), p = groupPlugins(rows, query)
  const cc = p.builtin.filter((r) => r.id === 'claude-code')
  return {
    apps: [...a.accounts, ...cc, ...a.mcp],
    plugins: [...p.builtin.filter((r) => !cc.includes(r)), ...p.packages.filter((r) => tweaker || r.enabledGlobally)],
  }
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
