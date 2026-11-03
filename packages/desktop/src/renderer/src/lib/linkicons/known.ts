import { parseConnectLink } from '../connect'
import { parseMeetingLink } from '../../plugins/meetings/lib/text'

/**
 * Bundled brand marks for chat links. First matching row wins, and that icon is
 * never fetched. To add one: drop an SVG in `./icons` (see LICENSES.md), add a
 * `new URL('./icons/<file>.svg', import.meta.url).href` next to the others, and
 * append a row. `sub` also matches subdomains. `path` is a pathname prefix.
 */
const gmail = new URL('./icons/gmail.svg', import.meta.url).href
const gcal = new URL('./icons/gcal.svg', import.meta.url).href
const gdrive = new URL('./icons/gdrive.svg', import.meta.url).href
const gdocs = new URL('./icons/gdocs.svg', import.meta.url).href
const gsheets = new URL('./icons/gsheets.svg', import.meta.url).href
const gslides = new URL('./icons/gslides.svg', import.meta.url).href
const gmeet = new URL('./icons/gmeet.svg', import.meta.url).href
const google = new URL('./icons/google.svg', import.meta.url).href
const openai = new URL('./icons/openai.svg', import.meta.url).href
const claude = new URL('./icons/claude.svg', import.meta.url).href
const anthropic = new URL('./icons/anthropic.svg', import.meta.url).href
const cursor = new URL('./icons/cursor.svg', import.meta.url).href
const github = new URL('./icons/github.svg', import.meta.url).href
const slack = new URL('./icons/slack.svg', import.meta.url).href
const notion = new URL('./icons/notion.svg', import.meta.url).href
const linear = new URL('./icons/linear.svg', import.meta.url).href
const figma = new URL('./icons/figma.svg', import.meta.url).href
const youtube = new URL('./icons/youtube.svg', import.meta.url).href
const x = new URL('./icons/x.svg', import.meta.url).href
const linkedin = new URL('./icons/linkedin.svg', import.meta.url).href
const zoom = new URL('./icons/zoom.svg', import.meta.url).href
const apple = new URL('./icons/apple.svg', import.meta.url).href
const teams = new URL('./icons/teams.svg', import.meta.url).href
const outlook = new URL('./icons/outlook.svg', import.meta.url).href

type Rule = { id: string; host: string; path?: string; sub?: boolean; src: string }
const RULES: Rule[] = [
  { id: 'gmail', host: 'mail.google.com', src: gmail },
  { id: 'gmail', host: 'gmail.com', sub: true, src: gmail },
  { id: 'gcal', host: 'calendar.google.com', src: gcal },
  { id: 'gdrive', host: 'drive.google.com', sub: true, src: gdrive },
  { id: 'gsheets', host: 'docs.google.com', path: '/spreadsheets', src: gsheets },
  { id: 'gslides', host: 'docs.google.com', path: '/presentation', src: gslides },
  { id: 'gdocs', host: 'docs.google.com', path: '/document', src: gdocs },
  { id: 'gdocs', host: 'docs.google.com', src: gdocs },
  { id: 'gmeet', host: 'meet.google.com', src: gmeet },
  { id: 'google', host: 'google.com', sub: true, src: google },
  { id: 'openai', host: 'chatgpt.com', sub: true, src: openai },
  { id: 'openai', host: 'openai.com', sub: true, src: openai },
  { id: 'claude', host: 'claude.ai', sub: true, src: claude },
  { id: 'anthropic', host: 'anthropic.com', sub: true, src: anthropic },
  { id: 'cursor', host: 'cursor.com', sub: true, src: cursor },
  { id: 'cursor', host: 'cursor.sh', sub: true, src: cursor },
  { id: 'github', host: 'github.com', sub: true, src: github },
  { id: 'slack', host: 'slack.com', sub: true, src: slack },
  { id: 'notion', host: 'notion.so', sub: true, src: notion },
  { id: 'notion', host: 'notion.com', sub: true, src: notion },
  { id: 'linear', host: 'linear.app', sub: true, src: linear },
  { id: 'figma', host: 'figma.com', sub: true, src: figma },
  { id: 'youtube', host: 'youtube.com', sub: true, src: youtube },
  { id: 'youtube', host: 'youtu.be', sub: true, src: youtube },
  { id: 'x', host: 'x.com', sub: true, src: x },
  { id: 'x', host: 'twitter.com', sub: true, src: x },
  { id: 'linkedin', host: 'linkedin.com', sub: true, src: linkedin },
  { id: 'zoom', host: 'zoom.us', sub: true, src: zoom },
  { id: 'apple', host: 'apple.com', sub: true, src: apple },
  { id: 'teams', host: 'teams.microsoft.com', src: teams },
  { id: 'teams', host: 'teams.live.com', src: teams },
  { id: 'outlook', host: 'outlook.office.com', src: outlook },
  { id: 'outlook', host: 'outlook.office365.com', src: outlook },
  { id: 'outlook', host: 'outlook.live.com', src: outlook },
]

const hostOk = (host: string, r: Rule): boolean =>
  host === r.host || host === `www.${r.host}` || (!!r.sub && host.endsWith(`.${r.host}`))

export type LinkIconPlan = { kind: 'known'; id: string; src: string } | { kind: 'fetch'; domain: string } | null

/** Bundled icon, same-origin favicon fetch, or nothing (meeting:, boathouse:, and non-http). */
export function linkIconPlan(href: string | undefined): LinkIconPlan {
  if (!href || parseMeetingLink(href) || parseConnectLink(href) || /^boathouse:/i.test(href)) return null
  let u: URL
  try { u = new URL(href) } catch { return null }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  for (const r of RULES) {
    if (!hostOk(host, r)) continue
    if (r.path && u.pathname !== r.path && !u.pathname.startsWith(`${r.path}/`)) continue
    return { kind: 'known', id: r.id, src: r.src }
  }
  return host ? { kind: 'fetch', domain: host } : null
}
