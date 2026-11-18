import { registrableDomain } from '@boathouse/protocol'

/** A title that is really an address (Chrome falls back to the URL when a page has no title). */
export const looksLikeUrl = (t: string): boolean => /^(https?:\/\/|www\.)\S+$/i.test(t.trim()) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t.trim())

/** Names that are not just the capitalised label: brands with their own casing, and Google's products by host. */
const BRAND: Record<string, string> = { youtube: 'YouTube', github: 'GitHub', gitlab: 'GitLab', linkedin: 'LinkedIn', stackoverflow: 'Stack Overflow', wikipedia: 'Wikipedia', openai: 'OpenAI', icloud: 'iCloud', paypal: 'PayPal', whatsapp: 'WhatsApp', tiktok: 'TikTok', reddit: 'Reddit', twitter: 'Twitter', x: 'X' }
const PRODUCT: Record<string, string> = { 'mail.google.com': 'Gmail', 'calendar.google.com': 'Calendar', 'drive.google.com': 'Drive', 'docs.google.com': 'Docs', 'maps.google.com': 'Maps', 'meet.google.com': 'Meet', 'outlook.live.com': 'Outlook', 'outlook.office.com': 'Outlook' }
const GENERIC = new Set(['www', 'm', 'app', 'web', 'my', 'portal', 'secure'])
/** A site's short name from its host: "canvas.yale.edu" is "Canvas", "github.com" is "Github". IP addresses and localhost stay as they are. Never a URL path. */
export function siteName(host: string): string {
  const h = host.toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '')
  if (!h) return ''
  if (h === 'localhost' || /^\d+(\.\d+){3}$/.test(h) || h.includes(':')) return h
  if (PRODUCT[h]) return PRODUCT[h]!
  const reg = registrableDomain(h) || h
  const labels = h.split('.')
  const regLabels = reg.split('.').length
  const first = labels.length > regLabels ? labels.find((l) => !GENERIC.has(l)) ?? labels[0]! : reg.split('.')[0]!
  return BRAND[first] ?? first.charAt(0).toUpperCase() + first.slice(1)
}

/** What a tab shows for a page: the site's name, else the bare registrable domain, else the host. No path, no query. */
export const tabSite = (url: string): string => { try { const h = new URL(url).hostname.replace(/^www\./, ''); return siteName(h) || registrableDomain(h) || h } catch { return '' } }

/** The label a favorite tile shows: the bookmark's title, else the site's name, never an address. */
export const favoriteTitle = (title: string, url: string): string => {
  const t = title.trim()
  if (t && !looksLikeUrl(t)) return t
  try { return siteName(new URL(url).hostname) || t } catch { return t }
}
