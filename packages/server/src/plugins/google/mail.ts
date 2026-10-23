import crypto from 'node:crypto'
import { str } from '../../tools/types.js'

const ADDR = /^[^\s<>,;"]+@[^\s<>,;"]+\.[^\s<>,;"]+$/
/** 1-20 plain addresses; anything fancier (display names, groups) is refused so headers stay clean. */
export function recipients(v: unknown, name = 'to'): string[] {
  const list = str(v, name).split(',').map((s) => s.trim()).filter(Boolean)
  if (!list.length || list.length > 20 || list.some((a) => !ADDR.test(a))) throw new Error(`"${name}" must be 1-20 plain email addresses separated by commas.`)
  return list
}

/** Optional cc/bcc: nothing, or the same 1-20 plain addresses as `to`. */
export const optRecipients = (v: unknown, name: string): string[] => (v === undefined || v === null || (typeof v === 'string' && !v.trim()) ? [] : recipients(v, name))

// ---- markdown-light: **bold**, *italic*, [text](http(s) url), "- " lists. Everything else is literal text. ----
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const LINK = /\[([^\]\n]+)\]\((\S+?)\)/g
const okUrl = (u: string): string | undefined => {
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : undefined } catch { return undefined }
}
/** Apply `f` to the text between links and `link` to each valid link; an invalid link stays literal text. */
const inline = (s: string, f: (t: string) => string, link: (text: string, url: string) => string): string => {
  let out = ''
  let at = 0
  for (const m of s.matchAll(LINK)) {
    const url = okUrl(m[2]!)
    if (!url) continue
    out += f(s.slice(at, m.index)) + link(m[1]!, url)
    at = m.index + m[0].length
  }
  return out + f(s.slice(at))
}
const EMPH = (s: string, b: [string, string], i: [string, string]) => s.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, `${b[0]}$1${b[1]}`).replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, `${i[0]}$1${i[1]}`)

/** text/plain version: markers removed, links as `text (url)`, list dashes kept. */
export const mdToText = (md: string): string =>
  md.split('\n').map((l) => inline(l, (t) => EMPH(t, ['', ''], ['', '']), (t, u) => `${EMPH(t, ['', ''], ['', ''])} (${u})`)).join('\n')

/** Safe HTML: everything is escaped first, then only the constructs above become tags; links are http(s) only. */
export function mdToHtml(md: string): string {
  const line = (l: string) => inline(l, (t) => EMPH(esc(t), ['<strong>', '</strong>'], ['<em>', '</em>']), (t, u) => `<a href="${esc(u)}" title="${esc(u)}">${esc(t)}</a>`)
  return md.split(/\n{2,}/).map((block) => {
    const lines = block.split('\n')
    const out: string[] = []
    let items: string[] = []
    let text: string[] = []
    const flush = () => {
      if (items.length) out.push(`<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`)
      if (text.length) out.push(`<p>${text.join('<br>')}</p>`)
      items = []; text = []
    }
    for (const l of lines) {
      const li = /^\s*- (.*)$/.exec(l)
      if (li) { if (text.length) flush(); items.push(line(li[1]!)) } else { if (items.length) flush(); text.push(line(l)) }
    }
    flush()
    return out.join('')
  }).join('')
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')
const line = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()
const subj = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`)
/**
 * A base64url RFC 822 message: multipart/alternative (plain + safe HTML) from a markdown-light body. Headers cannot be injected: line breaks are folded away
 * and cc/bcc are validated plain addresses. Bcc is a header because Gmail's API takes recipients from headers; Gmail strips it from what recipients see.
 */
export function rfc822(to: string[], subject: string, body: string, o: { cc?: string[]; bcc?: string[] } = {}): string {
  const boundary = `bh_${crypto.randomBytes(12).toString('hex')}`
  const part = (type: string, text: string) => [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', b64(text)]
  const msg = [
    `To: ${to.join(', ')}`, ...(o.cc?.length ? [`Cc: ${o.cc.join(', ')}`] : []), ...(o.bcc?.length ? [`Bcc: ${o.bcc.join(', ')}`] : []),
    `Subject: ${subj(line(subject))}`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    ...part('text/plain', mdToText(body)), ...part('text/html', `<div>${mdToHtml(body)}</div>`), `--${boundary}--`, '',
  ].join('\r\n')
  return Buffer.from(msg, 'utf8').toString('base64url')
}
