import { str } from '../../tools/types.js'

const ADDR = /^[^\s<>,;"]+@[^\s<>,;"]+\.[^\s<>,;"]+$/
/** 1-20 plain addresses; anything fancier (display names, groups) is refused so headers stay clean. */
export function recipients(v: unknown, name = 'to'): string[] {
  const list = str(v, name).split(',').map((s) => s.trim()).filter(Boolean)
  if (!list.length || list.length > 20 || list.some((a) => !ADDR.test(a))) throw new Error(`"${name}" must be 1-20 plain email addresses separated by commas.`)
  return list
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')
const line = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()
const subj = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`)
/** A base64url RFC 822 message. Headers cannot be injected: line breaks in them are folded away. */
export function rfc822(to: string[], subject: string, body: string): string {
  const msg = [`To: ${to.join(', ')}`, `Subject: ${subj(line(subject))}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(body)].join('\r\n')
  return Buffer.from(msg, 'utf8').toString('base64url')
}

