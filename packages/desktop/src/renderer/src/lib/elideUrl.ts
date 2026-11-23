/** Cuts a long address in the middle, so the host and the end of the path stay readable ("http://127.0.0.1:5391/o…/page-eleven"). The full address belongs in a tooltip. */
export function elideUrl(url: string, max = 52): string {
  if (url.length <= max) return url
  const tail = Math.min(18, Math.floor(max / 3))
  return `${url.slice(0, max - tail - 1)}…${url.slice(-tail)}`
}
/** Every http(s) address inside `text`, elided; the rest of the sentence is untouched. A trailing " on <host>" that the address already shows is dropped (it only pushes the end of the line off the card). */
export function elideUrls(text: string, max = 52): string {
  const host = /^(.*https?:\/\/([^\s/?#]+)\S*) on (\S+)$/.exec(text)
  const t = host && host[2]!.replace(/:\d+$/, '').toLowerCase() === host[3]!.toLowerCase() ? host[1]! : text
  return t.replace(/https?:\/\/[^\s)]+/g, (u) => elideUrl(u, max))
}
