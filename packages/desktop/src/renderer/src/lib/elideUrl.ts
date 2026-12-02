/** Cuts a long address's path/query in the middle ("http://127.0.0.1:5391/o…/page-eleven"). The scheme and the whole host[:port] are never cut (a look-alike host would hide its real end in an ellipsis). The full address belongs in a tooltip. */
export function elideUrl(url: string, max = 52): string {
  if (url.length <= max) return url
  const m = /^(https?:\/\/[^/?#]*)(.*)$/i.exec(url)
  if (!m) return url // not an address we can split safely: leave it whole
  const origin = m[1]!
  const rest = m[2]!
  const room = Math.max(max - origin.length, 8)
  if (rest.length <= room) return url
  const tail = Math.min(18, Math.floor(room / 2))
  return `${origin}${rest.slice(0, room - tail - 1)}…${rest.slice(-tail)}`
}
/** Every http(s) address inside `text`, elided; the rest of the sentence is untouched. A trailing " on <host>" that the address already shows is dropped (it only pushes the end of the line off the card). */
export function elideUrls(text: string, max = 52): string {
  const host = /^(.*https?:\/\/([^\s/?#]+)\S*) on (\S+)$/.exec(text)
  const t = host && host[2]!.replace(/:\d+$/, '').toLowerCase() === host[3]!.toLowerCase() ? host[1]! : text
  return t.replace(/https?:\/\/[^\s)]+/g, (u) => elideUrl(u, max))
}
