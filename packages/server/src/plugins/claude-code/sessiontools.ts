import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { deviceTools } from '../devicepanel/tools.js'
import { PRIOR_TOOL, priorTool, readPrior } from './priorsession.js'
import { callPage } from './sendmedia.js'
import { isSessionView, publishTab, SESSION_VIEWS, sessionTab, webAddress } from '../showtab/open.js'
import { askTabs, tabLines } from '../showtab/tabs.js'
import { getSites } from '../web/gate.js'
import { policyInput, urlCarriesSecret, webLeak } from './policy.js'
import { config, type Rec } from './store.js'
import { isLoopbackOrigin } from './loopback.js'

/**
 * More tools for a coding session's own agent, on the same loopback `boathouse` host as the orchestration tools (delegate.ts): list_projects, html_render, show_tab and the simulator's device_* tools
 * (the same ones a Bot has). Reads need no card; html_render only shows the owner a sandboxed, network-less page (send_to_owner's own limits), so neither it nor show_tab asks; device_* writes go through the session's own mode like delegate_task.
 */
const S = (description: string) => ({ type: 'string', description })
const HTML_MAX = 1024 * 1024
const WEB_ACTIONS = ['web', 'list', 'focus', 'close'] as const
export const DEVICE_WRITES = deviceTools.filter((t) => t.surface).map((t) => t.name)
export const EXTRA_NAMES: readonly string[] = ['list_projects', 'html_render', 'show_tab', PRIOR_TOOL, ...deviceTools.map((t) => t.name)]
export const EXTRA_READS: readonly string[] = ['list_projects', 'html_render', 'show_tab', PRIOR_TOOL, 'device_list', 'device_screenshot']

export const extraTools = (): McpTool[] => [
  { name: 'list_projects', description: "The owner's projects (repos) known to Tabs: id · name · path · base branch. Read-only.", inputSchema: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'html_render', description: 'Answer with a small live page (a chart, a mock-up, a diagram, a table that sorts), shown right in this session\'s transcript. One self-contained HTML document, up to 1 MB: inline CSS, scripts and data: images only. It runs sandboxed with no network (no CDNs, no fetch), no links out, no popups. It follows the owner\'s light or dark theme: use var(--bh-fg), var(--bh-bg), var(--bh-mute), var(--bh-line), var(--bh-accent) or prefers-color-scheme, and leave the page background unset. It grows to its content up to about 560px, then scrolls.', inputSchema: { type: 'object', required: ['html'], additionalProperties: false, properties: { html: S('The whole HTML document'), title: S('Short page title'), caption: S('One line for the owner'), tab: { type: 'boolean', description: 'Also open it as a tab beside this session (a dashboard to keep in view)' } } } },
  { name: 'show_tab', description: "Show the owner something in a tab beside this session, and manage those tabs. what=diff, terminal, files (path: one file), pull_request: that view of this session. what=web + url: a website, dev server or dashboard (\"http://localhost:3000\" or just 3000); an outside address whose query could carry data is refused. what=list: the tabs beside this session. what=focus or close + ref: only tabs you opened or that sit beside it. No approval needed. To read or click a page use the browser tool; for a page you wrote use html_render with tab=true.", inputSchema: { type: 'object', required: ['what'], additionalProperties: false, properties: { what: { type: 'string', enum: [...Object.keys(SESSION_VIEWS).filter((v) => v !== 'session'), ...WEB_ACTIONS] }, path: S('With what=files: one file, relative to the session folder'), url: S('With what=web: the address or a local port'), ref: S("With what=focus or close: words of the tab's title or address, or its id"), split: { type: 'boolean', description: 'With what=focus: false = do not put it beside this session: a tab not already there waits in the tab strip (default: beside)' } } } },
  priorTool(),
  ...deviceTools.map((t) => ({ name: t.name, description: t.description, inputSchema: { type: 'object', additionalProperties: false, properties: t.properties, required: t.required } })),
]

export async function callExtra(ctx: Ctx, s: Rec, name: string, a: Record<string, unknown>): Promise<McpResult> {
  try {
    if (name === 'list_projects') {
      const rs = config(ctx).repos
      return text(rs.length ? rs.map((r) => `${r.id} · ${r.label} · ${r.path} · base ${r.base}`).join('\n') : 'No projects yet.')
    }
    if (name === PRIOR_TOOL) return text(readPrior(ctx, s, a))
    if (name === 'html_render') {
      if (typeof a.html !== 'string' || !a.html.trim()) throw new Error('"html" is required')
      if (Buffer.byteLength(a.html) > HTML_MAX) throw new Error('The page is over 1 MB.')
      const { page, ...r } = callPage(ctx, s.id, { html: a.html, title: a.title, caption: a.caption })
      if (page && a.tab === true) { publishTab(ctx, { ...beside(s), kind: 'codeview', ref: `render:${s.id}:${page.id}`, title: `${page.name.replace(/\.html$/, '')} · ${s.title}` }); r.content = [{ type: 'text', text: 'The page is shown in this session and opened as a tab beside it.' }] }
      return r
    }
    if (name === 'show_tab') return await showTab(ctx, s, a)
    const d = deviceTools.find((t) => t.name === name)
    if (!d) throw new Error(`Unknown tool "${name}"`)
    const images: { mediaType: 'image/png'; dataBase64: string }[] = []
    const out = await d.run(a, { attach: (i: typeof images) => void images.push(...i) } as never)
    return { content: [{ type: 'text', text: out }, ...images.map((i) => ({ type: 'image' as const, data: i.dataBase64, mimeType: i.mediaType }))] } as McpResult
  } catch (e) { return errResult(errMsg(e)) }
}
const text = (t: string): McpResult => ({ content: [{ type: 'text', text: t }] })

/** Everything a session opens sits beside its own tab; `sessionId` also scopes find, close and list to that session's tabs in the app. */
const beside = (s: Rec) => ({ agentId: s.agentId, sessionId: s.id, split: true as const })

/**
 * Opening a page is a request that leaves this computer, and it gets no card: so the leak floor of WebFetch and the browser tool holds here as a refusal, tainted or not (a page read earlier may be
 * what asks for it, and Codex keeps no taint). A secret or personal data never goes in an address, nor anything that could carry data out to a site the owner has not trusted. A local dev server is not leaving.
 */
function refuseLeak(ctx: Ctx, s: Rec, url: string): void {
  if (urlCarriesSecret(url) || (ctx.vault?.scrubAll?.(url) ?? url) !== url) throw new Error('That address holds what looks like a secret or personal data, so it was not opened.')
  if (!isLoopbackOrigin(url) && webLeak(policyInput(ctx, s, 'WebFetch', { url }), getSites(ctx))) throw new Error('That address could carry data out (such as a query string to a site the owner has not trusted), so it does not open unasked. Open the plain address, or use the browser tool, which asks the owner.')
}

async function showTab(ctx: Ctx, s: Rec, a: Record<string, unknown>): Promise<McpResult> {
  const w = a.what, ref = typeof a.ref === 'string' && a.ref.trim() ? a.ref.trim().slice(0, 200) : undefined
  if (w === 'web') {
    const url = webAddress(a.url)
    if (s.remote && isLoopbackOrigin(url)) throw new Error('This session runs on another computer, so its localhost is not this app\'s. Give an address the owner\'s computer can reach.')
    refuseLeak(ctx, s, url)
    publishTab(ctx, { ...beside(s), kind: 'web', ref: url, title: new URL(url).host })
    return text(`Opened ${url} beside the session. It is a browser tab: use the browser tool to read or drive the page.`)
  }
  if (w === 'list') {
    const tabs = await askTabs(ctx, s.agentId, s.id)
    return text(tabs ? tabLines(tabs) : 'The app did not answer (no window is open), so the tabs are unknown.')
  }
  if (w === 'focus' || w === 'close') {
    if (!ref) throw new Error('"ref" is required: words of the tab\'s title or address, or an id from list.')
    ctx.hub.publish('stageopen', { ...beside(s), ...(w === 'focus' && a.split === false ? { split: false } : {}), kind: w === 'focus' ? 'find' : 'close', ref, title: ref.slice(0, 80) })
    return text(`Asked the app to ${w} the tab matching "${ref.slice(0, 80)}" (only tabs you opened or beside this session). Use what=list to check.`)
  }
  if (!isSessionView(w)) throw new Error('"what" is one of diff, terminal, files, pull_request, web, list, focus, close')
  const o = sessionTab(s, w, typeof a.path === 'string' && a.path.trim() ? a.path.trim() : undefined)
  publishTab(ctx, { ...beside(s), ...o })
  return text(`Opened "${o.title}" beside the session.`)
}
